import {mkdir,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {resolve} from 'node:path';
import {directory} from './tooling.mjs';

const destination=resolve(directory,'secrets');
await mkdir(destination,{recursive:true,mode:0o700});
for(const name of ['db-bootstrap-password','db-owner-password','db-app-password','idempotency-key','backup-key']){
  // Files must be readable by the nonroot container UID; host directory is private.
  // On Windows apply host-user-only ACLs to this directory before production use.
  await writeFile(resolve(destination,name),randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o444});
}
console.log('Created five unique secrets in operations/secrets. Contents were not printed. Existing files are never overwritten.');
