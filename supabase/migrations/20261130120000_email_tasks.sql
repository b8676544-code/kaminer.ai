-- משימות ממייל: מייל מוירטואל מייל עם הנושא "משימה חדשה - עסקית / אישית" הופך למשימה.
-- הקריאה מ-Gmail רצה במנוע הסנכרון (service role). הטבלה מונעת שאותו מייל ייקלט פעמיים.

create table public.email_task_imports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  gmail_message_id text not null,
  task_id uuid references public.tasks (id) on delete set null,
  received_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, gmail_message_id)
);

alter table public.email_task_imports enable row level security;

-- הבעלים רואה את הייבוא שלה. כתיבה רק מהשרת (service role)
create policy email_task_imports_owner_select on public.email_task_imports
  for select to authenticated using (owner_id = (select auth.uid()));

revoke all on public.email_task_imports from anon;
revoke insert, update, delete, truncate on public.email_task_imports from authenticated;

-- מצב הבדיקה האחרונה של המייל
alter table public.calendar_connections
  add column email_checked_at timestamptz,
  add column email_error text;

drop view public.calendar_connection_status;

create view public.calendar_connection_status as
select
  user_id,
  google_email,
  calendar_id,
  calendar_name,
  calendar_selected_at,
  last_synced_at,
  last_sync_attempt_at,
  last_sync_error,
  consecutive_failures,
  email_checked_at,
  email_error,
  created_at
from public.calendar_connections
where user_id = auth.uid();

-- SEC-2: ה-view לקריאה בלבד (יצירה מחדש מאפסת את ההרשאות)
revoke all on public.calendar_connection_status from anon, authenticated;
grant select on public.calendar_connection_status to authenticated;
