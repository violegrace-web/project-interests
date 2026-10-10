import {createReadStream} from 'node:fs';
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {command,sql,quoteIdentifier} from './tooling.mjs';
import {loadBackupKey,decryptBackup,authenticateBackup,privateBackupSnapshot} from './backup-format.mjs';

// Deliberately has no destination URL, existing container, database or host option.
// Every run creates and destroys its own isolated database and volume.
if(!process.argv[2])throw new Error('Usage: node operations/restore-verify.mjs /absolute/path/backup.dump');
const source=resolve(process.argv[2]);
const manifest=JSON.parse(await readFile(source+'.json','utf8'));
if(manifest.format!=='project-interests-backup-v1'||manifest.database!=='project_interests'||manifest.postgresMajor!==17||manifest.encryption!=='aes-256-gcm')throw new Error('Unexpected backup format, encryption or source database');
const key=await loadBackupKey();
const image=process.env.PI_POSTGRES_IMAGE||'postgres:17';
if(!/^postgres(?::17[\w.-]*(?:@sha256:[a-f0-9]{64})?|@sha256:[a-f0-9]{64})$/.test(image))throw new Error('PI_POSTGRES_IMAGE must be a trusted PostgreSQL 17 image tag/digest');
const suffix=randomUUID(),container='pi-restore-'+suffix,volume='pi-restore-'+suffix;
const snapshot=await privateBackupSnapshot(source),dump=snapshot.path;
const secret=join(snapshot.directory,'password');
let created=false,volumeCreated=false;
const started=Date.now();
try{
  // All subsequent passes use our private snapshot, never reopen caller's path.
  const digest=createHash('sha256');let bytes=0;
  for await(const chunk of createReadStream(dump)){digest.update(chunk);bytes+=chunk.length;}
  if(bytes!==manifest.bytes||digest.digest('hex')!==manifest.sha256)throw new Error('Backup checksum or size mismatch; no restore attempted');
  await authenticateBackup(dump,key,bytes);
  await writeFile(secret,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'});
  await command(['volume','create','--label','project-interests.restore=true',volume]);volumeCreated=true;
  await command(['run','-d','--name',container,'--label','project-interests.restore=true','--network','none','--memory',process.env.PI_RESTORE_MEMORY||'2g','--cpus',process.env.PI_RESTORE_CPUS||'2','--mount',`type=volume,src=${volume},dst=/var/lib/postgresql/data`,'--mount',`type=bind,src=${secret},dst=/run/secrets/password,readonly`,'--env','POSTGRES_USER=restore','--env','POSTGRES_DB=project_interests_restore','--env','POSTGRES_PASSWORD_FILE=/run/secrets/password',image]);created=true;
  let ready=false;
  for(let i=0;i<60;i++){
    try{await command(['exec',container,'pg_isready','-h','127.0.0.1','-U','restore','-d','project_interests_restore']);ready=true;break;}catch{}
    await new Promise(resolvePromise=>setTimeout(resolvePromise,500));
  }
  if(!ready)throw new Error('Isolated restore database did not become ready');
  await command(['exec','-i',container,'pg_restore','--no-password','--exit-on-error','--single-transaction','--no-owner','--no-acl','-U','restore','-d','project_interests_restore'],{input:await decryptBackup(dump,key,bytes)});
  const migrations=Number(await sql(container,'SELECT count(*) FROM interests.schema_migrations'));
  if(!Number.isSafeInteger(migrations)||migrations<1)throw new Error('No product migrations in restored database');
  const invalid=Number(await sql(container,"SELECT count(*) FROM pg_constraint WHERE connamespace='interests'::regnamespace AND NOT convalidated"));
  if(invalid)throw new Error('Restored database contains unvalidated constraints');
  const tables=JSON.parse(await sql(container,"SELECT coalesce(json_agg(tablename ORDER BY tablename),'[]'::json) FROM pg_tables WHERE schemaname='interests'"));
  const counts={};
  for(const table of tables)counts[table]=Number(await sql(container,'SELECT count(*) FROM interests.'+quoteIdentifier(table)));
  const result={format:'project-interests-restore-evidence-v1',verifiedAt:new Date().toISOString(),sourceSha256:manifest.sha256,authenticatedPrivateSnapshot:true,postgresImage:image,migrations,tableCounts:counts,elapsedSeconds:Math.round((Date.now()-started)/100)/10,isolatedNetwork:true,temporaryDatabaseDestroyed:true,limitations:'Restore and database constraint verification; not payment-provider reconciliation or measured production RPO/RTO.'};
  // Publish evidence only after cleanup succeeds.
  await command(['rm','-f',container]);created=false;
  await command(['volume','rm',volume]);volumeCreated=false;
  const evidence=source+'.restore-verified.json';
  await writeFile(evidence,JSON.stringify(result,null,2)+'\n',{mode:0o600,flag:'wx'});
  console.log(JSON.stringify({evidence,...result}));
}finally{
  if(created)await command(['rm','-f',container]).catch(error=>console.error('Cleanup required:',container,error.message));
  if(volumeCreated)await command(['volume','rm',volume]).catch(error=>console.error('Cleanup required:',volume,error.message));
  await unlink(secret).catch(()=>{});await snapshot.cleanup().catch(error=>console.error('Private snapshot cleanup required:',snapshot.directory,error.message));
}
