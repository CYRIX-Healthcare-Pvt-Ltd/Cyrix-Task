-- mt_0031 (the user, 18 Dec): mails wait until the project is quiet 30 minutes; the project lead gets one summary mail of the tasks sent out together (owner, task,
-- priority, dates); progress = how many people, reminder_no = how many tasks. Owners' mails unchanged.

CREATE OR REPLACE FUNCTION public.task_mail_claim(p_limit integer DEFAULT 40)
 RETURNS TABLE(kind text, id uuid, email text, first_name text, title text, details text, due_on date, criticality text, remarks text, by_name text, by_ecode text, progress integer, reminder_no integer, note text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare lim integer := greatest(1, least(coalesce(p_limit, 40), 200)); n integer; k integer; ids uuid[];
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

  -- Project tasks (mt_0029): one mail per person per project, every task listed. Waits for 30 quiet minutes, so tasks entered
  -- in one sitting are mailed together. title = project, details = the tasks as JSON, reminder_no = how many.
  with c as (
    select t.id from task_items t join task_project_items i on i.id = t.project_item_id
     where t.assigned_by is not null and t.mailed_at is null and t.status = 'open' and t.passed_from is null
       and ((t.release_on + time '09:00') at time zone 'Asia/Kolkata') <= now()
       -- Sent once the project has been quiet 30 minutes: nothing new added, so a lead still entering tasks gets one round.
       and not exists (select 1 from task_items t2 join task_project_items i2 on i2.id = t2.project_item_id
                        where i2.project_id = i.project_id and t2.mailed_at is null and t2.passed_from is null
                          and t2.created_at > now() - interval '30 minutes')
     order by t.created_at limit 500
     for update of t skip locked
  ), u as (
    update task_items t set mailed_at = now() from c where t.id = c.id returning t.id
  )
  select array_agg(u.id) into ids from u;
  if ids is not null then
    return query
    select 'project'::text, (array_agg(u.id order by u.created_at))[1], nullif(btrim(o.work_email), ''), split_part(o.full_name, ' ', 1),
           p.name, jsonb_agg(jsonb_build_object('title', u.title, 'details', u.details, 'priority', u.criticality, 'start', i.start_on, 'due', u.due_on, 'category', i.category)
             order by array_position(array['critical','moderate','non_critical'], u.criticality), u.due_on)::text,
           min(u.due_on), 'moderate'::text, p.go_live::text, a.full_name, a.ecode, 0, count(*)::int, null::text
    from task_items u join task_project_items i on i.id = u.project_item_id join task_projects p on p.id = i.project_id
    join employees o on o.id = u.employee_id left join employees a on a.id = p.lead_id
    where u.id = any (ids)
    group by u.employee_id, o.work_email, o.full_name, p.id, p.name, p.go_live, a.full_name, a.ecode;
    get diagnostics k = row_count;
    n := n + k;
    -- The lead's one summary of what went out (the user, 18 Dec), unless the lead was the only owner.
    return query
    select 'project_lead'::text, (array_agg(u.id order by u.created_at))[1], nullif(btrim(a.work_email), ''), split_part(a.full_name, ' ', 1),
           p.name, jsonb_agg(jsonb_build_object('owner', o.full_name, 'title', u.title, 'priority', u.criticality, 'start', i.start_on, 'due', u.due_on, 'category', i.category)
             order by o.full_name, array_position(array['critical','moderate','non_critical'], u.criticality), u.due_on)::text,
           min(u.due_on), 'moderate'::text, p.go_live::text, a.full_name, a.ecode, count(distinct u.employee_id)::int, count(*)::int, null::text
    from task_items u join task_project_items i on i.id = u.project_item_id join task_projects p on p.id = i.project_id
    join employees o on o.id = u.employee_id join employees a on a.id = p.lead_id
    where u.id = any (ids)
    group by p.id, p.name, p.go_live, a.work_email, a.full_name, a.ecode
    having bool_or(u.employee_id <> p.lead_id);
    get diagnostics k = row_count;
    n := n + k;
  end if;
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
