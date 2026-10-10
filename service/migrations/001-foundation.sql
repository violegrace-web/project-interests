CREATE SCHEMA IF NOT EXISTS interests;
CREATE TABLE IF NOT EXISTS interests.schema_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
-- Millisecond precision matches the JSON/JavaScript cursor representation;
-- preserving submillisecond SQL timestamps would otherwise skip page rows.
CREATE TABLE interests.users (
 id uuid PRIMARY KEY, issuer text NOT NULL, subject text NOT NULL, email text NOT NULL,
 display_name text NOT NULL DEFAULT '', created_at timestamptz(3) NOT NULL DEFAULT now(), updated_at timestamptz(3) NOT NULL DEFAULT now(),
 UNIQUE(issuer,subject), CHECK(length(subject) BETWEEN 1 AND 512), CHECK(length(email)<=254 AND email=lower(email))
);
CREATE TABLE interests.tenants (
 id uuid PRIMARY KEY, name text NOT NULL CHECK(length(name) BETWEEN 1 AND 160), created_by uuid NOT NULL REFERENCES interests.users(id), created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TABLE interests.memberships (
 tenant_id uuid NOT NULL REFERENCES interests.tenants(id), user_id uuid NOT NULL REFERENCES interests.users(id),
 role text NOT NULL CHECK(role IN ('OWNER','EDITOR','VIEWER')), status text NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','REVOKED')),
 created_at timestamptz(3) NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,user_id)
);
CREATE INDEX memberships_user_active ON interests.memberships(user_id,tenant_id) WHERE status='ACTIVE';
CREATE TABLE interests.agreements (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES interests.tenants(id), created_by uuid NOT NULL REFERENCES interests.users(id),
 current_version_id uuid, status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','INVITED','ACCEPTED','CANCELLED')),
 created_at timestamptz(3) NOT NULL DEFAULT now(), updated_at timestamptz(3) NOT NULL DEFAULT now(), UNIQUE(tenant_id,id)
);
CREATE INDEX agreements_tenant_page ON interests.agreements(tenant_id,created_at DESC,id DESC);
CREATE TABLE interests.agreement_versions (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, agreement_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 160), counterparty_email text NOT NULL CHECK(length(counterparty_email)<=254 AND counterparty_email=lower(counterparty_email)),
 terms jsonb NOT NULL CHECK(jsonb_typeof(terms)='object'), terms_hash char(64) NOT NULL CHECK(terms_hash ~ '^[a-f0-9]{64}$'),
 created_by uuid NOT NULL REFERENCES interests.users(id), created_at timestamptz(3) NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,agreement_id) REFERENCES interests.agreements(tenant_id,id), UNIQUE(agreement_id,revision), UNIQUE(tenant_id,agreement_id,id), UNIQUE(tenant_id,agreement_id,id,counterparty_email), UNIQUE(id,terms_hash)
);
ALTER TABLE interests.agreements ADD CONSTRAINT agreement_current_version FOREIGN KEY(tenant_id,id,current_version_id) REFERENCES interests.agreement_versions(tenant_id,agreement_id,id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE interests.invitations (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, agreement_id uuid NOT NULL, version_id uuid NOT NULL,
 recipient_email text NOT NULL, token_hash bytea NOT NULL UNIQUE CHECK(octet_length(token_hash)=32),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','ACCEPTED','REVOKED')),
 expires_at timestamptz(3) NOT NULL, created_by uuid NOT NULL REFERENCES interests.users(id), created_at timestamptz(3) NOT NULL DEFAULT now(),
 accepted_by uuid REFERENCES interests.users(id), accepted_at timestamptz(3),
 FOREIGN KEY(tenant_id,agreement_id,version_id,recipient_email) REFERENCES interests.agreement_versions(tenant_id,agreement_id,id,counterparty_email),
 UNIQUE(id,tenant_id,agreement_id,version_id,recipient_email),
 CHECK((status='ACCEPTED')=(accepted_by IS NOT NULL AND accepted_at IS NOT NULL))
);
CREATE INDEX invitations_recipient ON interests.invitations(recipient_email,created_at DESC,id DESC);
CREATE INDEX invitations_agreement_pending ON interests.invitations(agreement_id) WHERE status='PENDING';
CREATE TABLE interests.acceptances (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, agreement_id uuid NOT NULL, version_id uuid NOT NULL,
 invitation_id uuid NOT NULL UNIQUE, accepted_by uuid NOT NULL REFERENCES interests.users(id),
 verified_email text NOT NULL, terms_hash char(64) NOT NULL, accepted_at timestamptz(3) NOT NULL DEFAULT now(), evidence jsonb NOT NULL,
 FOREIGN KEY(tenant_id,agreement_id,version_id) REFERENCES interests.agreement_versions(tenant_id,agreement_id,id),
 FOREIGN KEY(invitation_id,tenant_id,agreement_id,version_id,verified_email) REFERENCES interests.invitations(id,tenant_id,agreement_id,version_id,recipient_email),
 FOREIGN KEY(version_id,terms_hash) REFERENCES interests.agreement_versions(id,terms_hash), UNIQUE(agreement_id),
 CHECK(jsonb_typeof(evidence)='object')
);
CREATE INDEX acceptances_user_page ON interests.acceptances(accepted_by,accepted_at DESC,id DESC);
CREATE TABLE interests.audit_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tenant_id uuid REFERENCES interests.tenants(id), actor_id uuid NOT NULL REFERENCES interests.users(id),
 event text NOT NULL, subject_id uuid, request_id uuid NOT NULL, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX audit_tenant_page ON interests.audit_events(tenant_id,id DESC);
CREATE TABLE interests.idempotency (
 user_id uuid NOT NULL REFERENCES interests.users(id), key text NOT NULL CHECK(length(key) BETWEEN 16 AND 128), request_hash char(64) NOT NULL,
 status integer NOT NULL CHECK(status BETWEEN 200 AND 299), response_ciphertext bytea NOT NULL, nonce bytea NOT NULL CHECK(octet_length(nonce)=12), auth_tag bytea NOT NULL CHECK(octet_length(auth_tag)=16),
 created_at timestamptz(3) NOT NULL DEFAULT now(), expires_at timestamptz(3) NOT NULL DEFAULT now()+interval '7 days', PRIMARY KEY(user_id,key)
);
CREATE INDEX idempotency_expiry ON interests.idempotency(expires_at);
CREATE TABLE interests.rate_limits (
 user_id uuid NOT NULL REFERENCES interests.users(id), bucket text NOT NULL, window_start timestamptz NOT NULL, requests integer NOT NULL CHECK(requests>0), PRIMARY KEY(user_id,bucket,window_start)
);
CREATE INDEX rate_limits_expiry ON interests.rate_limits(window_start);
CREATE FUNCTION interests.immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'This record is immutable' USING ERRCODE='23514'; END$$;
CREATE TRIGGER immutable_versions BEFORE UPDATE OR DELETE ON interests.agreement_versions FOR EACH ROW EXECUTE FUNCTION interests.immutable_record();
CREATE TRIGGER immutable_acceptances BEFORE UPDATE OR DELETE ON interests.acceptances FOR EACH ROW EXECUTE FUNCTION interests.immutable_record();
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON interests.audit_events FOR EACH ROW EXECUTE FUNCTION interests.immutable_record();
CREATE FUNCTION interests.guard_invitation() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
 IF ROW(NEW.id,NEW.tenant_id,NEW.agreement_id,NEW.version_id,NEW.recipient_email,NEW.token_hash,NEW.expires_at,NEW.created_by,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.agreement_id,OLD.version_id,OLD.recipient_email,OLD.token_hash,OLD.expires_at,OLD.created_by,OLD.created_at) OR OLD.status<>'PENDING' THEN RAISE EXCEPTION 'Invitation identity is immutable' USING ERRCODE='23514'; END IF; RETURN NEW;
END$$;
CREATE TRIGGER invitation_identity BEFORE UPDATE ON interests.invitations FOR EACH ROW EXECUTE FUNCTION interests.guard_invitation();
CREATE FUNCTION interests.tenant_access(target uuid, write_access boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,interests AS $$
 SELECT EXISTS(SELECT 1 FROM interests.memberships WHERE tenant_id=target AND user_id=nullif(current_setting('app.user_id',true),'')::uuid AND status='ACTIVE' AND (NOT write_access OR role IN ('OWNER','EDITOR')))
$$;
CREATE FUNCTION interests.version_access(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,interests AS $$
 SELECT EXISTS(SELECT 1 FROM interests.invitations WHERE version_id=target AND ((status='PENDING' AND recipient_email=current_setting('app.email',true) AND expires_at>now()) OR (status='ACCEPTED' AND accepted_by=nullif(current_setting('app.user_id',true),'')::uuid))) OR EXISTS(SELECT 1 FROM interests.acceptances WHERE version_id=target AND accepted_by=nullif(current_setting('app.user_id',true),'')::uuid)
$$;
ALTER TABLE interests.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE interests.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE interests.idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE interests.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE interests.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE interests.agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE interests.agreement_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE interests.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE interests.acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE interests.audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_identity ON interests.users USING(issuer=current_setting('app.issuer',true) AND subject=current_setting('app.subject',true)) WITH CHECK(issuer=current_setting('app.issuer',true) AND subject=current_setting('app.subject',true));
CREATE POLICY idempotency_identity ON interests.idempotency USING(user_id=nullif(current_setting('app.user_id',true),'')::uuid) WITH CHECK(user_id=nullif(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY rate_identity ON interests.rate_limits USING(user_id=nullif(current_setting('app.user_id',true),'')::uuid) WITH CHECK(user_id=nullif(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY tenant_read ON interests.tenants FOR SELECT USING(interests.tenant_access(id) OR created_by=nullif(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY tenant_create ON interests.tenants FOR INSERT WITH CHECK(created_by=nullif(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY member_read ON interests.memberships FOR SELECT USING(interests.tenant_access(tenant_id));
-- SELECT FOR SHARE checks UPDATE visibility; permit locks while rejecting any
-- actual membership update through the runtime role.
CREATE POLICY member_lock ON interests.memberships FOR UPDATE USING(interests.tenant_access(tenant_id)) WITH CHECK(false);
CREATE POLICY member_create ON interests.memberships FOR INSERT WITH CHECK(user_id=nullif(current_setting('app.user_id',true),'')::uuid AND role='OWNER' AND EXISTS(SELECT 1 FROM interests.tenants WHERE id=tenant_id AND created_by=user_id));
CREATE POLICY agreement_read ON interests.agreements FOR SELECT USING(interests.tenant_access(tenant_id) OR EXISTS(SELECT 1 FROM interests.acceptances a WHERE a.agreement_id=agreements.id AND a.accepted_by=nullif(current_setting('app.user_id',true),'')::uuid));
CREATE POLICY agreement_create ON interests.agreements FOR INSERT WITH CHECK(interests.tenant_access(tenant_id,true));
CREATE POLICY agreement_update ON interests.agreements FOR UPDATE USING(interests.tenant_access(tenant_id,true)) WITH CHECK(interests.tenant_access(tenant_id,true));
CREATE POLICY agreement_accept ON interests.agreements FOR UPDATE USING(EXISTS(SELECT 1 FROM interests.acceptances a WHERE a.agreement_id=agreements.id AND a.accepted_by=nullif(current_setting('app.user_id',true),'')::uuid)) WITH CHECK(status='ACCEPTED' AND EXISTS(SELECT 1 FROM interests.acceptances a WHERE a.agreement_id=agreements.id AND a.version_id=current_version_id AND a.accepted_by=nullif(current_setting('app.user_id',true),'')::uuid));
CREATE POLICY version_read ON interests.agreement_versions FOR SELECT USING(interests.tenant_access(tenant_id) OR interests.version_access(id));
CREATE POLICY version_create ON interests.agreement_versions FOR INSERT WITH CHECK(interests.tenant_access(tenant_id,true));
CREATE POLICY invitation_read ON interests.invitations FOR SELECT USING(interests.tenant_access(tenant_id) OR (status IN ('PENDING','REVOKED') AND recipient_email=current_setting('app.email',true)) OR (status='ACCEPTED' AND accepted_by=nullif(current_setting('app.user_id',true),'')::uuid));
CREATE POLICY invitation_create ON interests.invitations FOR INSERT WITH CHECK(interests.tenant_access(tenant_id,true));
CREATE POLICY invitation_update ON interests.invitations FOR UPDATE USING(interests.tenant_access(tenant_id,true) OR (status='PENDING' AND recipient_email=current_setting('app.email',true)) OR (status='ACCEPTED' AND accepted_by=nullif(current_setting('app.user_id',true),'')::uuid)) WITH CHECK(interests.tenant_access(tenant_id,true) OR (recipient_email=current_setting('app.email',true) AND status='ACCEPTED' AND accepted_by=nullif(current_setting('app.user_id',true),'')::uuid));
CREATE POLICY acceptance_read ON interests.acceptances FOR SELECT USING(interests.tenant_access(tenant_id) OR accepted_by=nullif(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY acceptance_create ON interests.acceptances FOR INSERT WITH CHECK(accepted_by=nullif(current_setting('app.user_id',true),'')::uuid AND verified_email=current_setting('app.email',true));
CREATE POLICY audit_read ON interests.audit_events FOR SELECT USING(interests.tenant_access(tenant_id));
CREATE POLICY audit_create ON interests.audit_events FOR INSERT WITH CHECK(actor_id=nullif(current_setting('app.user_id',true),'')::uuid);
INSERT INTO interests.schema_migrations(version) VALUES('001-foundation');
