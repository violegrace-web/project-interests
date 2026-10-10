import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

// Secret contents never appear in the Compose model, image or command arguments.
if (!process.env.DATABASE_URL) {
  const path=process.env.DATABASE_PASSWORD_FILE;
  if(!path)throw new Error('DATABASE_PASSWORD_FILE is required');
  const password=(await readFile(path,'utf8')).trim();
  if(password.length<24)throw new Error('Database password must contain at least 24 characters');
  const url=new URL('postgresql://db:5432/project_interests');
  url.username=process.env.DATABASE_USER||'project_interests_app';
  url.password=password;
  process.env.DATABASE_URL=url.href;
}
const mode=process.argv[2]||'serve';
if(mode==='serve'&&!process.env.IDEMPOTENCY_ENCRYPTION_KEY){
  if(!process.env.IDEMPOTENCY_ENCRYPTION_KEY_FILE)throw new Error('IDEMPOTENCY_ENCRYPTION_KEY_FILE is required');
  const key=(await readFile(process.env.IDEMPOTENCY_ENCRYPTION_KEY_FILE,'utf8')).trim();
  if(!/^[a-f0-9]{64}$/i.test(key))throw new Error('Idempotency encryption key must be 32 bytes encoded as hex');
  process.env.IDEMPOTENCY_ENCRYPTION_KEY=key;
}
if(!['serve','migrate'].includes(mode))throw new Error('Expected serve or migrate');
const target=new URL('../service/src/'+(mode==='serve'?'server':'migrate')+'.mjs',import.meta.url);
// Preserve the target's normal direct-execution guard without spawning a shell.
process.argv[1]=fileURLToPath(target);
await import(target);
