import pg from 'pg';
import {randomUUID} from 'node:crypto';
export const createPool=config=>new pg.Pool(config);
export async function transaction(pool,operation){const client=await pool.connect();try{await client.query('BEGIN');await client.query("SET LOCAL idle_in_transaction_session_timeout='10s'");const result=await operation(client);await client.query('COMMIT');return result;}catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}}
export async function identify(client,identity){
 await client.query("SELECT set_config('app.issuer',$1,true),set_config('app.subject',$2,true)",[identity.issuer,identity.subject]);
 let {rows:[user]}=await client.query('SELECT id,email,display_name FROM interests.users WHERE issuer=$1 AND subject=$2',[identity.issuer,identity.subject]);
 if(!user||user.email!==identity.email||user.display_name!==(identity.name||''))({rows:[user]}=await client.query(`INSERT INTO interests.users(id,issuer,subject,email,display_name) VALUES($1,$2,$3,$4,$5) ON CONFLICT(issuer,subject) DO UPDATE SET email=excluded.email,display_name=excluded.display_name,updated_at=now() RETURNING id,email`,[randomUUID(),identity.issuer,identity.subject,identity.email,identity.name||'']));
 await client.query("SELECT set_config('app.user_id',$1,true),set_config('app.email',$2,true)",[user.id,user.email]);return user;
}
export const readiness=async pool=>{const {rows}=await pool.query("SELECT version FROM interests.schema_migrations WHERE version='001-foundation'");return rows.length===1;};
export async function assertRuntimeRole(pool){
 const {rows:[role]}=await pool.query("SELECT current_user<>session_user AS switched_identity,r.rolsuper,r.rolbypassrls,r.rolcreaterole,r.rolcreatedb,EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='interests' AND pg_has_role(current_user,c.relowner,'MEMBER')) AS owns_tables,EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname='interests' AND pg_has_role(current_user,n.nspowner,'MEMBER')) AS owns_schema FROM pg_roles r WHERE r.rolname=current_user");
 if(!role||role.switched_identity||role.rolsuper||role.rolbypassrls||role.rolcreaterole||role.rolcreatedb||role.owns_tables||role.owns_schema)throw new Error('API runtime must use a dedicated nonsuperuser role without switched session identity, schema/table ownership, inherited ownership, BYPASSRLS or role/database creation.');
 const {rows:[tables]}=await pool.query("SELECT count(*)::integer AS protected_count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='interests' AND c.relkind='r' AND c.relrowsecurity AND c.relname=ANY($1::text[])",[['users','tenants','memberships','agreements','agreement_versions','invitations','acceptances','audit_events','idempotency','rate_limits']]);
 if(tables.protected_count!==10)throw new Error('All required private tables must exist with row-level security enabled.');
}
