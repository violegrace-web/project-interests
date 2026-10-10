// Auth0 Login / Post Login action for this deployment's public SPA and API.
// These are public identifiers, not secrets. Unrelated applications receive no claims.
exports.onExecutePostLogin = async (event, api) => {
  if (event.client?.client_id !== 'JA6tvvkWlYwPqJibB7s6Bw4KepH1kBeq' ||
      event.resource_server?.identifier !== 'urn:project-interests:api') return;
  if (typeof event.user?.email !== 'string' || !event.user.email.trim()) return;
  api.accessToken.setCustomClaim('urn:project-interests:identity:email', event.user.email);
  api.accessToken.setCustomClaim('urn:project-interests:identity:email_verified', event.user.email_verified === true);
};
