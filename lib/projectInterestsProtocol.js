export const PROJECT_INTERESTS_PROTOCOL = 'hebron-project-interests-native/1';
export function validateProtocolTerms(terms) {
  if(!terms||typeof terms!=='object'||Array.isArray(terms)||terms.schemaVersion!==1||terms.duration!=='LASTING_AFTER_AGREED_WORK')throw new Error('The original terms must use the complete normalized agreement schema.');
  for(const [key,max] of Object.entries({finiteWork:5000,acceptanceCriteria:5000,cashPaymentTerms:3000,paymentBase:5000,responsibleDebtor:1000,undertaking:5000,exclusions:3000,refundTerms:3000,costsAndPayers:4000,disputeAndRecovery:4000,platformFeeTerms:3000}))if(typeof terms[key]!=='string'||!terms[key].trim()||terms[key].trim()!==terms[key]||terms[key].length>max)throw new Error('Missing or non-normalized original term: '+key);
  if(!Number.isSafeInteger(terms.fractionBps)||terms.fractionBps<1||terms.fractionBps>2000)throw new Error('Invalid original fraction.');
  if(typeof terms.cashAmountMinor!=='string'||!/^(0|[1-9]\d{0,14})$/.test(terms.cashAmountMinor)||!/^[A-Z]{3}$/.test(terms.currency||''))throw new Error('Invalid original cash denomination.');
  const deadline=new Date(terms.workDeadline);
  if(!Number.isFinite(+deadline)||deadline.toISOString()!==terms.workDeadline||+deadline%1000!==0)throw new Error('The original work deadline must be an exact ISO time in whole seconds.');
  if(typeof terms.serviceUrl!=='string'||terms.serviceUrl.length>1000)throw new Error('Invalid original independent service URL.');
  if(terms.serviceUrl){let url;try{url=new URL(terms.serviceUrl);}catch{}if(!url||url.protocol!=='https:'||url.username||url.password)throw new Error('Invalid original independent service URL.');}
  if(terms.settlementStatus!=='UNVERIFIED'||!Array.isArray(terms.limits)||terms.limits.length<1||terms.limits.length>20||terms.limits.some(x=>typeof x!=='string'||!x.trim()||x.length>1000))throw new Error('Explicit original settlement limits are required.');
  return terms;
}
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  throw new Error('Protocol records must contain only plain JSON with safe integers.');
}
