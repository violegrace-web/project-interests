import {createWriteStream,createReadStream} from 'node:fs';
import {mkdir,rename,writeFile,unlink,appendFile,open} from 'node:fs/promises';
import {finished} from 'node:stream/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {command,composeArgs,directory} from './tooling.mjs';
import {loadBackupKey,encryptBackup} from './backup-format.mjs';

const key=await loadBackupKey();
const output=resolve(process.argv[2]||resolve(directory,'backups'));
await mkdir(output,{recursive:true,mode:0o700});
const name='project-interests-'+new Date().toISOString().replaceAll(/[:.]/g,'-')+'.dump.enc';
const destination=resolve(output,name),partial=destination+'.partial';
const stream=createWriteStream(partial,{flags:'wx',mode:0o600});
const {header,cipher}=encryptBackup(key);stream.write(header);cipher.pipe(stream);
stream.on('error',error=>cipher.destroy(error));
const writing=finished(stream);writing.catch(()=>{});
try{
  // Exactly one product database, no globals/other application databases.
  await command([...composeArgs,'exec','-T','db','pg_dump','--no-password','-U','project_interests_owner','-d','project_interests','--format=custom','--no-owner','--no-acl'],{output:cipher});
  await writing;
  await appendFile(partial,cipher.getAuthTag());
  const saved=await open(partial,'r+');try{await saved.sync();}finally{await saved.close();}
  const hash=createHash('sha256');let bytes=0;
  for await(const chunk of createReadStream(partial)){hash.update(chunk);bytes+=chunk.length;}
  if(bytes<16)throw new Error('Dump is unexpectedly empty');
  await rename(partial,destination);
  const manifest={format:'project-interests-backup-v1',database:'project_interests',postgresMajor:17,encryption:'aes-256-gcm',createdAt:new Date().toISOString(),bytes,sha256:hash.digest('hex'),restoreVerified:false};
  await writeFile(destination+'.json',JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});
  console.log(JSON.stringify({backup:destination,bytes,restoreVerified:false}));
}catch(error){stream.destroy();await unlink(partial).catch(()=>{});throw error;}
