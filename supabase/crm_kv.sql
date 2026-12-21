-- ============================================================================
-- AuraXperts CRM: database for Supabase
-- Paste ALL of this in Supabase > SQL Editor > New query, then press "Run".
-- Safe to run again (it only creates what is missing / replaces the functions).
--
-- The CRM keeps its data as keys (company login, company data, files,
-- SaaS Control data). This creates one table "crm_kv" for them and the
-- functions the CRM server calls. Only the server (service_role / secret key)
-- can use them: the public "anon" key has no access at all.
-- ============================================================================

create table if not exists public.crm_kv (
  k   text primary key,                 -- key, e.g. crm:co:<company>
  t   text not null default 'string',   -- string | hash | set | list
  v   jsonb not null,                   -- the value
  exp timestamptz                       -- expiry time (null = never)
);
create index if not exists crm_kv_exp_idx on public.crm_kv (exp) where exp is not null;

alter table public.crm_kv enable row level security;   -- no policies: closed to anon / authenticated
revoke all on table public.crm_kv from anon, authenticated;

-- One call per command, same meaning as the Redis commands the CRM used before.
create or replace function public.crm_kv_cmd(cmd text, a jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  key text := a->>0;
  r public.crm_kv%rowtype;
  n int := 0;
  i int;
  opt text;
  nx boolean := false;
  ex int := null;
  val jsonb;
  arr jsonb;
  len int;
  s int;
  e int;
  cur int;
  cnt int;
  pat text;
  keys jsonb;
begin
  cmd := upper(cmd);
  if key is not null then
    delete from public.crm_kv where crm_kv.k = key and crm_kv.exp is not null and crm_kv.exp <= now();
  end if;
  if random() < 0.01 then
    delete from public.crm_kv where crm_kv.exp is not null and crm_kv.exp <= now();
  end if;

  if cmd = 'PING' then
    return to_jsonb('PONG'::text);

  elsif cmd = 'GET' then
    select * into r from public.crm_kv where crm_kv.k = key;
    if not found or r.t <> 'string' then return 'null'::jsonb; end if;
    return r.v;

  elsif cmd = 'SET' then
    i := 2;
    while i < jsonb_array_length(a) loop
      opt := upper(a->>i);
      if opt = 'NX' then nx := true;
      elsif opt = 'EX' then ex := (a->>(i + 1))::int; i := i + 1;
      elsif opt = 'PX' then ex := greatest(1, ceil((a->>(i + 1))::numeric / 1000))::int; i := i + 1;
      end if;
      i := i + 1;
    end loop;
    if nx then
      insert into public.crm_kv as t (k, t, v, exp)
      values (key, 'string', to_jsonb(a->>1), case when ex is null then null else now() + make_interval(secs => ex) end)
      on conflict (k) do nothing;
      if not found then return 'null'::jsonb; end if;
    else
      insert into public.crm_kv as t (k, t, v, exp)
      values (key, 'string', to_jsonb(a->>1), case when ex is null then null else now() + make_interval(secs => ex) end)
      on conflict (k) do update set t = 'string', v = excluded.v, exp = excluded.exp;
    end if;
    return to_jsonb('OK'::text);

  elsif cmd = 'DEL' then
    delete from public.crm_kv where crm_kv.k in (select jsonb_array_elements_text(a));
    get diagnostics n = row_count;
    return to_jsonb(n);

  elsif cmd = 'EXPIRE' then
    update public.crm_kv set exp = now() + make_interval(secs => (a->>1)::int) where crm_kv.k = key;
    get diagnostics n = row_count;
    return to_jsonb(n);

  elsif cmd = 'INCR' then
    insert into public.crm_kv as t (k, t, v) values (key, 'string', to_jsonb('1'::text))
    on conflict (k) do update set v = to_jsonb(((t.v #>> '{}')::bigint + 1)::text), t = 'string'
    returning * into r;
    return to_jsonb((r.v #>> '{}')::bigint);

  elsif cmd = 'HSET' then
    val := '{}'::jsonb;
    i := 1;
    while i + 1 < jsonb_array_length(a) loop
      val := val || jsonb_build_object(a->>i, a->>(i + 1));
      i := i + 2;
    end loop;
    select * into r from public.crm_kv where crm_kv.k = key;
    if found and r.t = 'hash' then
      select count(*) into n from jsonb_object_keys(val) x where not (r.v ? x);
    else
      n := (select count(*) from jsonb_object_keys(val));
    end if;
    insert into public.crm_kv as t (k, t, v) values (key, 'hash', val)
    on conflict (k) do update set v = case when t.t = 'hash' then t.v || excluded.v else excluded.v end, t = 'hash';
    return to_jsonb(n);

  elsif cmd = 'HGET' then
    select * into r from public.crm_kv where crm_kv.k = key;
    if not found or r.t <> 'hash' or not (r.v ? (a->>1)) then return 'null'::jsonb; end if;
    return to_jsonb(r.v->>(a->>1));

  elsif cmd = 'HDEL' then
    select * into r from public.crm_kv where crm_kv.k = key for update;
    if not found or r.t <> 'hash' then return to_jsonb(0); end if;
    val := r.v;
    for i in 1 .. jsonb_array_length(a) - 1 loop
      if val ? (a->>i) then n := n + 1; val := val - (a->>i); end if;
    end loop;
    if val = '{}'::jsonb then delete from public.crm_kv where crm_kv.k = key;
    else update public.crm_kv set v = val where crm_kv.k = key; end if;
    return to_jsonb(n);

  elsif cmd = 'HGETALL' then
    select * into r from public.crm_kv where crm_kv.k = key;
    if not found or r.t <> 'hash' then return '[]'::jsonb; end if;
    select coalesce(jsonb_agg(z order by o), '[]'::jsonb) into arr
      from (select o, z from (
              select row_number() over () as rn, f, w from jsonb_each_text(r.v) as p(f, w)
            ) p2, lateral (values (p2.rn * 2 - 1, to_jsonb(p2.f)), (p2.rn * 2, to_jsonb(p2.w))) as v2(o, z)) q2;
    return arr;

  elsif cmd = 'SADD' then
    select * into r from public.crm_kv where crm_kv.k = key for update;
    if not found or r.t <> 'set' then arr := '[]'::jsonb; else arr := r.v; end if;
    for i in 1 .. jsonb_array_length(a) - 1 loop
      if not (arr @> jsonb_build_array(a->>i)) then arr := arr || jsonb_build_array(a->>i); n := n + 1; end if;
    end loop;
    insert into public.crm_kv as t (k, t, v) values (key, 'set', arr)
    on conflict (k) do update set v = excluded.v, t = 'set';
    return to_jsonb(n);

  elsif cmd = 'SREM' then
    select * into r from public.crm_kv where crm_kv.k = key for update;
    if not found or r.t <> 'set' then return to_jsonb(0); end if;
    arr := r.v;
    for i in 1 .. jsonb_array_length(a) - 1 loop
      if arr @> jsonb_build_array(a->>i) then
        n := n + 1;
        select coalesce(jsonb_agg(x), '[]'::jsonb) into arr from jsonb_array_elements(arr) x where x <> to_jsonb(a->>i);
      end if;
    end loop;
    if jsonb_array_length(arr) = 0 then delete from public.crm_kv where crm_kv.k = key;
    else update public.crm_kv set v = arr where crm_kv.k = key; end if;
    return to_jsonb(n);

  elsif cmd = 'SMEMBERS' then
    select * into r from public.crm_kv where crm_kv.k = key;
    if not found or r.t <> 'set' then return '[]'::jsonb; end if;
    return r.v;

  elsif cmd = 'LPUSH' then
    select * into r from public.crm_kv where crm_kv.k = key for update;
    if not found or r.t <> 'list' then arr := '[]'::jsonb; else arr := r.v; end if;
    for i in 1 .. jsonb_array_length(a) - 1 loop
      arr := jsonb_build_array(a->>i) || arr;
    end loop;
    insert into public.crm_kv as t (k, t, v) values (key, 'list', arr)
    on conflict (k) do update set v = excluded.v, t = 'list';
    return to_jsonb(jsonb_array_length(arr));

  elsif cmd = 'LRANGE' or cmd = 'LTRIM' then
    select * into r from public.crm_kv where crm_kv.k = key for update;
    if not found or r.t <> 'list' then
      if cmd = 'LRANGE' then return '[]'::jsonb; else return to_jsonb('OK'::text); end if;
    end if;
    len := jsonb_array_length(r.v);
    s := (a->>1)::int; e := (a->>2)::int;
    if s < 0 then s := greatest(len + s, 0); end if;
    if e < 0 then e := len + e; end if;
    if e >= len then e := len - 1; end if;
    if s > e then arr := '[]'::jsonb;
    else select coalesce(jsonb_agg(x order by o), '[]'::jsonb) into arr
           from jsonb_array_elements(r.v) with ordinality as q(x, o) where o - 1 between s and e;
    end if;
    if cmd = 'LRANGE' then return arr; end if;
    if jsonb_array_length(arr) = 0 then delete from public.crm_kv where crm_kv.k = key;
    else update public.crm_kv set v = arr where crm_kv.k = key; end if;
    return to_jsonb('OK'::text);

  elsif cmd = 'SCAN' then
    cur := coalesce(nullif(a->>0, ''), '0')::int;
    pat := '%'; cnt := 100;
    i := 1;
    while i < jsonb_array_length(a) loop
      opt := upper(a->>i);
      if opt = 'MATCH' then
        pat := replace(replace(replace(a->>(i + 1), '\', '\\'), '%', '\%'), '_', '\_');
        pat := replace(pat, '*', '%');
        pat := replace(pat, '?', '_');
        i := i + 1;
      elsif opt = 'COUNT' then cnt := greatest(1, (a->>(i + 1))::int); i := i + 1;
      end if;
      i := i + 1;
    end loop;
    select coalesce(jsonb_agg(x.k order by x.k), '[]'::jsonb) into keys
      from (select crm_kv.k from public.crm_kv
             where crm_kv.k like pat and (crm_kv.exp is null or crm_kv.exp > now())
             order by crm_kv.k offset cur limit cnt) x;
    if jsonb_array_length(keys) < cnt then
      return jsonb_build_array('0', keys);
    end if;
    return jsonb_build_array((cur + cnt)::text, keys);

  elsif cmd = 'DBSIZE' then
    select count(*) into n from public.crm_kv where crm_kv.exp is null or crm_kv.exp > now();
    return to_jsonb(n);

  end if;
  raise exception 'crm_kv_cmd: unsupported command %', cmd;
end;
$$;

-- Bulk copy used once by SaaS Control > Settings > Database ("Copy data to Supabase").
-- items: [{ "k": key, "t": type, "v": value, "ttl": seconds or null }]
drop function if exists public.crm_kv_import(jsonb);
create or replace function public.crm_kv_import(items jsonb, keep boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  -- keep = true: only add keys that are not in Supabase yet (used after the switch)
  if keep then
    insert into public.crm_kv as t (k, t, v, exp)
    select x->>'k', x->>'t', x->'v',
           case when (x->>'ttl') is null or (x->>'ttl')::int < 0 then null else now() + make_interval(secs => (x->>'ttl')::int) end
      from jsonb_array_elements(items) x
    on conflict (k) do nothing;
  else
    insert into public.crm_kv as t (k, t, v, exp)
    select x->>'k', x->>'t', x->'v',
           case when (x->>'ttl') is null or (x->>'ttl')::int < 0 then null else now() + make_interval(secs => (x->>'ttl')::int) end
      from jsonb_array_elements(items) x
    on conflict (k) do update set t = excluded.t, v = excluded.v, exp = excluded.exp;
  end if;
  get diagnostics n = row_count;
  return to_jsonb(n);
end;
$$;

revoke all on function public.crm_kv_cmd(text, jsonb) from public, anon, authenticated;
revoke all on function public.crm_kv_import(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.crm_kv_cmd(text, jsonb) to service_role;
grant execute on function public.crm_kv_import(jsonb, boolean) to service_role;
grant all on table public.crm_kv to service_role;
