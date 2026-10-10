import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {fault,hash,canonical} from './validation.mjs';

export function idempotencyKey(value){if(typeof value!=='string'||!(/^[A-Za-z0-9_.:-]{16,128}$/).test(value))throw fault(400,'IDEMPOTENCY_KEY_REQUIRED','Send a unique Idempotency-Key with 16 to 128 letters, digits or . _ : - characters.');return value;}
export async function idempotent(client,user,key,request,encryptionKey,operation){
 const fingerprint=hash(request),aad=Buffer.from(canonical({userId:user.id,key,requestHash:fingerprint}));
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,9367))',[user.id+':'+key]);
 const {rows:[prior]}=await client.query('SELECT * FROM interests.idempotency WHERE user_id=$1 AND key=$2',[user.id,key]);
 if(prior){if(prior.request_hash!==fingerprint)throw fault(409,'IDEMPOTENCY_CONFLICT','This Idempotency-Key was already used for a different request.');if(new Date(prior.expires_at)<=new Date())throw fault(409,'IDEMPOTENCY_EXPIRED','This key has expired. Review current state and use a new key.');const decipher=createDecipheriv('aes-256-gcm',encryptionKey,prior.nonce);decipher.setAAD(aad);decipher.setAuthTag(prior.auth_tag);return {status:prior.status,data:JSON.parse(Buffer.concat([decipher.update(prior.response_ciphertext),decipher.final()])),replayed:true};}
 const result=await operation(),nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey,nonce);cipher.setAAD(aad);
 const ciphertext=Buffer.concat([cipher.update(JSON.stringify(result.data)),cipher.final()]);
 await client.query('INSERT INTO interests.idempotency(user_id,key,request_hash,status,response_ciphertext,nonce,auth_tag) VALUES($1,$2,$3,$4,$5,$6,$7)',[user.id,key,fingerprint,result.status,ciphertext,nonce,cipher.getAuthTag()]);
 return {...result,replayed:false};
}

export async function consumeRateLimit(client,user,{limit=120,bucket='mutations'}={}){
 // Remove only this caller's older bucket rows in the same statement. Counters
 // do not accumulate a permanent row for every minute of every active account.
 const {rows:[row]}=await client.query(`WITH moment AS (SELECT date_trunc('minute',clock_timestamp()) AS start), expired AS (
   DELETE FROM interests.rate_limits WHERE user_id=$1 AND bucket=$2 AND window_start<(SELECT start FROM moment) RETURNING user_id
 ) INSERT INTO interests.rate_limits(user_id,bucket,window_start,requests) VALUES($1,$2,(SELECT start FROM moment),1)
 ON CONFLICT(user_id,bucket,window_start) DO UPDATE SET requests=LEAST(interests.rate_limits.requests+1,$3::integer+1) RETURNING requests`,[user.id,bucket,limit]);
 return row.requests<=limit;
}
