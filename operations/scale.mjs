import {readFile,writeFile,mkdir,mkdtemp,unlink,rmdir,statfs} from 'node:fs/promises';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {cpus,totalmem,freemem,tmpdir,platform,release} from 'node:os';
import {resolve,join,dirname} from 'node:path';
import {Readable} from 'node:stream';
import {command,directory} from './tooling.mjs';

const args=Object.fromEntries(process.argv.slice(2).map(value=>{const match=value.match(/^--(ack|users|agreements|tenants|samples|output)=(.+)$/);if(!match)throw Error('Use --ack=synthetic-disposable-only [--users=5000000] [--output=/path/result.json]');return [match[1],match[2]];}));
if(args.ack!=='synthetic-disposable-only')throw new Error('Explicit --ack=synthetic-disposable-only is required; existing databases are never a target');
function count(name,fallback,max){const value=Number(args[name]||fallback);if(!Number.isSafeInteger(value)||value<1||value>max)throw new Error(`Invalid ${name}; maximum ${max}`);return value;}
const users=count('users',5000000,5000000),tenants=count('tenants',Math.min(10000,Math.ceil(users/10)),Math.min(10000,Math.ceil(users/10))),agreements=count('agreements',Math.min(100000,users),1000000),samples=count('samples',25,100);
const destination=resolve(args.output||join(directory,'evidence','scale-result.json'));
const disk=await statfs(directory),gib=1024**3;
const resources={platform:platform()+' '+release(),cpu:cpus()[0]?.model,cpuCount:cpus().length,totalMemoryBytes:totalmem(),freeMemoryBytes:freemem(),diskAvailableBytes:disk.bavail*disk.bsize,dockerMemoryBytes:Number(await command(['info','--format','{{.MemTotal}}']))};
const large=users>100000,tiny=users<=10000&&agreements<=10000;
const containerMemory=large?'4g':tiny?'256m':'1g',containerCpus=large?4:tiny?1:2;
const required={freeMemoryBytes:(large?6:tiny?.25:2)*gib,dockerMemoryBytes:(large?8:tiny?1:2)*gib,diskAvailableBytes:(large?20:tiny?1:5)*gib};
const failed=Object.keys(required).filter(key=>resources[key]<required[key]);
await mkdir(dirname(destination),{recursive:true,mode:0o700});
if(failed.length){const result={status:'not-run-insufficient-resources',checkedAt:new Date().toISOString(),requested:{users,tenants,agreements,samples},resources,required,failed,limits:'No scale database was created. No query latency, HTTP load or capacity measurement was produced.'};await writeFile(destination,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(result));process.exitCode=2;}
else{
 const id=randomUUID().replaceAll('-',''),database='project_interests_load_'+id,container='pi-scale-'+id,volume='pi-scale-'+id;
 if(!/^project_interests_load_[a-f0-9]{32}$/.test(database))throw Error('Dedicated synthetic database name required');
 const image=process.env.PI_POSTGRES_IMAGE||'postgres:17';
 if(!/^postgres(?::17[\w.-]*(?:@sha256:[a-f0-9]{64})?|@sha256:[a-f0-9]{64})$/.test(image))throw Error('Use a trusted PostgreSQL 17 image');
 const temporary=await mkdtemp(join(tmpdir(),'pi-scale-')),secret=join(temporary,'password');
 await writeFile(secret,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600});
 const query=statement=>command(['exec',container,'psql','--no-password','-X','-qAt','-v','ON_ERROR_STOP=1','-U','scale','-d',database,'-c',statement]);
 const uuid=number=>'lpad(to_hex('+number+'),32,\'0\')::uuid';
 const userId='00000000-0000-0000-0000-000000000001',tenantId='00000000-0000-0000-0000-000005f5e101';
 const context="BEGIN; SET LOCAL ROLE scale_runtime; SET LOCAL app.user_id='"+userId+"'; SET LOCAL app.issuer='https://scale.example.invalid'; SET LOCAL app.subject='load-user-1'; SET LOCAL app.email='user1@scale.example.invalid'; ";
 let created=false,volumeCreated=false;
 const started=Date.now();
 try{
  await command(['volume','create','--label','project-interests.scale=true',volume]);volumeCreated=true;
  await command(['run','-d','--name',container,'--label','project-interests.scale=true','--network','none','--memory',containerMemory,'--cpus',String(containerCpus),'--mount',`type=volume,src=${volume},dst=/var/lib/postgresql/data`,'--mount',`type=bind,src=${secret},dst=/run/secrets/password,readonly`,'--env','POSTGRES_USER=scale','--env','POSTGRES_DB='+database,'--env','POSTGRES_PASSWORD_FILE=/run/secrets/password',image,'-c','shared_buffers='+ (large?'512MB':tiny?'32MB':'128MB'),'-c','work_mem=16MB']);created=true;
  let ready=false;for(let i=0;i<60;i++){try{await command(['exec',container,'pg_isready','-h','127.0.0.1','-U','scale','-d',database]);ready=true;break;}catch{}await new Promise(resolvePromise=>setTimeout(resolvePromise,500));}if(!ready)throw Error('Synthetic database did not become ready');
  const diskLine=(await command(['exec',container,'df','-Pk','/var/lib/postgresql/data'])).split('\n').at(-1).trim().split(/\s+/);
  resources.dockerDiskAvailableBytes=Number(diskLine[3])*1024;
  if(!Number.isSafeInteger(resources.dockerDiskAvailableBytes)||resources.dockerDiskAvailableBytes<required.diskAvailableBytes)throw Error('Docker volume disk headroom is insufficient; no rows seeded');
  const migration=await readFile(new URL('../service/migrations/001-foundation.sql',import.meta.url),'utf8');
  await command(['exec','-i',container,'psql','--no-password','-X','-v','ON_ERROR_STOP=1','-U','scale','-d',database],{input:Readable.from('CREATE ROLE scale_owner NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; CREATE ROLE scale_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; GRANT CREATE ON DATABASE '+database+' TO scale_owner; SET ROLE scale_owner;\n'+migration)});
  const seeded=Date.now(),members=Math.min(users,tenants*10),hot=Math.min(10000,Math.floor(agreements/10));
  await query(`SET statement_timeout='30min'; SET ROLE scale_owner;
INSERT INTO interests.users(id,issuer,subject,email) SELECT ${uuid('g')},'https://scale.example.invalid','load-user-'||g,'user'||g||'@scale.example.invalid' FROM generate_series(1,${users}) g;
INSERT INTO interests.tenants(id,name,created_by) SELECT ${uuid('100000000+g')},'Synthetic tenant '||g,${uuid('(g-1)*10+1')} FROM generate_series(1,${tenants}) g;
INSERT INTO interests.memberships(tenant_id,user_id,role) SELECT ${uuid('100000001+((g-1)/10)')},${uuid('g')},CASE WHEN (g-1)%10=0 THEN 'OWNER' ELSE 'VIEWER' END FROM generate_series(1,${members}) g;
INSERT INTO interests.agreements(id,tenant_id,created_by) SELECT ${uuid('200000000+g')},${uuid('100000001+CASE WHEN g<='+hot+' THEN 0 ELSE (g-1)%'+tenants+' END')},${uuid('1') } FROM generate_series(1,${agreements}) g;
INSERT INTO interests.agreement_versions(id,tenant_id,agreement_id,revision,title,counterparty_email,terms,terms_hash,created_by) SELECT ${uuid('300000000+g')},a.tenant_id,a.id,1,'Synthetic scale draft '||g,'recipient@scale.example.invalid','{"syntheticScaleFixture":true,"payment":"NOT_EXECUTED","nativeIssuance":"UNISSUED"}'::jsonb,repeat('a',64),${uuid('1')} FROM generate_series(1,${agreements}) g JOIN interests.agreements a ON a.id=${uuid('200000000+g')};
UPDATE interests.agreements a SET current_version_id=v.id FROM interests.agreement_versions v WHERE v.agreement_id=a.id;
GRANT USAGE ON SCHEMA interests TO scale_runtime; GRANT SELECT ON ALL TABLES IN SCHEMA interests TO scale_runtime; ANALYZE;`);
  const seedSeconds=(Date.now()-seeded)/1000;
  const rowCounts=JSON.parse(await query("SELECT json_build_object('users',(SELECT count(*) FROM interests.users),'tenants',(SELECT count(*) FROM interests.tenants),'memberships',(SELECT count(*) FROM interests.memberships),'agreements',(SELECT count(*) FROM interests.agreements),'versions',(SELECT count(*) FROM interests.agreement_versions))"));
  if(rowCounts.users!==users||rowCounts.agreements!==agreements)throw Error('Synthetic row count verification failed');
  const queries={
   identity:"SELECT id,email FROM interests.users WHERE issuer='https://scale.example.invalid' AND subject='load-user-1'",
   workspaces:"SELECT t.*,m.role FROM interests.tenants t JOIN interests.memberships m ON m.tenant_id=t.id WHERE m.user_id='"+userId+"' AND m.status='ACTIVE' ORDER BY t.created_at DESC,t.id DESC LIMIT 26",
   agreement_page:"SELECT a.*,v.id,v.title,v.terms FROM interests.agreements a JOIN interests.memberships m ON m.tenant_id=a.tenant_id AND m.user_id='"+userId+"' AND m.status='ACTIVE' JOIN interests.agreement_versions v ON v.id=a.current_version_id WHERE a.tenant_id='"+tenantId+"' ORDER BY a.created_at DESC,a.id DESC LIMIT 26",
  };
  const measurements={};for(const [name,statement]of Object.entries(queries)){const plans=[];for(let sample=0;sample<samples;sample++)plans.push(JSON.parse(await query(context+'EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) '+statement+'; COMMIT;'))[0]);const times=plans.map(plan=>plan['Execution Time']).sort((a,b)=>a-b),percentile=p=>times[Math.max(0,Math.ceil(times.length*p)-1)];measurements[name]={query:statement,samples:times.length,executionMs:{min:times[0],p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),max:times.at(-1)},firstPlan:plans[0],lastPlan:plans.at(-1)};}
  const result={status:'measured-isolated-db-queries',measuredAt:new Date().toISOString(),database,postgresImage:image,resources,containerLimits:{memory:containerMemory,cpus:containerCpus},rowCounts,fixtureAssumptions:{usersPerTenant:10,hotTenantAgreements:hot,acceptedAgreements:0,terms:'minimal synthetic JSON, not production document-size distribution'},migrationSha256:createHash('sha256').update(migration).digest('hex'),seedSeconds,totalSeconds:(Date.now()-started)/1000,databaseBytes:Number(await query('SELECT pg_database_size(current_database())')),measurements,httpLoadMeasured:false,limits:'Repeated local PostgreSQL EXPLAIN ANALYZE under actual nonowner RLS role. This is not authenticated HTTP, production concurrency, legal/provider clearance or five-million-user service certification.'};
  await command(['rm','-f',container]);created=false;await command(['volume','rm',volume]);volumeCreated=false;
  await writeFile(destination,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({evidence:destination,status:result.status,rowCounts,seedSeconds,databaseBytes:result.databaseBytes}));
 }finally{if(created)await command(['rm','-f',container]).catch(error=>console.error('Cleanup required:',container,error.message));if(volumeCreated)await command(['volume','rm',volume]).catch(error=>console.error('Cleanup required:',volume,error.message));await unlink(secret).catch(()=>{});await rmdir(temporary).catch(()=>{});}
}
