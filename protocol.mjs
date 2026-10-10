import { createHash, createPublicKey, verify } from 'node:crypto';
import { canonicalJson, PROJECT_INTERESTS_PROTOCOL, validateProtocolTerms } from './lib/projectInterestsProtocol.js';
export const ADDRESS = /^0x[0-9a-f]{40}$/i;
export const WORD = /^0x[0-9a-f]{64}$/i;
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const ARBITRUM_ONE = '0xa4b1';
export const STANDALONE_PROTOCOL = 'project-interests-native/2';
export const RELEASE_GATE = Object.freeze({ ready: false, broadcastEnabled: false, status: 'PREVIEW_ONLY', blockers: ['No independently audited public deployment is registered.', 'Actual operator, jurisdiction and executed agreement are unconfirmed.', 'The complete live funding, refund, collection, conversion and recovery journey has not been verified.'] });
const assert = (v, message) => { if (!v) throw new Error(message); };
export function verifyEnvelope(envelope, publicKey, { now = Date.now() } = {}) {
  assert(envelope && typeof envelope.payload === 'string' && typeof envelope.signature === 'string', 'A signed deployment manifest is required.');
  assert(envelope.payload.length <= 240000 && envelope.signature.length <= 200, 'Manifest exceeds the supported size.');
  const raw = Buffer.from(envelope.payload, 'base64');
  assert(raw.toString('base64') === envelope.payload, 'Invalid manifest encoding.');
  const key = createPublicKey(publicKey);
  assert(key.asymmetricKeyType === 'ed25519', 'Use a pinned Ed25519 publisher key.');
  const sig = Buffer.from(envelope.signature, 'base64');
  assert(sig.length === 64 && sig.toString('base64') === envelope.signature && verify(null, raw, key, sig), 'Publisher signature does not match the pinned key.');
  const value = JSON.parse(raw);
  assert(Buffer.from(canonicalJson(value)).equals(raw), 'The signed manifest must use the canonical protocol format.');
  assert([PROJECT_INTERESTS_PROTOCOL,STANDALONE_PROTOCOL].includes(value.protocol) && value.chainId === ARBITRUM_ONE, 'Unsupported protocol or network.');
  if(value.protocol===PROJECT_INTERESTS_PROTOCOL){
    assert(typeof value.hebronProjectId === 'string' && /^[0-9a-f-]{36}$/i.test(value.hebronProjectId), 'A specific Hebron project must be named.');
  }else{
    const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    assert(uuid.test(value.agreementId||'')&&uuid.test(value.agreementVersionId||''),'Name the independent agreement and its exact immutable version.');
    if(value.hebronProjectId!==undefined)assert(uuid.test(value.hebronProjectId),'Invalid optional Hebron project binding.');
  }
  if(value.nativeEconomics!==undefined)validateNativeEconomics(value.nativeEconomics);
  assert(Number.isSafeInteger(value.issuedAt) && Number.isSafeInteger(value.expiresAt) && value.issuedAt <= now && value.expiresAt > now && value.expiresAt - value.issuedAt <= 30*86400000, 'The publisher manifest is expired, future-dated or has an excessive validity period.');
  for (const name of ['root', 'factory', 'implementation']) {
    assert(ADDRESS.test(value[name]?.address || '') && !/^0x0{40}$/i.test(value[name].address), `Invalid ${name} address.`);
    assert(/^[0-9a-f]{64}$/.test(value[name].runtimeSha256 || ''), `Missing ${name} runtime fingerprint.`);
  }
  assert(WORD.test(value.policy || ''), 'The original project policy is required.');
  assert(Array.isArray(value.instances) && value.instances.length <= 100 && value.instances.every(x => ADDRESS.test(x)) && new Set(value.instances.map(x=>x.toLowerCase())).size === value.instances.length, 'Invalid connected instance directory.');
  assert(Number.isSafeInteger(value.grantId) && value.grantId >= 0 && value.grantId < 32, 'Invalid grant identifier.');
  assert(value.terms && typeof value.terms === 'object' && !Array.isArray(value.terms), 'Original finite-work terms are required.');
  validateProtocolTerms(value.terms);
  assert(value.termsHash === sha256(canonicalJson(value.terms)), 'The offer terms do not match their fingerprint.');
  assert(ADDRESS.test(value.worker || '') && Number.isSafeInteger(value.units) && value.units > 0 && value.units <= 2000, 'The worker and fraction must be explicit.');
  assert(value.units===value.terms.fractionBps,'The displayed lasting fraction differs from the original native fraction.');
  assert(/^\d{1,39}$/.test(value.acceptedCashWei || '') && /^\d{1,39}$/.test(value.fallbackWei || '') && BigInt(value.acceptedCashWei) <= BigInt(value.fallbackWei), 'Invalid funded work-cash terms.');
  assert(Number.isSafeInteger(value.workDeadline) && value.workDeadline > 0, 'Invalid work deadline.');
  assert(value.workDeadline===new Date(value.terms.workDeadline).getTime()/1000,'The displayed finite-work deadline differs from the original native deadline.');
  assert(value.nativeCashDenomination==='ETH_WEI'&&typeof value.cashConversionTerms==='string'&&Boolean(value.cashConversionTerms.trim())&&value.cashConversionTerms.length<=3000,'Native cash denomination and any ordinary-cash conversion obligation must be explicit.');
  return value;
}
export function matchesRuntime(actual, profile) {
  if (typeof actual !== 'string' || !/^0x(?:[a-f0-9]{2})+$/i.test(actual) || actual.length !== profile.runtime.length + 2) return false;
  const actualBytes=Buffer.from(actual.slice(2),'hex'), expected=Buffer.from(profile.runtime,'hex');
  for (const references of Object.values(profile.immutableReferences || {})) for (const {start,length} of references) { actualBytes.fill(0,start,start+length); expected.fill(0,start,start+length); }
  return actualBytes.equals(expected);
}
function validateNativeEconomics(value){
 assert(value&&ADDRESS.test(value.platformController||'')&&!/^0x0{40}$/i.test(value.platformController),'The original platform recipient must be explicit.');
 assert(Number.isSafeInteger(value.platformRateBps)&&value.platformRateBps>0&&value.platformRateBps<=2500,'Invalid original platform rate.');
 assert(Number.isSafeInteger(value.platformUntil)&&value.platformUntil>0,'Invalid original platform fee cutoff.');
 assert(typeof value.minimumCompleteNativeFeeWei==='string'&&/^[1-9]\d{0,77}$/.test(value.minimumCompleteNativeFeeWei)&&BigInt(value.minimumCompleteNativeFeeWei)<(1n<<256n)&&BigInt(value.minimumCompleteNativeFeeWei)>=10000n&&BigInt(value.minimumCompleteNativeFeeWei)%10000n===0n,'Invalid original minimum complete native price.');
 return value;
}
export const uintWord = value => { const n=BigInt(value);assert(n>=0n&&n<(1n<<256n),'Invalid native integer.');return n.toString(16).padStart(64,'0'); };
export const addressWord = value => { assert(ADDRESS.test(value),'Invalid wallet address.');return value.slice(2).toLowerCase().padStart(64,'0'); };
export const bytesWord = value => { assert(WORD.test(value),'Invalid exact quote or offer digest.');return value.slice(2).toLowerCase(); };
export function readWords(value, count) { assert(typeof value==='string'&&new RegExp(`^0x[0-9a-f]{${count*64}}$`,'i').test(value),'Unexpected native response size.');return Array.from({length:count},(_,i)=>value.slice(2+i*64,2+(i+1)*64)); }
const asAddress = word => '0x'+word.slice(24).toLowerCase();
export async function verifyDeployment(manifest, rpc, profile) {
  const economics=validateNativeEconomics(manifest.nativeEconomics);
  assert(await rpc('eth_chainId',[])===manifest.chainId,'Provider network does not match the signed offer.');
  const block=await rpc('eth_getBlockByNumber',['finalized',false]);
  assert(block&&WORD.test(block.hash||'')&&/^0x[0-9a-f]+$/i.test(block.number||''),'Finalized network state is unavailable.');
  const at=block.number;
  const call=async(address,data)=>rpc('eth_call',[{to:address,data},at]);
  for(const [name,contract] of [['root','OriginalServiceProject'],['factory','FixedProjectFactory'],['implementation','LocalProjectInstance']]) {
    const code=await rpc('eth_getCode',[manifest[name].address,at]);
    assert(matchesRuntime(code,profile.contracts[contract]),`${name} runtime is not the preserved native implementation.`);
    assert(sha256(Buffer.from(code.slice(2),'hex'))===manifest[name].runtimeSha256,`${name} runtime does not match the signed deployment.`);
  }
  const root=manifest.root.address,factory=manifest.factory.address,implementation=manifest.implementation.address;
  assert(asAddress(readWords(await call(root,'0x3bcc75f6'),1)[0])===economics.platformController.toLowerCase(),'The actual platform recipient differs from the signed economic terms.');
  assert(BigInt('0x'+readWords(await call(root,'0x36e0cac6'),1)[0])===BigInt(economics.platformRateBps),'The actual platform rate differs from the signed economic terms.');
  assert(BigInt('0x'+readWords(await call(root,'0x30d61996'),1)[0])===BigInt(economics.platformUntil),'The actual platform fee cutoff differs from the signed economic terms.');
  assert(BigInt('0x'+readWords(await call(root,'0xd32f3def'),1)[0])===BigInt(economics.minimumCompleteNativeFeeWei),'The actual complete-price minimum differs from the signed economic terms.');
  assert(asAddress(readWords(await call(implementation,'0xbec8e56c'),1)[0])===economics.platformController.toLowerCase()&&BigInt('0x'+readWords(await call(implementation,'0xa696e3b2'),1)[0])===BigInt(economics.platformRateBps)&&BigInt('0x'+readWords(await call(implementation,'0xd247e075'),1)[0])===BigInt(economics.platformUntil),'The service implementation has different fixed platform terms.');
  assert(asAddress(readWords(await call(root,'0xc45a0155'),1)[0])===factory.toLowerCase(),'Original factory was replaced.');
  assert(asAddress(readWords(await call(root,'0x5c60da1b'),1)[0])===implementation.toLowerCase(),'Original implementation was replaced.');
  assert((await call(root,'0x0505c8c9')).toLowerCase()===manifest.policy.toLowerCase(),'Original project policy mismatch.');
  assert(asAddress(readWords(await call(factory,'0xf60ca60d'),1)[0])===root.toLowerCase(),'Factory belongs to a different original root.');
  assert(asAddress(readWords(await call(factory,'0x5c60da1b'),1)[0])===implementation.toLowerCase(),'Factory implementation mismatch.');
  assert(asAddress(readWords(await call(implementation,'0x1714d7f3'),1)[0])===root.toLowerCase(),'Service implementation belongs to another project.');
  const grant=readWords(await call(root,'0xb8cc6c93'+uintWord(manifest.grantId)),11);
  assert(asAddress(grant[0])===manifest.worker.toLowerCase()&&BigInt('0x'+grant[1])===BigInt(manifest.units)&&BigInt('0x'+grant[2])===BigInt(manifest.workDeadline),'On-network work, worker or fraction differs from the offer.');
  assert(BigInt('0x'+grant[3])===BigInt(manifest.fallbackWei)&&BigInt('0x'+grant[4])===BigInt(manifest.acceptedCashWei)&&grant[5]===manifest.termsHash,'Funded compensation or original terms digest differs from the offer.');
  const balance=BigInt(await rpc('eth_getBalance',[root,at])),liabilities=BigInt('0x'+readWords(await call(root,'0xb4add307'),1)[0]);
  assert(balance>=liabilities,'Original root liabilities are not fully funded.');
  for(const instance of manifest.instances) {
    const code=await rpc('eth_getCode',[instance,at]);
    assert(code.toLowerCase()==='0x363d3d373d3d3d363d73'+implementation.slice(2).toLowerCase()+'5af43d82803e903d91602b57fd5bf3','Service instance is not an exact original implementation clone.');
    assert(BigInt('0x'+readWords(await call(factory,'0x6b44e6be'+addressWord(instance)),1)[0])===1n,'Service instance was not registered by the original factory.');
    assert(asAddress(readWords(await call(instance,'0x1714d7f3'),1)[0])===root.toLowerCase(),'Service instance root mismatch.');
  }
  const unchanged=await rpc('eth_getBlockByNumber',[at,false]);
  assert(unchanged?.hash===block.hash&&await rpc('eth_chainId',[])===manifest.chainId,'Network state changed during verification; start again.');
  return {verified:true,blockNumber:at,blockHash:block.hash,nativeEconomics:economics,sourceSha256:profile.sourceSha256,grantState:Number(BigInt('0x'+grant[6])),bondWei:BigInt('0x'+grant[7]).toString(),vestingOffer:'0x'+grant[10],scope:'Exact code identity, original root, signed economic settings, terms digest and observed funding at the stated finalized block. Free-text wording is not a substitute for the displayed native settings. This is not an audit, future-income proof, complete discovery or legal clearance.'};
}
export async function transactionPreview(manifest, action, account, input, rpc) {
  assert(ADDRESS.test(account),'Connect an independent wallet first.');
  const root=manifest.root.address;
  const instance=input.instance;
  const instanceAction=['fundBudget','acceptJob','refundJob','settleJob','collectGrant','collectCustomer'].includes(action);
  if(instanceAction)assert(manifest.instances.some(x=>x.toLowerCase()===String(instance).toLowerCase()),'Choose an instance named in the authenticated manifest.');
  let to=instanceAction?instance:root,data,value='0x0',meaning;
  const read=async selector=>rpc('eth_call',[{to,data:selector},'latest']);
  if(action==='agreeWork'){assert(account.toLowerCase()===manifest.worker.toLowerCase(),'Only the named worker may agree to this work.');data='0x2845d1e0'+uintWord(manifest.grantId);meaning='Agree to the original finite work; this does not vest the fraction yet.';}
  else if(action==='acceptVesting'){assert(account.toLowerCase()===manifest.worker.toLowerCase(),'Only the named worker may accept vesting.');const grant=readWords(await read('0xb8cc6c93'+uintWord(manifest.grantId)),11);assert(/^0x[0-9a-f]{64}$/i.test(input.exactOffer||'')&&input.exactOffer.toLowerCase()==='0x'+grant[10],'The vesting offer changed; review it again.');data='0x76c58c51'+uintWord(manifest.grantId)+bytesWord(input.exactOffer);meaning='Accept this exact vesting offer and its funded native cash compensation.';}
  else if(action==='collectWorkCash'){data='0x7b7bd7f9'+addressWord(manifest.worker);meaning='Collect the worker’s funded native cash credit to the original worker address.';}
  else if(action==='claimFallback'){data='0x8f2b48fe'+uintWord(manifest.grantId);meaning='Request the original funded work fallback under the contract deadline rules.';}
  else if(action==='fundBudget'){assert(typeof input.amountWei==='string'&&/^[1-9]\d{0,38}$/.test(input.amountWei),'Enter an explicit positive native amount in wei.');value='0x'+BigInt(input.amountWei).toString(16);data='0x412c79cc';meaning='Fund your independent service account budget. This is a deposit, not an accepted purchase.';}
  else if(action==='acceptJob'){const preview=readWords(await read('0x2a210b4c'+bytesWord(input.quoteId)),6);data='0x0a93ea05'+bytesWord(input.quoteId)+preview[0]+preview[1];meaning='Accept the exact current allocation for this quoted purchase, paid from your funded budget.';}
  else if(action==='refundJob'){assert(WORD.test(input.jobId||''),'Enter the accepted job identifier, not the quote identifier.');data='0x33358bd3'+bytesWord(input.jobId);meaning='Request the eligible native service refund for this accepted job; this does not reverse a separate fiat funding purchase.';}
  else if(action==='settleJob'){assert(WORD.test(input.jobId||''),'Enter the accepted job identifier, not the quote identifier.');data='0xeafa57e9'+bytesWord(input.jobId);meaning='Mature this retained job after its refund window and allocate its funded credits.';}
  else if(action==='collectGrant'){assert(Number.isSafeInteger(input.epoch)&&input.epoch>=0,'Choose the captured ownership epoch (0 for the original owner).');data='0xb0618127'+uintWord(manifest.grantId)+uintWord(input.epoch);meaning='Collect this historical funded grant credit to its captured payout route.';}
  else if(action==='collectCustomer'){data='0x64568ac1';meaning='Collect your available customer refund or returned-budget credit.';}
  else throw new Error('Unsupported transaction action.');
  const transaction={chainId:manifest.chainId,from:account,to,data,value};
  const {chainId,...rpcTransaction}=transaction;
  const simulation=await rpc('eth_call',[rpcTransaction,'latest']);
  const gas=await rpc('eth_estimateGas',[rpcTransaction]);
  assert(/^0x[0-9a-f]+$/i.test(gas),'The network could not estimate this transaction.');
  return {action,meaning,transaction,simulation,gas,manifestTermsHash:manifest.termsHash,originalRoot:root,previewedAt:Date.now(),releaseGate:RELEASE_GATE};
}
