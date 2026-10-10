import {createRemoteJWKSet,jwtVerify} from 'jose';
import {fault,email} from './validation.mjs';
export function createAuthenticator(config,{keySet}={}){
 if(!config.audience||config.audience===config.clientId)throw new Error('Configure a separate API audience; ID tokens are not accepted.');
 const jwks=keySet||createRemoteJWKSet(new URL(config.jwksUri),{timeoutDuration:5000,cooldownDuration:30000,cacheMaxAge:600000});
 return async req=>{
  const header=req.headers.authorization;if(typeof header!=='string'||!/^Bearer [A-Za-z0-9_.-]+$/.test(header)||header.length>16384)throw fault(401,'AUTH_REQUIRED','Sign in to continue.');
  let payload;try{({payload}=await jwtVerify(header.slice(7),jwks,{issuer:config.issuer,audience:config.audience,algorithms:['RS256'],requiredClaims:['sub','exp','iat'],clockTolerance:5,maxTokenAge:'1h'}));}catch{throw fault(401,'AUTH_INVALID','The access token could not be verified. Sign in again.');}
  if(payload.token_use==='id')throw fault(401,'AUTH_INVALID','Use an API access token.');
  if(typeof payload.sub!=='string'||!payload.sub||payload.sub.length>512||payload[config.emailVerifiedClaim||'email_verified']!==true)throw fault(403,'VERIFIED_EMAIL_REQUIRED','A verified email address is required.');
  let verifiedEmail;try{verifiedEmail=email(payload[config.emailClaim||'email']);}catch{throw fault(403,'VERIFIED_EMAIL_REQUIRED','The access token must include a verified email address.');}
  return {issuer:payload.iss,subject:payload.sub,email:verifiedEmail,name:typeof payload.name==='string'?payload.name.slice(0,160):''};
 };
}
