-- ============================================================================
-- AuraXperts CRM: readable tables in Supabase (Table Editor)
-- Paste ALL of this in Supabase > SQL Editor > New query, then press "Run".
-- Run supabase/crm_kv.sql first (once). This file is safe to run again.
--
-- The CRM saves each company's data in the table crm_kv (one row per key).
-- This file adds VIEWS: ready-made tables, one per kind of record, that read
-- crm_kv live. They always show the latest data, they change nothing, and the
-- CRM does not use them. Open Table Editor to see them (names start with crm_).
-- Passwords, password hashes, 2FA secrets and vault secrets are never shown.
-- Only the dashboard / service role can read them (not the public anon key).
-- ============================================================================

-- ---------- small helpers ----------
create or replace function public.crm_j(t text) returns jsonb
language plpgsql immutable set search_path = public as $$
begin return t::jsonb; exception when others then return null; end; $$;

create or replace function public.crm_n(t text) returns numeric
language plpgsql immutable set search_path = public as $$
begin if t is null or btrim(t) = '' then return null; end if; return t::numeric; exception when others then return null; end; $$;

create or replace function public.crm_d(t text) returns date
language plpgsql immutable set search_path = public as $$
begin if t is null or btrim(t) = '' then return null; end if; return left(t, 10)::date; exception when others then return null; end; $$;

create or replace function public.crm_ts(x jsonb) returns timestamptz
language plpgsql immutable set search_path = public as $$
declare s text;
begin
  if x is null or jsonb_typeof(x) = 'null' then return null; end if;
  s := x #>> '{}';
  if s is null or s = '' then return null; end if;
  if jsonb_typeof(x) = 'number' or s ~ '^\d{11,}$' then return to_timestamp(s::numeric / 1000); end if;
  return s::timestamptz;
exception when others then return null; end; $$;

-- array inside a company's data (or empty)
create or replace function public.crm_arr(st jsonb, coll text) returns setof jsonb
language sql immutable set search_path = public as $$
  select e from jsonb_array_elements(case when jsonb_typeof(st -> coll) = 'array' then st -> coll else '[]'::jsonb end) e
$$;

-- one record by id
create or replace function public.crm_find(st jsonb, coll text, rid text) returns jsonb
language sql immutable set search_path = public as $$
  select e from public.crm_arr(st, coll) e where e ->> 'id' = rid limit 1
$$;

-- name of a master-list value (status, priority, service, category…)
create or replace function public.crm_ln(st jsonb, list text, rid text) returns text
language sql immutable set search_path = public as $$
  select coalesce(
    (select e ->> 'name' from jsonb_array_elements(case when jsonb_typeof(st -> 'lists' -> list) = 'array' then st -> 'lists' -> list else '[]'::jsonb end) e where e ->> 'id' = rid limit 1),
    nullif(rid, ''))
$$;

-- every company with its data
create or replace function public.crm_states()
returns table (company text, company_name text, co jsonb, st jsonb)
language sql stable security invoker set search_path = public as $$
  select substr(c.k, 8), coalesce(nullif(x.cj -> 'usage' ->> 'name', ''), substr(c.k, 8)), x.cj, public.crm_j(s.v #>> '{}')
  from public.crm_kv c
  cross join lateral (select public.crm_j(c.v #>> '{}') as cj) x
  left join public.crm_kv s on s.k = 'crm:state:' || (x.cj ->> 'ws')
  where c.k like 'crm:co:%' and c.t = 'string' and x.cj ? 'ws' and (c.exp is null or c.exp > now())
$$;

-- ---------- tables (views) ----------
create or replace view public.crm_companies with (security_invoker = true) as
select s.company as company_username, s.company_name,
  s.co -> 'usage' ->> 'email' as email, s.co -> 'usage' ->> 'phone' as phone,
  s.co -> 'sub' ->> 'plan' as plan, s.co -> 'sub' ->> 'status' as subscription_status, s.co -> 'sub' ->> 'cycle' as billing_cycle,
  public.crm_ts(s.co -> 'sub' -> 'trialEnds') as trial_ends, public.crm_ts(s.co -> 'sub' -> 'periodEnd') as period_ends,
  public.crm_n(s.co -> 'usage' ->> 'users') as users, public.crm_n(s.co -> 'usage' ->> 'clients') as clients,
  public.crm_n(s.co ->> 'logins') as logins, public.crm_ts(s.co -> 'lastLogin') as last_login,
  coalesce(public.crm_ts(s.co -> 'created'), public.crm_ts(s.st -> 'createdAt')) as created_at
from public.crm_states() s;

create or replace view public.crm_users with (security_invoker = true) as
select s.company as company_username, s.company_name, u ->> 'username' as username, u ->> 'name' as name,
  u ->> 'email' as email, u ->> 'mobile' as mobile,
  (public.crm_find(s.st, 'roles', u ->> 'roleId')) ->> 'name' as role, u ->> 'status' as status,
  (public.crm_find(s.st, 'team', u ->> 'memberId')) ->> 'code' as employee_code,
  public.crm_ts(u -> 'lastLogin') as last_login, public.crm_ts(u -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'users') u;

create or replace view public.crm_team with (security_invoker = true) as
select s.company as company_username, s.company_name, m ->> 'code' as code, m ->> 'name' as name,
  public.crm_ln(s.st, 'designations', m ->> 'designation') as designation, public.crm_ln(s.st, 'departments', m ->> 'department') as department,
  public.crm_ln(s.st, 'branches', m ->> 'branch') as branch, m ->> 'email' as email, m ->> 'mobile' as mobile,
  public.crm_ln(s.st, 'staffStatuses', m ->> 'status') as status, public.crm_d(m ->> 'joinDate') as join_date, public.crm_ts(m -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'team') m;

create or replace view public.crm_clients with (security_invoker = true) as
select s.company as company_username, s.company_name, c ->> 'code' as code, c ->> 'name' as name, c ->> 'father' as father_name,
  c ->> 'businessName' as business_name, public.crm_ln(s.st, 'businessTypes', c ->> 'businessType') as business_type,
  c ->> 'cnic' as cnic, c ->> 'ntn' as ntn, c ->> 'mobile' as mobile, c ->> 'whatsapp' as whatsapp, c ->> 'email' as email, c ->> 'address' as address,
  public.crm_ln(s.st, 'clientStatuses', c ->> 'status') as status, public.crm_ln(s.st, 'branches', c ->> 'branch') as branch,
  (public.crm_find(s.st, 'team', c ->> 'assignedTo')) ->> 'name' as assigned_to,
  public.crm_d(c ->> 'regDate') as reg_date, coalesce((c ->> 'archived')::boolean, false) as archived, public.crm_ts(c -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'clients') c;

create or replace view public.crm_tasks with (security_invoker = true) as
select s.company as company_username, s.company_name, t ->> 'code' as code, t ->> 'title' as title,
  cl ->> 'code' as client_code, cl ->> 'name' as client_name, public.crm_ln(s.st, 'services', t ->> 'service') as service,
  (public.crm_find(s.st, 'team', t ->> 'assignedTo')) ->> 'name' as assigned_to,
  public.crm_ln(s.st, 'priorities', t ->> 'priority') as priority, public.crm_ln(s.st, 'taskStatuses', t ->> 'status') as status,
  public.crm_d(t ->> 'start') as start_date, public.crm_d(t ->> 'due') as due_date, public.crm_ts(t -> 'completedAt') as completed_at,
  nullif(t ->> 'recurrence', '') as repeats, (public.crm_find(s.st, 'projects', t ->> 'projectId')) ->> 'code' as project_code,
  t ->> 'description' as description, public.crm_ts(t -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'tasks') t
left join lateral (select public.crm_find(s.st, 'clients', t ->> 'clientId') as cl) x on true;

create or replace view public.crm_services with (security_invoker = true) as
select s.company as company_username, s.company_name, cl ->> 'code' as client_code, cl ->> 'name' as client_name,
  public.crm_ln(s.st, 'services', v ->> 'service') as service, v ->> 'period' as period, public.crm_ln(s.st, 'serviceStatuses', v ->> 'status') as status,
  public.crm_d(v ->> 'dueDate') as due_date, public.crm_d(v ->> 'filedDate') as filed_date, public.crm_n(v ->> 'fee') as fee,
  v ->> 'ackNo' as ack_no, v ->> 'notes' as notes, public.crm_ts(v -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'services') v
left join lateral (select public.crm_find(s.st, 'clients', v ->> 'clientId') as cl) x on true;

create or replace view public.crm_invoices with (security_invoker = true) as
select s.company as company_username, s.company_name, i ->> 'number' as number, cl ->> 'code' as client_code, cl ->> 'name' as client_name,
  public.crm_d(i ->> 'date') as invoice_date, public.crm_d(i ->> 'due') as due_date, i ->> 'status' as status,
  t.sub as subtotal, t.disc as discount, public.crm_n(i ->> 'taxPct') as tax_pct, round(t.taxable * coalesce(public.crm_n(i ->> 'taxPct'), 0) / 100, 2) as tax,
  round(t.taxable + t.taxable * coalesce(public.crm_n(i ->> 'taxPct'), 0) / 100) as total, p.paid,
  greatest(0, round(t.taxable + t.taxable * coalesce(public.crm_n(i ->> 'taxPct'), 0) / 100) - p.paid) as balance,
  i ->> 'notes' as notes, public.crm_ts(i -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'invoices') i
left join lateral (select public.crm_find(s.st, 'clients', i ->> 'clientId') as cl) x on true
cross join lateral (select coalesce(sum(coalesce(public.crm_n(it ->> 'qty'), 0) * coalesce(public.crm_n(it ->> 'rate'), 0)), 0) as sub from public.crm_arr(i, 'items') it) a
cross join lateral (select a.sub, coalesce(public.crm_n(i ->> 'discount'), 0) as disc, greatest(0, a.sub - coalesce(public.crm_n(i ->> 'discount'), 0)) as taxable) t
cross join lateral (select coalesce(sum(public.crm_n(py ->> 'amount')), 0) as paid from public.crm_arr(s.st, 'payments') py where py ->> 'invoiceId' = i ->> 'id') p;

create or replace view public.crm_invoice_items with (security_invoker = true) as
select s.company as company_username, s.company_name, i ->> 'number' as invoice_number, cl ->> 'name' as client_name,
  public.crm_ln(s.st, 'services', it ->> 'service') as service, it ->> 'desc' as description,
  public.crm_n(it ->> 'qty') as qty, public.crm_n(it ->> 'rate') as rate, coalesce(public.crm_n(it ->> 'qty'), 0) * coalesce(public.crm_n(it ->> 'rate'), 0) as amount
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'invoices') i cross join lateral public.crm_arr(i, 'items') it
left join lateral (select public.crm_find(s.st, 'clients', i ->> 'clientId') as cl) x on true;

create or replace view public.crm_payments with (security_invoker = true) as
select s.company as company_username, s.company_name, p ->> 'number' as number, public.crm_d(p ->> 'date') as payment_date,
  cl ->> 'code' as client_code, cl ->> 'name' as client_name, (public.crm_find(s.st, 'invoices', p ->> 'invoiceId')) ->> 'number' as invoice_number,
  public.crm_n(p ->> 'amount') as amount, public.crm_ln(s.st, 'paymentMethods', p ->> 'method') as method,
  (public.crm_find(s.st, 'accounts', p ->> 'accountId')) ->> 'name' as account, p ->> 'ref' as reference, p ->> 'notes' as notes, public.crm_ts(p -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'payments') p
left join lateral (select public.crm_find(s.st, 'clients', p ->> 'clientId') as cl) x on true;

create or replace view public.crm_expenses with (security_invoker = true) as
select s.company as company_username, s.company_name, e ->> 'number' as number, public.crm_d(e ->> 'date') as expense_date,
  public.crm_ln(s.st, 'expenseCategories', e ->> 'category') as category, e ->> 'payee' as payee, public.crm_n(e ->> 'amount') as amount,
  public.crm_ln(s.st, 'paymentMethods', e ->> 'method') as method, (public.crm_find(s.st, 'accounts', e ->> 'accountId')) ->> 'name' as account,
  (public.crm_find(s.st, 'projects', e ->> 'projectId')) ->> 'code' as project_code, e ->> 'notes' as notes, public.crm_ts(e -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'expenses') e;

create or replace view public.crm_accounts with (security_invoker = true) as
select s.company as company_username, s.company_name, a ->> 'name' as name, a ->> 'type' as type, public.crm_n(a ->> 'opening') as opening_balance, a ->> 'notes' as notes
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'accounts') a;

create or replace view public.crm_projects with (security_invoker = true) as
select s.company as company_username, s.company_name, p ->> 'code' as code, p ->> 'name' as name, cl ->> 'name' as client_name,
  public.crm_ln(s.st, 'projectStatuses', p ->> 'status') as status, public.crm_ln(s.st, 'priorities', p ->> 'priority') as priority,
  public.crm_ln(s.st, 'projectCategories', p ->> 'category') as category, (public.crm_find(s.st, 'team', p ->> 'managerId')) ->> 'name' as manager,
  public.crm_d(p ->> 'start') as start_date, public.crm_d(p ->> 'due') as due_date, public.crm_n(p ->> 'budget') as budget, p ->> 'billing' as billing,
  p ->> 'description' as description, public.crm_ts(p -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'projects') p
left join lateral (select public.crm_find(s.st, 'clients', p ->> 'clientId') as cl) x on true;

create or replace view public.crm_documents with (security_invoker = true) as
select s.company as company_username, s.company_name, d ->> 'code' as code, d ->> 'name' as name,
  public.crm_ln(s.st, 'docCategories', d ->> 'category') as category, cl ->> 'name' as client_name,
  (public.crm_find(s.st, 'tasks', d ->> 'taskId')) ->> 'code' as task_code, public.crm_d(d ->> 'expiry') as expiry, d ->> 'notes' as notes, public.crm_ts(d -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'documents') d
left join lateral (select public.crm_find(s.st, 'clients', d ->> 'clientId') as cl) x on true;

create or replace view public.crm_vendors with (security_invoker = true) as
select s.company as company_username, s.company_name, v ->> 'code' as code, v ->> 'name' as name, v ->> 'contact' as contact_person,
  v ->> 'phone' as phone, v ->> 'email' as email, v ->> 'address' as address, v ->> 'taxNo' as tax_no, v ->> 'supplies' as supplies,
  public.crm_n(v ->> 'opening') as opening_balance, coalesce((v ->> 'active')::boolean, true) as active, public.crm_ts(v -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'vendors') v;

create or replace view public.crm_bills with (security_invoker = true) as
select s.company as company_username, s.company_name, b ->> 'number' as number, (public.crm_find(s.st, 'vendors', b ->> 'vendorId')) ->> 'name' as vendor,
  b ->> 'vendorRef' as vendor_ref, public.crm_d(b ->> 'date') as bill_date, public.crm_d(b ->> 'due') as due_date, b ->> 'status' as status,
  round(t.taxable + t.taxable * coalesce(public.crm_n(b ->> 'taxPct'), 0) / 100) as total, b ->> 'notes' as notes, public.crm_ts(b -> 'createdAt') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'bills') b
cross join lateral (select greatest(0, coalesce(sum(coalesce(public.crm_n(it ->> 'qty'), 0) * coalesce(public.crm_n(it ->> 'rate'), 0)), 0) - coalesce(public.crm_n(b ->> 'discount'), 0)) as taxable from public.crm_arr(b, 'items') it) t;

create or replace view public.crm_bill_payments with (security_invoker = true) as
select s.company as company_username, s.company_name, p ->> 'number' as number, public.crm_d(p ->> 'date') as payment_date,
  (public.crm_find(s.st, 'vendors', p ->> 'vendorId')) ->> 'name' as vendor, (public.crm_find(s.st, 'bills', p ->> 'billId')) ->> 'number' as bill_number,
  public.crm_n(p ->> 'amount') as amount, public.crm_n(p ->> 'wht') as withholding_tax, public.crm_ln(s.st, 'paymentMethods', p ->> 'method') as method,
  (public.crm_find(s.st, 'accounts', p ->> 'accountId')) ->> 'name' as account, p ->> 'ref' as reference
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'billPayments') p;

create or replace view public.crm_followups with (security_invoker = true) as
select s.company as company_username, s.company_name, cl ->> 'code' as client_code, cl ->> 'name' as client_name,
  public.crm_d(f ->> 'date') as followup_date, f ->> 'note' as note, coalesce((f ->> 'done')::boolean, false) as done, public.crm_ts(f -> 'at') as created_at
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'followups') f
left join lateral (select public.crm_find(s.st, 'clients', f ->> 'clientId') as cl) x on true;

create or replace view public.crm_audit_log with (security_invoker = true) as
select s.company as company_username, s.company_name, public.crm_ts(a -> 'at') as at, a ->> 'user' as user_name,
  a ->> 'action' as action, a ->> 'module' as module, a ->> 'summary' as summary
from public.crm_states() s cross join lateral public.crm_arr(s.st, 'audit') a;

-- AuraXperts SaaS: subscription payments sent by companies
create or replace view public.crm_saas_payments with (security_invoker = true) as
select p ->> 'co' as company_username, p ->> 'company' as company_name, p ->> 'planName' as plan, p ->> 'cycle' as billing_cycle,
  public.crm_n(p ->> 'amount') as amount, p ->> 'currency' as currency, p ->> 'method' as method, p ->> 'ref' as reference,
  p ->> 'payer' as payer, p ->> 'status' as status, p ->> 'receipt' as receipt_no, public.crm_ts(p -> 'at') as submitted_at, public.crm_ts(p -> 'decidedAt') as decided_at
from public.crm_kv k cross join lateral (select public.crm_j(k.v #>> '{}') as p) x
where k.k like 'crm:saas:pay:%' and k.t = 'string' and x.p is not null;

-- AuraXperts SaaS: activity of every company (sign-ins, sign-ups, payments…)
create or replace view public.crm_activity with (security_invoker = true) as
select substr(k.k, 14) as company_username, public.crm_ts(a -> 'at') as at, a ->> 'type' as type, a ->> 'text' as text
from public.crm_kv k cross join lateral jsonb_array_elements_text(case when k.t = 'list' then k.v else '[]'::jsonb end) e(txt)
cross join lateral (select public.crm_j(e.txt) as a) x
where k.k like 'crm:saas:act:%' and x.a is not null;

-- Only the dashboard (postgres) and the server (service_role) can read these. The public anon key cannot.
do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'v' and c.relname like 'crm\_%' loop
    execute format('revoke all on public.%I from anon, authenticated', r.relname);
    execute format('grant select on public.%I to service_role', r.relname);
  end loop;
end $$;
revoke all on function public.crm_states() from public, anon, authenticated;
grant execute on function public.crm_states() to service_role;
