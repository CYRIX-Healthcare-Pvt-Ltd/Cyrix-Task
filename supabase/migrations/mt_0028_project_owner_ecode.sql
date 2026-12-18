-- mt_0028 (the user, 18 Dec): the template has Owner ECODE and Description; the department is the first owner's cost centre
-- (function_name), so neither the form nor the Excel asks for it. Uploaded rows with owners and a due date reach them at once.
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
end $$;

create or replace function public.task_project_import(p_project uuid, p_rows jsonb)
returns integer language plpgsql security definer set search_path = public as $$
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
      left join task_project_people('') pp on upper(pp.ecode) = x.code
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
end $$;

-- Owners carry their function, shown beside the name (the user, 18 Dec: "Adrian · IT").
create or replace function public.task_project_item_json(i task_project_items)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', i.id, 'dept', i.dept, 'category', i.category, 'title', i.title, 'details', i.details, 'priority', i.priority,
    'start_on', i.start_on, 'due_on', i.due_on, 'owner_hint', i.owner_hint, 'sort', i.sort,
    'owners', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'ecode', e.ecode, 'function', e.function_name,
               'task_id', t.id, 'status', t.status, 'progress', t.progress, 'done_at', t.done_at, 'done_note', t.done_note) order by o.n)
      from unnest(i.owners) with ordinality o(eid, n)
      join employees e on e.id = o.eid
      left join task_items t on t.project_item_id = i.id and t.employee_id = o.eid), '[]'::jsonb))
$$;

