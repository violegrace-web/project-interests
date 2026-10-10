import {readFileSync} from 'node:fs';
const required=(env,key)=>{const value=env[key]?.trim();if(!value)throw new Error(`${key} is required.`);return value;};
const integer=(env,key,fallback,min,max)=>{const value=Number(env[key]??fallback);if(!Number.isSafeInteger(value)||value<min||value>max)throw new Error(`Invalid ${key}.`);return value;};
export function readDatabaseConfig(env=process.env){
 const url=new URL(required(env,'DATABASE_URL'));
 if(!['postgres:','postgresql:'].includes(url.protocol)||!/^project_interests(?:_[a-z0-9_]+)?$/.test(decodeURIComponent(url.pathname.slice(1))))throw new Error('Use a dedicated project_interests database; existing application databases are prohibited.');
 const tls=env.PG_TLS_MODE||(env.NODE_ENV==='production'?'verify-full':'disable');
 if(!['verify-full','internal-network','disable'].includes(tls)||(env.NODE_ENV==='production'&&tls==='disable'))throw new Error('Select verified database TLS or an explicitly isolated internal network.');
 for(const key of ['sslmode','sslcert','sslkey','sslrootcert'])url.searchParams.delete(key);
 return {connectionString:url.toString(),max:integer(env,'PG_POOL_MAX',20,1,100),connectionTimeoutMillis:5000,idleTimeoutMillis:integer(env,'PG_IDLE_TIMEOUT_MS',30000,1000,300000),statement_timeout:integer(env,'PG_STATEMENT_TIMEOUT_MS',5000,100,60000),query_timeout:10000,ssl:tls==='verify-full'?{rejectUnauthorized:true,...(env.PG_CA_FILE?{ca:readFileSync(env.PG_CA_FILE,'utf8')}:{})}:false};
}
function https(value,name){const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.hash)throw new Error(`${name} must be HTTPS without credentials or fragments.`);return value;}
export function readConfig(env=process.env){
 const issuer=https(required(env,'OIDC_ISSUER'),'OIDC_ISSUER'),jwksUri=https(required(env,'OIDC_JWKS_URI'),'OIDC_JWKS_URI');
 const originUrl=new URL(https(required(env,'PUBLIC_ORIGIN'),'PUBLIC_ORIGIN'));if(originUrl.pathname!=='/'||originUrl.search)throw new Error('PUBLIC_ORIGIN must be an origin only.');
 const encryption=required(env,'IDEMPOTENCY_ENCRYPTION_KEY');if(!/^[a-f\d]{64}$/i.test(encryption))throw new Error('IDEMPOTENCY_ENCRYPTION_KEY must contain 32 random bytes in hex.');
 const audience=required(env,'OIDC_AUDIENCE'),clientId=required(env,'OIDC_CLIENT_ID');if(audience===clientId)throw new Error('OIDC_AUDIENCE must identify the API separately from the browser client; ID tokens are not API access tokens.');
 return {database:readDatabaseConfig(env),port:integer(env,'PORT',8800,1024,65535),host:env.HOST||'0.0.0.0',publicOrigin:originUrl.origin,auth:{issuer,jwksUri,audience,clientId,emailClaim:env.OIDC_EMAIL_CLAIM||'email',emailVerifiedClaim:env.OIDC_EMAIL_VERIFIED_CLAIM||'email_verified'},idempotencyKey:Buffer.from(encryption,'hex'),requestTimeout:integer(env,'HTTP_REQUEST_TIMEOUT_MS',20000,1000,120000),mutationLimit:integer(env,'MUTATION_REQUESTS_PER_MINUTE',120,1,10000)};
}
