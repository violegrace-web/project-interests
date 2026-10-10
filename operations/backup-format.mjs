import {readFile,open,mkdtemp,copyFile,chmod,unlink,rmdir} from 'node:fs/promises';
import {createReadStream,constants} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';

const magic=Buffer.from('PIBACKUP1');
export async function privateBackupSnapshot(source){
  const directory=await mkdtemp(join(tmpdir(),'pi-restore-')),path=join(directory,'authenticated-input.enc');
  const cleanup=async()=>{await unlink(path).catch(error=>{if(error.code!=='ENOENT')throw error;});await rmdir(directory);};
  try{await copyFile(source,path,constants.COPYFILE_EXCL);await chmod(path,0o600);return {directory,path,cleanup};}
  catch(error){await cleanup().catch(()=>{});throw error;}
}
export async function loadBackupKey(){
  if(!process.env.PI_BACKUP_KEY_FILE)throw new Error('PI_BACKUP_KEY_FILE must name an independently protected backup key file');
  const value=(await readFile(process.env.PI_BACKUP_KEY_FILE,'utf8')).trim();
  if(!/^[a-f0-9]{64}$/i.test(value))throw new Error('Backup encryption key must be 32 bytes encoded as hex');
  return Buffer.from(value,'hex');
}
export function encryptBackup(key){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(magic);
  return {header:Buffer.concat([magic,iv]),cipher};
}
export async function decryptBackup(path,key,bytes){
  if(bytes<magic.length+12+16+1)throw new Error('Encrypted dump is too short');
  const file=await open(path,'r');
  let header,tag;
  try{
    header=Buffer.alloc(magic.length+12);tag=Buffer.alloc(16);
    await file.read(header,0,header.length,0);await file.read(tag,0,tag.length,bytes-16);
  }finally{await file.close();}
  if(!header.subarray(0,magic.length).equals(magic))throw new Error('Encrypted dump magic header mismatch');
  const decipher=createDecipheriv('aes-256-gcm',key,header.subarray(magic.length));
  decipher.setAAD(magic);decipher.setAuthTag(tag);
  const source=createReadStream(path,{start:header.length,end:bytes-17});
  source.on('error',error=>decipher.destroy(error));source.pipe(decipher);
  return decipher;
}
export async function authenticateBackup(path,key,bytes){
  // Verify the GCM tag before PostgreSQL interprets any decrypted SQL/archive.
  // A second streaming pass supplies data only after this pass authenticates it.
  let plaintextBytes=0;
  for await(const chunk of await decryptBackup(path,key,bytes))plaintextBytes+=chunk.length;
  if(!plaintextBytes)throw new Error('Authenticated backup contains no dump data');
  return plaintextBytes;
}
