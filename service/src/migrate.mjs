import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {readDatabaseConfig} from './config.mjs';
import {createPool,transaction} from './database.mjs';
export async function migrate(pool,{runtimeRole}={}){return transaction(pool,async client=>{
 await client.query("SELECT pg_advisory_xact_lock(hashtextextended('project-interests-migrations',0))");
 const existing=await client.query("SELECT to_regclass('interests.schema_migrations') AS table_name");
 const applied=existing.rows[0].table_name?(await client.query("SELECT version FROM interests.schema_migrations WHERE version='001-foundation'")).rowCount:0;
 if(!applied)await client.query(await readFile(new URL('../migrations/001-foundation.sql',import.meta.url),'utf8'));
 if(runtimeRole){if(!/^[a-z_][a-z0-9_]{0,62}$/.test(runtimeRole))throw new Error('Use a valid dedicated runtime role.');const role='"'+runtimeRole+'"';
  const {rows:[security]}=await client.query("SELECT rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='interests' AND pg_has_role($1,c.relowner,'MEMBER')) AS owns_tables,EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname='interests' AND pg_has_role($1,n.nspowner,'MEMBER')) AS owns_schema FROM pg_roles WHERE rolname=$1",[runtimeRole]);if(!security||security.rolsuper||security.rolbypassrls||security.rolcreaterole||security.rolcreatedb||security.owns_tables||security.owns_schema)throw new Error('Runtime role must exist without ownership, inherited ownership, superuser, BYPASSRLS or role/database creation.');
  await client.query(`GRANT USAGE ON SCHEMA interests TO ${role}`);
  await client.query(`GRANT SELECT ON interests.schema_migrations TO ${role}`);
  await client.query(`GRANT SELECT,INSERT,UPDATE ON interests.users,interests.tenants,interests.memberships,interests.agreements,interests.invitations,interests.idempotency,interests.rate_limits TO ${role}`);
  await client.query(`GRANT DELETE ON interests.rate_limits TO ${role}`);
  await client.query(`GRANT SELECT,INSERT ON interests.agreement_versions,interests.acceptances,interests.audit_events TO ${role}`);
  await client.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA interests TO ${role}`);
  await client.query(`GRANT EXECUTE ON FUNCTION interests.tenant_access(uuid,boolean),interests.version_access(uuid) TO ${role}`);
 }
 return {version:'001-foundation',applied:!applied};
});}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){const pool=createPool(readDatabaseConfig());try{console.log(JSON.stringify(await migrate(pool,{runtimeRole:process.env.SERVICE_DB_RUNTIME_ROLE})));}finally{await pool.end();}}
