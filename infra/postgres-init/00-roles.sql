-- Dedicated non-superuser roles enforcing Principle of Least Privilege:
-- 1. slotforge_app: API runtime role (NOBYPASSRLS — strictly bound by FORCE ROW LEVEL SECURITY).
-- 2. slotforge_worker: Outbox worker role (BYPASSRLS, granted access ONLY to outbox/delivery/settings tables).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'slotforge_app') THEN
    CREATE ROLE slotforge_app LOGIN PASSWORD 'slotforge_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'slotforge_worker') THEN
    CREATE ROLE slotforge_worker LOGIN PASSWORD 'slotforge_worker_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;
  END IF;
END
$$;

GRANT CONNECT ON DATABASE slotforge TO slotforge_app;
GRANT USAGE ON SCHEMA public TO slotforge_app;

GRANT CONNECT ON DATABASE slotforge TO slotforge_worker;
GRANT USAGE ON SCHEMA public TO slotforge_worker;
