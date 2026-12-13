-- ONLY for a throw-away LOCAL Postgres (never run this against Supabase): minimal stand-in for what the
-- migrations and tests expect from Supabase: roles, auth.users, auth.uid(), and Supabase's default grants.
-- Usage on an empty scratch database:
--   psql -f tests/local_supabase_stub.sql
--   psql -f supabase/migrations/<each file in order>      (if your Postgres lacks pgcrypto, drop the "create extension" line in a COPY;
--                                                          gen_random_uuid() is built in since PG 13)
--   psql -f tests/db_test.sql ; psql -f tests/db_refund_test.sql ; psql -f tests/db_hardening_test.sql ; psql -f tests/db_purchase_guard_test.sql
create schema if not exists auth;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create table if not exists auth.users (id uuid primary key, raw_user_meta_data jsonb);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.sub', true), '')::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
