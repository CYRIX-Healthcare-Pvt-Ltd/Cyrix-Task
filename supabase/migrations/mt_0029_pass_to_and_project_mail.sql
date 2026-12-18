-- mt_0029 (the user, 18 Dec): Pass to, and one mail per person for project tasks given together.
-- Pass to: a project task's owner hands it to anybody (projects have no hierarchy). The new holder gets it as their task;
-- the one who passed it keeps a view-only "Passed on" line with the holder's progress; the project lead still approves.
-- Mail: released project tasks are mailed once per person per project, all tasks in one table; a passed task is mailed on its own.

alter table public.task_items
  add column if not exists passed_to uuid references employees(id) on delete set null,
  add column if not exists passed_from uuid references employees(id) on delete set null,
  add column if not exists passed_at timestamptz;
alter table public.task_events drop constraint if exists task_events_kind_check;
alter table public.task_events add constraint task_events_kind_check check (kind = any (array['created','edited','criticality','due','comment','reminder','done','sent_back','approved','reopened','assigned','progress','overdue','passed']));

CREATE OR REPLACE FUNCTION public.task_list(p_from date, p_to date, p_employee_id uuid DEFAULT NULL::uuid, p_team boolean DEFAULT false)
 RETURNS TABLE(id uuid, employee_id uuid, employee_name text, employee_ecode text, title text, details text, due_on date, due_set_by text, criticality text, criticality_set_by text, status text, done_note text, done_at timestamp with time zone, approved_at timestamp with time zone, approved_by_name text, created_at timestamp with time zone, updated_at timestamp with time zone, reminders integer, last_reminded_at timestamp with time zone, comments integer, sent_back integer, reopened integer, unseen integer, unseen_kinds text[], assigned_by_name text, remarks text, progress integer, release_on date, due_at time without time zone, notify_manager boolean, mail_subject text, mail_link text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (select current_employee_id() as id),
  whose as (
    select e.id from employees e, me
    where task_has_access() and me.id is not null and (
      case
        when p_team then e.id in (select p.id from task_people() p)
        when p_employee_id is not null then e.id = p_employee_id and (e.id = me.id or e.id in (select p.id from task_people() p))
        else e.id = me.id
      end)
  )
  select t.id, t.employee_id, o.full_name, o.ecode,
         t.title, t.details, t.due_on,
         coalesce((select coalesce(split_part(b.full_name, ' ', 1), 'your manager')
            from task_events d left join employees b on b.id = d.by_id
            where d.task_id = t.id and d.kind = 'due' and d.by_id is distinct from t.employee_id
            order by d.at desc limit 1), split_part(asg.full_name, ' ', 1)),
         t.criticality,
         coalesce((select coalesce(split_part(b.full_name, ' ', 1), 'your manager')
            from task_events c left join employees b on b.id = c.by_id
            where c.task_id = t.id and c.kind = 'criticality' and c.by_id is distinct from t.employee_id
            order by c.at desc limit 1), split_part(asg.full_name, ' ', 1)),
         t.status,
         t.done_note, t.done_at, t.approved_at, a.full_name,
         t.created_at, t.updated_at,
         coalesce(ev.reminders, 0), ev.last_reminded_at, coalesce(ev.comments, 0), coalesce(ev.sent_back, 0), coalesce(ev.reopened, 0),
         coalesce(ev.unseen, 0), ev.unseen_kinds,
         asg.full_name, t.remarks, t.progress, t.release_on, t.due_at, t.notify_manager,
         t.mail_subject, case when t.created_by = current_employee_id() then t.mail_link end
  from task_items t
  join whose w on w.id = t.employee_id
   and (not p_team or (select x.reporting_manager_id from employees x where x.id = t.employee_id) = current_employee_id() or t.assigned_by = current_employee_id())
  join employees o on o.id = t.employee_id
  left join employees a on a.id = t.approved_by
  left join employees asg on asg.id = t.assigned_by
  left join lateral (
    select count(*) filter (where e.kind = 'reminder')::int as reminders,
           max(e.at) filter (where e.kind = 'reminder') as last_reminded_at,
           count(*) filter (where e.kind = 'comment')::int as comments,
           count(*) filter (where e.kind = 'sent_back')::int as sent_back,
           count(*) filter (where e.kind = 'reopened')::int as reopened,
           count(*) filter (where e.seen_at is null and e.by_id is distinct from (select id from me)
                              and (e.kind in ('criticality', 'due', 'comment', 'reminder', 'done', 'sent_back', 'approved', 'reopened', 'assigned', 'progress')
                                   or (t.notify_manager and e.kind in ('created', 'overdue'))))::int as unseen,
           array_agg(distinct e.kind) filter (where e.seen_at is null and e.by_id is distinct from (select id from me)
                              and (e.kind in ('criticality', 'due', 'comment', 'reminder', 'done', 'sent_back', 'approved', 'reopened', 'assigned', 'progress')
                                   or (t.notify_manager and e.kind in ('created', 'overdue')))) as unseen_kinds
    from task_events e where e.task_id = t.id
  ) ev on true
  where (t.status <> 'approved' or t.due_on between p_from and p_to)
    -- Passed on (mt_0029): shown in Passed on, not as work.
    and t.passed_to is null
    -- A task assigned for a later day reaches the person at 9 AM that day (mt_0010); their manager sees it from the start.
    and (t.assigned_by is null or ((t.release_on + time '09:00') at time zone 'Asia/Kolkata') <= now() or t.employee_id <> (select id from me))
  order by t.due_on, t.created_at$function$
;

create or replace function public.task_project_sync(p_item uuid)
returns void language plpgsql security definer set search_path = public as $$
declare i task_project_items; p task_projects; o uuid; v_id uuid; v_release date;
begin
  select * into i from task_project_items where id = p_item;
  select * into p from task_projects where id = i.project_id;
  -- Owners taken off, or no due date any more: their task goes unless they already finished it.
  delete from task_items t where t.project_item_id = i.id and t.status = 'open' and t.passed_to is null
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
                 and exists (select 1 from task_items t where t.project_item_id = i.id and t.status = 'open' and t.passed_to is null))) x
    from task_projects p
    where task_project_can(p.id)
  ) s
$$;

create or replace function public.task_project_item_json(i task_project_items)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', i.id, 'dept', i.dept, 'category', i.category, 'title', i.title, 'details', i.details, 'priority', i.priority,
    'start_on', i.start_on, 'due_on', i.due_on, 'owner_hint', i.owner_hint, 'sort', i.sort,
    'owners', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'ecode', e.ecode, 'function', e.function_name,
               'task_id', t.id, 'from', (select f.full_name from employees f where f.id = t.passed_from), 'status', t.status, 'progress', t.progress, 'done_at', t.done_at, 'done_note', t.done_note) order by o.n)
      from unnest(i.owners) with ordinality o(eid, n)
      join employees e on e.id = o.eid
      left join task_items t on t.project_item_id = i.id and t.employee_id = o.eid and t.passed_to is null), '[]'::jsonb))
$$;



/* Adrian hands a project task to Sreemon: Sreemon's task, Adrian's view-only copy, the project's owner list. */
create or replace function public.task_pass(p_task_id uuid, p_to uuid, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare t task_items := task_lock(p_task_id); me uuid := current_employee_id(); i task_project_items; v_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if t.employee_id is distinct from me then raise exception 'Only the task''s owner can pass it on'; end if;
  if t.project_item_id is null then raise exception 'Only a project task can be passed on'; end if;
  if t.passed_to is not null then raise exception 'This task is already passed on'; end if;
  if t.status <> 'open' then raise exception 'A completed task cannot be passed on'; end if;
  if p_to is null or p_to = me then raise exception 'Choose who takes it'; end if;
  if not exists (select 1 from task_project_people('') pp where pp.id = p_to) then raise exception 'That person cannot be given project tasks yet'; end if;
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
end $$;

/* What I passed on, and where it stands with whoever has it now (the end of the chain). */
create or replace function public.task_passed_list()
returns jsonb language sql stable security definer set search_path = public as $$
  with recursive chain as (
    select t.id as start_id, t.id, t.passed_to, 0 as depth from task_items t
     where task_has_access() and t.employee_id = current_employee_id() and t.passed_to is not null
    union all
    select c.start_id, n.id, n.passed_to, c.depth + 1 from chain c
      join task_items n on n.passed_from = (select employee_id from task_items where id = c.id)
                       and n.project_item_id = (select project_item_id from task_items where id = c.id)
                       and n.employee_id = c.passed_to
     where c.depth < 10
  ), last as (select distinct on (start_id) start_id, id from chain order by start_id, depth desc)
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'title', s.title, 'due_on', s.due_on, 'passed_at', s.passed_at,
    'project', p.name, 'dept', i.dept,
    'to', (select full_name from employees where id = s.passed_to),
    'holder', h.full_name, 'status', n.status, 'progress', n.progress, 'done_at', n.done_at) order by s.passed_at desc), '[]'::jsonb)
  from last l
  join task_items s on s.id = l.start_id
  join task_items n on n.id = l.id
  join employees h on h.id = n.employee_id
  join task_project_items i on i.id = s.project_item_id
  join task_projects p on p.id = i.project_id
  where n.status <> 'approved' or n.approved_at > now() - interval '30 days'
$$;

CREATE OR REPLACE FUNCTION public.task_mail_claim(p_limit integer DEFAULT 40)
 RETURNS TABLE(kind text, id uuid, email text, first_name text, title text, details text, due_on date, criticality text, remarks text, by_name text, by_ecode text, progress integer, reminder_no integer, note text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare lim integer := greatest(1, least(coalesce(p_limit, 40), 200)); n integer; k integer;
begin
  -- What was assigned and has reached the person: once each.
  return query
  with c as (
    select t.id from task_items t
     where t.assigned_by is not null and t.mailed_at is null and t.status = 'open'
       and ((t.release_on + time '09:00') at time zone 'Asia/Kolkata') <= now()
       -- Project tasks go in the project mail below, unless passed on (mt_0029).
       and (t.project_item_id is null or t.passed_from is not null)
     order by t.created_at limit lim
     for update skip locked
  ), u as (
    update task_items t set mailed_at = now() from c where t.id = c.id returning t.*
  )
  select 'assigned'::text, u.id, nullif(btrim(o.work_email), ''), split_part(o.full_name, ' ', 1), u.title, u.details, u.due_on,
         u.criticality, u.remarks, a.full_name, a.ecode, u.progress, null::integer, null::text
  from u join employees o on o.id = u.employee_id left join employees a on a.id = u.assigned_by;
  get diagnostics n = row_count;
  if n >= lim then return; end if;

  -- Project tasks (mt_0029): one mail per person per project, every task listed. A minute's wait, so tasks saved
  -- together are mailed together. title = project, details = the tasks as JSON, reminder_no = how many.
  return query
  with c as (
    select t.id, i.project_id from task_items t join task_project_items i on i.id = t.project_item_id
     where t.assigned_by is not null and t.mailed_at is null and t.status = 'open' and t.passed_from is null
       and ((t.release_on + time '09:00') at time zone 'Asia/Kolkata') <= now()
       and t.created_at < now() - interval '1 minute'
     order by t.created_at limit 500
     for update of t skip locked
  ), u as (
    update task_items t set mailed_at = now() from c where t.id = c.id returning t.*, c.project_id
  )
  select 'project'::text, (array_agg(u.id order by u.created_at))[1], nullif(btrim(o.work_email), ''), split_part(o.full_name, ' ', 1),
         p.name, jsonb_agg(jsonb_build_object('title', u.title, 'details', u.details, 'priority', u.criticality, 'start', i.start_on, 'due', u.due_on, 'category', i.category)
           order by array_position(array['critical','moderate','non_critical'], u.criticality), u.due_on)::text,
         min(u.due_on), 'moderate'::text, p.go_live::text, a.full_name, a.ecode, 0, count(*)::int, null::text
  from u join task_project_items i on i.id = u.project_item_id join task_projects p on p.id = u.project_id
  join employees o on o.id = u.employee_id left join employees a on a.id = p.lead_id
  group by u.employee_id, o.work_email, o.full_name, p.id, p.name, p.go_live, a.full_name, a.ecode;
  get diagnostics k = row_count;
  n := n + k;
  if n >= lim then return; end if;

  -- The reminders, on tasks still to do that have reached the person: once each, with which reminder it is.
  return query
  with c as (
    select e.id from task_events e join task_items t on t.id = e.task_id
     where e.kind = 'reminder' and e.mailed_at is null and t.status = 'open'
       and (t.assigned_by is null or ((t.release_on + time '09:00') at time zone 'Asia/Kolkata') <= now())
     order by e.at limit lim - n
     for update of e skip locked
  ), u as (
    update task_events e set mailed_at = now() from c where e.id = c.id returning e.*
  )
  select 'reminder'::text, u.id, nullif(btrim(o.work_email), ''), split_part(o.full_name, ' ', 1), t.title, t.details, t.due_on,
         t.criticality, t.remarks, b.full_name, b.ecode, t.progress,
         (select count(*)::int from task_events r where r.task_id = t.id and r.kind = 'reminder' and r.at <= u.at),
         u.note
  from u join task_items t on t.id = u.task_id join employees o on o.id = t.employee_id left join employees b on b.id = u.by_id;
end $function$
;

do $$ declare f text; begin
  foreach f in array array['task_pass(uuid,uuid,text)', 'task_passed_list()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
