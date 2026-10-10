import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createAuthenticator} from './auth.mjs';
import {transaction,identify,readiness,assertRuntimeRole} from './database.mjs';
import {idempotent,idempotencyKey,consumeRateLimit} from './idempotency.mjs';
import {fault,pagination} from './validation.mjs';
import * as store from './store.mjs';

const assets=new Map([['/','online.html'],['/auth/callback','online.html'],['/invite','online.html'],...['online.html','online-app.js','connection.js','oidc-client.js','online.css','style.css','amounts.js','logo.svg'].map(name=>['/'+name,name])]);
const mime={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml'};
const fileCache=new Map();
function json(res,status,value,headers={}){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers});res.end(JSON.stringify(value));}
async function body(req){if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw fault(415,'JSON_REQUIRED','Use application/json.');if(Number(req.headers['content-length'])>65536)throw fault(413,'BODY_TOO_LARGE','Keep requests below 64 KiB.');let length=0;const chunks=[];for await(const chunk of req){length+=chunk.length;if(length>65536)throw fault(413,'BODY_TOO_LARGE','Keep requests below 64 KiB.');chunks.push(chunk);}try{const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!value||Object.getPrototypeOf(value)!==Object.prototype)throw Error();return value;}catch{throw fault(400,'INVALID_JSON','Use a JSON object.');}}
const readRoute=(method,path)=>method==='GET'&&(path==='/api/v1/me'||path==='/api/v1/tenants'||path==='/api/v1/agreements'||path==='/api/v1/received-agreements'||/^\/api\/v1\/agreements\/[^/]+$/.test(path)||/^\/api\/v1\/tenants\/[^/]+\/(agreements|audit)$/.test(path));

// Tests may explicitly supply an authenticator or a local JOSE key set. There
// is deliberately no environment variable or request header bypass.
export function createHandler({pool,config,authenticate=createAuthenticator(config.auth),logger=console}){
 return async(req,res)=>{
  const requestId=randomUUID(),started=Date.now(),method=req.method;
  res.setHeader('X-Request-Id',requestId);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Strict-Transport-Security','max-age=31536000; includeSubDomains');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ${new URL(config.auth.issuer).origin}; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'`);
  try{
   const url=new URL(req.url,'https://service.invalid'),path=url.pathname;if(req.url.length>4096)throw fault(414,'URL_TOO_LONG','The request URL is too long.');
   if(req.headers.origin&&req.headers.origin!==config.publicOrigin)throw fault(403,'ORIGIN_DENIED','This origin is not permitted.');
   if(method==='GET'&&path==='/healthz')return json(res,200,{status:'alive'});
   if(method==='GET'&&path==='/readyz'){try{await assertRuntimeRole(pool);if(!await readiness(pool))throw Error();return json(res,200,{status:'ready',schema:'001-foundation',payments:'disabled',nativeIssuance:'disabled'});}catch{return json(res,503,{status:'not_ready'});}}
   if(method==='GET'&&path==='/api/config')return json(res,200,{mode:'online',auth:{authority:config.auth.issuer,clientId:config.auth.clientId,audience:config.auth.audience,scope:'openid profile email'},payments:{executionEnabled:false},entitlements:{issuanceEnabled:false}});
   if(method==='GET'&&assets.has(path)){const name=assets.get(path);let bytes=fileCache.get(name);if(!bytes){bytes=await readFile(new URL('../../public/'+name,import.meta.url));fileCache.set(name,bytes);}res.writeHead(200,{'Content-Type':mime[name.split('.').at(-1)],'Cache-Control':name.endsWith('.html')?'no-store':'public, max-age=60'});return res.end(bytes);}
   if(!path.startsWith('/api/v1/'))throw fault(404,'NOT_FOUND','Page not found.');
   const identity=await authenticate(req),isRead=readRoute(method,path),isInspect=method==='POST'&&path==='/api/v1/invitations/inspect';
   if(!isRead&&method!=='POST')throw fault(405,'METHOD_NOT_ALLOWED','This method is not supported.');
   const input=method==='POST'?await body(req):null,key=method==='POST'&&!isInspect?idempotencyKey(req.headers['idempotency-key']):null;
   // Rate-limit counters commit independently of business validation/rollback.
   const allowed=await transaction(pool,async client=>{const user=await identify(client,identity);return consumeRateLimit(client,user,{limit:isRead?600:config.mutationLimit,bucket:isRead?'reads':'mutations'});});
   if(!allowed)throw fault(429,'RATE_LIMITED','Too many requests. Try again after the current minute.');
   const result=await transaction(pool,async client=>{
    const user=await identify(client,identity),route=async()=>{
     if(method==='GET'&&path==='/api/v1/me')return {status:200,data:{id:user.id,email:user.email,name:identity.name||'',emailVerified:true,...{nativeStatus:'UNISSUED',paymentStatus:'NOT_EXECUTED'}}};
     if(method==='GET'&&path==='/api/v1/tenants')return {status:200,data:await store.listTenants(client,user,pagination(url))};
     if(method==='POST'&&path==='/api/v1/tenants')return {status:201,data:await store.createTenant(client,user,input,requestId)};
     if(method==='GET'&&['/api/v1/agreements','/api/v1/received-agreements'].includes(path))return {status:200,data:await store.listAgreements(client,user,pagination(url),null,{received:path.endsWith('/received-agreements')})};
     let match=path.match(/^\/api\/v1\/tenants\/([^/]+)\/agreements$/);
     if(match&&method==='GET')return {status:200,data:await store.listAgreements(client,user,pagination(url),match[1])};
     if(match&&method==='POST')return {status:201,data:await store.createAgreement(client,user,match[1],input,requestId)};
     match=path.match(/^\/api\/v1\/tenants\/([^/]+)\/audit$/);if(match&&method==='GET')return {status:200,data:await store.listAudit(client,user,match[1],pagination(url,{audit:true}))};
     match=path.match(/^\/api\/v1\/agreements\/([^/]+)$/);if(match&&method==='GET')return {status:200,data:await store.detail(client,user,match[1])};
     match=path.match(/^\/api\/v1\/agreements\/([^/]+)\/versions$/);if(match&&method==='POST')return {status:201,data:await store.reviseAgreement(client,user,match[1],input,requestId)};
     match=path.match(/^\/api\/v1\/agreements\/([^/]+)\/invitations$/);if(match&&method==='POST')return {status:201,data:await store.invite(client,user,match[1],input,requestId,config.publicOrigin)};
     if(isInspect)return {status:200,data:await store.inspectInvitation(client,user,input)};
     if(method==='POST'&&path==='/api/v1/invitations/accept')return {status:201,data:await store.acceptInvitation(client,user,input,requestId,identity)};
     throw fault(404,'NOT_FOUND','Endpoint not found.');
    };
    return key?idempotent(client,user,key,{method,path,input},config.idempotencyKey,route):route();
   });
   return json(res,result.status,{data:result.data},result.replayed?{'Idempotency-Replayed':'true'}:{});
  }catch(error){
   const status=Number.isInteger(error.status)&&error.status>=400&&error.status<600?error.status:500;
   const code=status===500?'INTERNAL_ERROR':error.code||'REQUEST_FAILED',message=status===500?'The request could not be completed.':error.message;
   if(status===500)logger.error?.({event:'request_failed',requestId,code:error.code||error.name});
   if(!res.headersSent)json(res,status,{error:{code,message},requestId},status===429?{'Retry-After':'60'}:{});else res.destroy();
  }finally{logger.info?.({event:'request',requestId,method,status:res.statusCode,durationMs:Date.now()-started});}
 };
}
