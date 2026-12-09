-- mt_0026 (the user, 9 Dec: "in my task, can we add attachments? any attachment" ... "ok build max 5 mb per task").
-- Any file can go with a new task (added or assigned) or with an update (comment). All the files of one task,
-- the task's own and every update's, come to at most 5 MB together. Photos are shrunk on the phone first.
--
-- A file is uploaded into the uploader's own folder of the private bucket task-files (<auth uid>/<random>/<name>),
-- then handed to task_add / task_assign / task_comment, which check it is theirs, read its real size from storage
-- and record it in task_files. One upload assigned to many people is one file recorded on each task.
-- Who sees the task sees its files (task_can_see); the person who added a file removes it while the task is open.

-- ---------------------------------------------------------------------------
-- Where files are kept
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit)
values ('task-files', 'task-files', false, 5242880)
on conflict (id) do update set public = false, file_size_limit = 5242880;

create table if not exists public.task_files (
  id        uuid primary key default gen_random_uuid(),
  task_id   uuid not null references public.task_items(id) on delete cascade,
  event_id  uuid references public.task_events(id) on delete cascade,
  path      text not null,
  name      text not null,
  size      bigint not null check (size >= 0),
  mime      text,
  by_id     uuid references public.employees(id) on delete set null,
  at        timestamptz not null default clock_timestamp()
);
create index if not exists task_files_task on public.task_files (task_id, at);
create index if not exists task_files_path on public.task_files (path);

alter table public.task_files enable row level security;
revoke all on public.task_files from public, anon, authenticated;
grant select on public.task_files to authenticated;
grant all on public.task_files to service_role;
drop policy if exists task_files_read on public.task_files;
create policy task_files_read on public.task_files for select to authenticated
  using (exists (select 1 from public.task_items t where t.id = task_id and task_can_see(t.employee_id)));

-- Storage: upload and remove only in your own folder; read your own, or a file recorded on a task you can see.
-- Each rule is an id/path lookup, cheap per file (storage rules run per object).
drop policy if exists task_files_insert on storage.objects;
create policy task_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'task-files' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists task_files_select on storage.objects;
create policy task_files_select on storage.objects for select to authenticated
  using (bucket_id = 'task-files' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from public.task_files f join public.task_items t on t.id = f.task_id
               where f.path = storage.objects.name and task_can_see(t.employee_id))));
drop policy if exists task_files_delete on storage.objects;
create policy task_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'task-files' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- Recording files on a task (called inside task_add / task_assign / task_comment only)
-- ---------------------------------------------------------------------------

-- p_files: [{path, name}]. Each must be the caller's own upload; size and type are read from storage.
create or replace function public.task_attach_files(p_task_id uuid, p_event_id uuid, p_files jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  me uuid := current_employee_id();
  v_uid text := auth.uid()::text;
  f jsonb; v_path text; v_name text; o record; v_total bigint;
begin
  if p_files is null or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 then return; end if;
  if jsonb_array_length(p_files) > 10 then raise exception 'Attach at most 10 files at a time'; end if;
  for f in select * from jsonb_array_elements(p_files) loop
    v_path := coalesce(f->>'path', '');
    v_name := left(nullif(btrim(coalesce(f->>'name', '')), ''), 200);
    if v_uid is null or split_part(v_path, '/', 1) <> v_uid then raise exception 'That file was not uploaded by you'; end if;
    select (metadata->>'size')::bigint as size, metadata->>'mimetype' as mime into o
      from storage.objects where bucket_id = 'task-files' and name = v_path;
    if not found then raise exception 'A file did not finish uploading. Attach it again.'; end if;
    insert into task_files (task_id, event_id, path, name, size, mime, by_id)
    values (p_task_id, p_event_id, v_path, coalesce(v_name, regexp_replace(v_path, '^.*/', '')), coalesce(o.size, 0), o.mime, me);
  end loop;
  select sum(size) into v_total from task_files where task_id = p_task_id;
  if v_total > 5242880 then
    raise exception 'Files on a task can be 5 MB in all. This would make it % MB.', round(v_total / 1048576.0, 1);
  end if;
end $function$;
revoke all on function public.task_attach_files(uuid, uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- task_add / task_assign / task_comment take files
-- ---------------------------------------------------------------------------

drop function if exists public.task_add(text, text, date, text, time without time zone, boolean, jsonb);
CREATE OR REPLACE FUNCTION public.task_add(p_title text, p_details text, p_due_on date, p_criticality text, p_due_at time without time zone DEFAULT NULL::time without time zone, p_notify_manager boolean DEFAULT false, p_mail jsonb DEFAULT NULL::jsonb, p_files jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := current_employee_id(); v_id uuid; m record;
begin
  if me is null or not task_has_access() then raise exception 'My Task has not been given to you yet'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'Give the task a name'; end if;
  if length(btrim(p_title)) > 200 then raise exception 'Keep the task name under 200 characters'; end if;
  if length(p_details) > 4000 then raise exception 'Keep the description under 4000 characters'; end if;
  perform task_check_due(p_due_on);
  if p_due_at is not null and ((p_due_on + p_due_at) at time zone 'Asia/Kolkata') <= now() then
    raise exception 'That due time has passed';
  end if;
  if task_criticality_word(p_criticality) is null then raise exception 'Choose how critical the task is'; end if;
  if coalesce(p_notify_manager, false) and (select reporting_manager_id from employees where id = me) is null then
    raise exception 'You have no manager on record to notify';
  end if;
  select * into m from task_mail_fields(p_mail);
  insert into task_items (employee_id, title, details, due_on, due_at, notify_manager, criticality, created_by, mail_link, mail_subject, mail_from)
  values (me, btrim(p_title), nullif(btrim(p_details), ''), p_due_on, p_due_at, coalesce(p_notify_manager, false), p_criticality, me, m.link, m.subject, m.sender)
  returning id into v_id;
  insert into task_events (task_id, kind, by_id) values (v_id, 'created', me);
  perform task_attach_files(v_id, null, p_files);
  return v_id;
end $function$;
revoke all on function public.task_add(text, text, date, text, time without time zone, boolean, jsonb, jsonb) from public, anon;
grant execute on function public.task_add(text, text, date, text, time without time zone, boolean, jsonb, jsonb) to authenticated;

drop function if exists public.task_assign(uuid[], text, text, date, text, text, date, time without time zone, jsonb);
CREATE OR REPLACE FUNCTION public.task_assign(p_people uuid[], p_title text, p_details text, p_due_on date, p_criticality text, p_remarks text, p_release_on date DEFAULT NULL::date, p_due_at time without time zone DEFAULT NULL::time without time zone, p_mail jsonb DEFAULT NULL::jsonb, p_files jsonb DEFAULT NULL::jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := current_employee_id();
  v_title text := btrim(coalesce(p_title, ''));
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
  v_person uuid; v_id uuid; n integer := 0;
  v_release date := coalesce(p_release_on, task_today());
  m record;
begin
  if me is null or not task_has_access() then raise exception 'My Task has not been given to you yet'; end if;
  if coalesce(cardinality(p_people), 0) = 0 then raise exception 'Choose who the task is for'; end if;
  if cardinality(p_people) > 500 then raise exception 'Assign to at most 500 people at a time'; end if;
  if v_title = '' then raise exception 'Give the task a name'; end if;
  if length(v_title) > 200 then raise exception 'Keep the task name under 200 characters'; end if;
  if length(v_details) > 4000 then raise exception 'Keep the description under 4000 characters'; end if;
  if length(v_remarks) > 2000 then raise exception 'Keep the remarks under 2000 characters'; end if;
  perform task_check_due(p_due_on);
  if v_release < task_today() then raise exception 'The scheduled date cannot be before today'; end if;
  if p_due_on < v_release then raise exception 'The due date cannot be before the scheduled date'; end if;
  -- A due time (mt_0022): not passed already, and after the task reaches them at 9 AM on the scheduled date.
  if p_due_at is not null and ((p_due_on + p_due_at) at time zone 'Asia/Kolkata') <= now() then
    raise exception 'That due time has passed';
  end if;
  if p_due_at is not null and p_due_on = v_release and p_due_at <= time '09:00' then
    raise exception 'The task reaches them at 9 AM, so the due time must be after 9 AM';
  end if;
  if task_criticality_word(p_criticality) is null then raise exception 'Choose how critical the task is'; end if;
  select * into m from task_mail_fields(p_mail);
  foreach v_person in array (select array_agg(distinct x) from unnest(p_people) x) loop
    if not exists (select 1 from task_people() p where p.id = v_person) then
      raise exception '% does not report to you, or does not have My Task',
        coalesce((select full_name from employees where id = v_person), 'Somebody chosen');
    end if;
    insert into task_items (employee_id, title, details, due_on, due_at, criticality, created_by, assigned_by, remarks, release_on, mail_link, mail_subject, mail_from)
    values (v_person, v_title, v_details, p_due_on, p_due_at, p_criticality, me, me, v_remarks, v_release, m.link, m.subject, m.sender)
    returning id into v_id;
    insert into task_events (task_id, kind, by_id, note) values (v_id, 'assigned', me, v_remarks);
    perform task_attach_files(v_id, null, p_files);
    n := n + 1;
  end loop;
  -- Released now (for today, after 9 AM): mailed at once rather than at the next five-minute round (mt_0012).
  if ((v_release + time '09:00') at time zone 'Asia/Kolkata') <= now() then perform task_mail_call(); end if;
  return n;
end $function$;
revoke all on function public.task_assign(uuid[], text, text, date, text, text, date, time without time zone, jsonb, jsonb) from public, anon;
grant execute on function public.task_assign(uuid[], text, text, date, text, text, date, time without time zone, jsonb, jsonb) to authenticated;

-- An update may be files alone: then its note is empty.
drop function if exists public.task_comment(uuid, text);
CREATE OR REPLACE FUNCTION public.task_comment(p_task_id uuid, p_note text, p_files jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  t task_items := task_lock(p_task_id); me uuid := current_employee_id(); v_note text := btrim(coalesce(p_note, ''));
  v_has_files boolean := p_files is not null and jsonb_typeof(p_files) = 'array' and jsonb_array_length(p_files) > 0;
  v_event uuid;
begin
  if t.employee_id = me and t.status <> 'open' then raise exception 'Comments are closed once you mark the task complete'; end if;
  if v_note = '' and not v_has_files then raise exception 'Write the comment first'; end if;
  if length(v_note) > 2000 then raise exception 'Keep the comment under 2000 characters'; end if;
  insert into task_events (task_id, kind, by_id, note) values (t.id, 'comment', me, nullif(v_note, '')) returning id into v_event;
  perform task_attach_files(t.id, v_event, p_files);
  perform task_mark_seen(t.id, me);
end $function$;
revoke all on function public.task_comment(uuid, text, jsonb) from public, anon;
grant execute on function public.task_comment(uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Reading and removing
-- ---------------------------------------------------------------------------

create or replace function public.task_file_list(p_task_id uuid)
 returns table(id uuid, event_id uuid, path text, name text, size bigint, mime text, by_id uuid, by_name text, at timestamptz)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select f.id, f.event_id, f.path, f.name, f.size, f.mime, f.by_id, b.full_name, f.at
  from task_files f
  join task_items t on t.id = f.task_id
  left join employees b on b.id = f.by_id
  where f.task_id = p_task_id and task_can_see(t.employee_id)
  order by f.at, f.id
$function$;
revoke all on function public.task_file_list(uuid) from public, anon;
grant execute on function public.task_file_list(uuid) to authenticated;

-- The person who added a file removes it while the task is open. Returns the stored path when no task uses it any
-- more, so the app deletes the upload too; null when another task (the same assignment) still has it.
create or replace function public.task_file_remove(p_file_id uuid)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare f task_files; t task_items; me uuid := current_employee_id();
begin
  select * into f from task_files where id = p_file_id;
  if not found then raise exception 'That file is not there any more'; end if;
  t := task_lock(f.task_id);
  if f.by_id is distinct from me then raise exception 'Only the person who added a file can remove it'; end if;
  if t.status <> 'open' then raise exception 'Files stay once the task is complete'; end if;
  delete from task_files where id = f.id;
  -- An update that was only this file goes with it.
  if f.event_id is not null and not exists (select 1 from task_files where event_id = f.event_id) then
    delete from task_events e where e.id = f.event_id and e.note is null;
  end if;
  if exists (select 1 from task_files where path = f.path) then return null; end if;
  return f.path;
end $function$;
revoke all on function public.task_file_remove(uuid) from public, anon;
grant execute on function public.task_file_remove(uuid) to authenticated;
