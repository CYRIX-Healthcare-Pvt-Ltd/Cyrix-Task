-- mt_0030 (the user, 18 Dec "open for all"): Projects for everybody with My Task. Only people with reportees
-- (or SW admin, or the test logins) make a project; anyone can lead, be a member, own a task or be passed one.

create or replace function public.task_project_person(p_employee uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees e where e.id = p_employee and e.is_active
    and exists (select 1 from employee_modules em where em.employee_id = e.id and em.module_code = 'tasks'))
$$;
-- Kept for old callers: now everybody who can be given a task.
create or replace function public.task_project_tester(p_employee uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select task_project_person(p_employee)
$$;
create or replace function public.task_project_open()
returns boolean language sql stable security definer set search_path = public as $$
  select task_has_access()
$$;
create or replace function public.task_project_maker()
returns boolean language sql stable security definer set search_path = public as $$
  select task_has_access() and (
    exists (select 1 from employees e where e.reporting_manager_id = current_employee_id() and e.is_active)
    or exists (select 1 from employees e where e.id = current_employee_id() and e.ecode in ('E6666', 'E7777', 'E8888', 'E9999'))
    or coalesce(is_sw_admin(), false))
$$;
/* What the menu needs: can I make projects, am I in any. */
create or replace function public.task_project_me()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('make', task_project_maker(), 'in', exists (
    select 1 from task_projects p where p.lead_id = current_employee_id() or p.created_by = current_employee_id()
      or exists (select 1 from task_project_members m where m.project_id = p.id and m.employee_id = current_employee_id())
      or exists (select 1 from task_project_items i join task_items t on t.project_item_id = i.id where i.project_id = p.id and t.employee_id = current_employee_id())))
$$;

CREATE OR REPLACE FUNCTION public.task_project_people(p_q text DEFAULT ''::text)
 RETURNS TABLE(id uuid, full_name text, ecode text, designation text, function_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select e.id, e.full_name, e.ecode, e.designation, e.function_name
  from employees e
  where task_project_open() and e.is_active
    and exists (select 1 from employee_modules em where em.employee_id = e.id and em.module_code = 'tasks')
    and (coalesce(btrim(p_q), '') = '' or e.full_name ilike '%' || btrim(p_q) || '%' or e.ecode ilike '%' || btrim(p_q) || '%')
  order by e.full_name
  limit 40
$function$
;

CREATE OR REPLACE FUNCTION public.task_project_save(p_id uuid, p_name text, p_lead uuid, p_go_live date, p_members uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); v_id uuid := p_id; p task_projects; x uuid;
begin
  if not task_project_open() then raise exception 'Projects are not open for you yet'; end if;
  if coalesce(btrim(p_name), '') = '' then raise exception 'Give the project a name'; end if;
  if length(btrim(p_name)) > 120 then raise exception 'Keep the name under 120 characters'; end if;
  if p_lead is null then raise exception 'Choose the project lead'; end if;
  if not task_project_person(p_lead) then raise exception 'The lead needs My Task'; end if;
  foreach x in array coalesce(p_members, '{}') loop
    if not task_project_person(x) then raise exception 'Everybody added needs My Task'; end if;
  end loop;
  if v_id is null then
    if not task_project_maker() then raise exception 'Only people with reportees can make a project'; end if;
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
end $function$
;

CREATE OR REPLACE FUNCTION public.task_project_item_save(p_id uuid, p_project uuid, p_dept text, p_category text, p_title text, p_details text, p_priority text, p_start date, p_due date, p_owners uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    if not task_project_person(x) then
      raise exception '% cannot be given project tasks yet', coalesce((select full_name from employees where id = x), 'Somebody chosen');
    end if;
  end loop;
  -- The department is the first owner's cost centre (the user, 18 Dec); typed only for a task with no owner.
  if cardinality(v_owners) > 0 then
    select coalesce(nullif(btrim(e.function_name), ''), btrim(coalesce(p_dept, ''))) into p_dept from employees e where e.id = v_owners[1];
  end if;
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
end $function$
;

CREATE OR REPLACE FUNCTION public.task_project_import(p_project uuid, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r jsonb; n int := 0; base int; v_owners uuid[]; v_dept text; v_bad text; v_id uuid;
begin
  if not task_project_can(p_project) then raise exception 'This project is not shared with you'; end if;
  if jsonb_array_length(coalesce(p_rows, '[]')) > 500 then raise exception 'At most 500 tasks at a time'; end if;
  select coalesce(max(sort) + 1, 0) into base from task_project_items where project_id = p_project;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    if coalesce(btrim(r->>'title'), '') = '' then continue; end if;
    -- Owners by E-code, several split by commas; the department is the first owner's cost centre.
    select array_agg(pp.id order by x.n), string_agg(x.code, ', ') filter (where pp.id is null)
      into v_owners, v_bad
      from unnest(regexp_split_to_array(upper(coalesce(r->>'ecodes', '')), '[\s,;/]+')) with ordinality x(code, n)
      left join (select e.id, e.full_name, e.ecode, e.designation, e.function_name from employees e where task_project_person(e.id)) pp on upper(pp.ecode) = x.code
     where x.code <> '';
    if v_bad is not null then raise exception 'Row "%": % not found, or cannot be given project tasks', left(r->>'title', 60), v_bad; end if;
    v_owners := coalesce(v_owners, '{}');
    v_dept := left(btrim(coalesce(r->>'dept', '')), 60);
    if cardinality(v_owners) > 0 then
      select coalesce(nullif(btrim(e.function_name), ''), v_dept) into v_dept from employees e where e.id = v_owners[1];
    end if;
    insert into task_project_items (project_id, dept, category, title, details, priority, start_on, due_on, owners, owner_hint, created_by, sort)
    values (p_project, v_dept, left(btrim(coalesce(r->>'category', '')), 80), left(btrim(r->>'title'), 200),
            nullif(left(btrim(coalesce(r->>'details', '')), 4000), ''),
            case lower(coalesce(r->>'priority', '')) when 'high' then 'critical' when 'low' then 'non_critical' else 'moderate' end,
            nullif(r->>'start_on', '')::date, nullif(r->>'due_on', '')::date, v_owners,
            nullif(left(btrim(coalesce(r->>'owner', '')), 120), ''), current_employee_id(), base + n)
    returning id into v_id;
    perform task_project_sync(v_id);
    n := n + 1;
  end loop;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.task_pass(p_task_id uuid, p_to uuid, p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t task_items := task_lock(p_task_id); me uuid := current_employee_id(); i task_project_items; v_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if t.employee_id is distinct from me then raise exception 'Only the task''s owner can pass it on'; end if;
  if t.project_item_id is null then raise exception 'Only a project task can be passed on'; end if;
  if t.passed_to is not null then raise exception 'This task is already passed on'; end if;
  if t.status <> 'open' then raise exception 'A completed task cannot be passed on'; end if;
  if p_to is null or p_to = me then raise exception 'Choose who takes it'; end if;
  if not task_project_person(p_to) then raise exception 'That person cannot be given project tasks yet'; end if;
  if length(v_note) > 2000 then raise exception 'Keep the note under 2000 characters'; end if;
  select * into i from task_project_items where id = t.project_item_id for update;
  if p_to = any (i.owners) then raise exception '% already has this task', (select full_name from employees where id = p_to); end if;
  insert into task_items (employee_id, title, details, due_on, due_at, criticality, created_by, assigned_by, remarks, release_on, project_item_id, passed_from)
  values (p_to, t.title, t.details, t.due_on, t.due_at, t.criticality, me, t.assigned_by,
          'Passed by ' || (select full_name from employees where id = me) || coalesce(' · ' || v_note, ''),
          task_today(), t.project_item_id, me)
  returning id into v_id;
  insert into task_events (task_id, kind, by_id, note) values (v_id, 'assigned', me, 'Passed by ' || (select full_name from employees where id = me) || coalesce(': ' || v_note, ''));
  update task_items set passed_to = p_to, passed_at = now(), updated_at = now() where id = t.id;
  insert into task_events (task_id, kind, by_id, note) values (t.id, 'passed', me, 'To ' || (select full_name from employees where id = p_to) || coalesce(': ' || v_note, ''));
  update task_project_items set owners = array_replace(owners, me, p_to), updated_at = now() where id = i.id;
  return v_id;
end $function$
;

do $$ declare f text; begin
  foreach f in array array['task_project_person(uuid)', 'task_project_maker()', 'task_project_me()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
