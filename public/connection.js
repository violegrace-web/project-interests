import {UserManager, WebStorageStateStore} from './oidc-client.js';

let manager, sessionEpoch=0;
export async function connect() {
  const response = await fetch('/api/config', {cache:'no-store', signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error('The online service is unavailable. Please try again shortly.');
  const config = await response.json();
  if (config.mode !== 'online' || !config.auth?.authority || !config.auth.clientId) throw new Error('Online sign-in has not been configured.');
  const issuer = new URL(config.auth.authority);
  if (issuer.protocol !== 'https:') throw new Error('Secure sign-in configuration is required.');
  manager = new UserManager({
    authority:issuer.href, client_id:config.auth.clientId,
    redirect_uri:location.origin+'/auth/callback', post_logout_redirect_uri:location.origin+'/',
    response_type:'code', scope:config.auth.scope || 'openid profile email',
    userStore:new WebStorageStateStore({store:sessionStorage}),
    stateStore:new WebStorageStateStore({store:sessionStorage}),
    automaticSilentRenew:false, loadUserInfo:false,
    ...(config.auth.audience ? {extraQueryParams:{audience:config.auth.audience}} : {})
  });
  await manager.clearStaleState();
  if (location.pathname === '/auth/callback') {
    try { await manager.signinRedirectCallback(); }
    finally { history.replaceState(null,'','/'); }
  }
  const user = await manager.getUser();
  return {config,user:user && !user.expired ? user : null};
}
export async function signIn() {
  if (!manager) throw new Error('Sign-in is not configured. Reload to try again.');
  return manager.signinRedirect();
}
export async function signOut() {
  sessionEpoch++;
  if (!manager) return;
  await manager.removeUser();
  sessionStorage.removeItem('pi-invitation');
  // Clear application state even when an identity provider has no logout endpoint.
  location.replace('/');
}
export async function request(path,{method='GET',body,idempotencyKey}={}) {
  const epoch=sessionEpoch;
  if (!path.startsWith('/api/v1/')) throw new Error('Invalid application request.');
  const user = await manager?.getUser();
  if (!user || user.expired) throw Object.assign(new Error('Your session has ended. Sign in again; unsaved form details remain here.'),{status:401});
  const headers = {Authorization:'Bearer '+user.access_token};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['Idempotency-Key'] = idempotencyKey || crypto.randomUUID();
  let response;
  try { response = await fetch(path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20000)}); }
  catch { throw new Error('The connection was interrupted. Your form has been kept. Try again.'); }
  let value;
  try { value = await response.json(); } catch { throw new Error('The service returned an unreadable response. Please try again.'); }
  const current=await manager?.getUser();
  if(epoch!==sessionEpoch||!current||current.expired||current.access_token!==user.access_token)throw Object.assign(new Error('Your session changed. Sign in again to continue.'),{status:401});
  if (!response.ok) throw Object.assign(new Error(value.error?.message || value.error || 'The request could not be completed.'),{status:response.status});
  return value.data ?? value;
}
