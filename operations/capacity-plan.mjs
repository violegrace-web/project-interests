import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

export function planCapacity(input){
 const keys=['concurrentUsers','activeFraction','readsPerActiveUserSecond','writesPerActiveUserSecond','backgroundPollSeconds','pollRequestsPerCycle','burstMultiplier','meanApiLatencyMs','meanReadDbConnectionMs','meanWriteDbConnectionMs','readSqlCommands','writeSqlCommands','apiReplicas','poolMaxPerReplica','databaseConnectionBudget','targetUtilization','measuredSafeApiRpsPerReplica','replicaMeasurementReference','readResponseBytes','writeResponseBytes','httpOverheadBytes','persistentConnectionsPerUser','bytesPerPersistentConnection','rateBucketsPerUser','assumedBytesPerRateRow','counterRetentionMinutes','tokenRefreshSeconds','loginBurstFraction','loginBurstWindowSeconds','logBytesPerRequest','logSamplingFraction'];
 if(!input||Array.isArray(input)||typeof input!=='object')throw Error('Input must be a JSON object of explicit assumptions');
 for(const key of Object.keys(input))if(!keys.includes(key))throw Error('Unknown capacity assumption: '+key);
 const p={...input};
 const integerKeys=['concurrentUsers','apiReplicas','poolMaxPerReplica','databaseConnectionBudget','rateBucketsPerUser'];
 const optional=['meanApiLatencyMs','meanReadDbConnectionMs','meanWriteDbConnectionMs','readSqlCommands','writeSqlCommands','measuredSafeApiRpsPerReplica','persistentConnectionsPerUser','bytesPerPersistentConnection','assumedBytesPerRateRow','counterRetentionMinutes','tokenRefreshSeconds'];
 for(const key of keys){
  if(key==='replicaMeasurementReference')continue;
  const value=p[key];
  if(optional.includes(key)&&value===null)continue;
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>Number.MAX_SAFE_INTEGER)throw Error('Invalid nonnegative number: '+key);
  if(integerKeys.includes(key)&&(!Number.isSafeInteger(value)||value<1))throw Error('Positive integer required: '+key);
 }
 for(const key of ['activeFraction','loginBurstFraction','logSamplingFraction'])if(p[key]>1)throw Error(key+' must be between0and1');
 if(p.targetUtilization<=0||p.targetUtilization>=1)throw Error('targetUtilization must be between0and1 exclusive');
 if(p.burstMultiplier<1)throw Error('burstMultiplier must be at least1');
 if(p.loginBurstWindowSeconds<=0)throw Error('loginBurstWindowSeconds must be positive');
 if(p.tokenRefreshSeconds===0)throw Error('tokenRefreshSeconds is positive or null for unknown');
 if(p.measuredSafeApiRpsPerReplica!==null&&(!p.measuredSafeApiRpsPerReplica||typeof p.replicaMeasurementReference!=='string'||!p.replicaMeasurementReference.trim()))throw Error('A positive measured per-replica rate requires its actual measurement artifact reference');
 const active=p.concurrentUsers*p.activeFraction;
 const polls=p.backgroundPollSeconds===0?0:p.concurrentUsers*p.pollRequestsPerCycle/p.backgroundPollSeconds;
 const readSteady=active*p.readsPerActiveUserSecond+polls,writeSteady=active*p.writesPerActiveUserSecond;
 const readPeak=readSteady*p.burstMultiplier,writePeak=writeSteady*p.burstMultiplier,peak=readPeak+writePeak;
 const poolSlots=p.apiReplicas*p.poolMaxPerReplica;
 const occupancy=p.meanReadDbConnectionMs===null||p.meanWriteDbConnectionMs===null?null:(readPeak*p.meanReadDbConnectionMs+writePeak*p.meanWriteDbConnectionMs)/1000;
 const requiredConnections=occupancy===null?null:Math.ceil(occupancy/p.targetUtilization);
 const bytesPerSecond=readPeak*(p.readResponseBytes+p.httpOverheadBytes)+writePeak*(p.writeResponseBytes+p.httpOverheadBytes);
 const connections=p.persistentConnectionsPerUser===null?null:p.concurrentUsers*p.persistentConnectionsPerUser;
 const commands=p.readSqlCommands===null||p.writeSqlCommands===null?null:readPeak*p.readSqlCommands+writePeak*p.writeSqlCommands;
 const warnings=[];
 if(p.concurrentUsers<5000000)warnings.push('This scenario is below the optional future ambition of5million simultaneous users; the current preview has no such capacity claim.');
 if(poolSlots>p.databaseConnectionBudget)warnings.push('Configured direct API pools exceed the database connection budget; adding replicas requires bounded pooling/shard budgets.');
 if(requiredConnections!==null&&requiredConnections>Math.min(poolSlots,p.databaseConnectionBudget))warnings.push('Assumed database connection demand exceeds available slots. This predicts queuing under these assumptions, not a measured throughput ceiling.');
 if(p.measuredSafeApiRpsPerReplica===null)warnings.push('Replica count needed for throughput is unknown: no measured sustainable per-replica rate was supplied.');
 if(p.backgroundPollSeconds>0)warnings.push('Background polling is hypothetical; current onlineUI does not automatically poll.');
 if(connections===null)warnings.push('Simultaneous browser users do not define persistent transport connections; supply that separate assumption or measure it.');
 if(p.logSamplingFraction<1)warnings.push('Sampling applies only to operational request logs, never immutable financial/audit evidence.');
 const result={format:'project-interests-concurrency-plan-v1',status:'conditional-calculation-not-a-benchmark',futureAmbitionConcurrentUsers:5000000,currentPreviewConcurrentCapacity:null,assumptions:p,
  traffic:{simultaneousUsers:p.concurrentUsers,activeUsers:active,backgroundPollReadRps:polls,steadyReadRps:readSteady,steadyWriteRps:writeSteady,peakReadRps:readPeak,peakWriteRps:writePeak,peakApiRps:peak,meanRequestsInFlight:p.meanApiLatencyMs===null?null:peak*p.meanApiLatencyMs/1000,peakRpsPerConfiguredReplica:peak/p.apiReplicas},
  database:{configuredPoolSlots:poolSlots,directConnectionBudget:p.databaseConnectionBudget,maximumDirectReplicasWithinBudget:Math.floor(p.databaseConnectionBudget/p.poolMaxPerReplica),assumedMeanOccupiedConnections:occupancy,requiredConnectionsAtTargetUtilization:requiredConnections,assumedSqlCommandsPerSecond:commands,limits:'Connection occupancy is the total time a request holds a backend across all its transactions. It is not queryCPU, storageIOPS or proven throughput. RLS work, commit/WAL and contention must be measured.'},
  api:{replicasNeededFromMeasuredRate:p.measuredSafeApiRpsPerReplica===null?null:Math.ceil(peak/(p.measuredSafeApiRpsPerReplica*p.targetUtilization)),measurementReference:p.replicaMeasurementReference||null,limits:'No replica/hardware count is inferred without supplied sustainable-throughput evidence; linear scaling is not assumed.'},
  network:{responseBytesPerSecond:bytesPerSecond,responseGigabitsPerSecond:bytesPerSecond*8/1e9,limits:'Includes entered response/header sizes only; excludes request bodies,TLS overhead,retransmits,assets,replication and blockchain/provider traffic.'},
  connections:{assumedPersistentConnections:connections,assumedConnectionMemoryBytes:connections===null||p.bytesPerPersistentConnection===null?null:connections*p.bytesPerPersistentConnection},
  sharedLimits:{peakCounterDatabaseWritesPerSecond:peak,counterRowsInOneMinuteUpperBound:p.concurrentUsers*p.rateBucketsPerUser,assumedRetainedCounterRowsUpperBound:p.counterRetentionMinutes===null?null:p.concurrentUsers*p.rateBucketsPerUser*Math.ceil(p.counterRetentionMinutes),assumedCounterDataBytes:p.counterRetentionMinutes===null||p.assumedBytesPerRateRow===null?null:p.concurrentUsers*p.rateBucketsPerUser*Math.ceil(p.counterRetentionMinutes)*p.assumedBytesPerRateRow,limits:'One current PostgreSQL rate-limit UPSERT per authenticated request; all-user/all-bucket minute-window upper bound. Enter effective retention INCLUDING cleanup backlog. Indexes,bloat,cleanup/WAL,replication and contention need measurement. General request counters are not financial evidence.'},
  identity:{assumedTokenRefreshRps:p.tokenRefreshSeconds===null?null:p.concurrentUsers/p.tokenRefreshSeconds,assumedBurstLoginsPerSecond:p.concurrentUsers*p.loginBurstFraction/p.loginBurstWindowSeconds,limits:'Identity-provider quota/rotation/outage limits need written limits and real load evidence. Login bursts are separate from the business request rates.'},
  logs:{assumedOperationalLogBytesPerDay:peak*p.logBytesPerRequest*p.logSamplingFraction*86400,limits:'Assumes entered peak sustained24hours to expose a volume bound, not forecast daily traffic or financial-record retention.'},warnings,
  releaseCapacityProven:false,limits:'All numeric outputs are arithmetic from the listed assumptions. No HTTP,concurrent-session,financial/native/provider,regional-failure or load-generator capacity is measured by this tool.'};
 const check=value=>{if(typeof value==='number'&&(!Number.isFinite(value)||value>Number.MAX_SAFE_INTEGER))throw Error('Derived value exceeds safe numeric range');if(value&&typeof value==='object')for(const child of Object.values(value))check(child);};check(result);
 return result;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(!process.argv[2]||process.argv.length>4)throw Error('Usage: node capacity-plan.mjs assumptions.json [new-output.json]');
 const result=planCapacity(JSON.parse(await readFile(resolve(process.argv[2]),'utf8'))),text=JSON.stringify(result,null,2)+'\n';
 if(process.argv[3]){const path=resolve(process.argv[3]);await mkdir(dirname(path),{recursive:true,mode:0o700});await writeFile(path,text,{flag:'wx',mode:0o600});console.log(JSON.stringify({output:path,status:result.status,peakApiRps:result.traffic.peakApiRps,releaseCapacityProven:false}));}
 else console.log(text);
}
