-- mt_0027: Projects (the user, 18 Dec: a new tender's mobilization tracker, tasks for many departments with dates).
-- Anyone can make a project; dates only, no task waits on another; test logins only until it opens for everybody.
-- A project task with an owner and a due date becomes an ordinary assigned task for each owner (assigned by the
-- project lead, who approves it), so My Task, bells, mails and approval work as they already do.

create table if not exists public.task_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  lead_id uuid not null references employees(id),
  go_live date,
  created_by uuid references employees(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.task_project_members (
  project_id uuid not null references task_projects(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  primary key (project_id, employee_id)
);
create table if not exists public.task_project_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references task_projects(id) on delete cascade,
  dept text not null default '' check (length(dept) <= 60),
  category text not null default '' check (length(category) <= 80),
  title text not null check (length(btrim(title)) between 1 and 200),
  details text check (details is null or length(details) <= 4000),
  priority text not null default 'moderate' check (priority in ('critical', 'moderate', 'non_critical')),
  start_on date,
  due_on date,
  owners uuid[] not null default '{}',
  owner_hint text check (owner_hint is null or length(owner_hint) <= 120),
  sort integer not null default 0,
  created_by uuid references employees(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists task_project_items_project on public.task_project_items(project_id);
alter table public.task_items add column if not exists project_item_id uuid references task_project_items(id) on delete set null;
create index if not exists task_items_project_item on public.task_items(project_item_id) where project_item_id is not null;

alter table public.task_projects enable row level security;
alter table public.task_project_members enable row level security;
alter table public.task_project_items enable row level security;
revoke all on public.task_projects, public.task_project_members, public.task_project_items from anon, authenticated;

-- Test logins only for now (the user, 18 Dec). Opening it for everybody is this one function.
create or replace function public.task_project_tester(p_employee uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees e where e.id = p_employee and e.ecode in ('E6666', 'E7777', 'E8888', 'E9999'))
$$;
create or replace function public.task_project_open()
returns boolean language sql stable security definer set search_path = public as $$
  select task_has_access() and task_project_tester(current_employee_id())
$$;

create or replace function public.task_project_can(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select task_project_open() and exists (
    select 1 from task_projects p where p.id = p_project
      and (p.lead_id = current_employee_id() or p.created_by = current_employee_id()
           or exists (select 1 from task_project_members m where m.project_id = p.id and m.employee_id = current_employee_id())))
$$;

/* Anyone who can be given a project task: active, with My Task; test logins only while testing. */
create or replace function public.task_project_people(p_q text default '')
returns table (id uuid, full_name text, ecode text, designation text, function_name text)
language sql stable security definer set search_path = public as $$
  select e.id, e.full_name, e.ecode, e.designation, e.function_name
  from employees e
  where task_project_open() and e.is_active
    and exists (select 1 from employee_modules em where em.employee_id = e.id and em.module_code = 'tasks')
    and task_project_tester(e.id)
    and (coalesce(btrim(p_q), '') = '' or e.full_name ilike '%' || btrim(p_q) || '%' or e.ecode ilike '%' || btrim(p_q) || '%')
  order by e.full_name
  limit 40
$$;

/* One project task's state, from its owners' tasks. */
create or replace function public.task_project_item_json(i task_project_items)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', i.id, 'dept', i.dept, 'category', i.category, 'title', i.title, 'details', i.details, 'priority', i.priority,
    'start_on', i.start_on, 'due_on', i.due_on, 'owner_hint', i.owner_hint, 'sort', i.sort,
    'owners', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'ecode', e.ecode,
               'task_id', t.id, 'status', t.status, 'progress', t.progress, 'done_at', t.done_at, 'done_note', t.done_note) order by o.n)
      from unnest(i.owners) with ordinality o(eid, n)
      join employees e on e.id = o.eid
      left join task_items t on t.project_item_id = i.id and t.employee_id = o.eid), '[]'::jsonb))
$$;

create or replace function public.task_project_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]'::jsonb) from (
    select jsonb_build_object('id', p.id, 'name', p.name, 'go_live', p.go_live, 'created_at', p.created_at,
      'lead', (select full_name from employees where id = p.lead_id),
      'total', (select count(*) from task_project_items i where i.project_id = p.id),
      'done', (select count(*) from task_project_items i where i.project_id = p.id and cardinality(i.owners) > 0
                 and not exists (select 1 from unnest(i.owners) o(eid) where not exists (
                   select 1 from task_items t where t.project_item_id = i.id and t.employee_id = o.eid and t.status = 'approved'))),
      'late', (select count(*) from task_project_items i where i.project_id = p.id and i.due_on < task_today()
                 and exists (select 1 from task_items t where t.project_item_id = i.id and t.status = 'open'))) x
    from task_projects p
    where task_project_can(p.id)
  ) s
$$;

create or replace function public.task_project_get(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p task_projects;
begin
  if not task_project_can(p_project) then raise exception 'This project is not shared with you'; end if;
  select * into p from task_projects where id = p_project;
  return jsonb_build_object(
    'id', p.id, 'name', p.name, 'go_live', p.go_live, 'lead_id', p.lead_id,
    'lead', (select full_name from employees where id = p.lead_id),
    'can_edit', p.lead_id = current_employee_id() or p.created_by = current_employee_id(),
    'is_lead', p.lead_id = current_employee_id(),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'ecode', e.ecode) order by e.full_name)
                from task_project_members m join employees e on e.id = m.employee_id where m.project_id = p.id), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(task_project_item_json(i) order by i.sort, i.created_at) from task_project_items i where i.project_id = p.id), '[]'::jsonb));
end $$;

create or replace function public.task_project_save(p_id uuid, p_name text, p_lead uuid, p_go_live date, p_members uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := current_employee_id(); v_id uuid := p_id; p task_projects; x uuid;
begin
  if not task_project_open() then raise exception 'Projects are not open for you yet'; end if;
  if coalesce(btrim(p_name), '') = '' then raise exception 'Give the project a name'; end if;
  if length(btrim(p_name)) > 120 then raise exception 'Keep the name under 120 characters'; end if;
  if p_lead is null then raise exception 'Choose the project lead'; end if;
  if not task_project_tester(p_lead) then raise exception 'Only test logins can be in a project for now'; end if;
  foreach x in array coalesce(p_members, '{}') loop
    if not task_project_tester(x) then raise exception 'Only test logins can be in a project for now'; end if;
  end loop;
  if v_id is null then
    insert into task_projects (name, lead_id, go_live, created_by) values (btrim(p_name), p_lead, p_go_live, me) returning id into v_id;
  else
    select * into p from task_projects where id = v_id for update;
    if p.id is null then raise exception 'That project is gone'; end if;
    if p.lead_id <> me and p.created_by is distinct from me then raise exception 'Only the lead or whoever made it can change the project'; end if;
    update task_projects set name = btrim(p_name), lead_id = p_lead, go_live = p_go_live where id = v_id;
    -- A new lead approves the open tasks from here on.
    if p.lead_id <> p_lead then
      update task_items t set assigned_by = p_lead from task_project_items i
       where t.project_item_id = i.id and i.project_id = v_id and t.status <> 'approved';
    end if;
  end if;
  delete from task_project_members where project_id = v_id and employee_id <> all (coalesce(p_members, '{}'));
  insert into task_project_members (project_id, employee_id)
    select v_id, m from unnest(coalesce(p_members, '{}')) m on conflict do nothing;
  return v_id;
end $$;

/* Owners' tasks follow the project task: made for a new owner once there is a due date, changed while open, removed with the owner. */
create or replace function public.task_project_sync(p_item uuid)
returns void language plpgsql security definer set search_path = public as $$
declare i task_project_items; p task_projects; o uuid; v_id uuid; v_release date;
begin
  select * into i from task_project_items where id = p_item;
  select * into p from task_projects where id = i.project_id;
  -- Owners taken off, or no due date any more: their task goes unless they already finished it.
  delete from task_items t where t.project_item_id = i.id and t.status = 'open'
     and (i.due_on is null or t.employee_id <> all (i.owners));
  if i.due_on is null then return; end if;
  v_release := least(greatest(coalesce(i.start_on, task_today()), task_today()), greatest(i.due_on, task_today()));
  update task_items set title = i.title, details = i.details, due_on = i.due_on, criticality = i.priority, updated_at = now()
   where project_item_id = i.id and status <> 'approved'
     and (title, coalesce(details, ''), due_on, criticality) is distinct from (i.title, coalesce(i.details, ''), i.due_on, i.priority);
  foreach o in array i.owners loop
    if not exists (select 1 from task_items t where t.project_item_id = i.id and t.employee_id = o) then
      insert into task_items (employee_id, title, details, due_on, criticality, created_by, assigned_by, remarks, release_on, project_item_id)
      values (o, i.title, i.details, i.due_on, i.priority, current_employee_id(), p.lead_id, p.name, v_release, i.id)
      returning id into v_id;
      insert into task_events (task_id, kind, by_id, note) values (v_id, 'assigned', current_employee_id(), p.name);
    end if;
  end loop;
end $$;

create or replace function public.task_project_item_save(
  p_id uuid, p_project uuid, p_dept text, p_category text, p_title text, p_details text,
  p_priority text, p_start date, p_due date, p_owners uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id; x uuid; v_owners uuid[];
begin
  if not task_project_can(p_project) then raise exception 'This project is not shared with you'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'Give the task a name'; end if;
  if length(btrim(p_title)) > 200 then raise exception 'Keep the task name under 200 characters'; end if;
  if p_priority not in ('critical', 'moderate', 'non_critical') then raise exception 'Choose the priority'; end if;
  if p_start is not null and p_due is not null and p_due < p_start then raise exception 'The due date cannot be before the start'; end if;
  select coalesce(array_agg(distinct u), '{}') into v_owners from unnest(coalesce(p_owners, '{}')) u;
  if cardinality(v_owners) > 10 then raise exception 'At most 10 owners for one task'; end if;
  foreach x in array v_owners loop
    if not exists (select 1 from task_project_people('') pp where pp.id = x) then
      raise exception '% cannot be given project tasks yet', coalesce((select full_name from employees where id = x), 'Somebody chosen');
    end if;
  end loop;
  if v_id is null then
    insert into task_project_items (project_id, dept, category, title, details, priority, start_on, due_on, owners, created_by, sort)
    values (p_project, btrim(coalesce(p_dept, '')), btrim(coalesce(p_category, '')), btrim(p_title), nullif(btrim(coalesce(p_details, '')), ''),
            p_priority, p_start, p_due, v_owners, current_employee_id(),
            coalesce((select max(sort) + 1 from task_project_items where project_id = p_project), 0))
    returning id into v_id;
  else
    update task_project_items set dept = btrim(coalesce(p_dept, '')), category = btrim(coalesce(p_category, '')), title = btrim(p_title),
           details = nullif(btrim(coalesce(p_details, '')), ''), priority = p_priority, start_on = p_start, due_on = p_due,
           owners = v_owners, updated_at = now()
     where id = v_id and project_id = p_project;
    if not found then raise exception 'That task is gone'; end if;
  end if;
  perform task_project_sync(v_id);
  return v_id;
end $$;

create or replace function public.task_project_item_delete(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare i task_project_items;
begin
  select * into i from task_project_items where id = p_id;
  if i.id is null or not task_project_can(i.project_id) then raise exception 'That task is gone'; end if;
  delete from task_items where project_item_id = i.id and status = 'open';
  delete from task_project_items where id = i.id;
end $$;

/* The tracker Excel: Dept | Category | Task | Owner | Priority | Planned Start | Planned End. Owners are picked after. */
create or replace function public.task_project_import(p_project uuid, p_rows jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0; base int;
begin
  if not task_project_can(p_project) then raise exception 'This project is not shared with you'; end if;
  if jsonb_array_length(coalesce(p_rows, '[]')) > 500 then raise exception 'At most 500 tasks at a time'; end if;
  select coalesce(max(sort) + 1, 0) into base from task_project_items where project_id = p_project;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    if coalesce(btrim(r->>'title'), '') = '' then continue; end if;
    insert into task_project_items (project_id, dept, category, title, priority, start_on, due_on, owner_hint, created_by, sort)
    values (p_project, left(btrim(coalesce(r->>'dept', '')), 60), left(btrim(coalesce(r->>'category', '')), 80), left(btrim(r->>'title'), 200),
            case lower(coalesce(r->>'priority', '')) when 'high' then 'critical' when 'low' then 'non_critical' else 'moderate' end,
            nullif(r->>'start_on', '')::date, nullif(r->>'due_on', '')::date, nullif(left(btrim(coalesce(r->>'owner', '')), 120), ''),
            current_employee_id(), base + n);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.task_project_delete(p_project uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p task_projects;
begin
  select * into p from task_projects where id = p_project;
  if p.id is null or not task_project_open() or (p.lead_id <> current_employee_id() and p.created_by is distinct from current_employee_id()) then
    raise exception 'Only the lead or whoever made it can delete the project';
  end if;
  delete from task_items t using task_project_items i where t.project_item_id = i.id and i.project_id = p.id and t.status = 'open';
  delete from task_projects where id = p.id;
end $$;

/* The project and department of my own tasks, for the tag in My Task. */
create or replace function public.task_project_tags()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(t.id, jsonb_build_object('project', p.name, 'dept', i.dept)), '{}'::jsonb)
  from task_items t join task_project_items i on i.id = t.project_item_id join task_projects p on p.id = i.project_id
  where task_has_access() and (t.employee_id = current_employee_id() or t.assigned_by = current_employee_id())
$$;

do $$ declare f text; begin
  foreach f in array array['task_project_tester(uuid)', 'task_project_open()', 'task_project_can(uuid)', 'task_project_people(text)',
    'task_project_item_json(task_project_items)', 'task_project_list()', 'task_project_get(uuid)',
    'task_project_save(uuid,text,uuid,date,uuid[])', 'task_project_sync(uuid)',
    'task_project_item_save(uuid,uuid,text,text,text,text,text,date,date,uuid[])', 'task_project_item_delete(uuid)',
    'task_project_import(uuid,jsonb)', 'task_project_delete(uuid)', 'task_project_tags()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke execute on function public.task_project_sync(uuid) from authenticated;
  revoke execute on function public.task_project_item_json(task_project_items) from authenticated;
end $$;
