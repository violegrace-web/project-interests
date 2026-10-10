import http from 'k6/http';
import {check,sleep} from 'k6';
import {Rate} from 'k6/metrics';
import exec from 'k6/execution';

const base=(__ENV.BASE_URL||'').replace(/\/$/,'');
if(!/^https:\/\/[^/]+$/.test(base)&&!(__ENV.ALLOW_LOCAL_HTTP==='1'&&/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)))throw new Error('Set HTTPS BASE_URL; localhost HTTP requires ALLOW_LOCAL_HTTP=1');
const tokens=__ENV.AUTH_TOKENS_FILE?JSON.parse(open(__ENV.AUTH_TOKENS_FILE)):[__ENV.AUTH_TOKEN];
if(!Array.isArray(tokens)||!tokens.length||tokens.some(token=>typeof token!=='string'||!token.length))throw new Error('Pass externally issued AUTH_TOKEN or a private AUTH_TOKENS_FILE JSON array');
const writes=__ENV.WRITE_ACK==='staging-drafts-only';
if(writes&&!__ENV.TENANT_ID)throw new Error('Staging draft scenario requires TENANT_ID and a token with access');
const failures=new Rate('application_failure');
export const options={
  scenarios:{
    authenticated_reads:{executor:'ramping-arrival-rate',exec:'readAgreements',startRate:1,timeUnit:'1s',preAllocatedVUs:Number(__ENV.PREALLOCATED_VUS||20),maxVUs:Number(__ENV.MAX_VUS||200),stages:[{target:Number(__ENV.WARM_RATE||5),duration:'30s'},{target:Number(__ENV.TARGET_RATE||20),duration:__ENV.HOLD_DURATION||'2m'},{target:0,duration:'20s'}]},
    ...(writes?{staging_drafts:{executor:'constant-arrival-rate',exec:'createDraft',rate:Number(__ENV.WRITE_RATE||1),timeUnit:'1s',duration:__ENV.HOLD_DURATION||'2m',preAllocatedVUs:5,maxVUs:20}}:{}),
  },
  thresholds:{http_req_failed:['rate<0.01'],application_failure:['rate<0.01'],http_req_duration:['p(95)<1000'],dropped_iterations:['count==0']},
  discardResponseBodies:false,
  systemTags:['status','method','name','scenario','expected_response'],
};
function headers(){return {Authorization:'Bearer '+tokens[(Math.max(1,exec.vu.idInTest)-1)%tokens.length],Accept:'application/json'};}
export function setup(){
  const response=http.get(base+'/api/v1/agreements?limit=25',{headers:headers(),tags:{name:'agreement_list_setup'}});
  if(response.status!==200)throw new Error('Authenticated staging preflight failed; verify token, audience and membership (HTTP '+response.status+')');
  return {startedAt:new Date().toISOString(),tokenCount:tokens.length};
}
export function readAgreements(){
  const response=http.get(base+'/api/v1/agreements?limit=25',{headers:headers(),tags:{name:'agreement_list'}});
  const good=check(response,{'authorized list returns 200':r=>r.status===200,'response is JSON':r=>(r.headers['Content-Type']||'').includes('application/json')});failures.add(!good);
  sleep(0.1);
}
export function createDraft(){
  const key='ops-load-'+exec.scenario.iterationInTest+'-'+exec.vu.idInTest+'-'+Date.now();
  const body={title:'Staging load fixture '+key,counterpartyEmail:__ENV.FIXTURE_COUNTERPARTY_EMAIL||'load-fixture@example.invalid',terms:{finiteWork:'Synthetic staging task; no real work or funds',acceptanceCriteria:'Staging test only',workDeadline:'2030-01-01T00:00:00.000Z',cashAmountMinor:'100',currency:'USD',cashPaymentTerms:'Never collect; staging fixture',fractionBps:100,paymentBase:'Synthetic staging revenue only',responsibleDebtor:'Staging fixture',undertaking:'Staging only',exclusions:'All real work and revenue excluded',refundTerms:'No real payment',costsAndPayers:'None',platformFeeTerms:'None',disputeAndRecovery:'Staging cleanup'}};
  const response=http.post(base+'/api/v1/tenants/'+encodeURIComponent(__ENV.TENANT_ID)+'/agreements',JSON.stringify(body),{headers:{...headers(),'Content-Type':'application/json','Idempotency-Key':key},tags:{name:'staging_draft_create'}});
  failures.add(!check(response,{'staging draft created':r=>r.status===201||r.status===200}));
}
export function handleSummary(data){
  return {stdout:JSON.stringify({type:'measured-load-result',time:new Date().toISOString(),scenarios:Object.keys(options.scenarios),metrics:data.metrics,limits:'A staging run at the configured arrival rate/token pool; not proof of five million concurrent or registered users.'},null,2)+'\n'};
}
