"""Real Postgres (via pgserver) with tiny stand-ins for the Supabase pieces we depend on:
roles (anon / authenticated / service_role), auth.users + auth.uid(), and storage.buckets/objects.
The migration itself is applied unmodified."""
import json
import tempfile
import uuid
from pathlib import Path

import psycopg2
import pgserver
import pytest

MIGRATION = Path(__file__).resolve().parents[3] / "supabase" / "migrations" / "0001_init.sql"

SUPABASE_STANDINS = """
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
                         (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')), '')::uuid
$$;

create schema storage;
create table storage.buckets (id text primary key, name text, public boolean default false);
create table storage.objects (id uuid primary key default gen_random_uuid(),
                              bucket_id text references storage.buckets (id), name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)]
$$;

grant usage on schema public, auth, storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
grant select on storage.buckets to authenticated, service_role;
"""


class Db:
    def __init__(self, uri: str) -> None:
        self.uri = uri

    def admin(self, sql: str, args=None, fetch=False):
        conn = psycopg2.connect(self.uri)
        conn.autocommit = True
        try:
            with conn.cursor() as cur:
                cur.execute(sql, args)
                return cur.fetchall() if fetch else None
        finally:
            conn.close()

    def signup(self, email: str, name: str = "", verified: bool = True) -> str:
        meta = json.dumps({"full_name": name, "avatar_url": f"https://img/{name}"} if name else {})
        rows = self.admin(
            "insert into auth.users (email, email_confirmed_at, raw_user_meta_data) "
            "values (%s, case when %s then now() end, %s::jsonb) returning id",
            (email, verified, meta), fetch=True)
        return str(rows[0][0])

    def as_user(self, uid: str | None, role: str = "authenticated"):
        return _Session(self.uri, uid, role)


class _Session:
    """Runs SQL the way PostgREST would: as a database role, with the user's JWT claims set."""

    def __init__(self, uri, uid, role):
        self.conn = psycopg2.connect(uri)
        self.cur = self.conn.cursor()
        self.cur.execute(f"set role {role}")
        if uid:
            self.cur.execute("select set_config('request.jwt.claims', %s, false)", (json.dumps({"sub": uid, "role": role}),))

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.conn.rollback()
        self.conn.close()

    def run(self, sql, args=None):
        self.cur.execute(sql, args)
        return self.cur

    def rows(self, sql, args=None):
        self.cur.execute(sql, args)
        return self.cur.fetchall()

    def count(self, table):
        return self.rows(f"select count(*) from {table}")[0][0]


@pytest.fixture(scope="session")
def _server():
    d = tempfile.mkdtemp(prefix="ct_pg_")
    srv = pgserver.get_server(d)
    yield srv
    srv.cleanup()


@pytest.fixture()
def db(_server):
    name = "t_" + uuid.uuid4().hex[:10]
    admin = psycopg2.connect(_server.get_uri())
    admin.autocommit = True
    admin.cursor().execute(f"create database {name}")
    admin.close()
    uri = _server.get_uri(name)
    d = Db(uri)
    # roles are cluster-wide: create them once, ignore if they already exist
    for role, extra in (("anon", ""), ("authenticated", ""), ("service_role", "bypassrls")):
        try:
            d.admin(f"create role {role} nologin {extra}")
        except psycopg2.errors.DuplicateObject:
            pass
    d.admin(SUPABASE_STANDINS)
    d.admin(MIGRATION.read_text())
    return d
