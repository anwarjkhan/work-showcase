-- Least-privilege roles and grants for the Delivery Intelligence database.
--
-- Run once per environment by a platform administrator, AFTER the first
-- migration has created the schemas. Not part of the Drizzle migrations,
-- because roles belong to the server, not to one database.
--
--   di_owner     owns the schemas; runs migrations (deploy pipeline only)
--   di_sync      sync worker and PTS CSV loader: writes raw, core and sync
--   di_app       the app server: reads core and sync, writes app
--   di_readonly  support and reporting: reads everything
--
-- Passwords are set by the platform from its secret store, never here.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'di_owner')    THEN CREATE ROLE di_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'di_sync')     THEN CREATE ROLE di_sync NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'di_app')      THEN CREATE ROLE di_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'di_readonly') THEN CREATE ROLE di_readonly NOLOGIN; END IF;
END
$$;

GRANT USAGE ON SCHEMA raw, core, app, sync TO di_sync, di_app, di_readonly;

-- di_sync: full read/write on what it owns.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA raw, core, sync TO di_sync;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA raw, core, sync TO di_sync;
-- ...and only what it needs in app: drain the write queue, read the OAuth credential.
GRANT SELECT ON app.jira_write, app.oauth_credential TO di_sync;
GRANT UPDATE (status, attempts, response, sent_at) ON app.jira_write TO di_sync;

-- di_app: read the domain, write its own schema.
GRANT SELECT ON ALL TABLES IN SCHEMA core, sync TO di_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA app TO di_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO di_app;
-- The audit trail is append-only, even for the app.
REVOKE UPDATE, DELETE ON app.audit_event FROM di_app;

-- di_readonly: read everything except the encrypted credential.
GRANT SELECT ON ALL TABLES IN SCHEMA raw, core, app, sync TO di_readonly;
REVOKE SELECT ON app.oauth_credential FROM di_readonly;

-- Tables added by later migrations get the same grants.
ALTER DEFAULT PRIVILEGES FOR ROLE di_owner IN SCHEMA raw, core, sync GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO di_sync;
ALTER DEFAULT PRIVILEGES FOR ROLE di_owner IN SCHEMA core, sync GRANT SELECT ON TABLES TO di_app;
ALTER DEFAULT PRIVILEGES FOR ROLE di_owner IN SCHEMA app GRANT SELECT, INSERT, UPDATE ON TABLES TO di_app;
ALTER DEFAULT PRIVILEGES FOR ROLE di_owner IN SCHEMA raw, core, app, sync GRANT SELECT ON TABLES TO di_readonly;
