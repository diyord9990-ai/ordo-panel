-- ORDO TECH: схема БД. Выполнить целиком в Supabase → SQL Editor.

create extension if not exists pg_trgm;

-- Сотрудники (связаны с Supabase Auth)
create table operators (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null
);

-- Диалоги
create table dialogs (
  id bigserial primary key,
  telegram_chat_id bigint not null unique,
  client_name text not null default 'Клиент',
  assignee uuid references operators(id),
  status text not null default 'open' check (status in ('open','closed')),
  last_message_text text,
  last_message_at timestamptz not null default now(),
  unread_count int not null default 0,
  waiting_reply boolean not null default false,
  bot_blocked boolean not null default false,
  created_at timestamptz not null default now()
);
create index dialogs_last_idx on dialogs (last_message_at desc);
create index dialogs_name_trgm on dialogs using gin (client_name gin_trgm_ops);

-- Сообщения
create table messages (
  id bigserial primary key,
  dialog_id bigint not null references dialogs(id) on delete cascade,
  telegram_message_id bigint,
  direction text not null check (direction in ('in','out')),
  type text not null default 'text' check (type in ('text','photo','document','voice','note')),
  text text,
  file_path text,
  file_name text,
  reply_to bigint references messages(id),
  author_id uuid references operators(id),
  status text not null default 'sent' check (status in ('sending','sent','error')),
  error text,
  edited boolean not null default false,
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);
-- Защита от дублей: Telegram повторяет доставку webhook
create unique index messages_in_dedup
  on messages (dialog_id, telegram_message_id) where direction = 'in';
create index messages_history_idx on messages (dialog_id, created_at desc);
create index messages_text_trgm on messages using gin (text gin_trgm_ops);

-- Быстрые ответы
create table quick_replies (
  id bigserial primary key,
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);

-- Метки
create table labels (
  id bigserial primary key,
  name text not null unique,
  color text not null default '#888888'
);
create table dialog_labels (
  dialog_id bigint references dialogs(id) on delete cascade,
  label_id bigint references labels(id) on delete cascade,
  primary key (dialog_id, label_id)
);

-- Напоминания
create table reminders (
  id bigserial primary key,
  dialog_id bigint references dialogs(id) on delete cascade,
  operator_id uuid references operators(id),
  remind_at timestamptz not null,
  text text,
  done boolean not null default false
);

-- Атомарно взять диалог (пункт 19): вернёт строку, только если он был свободен
create or replace function take_dialog(p_dialog bigint)
returns setof dialogs language sql security invoker as $$
  update dialogs set assignee = auth.uid()
  where id = p_dialog and assignee is null
  returning *;
$$;

-- Доступ к таблицам (в новых проектах Supabase не выдаётся автоматически)
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to authenticated, service_role;
grant all on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;
alter default privileges in schema public grant all on tables to authenticated, service_role;
alter default privileges in schema public grant all on sequences to authenticated, service_role;

-- RLS: доступ только вошедшим сотрудникам. Webhook пишет через service_role (обходит RLS).
alter table operators enable row level security;
alter table dialogs enable row level security;
alter table messages enable row level security;
alter table quick_replies enable row level security;
alter table labels enable row level security;
alter table dialog_labels enable row level security;
alter table reminders enable row level security;

create policy staff_all on operators     for all to authenticated using (true) with check (true);
create policy staff_all on dialogs       for all to authenticated using (true) with check (true);
create policy staff_all on messages      for all to authenticated using (true) with check (true);
create policy staff_all on quick_replies for all to authenticated using (true) with check (true);
create policy staff_all on labels        for all to authenticated using (true) with check (true);
create policy staff_all on dialog_labels for all to authenticated using (true) with check (true);
create policy staff_all on reminders     for all to authenticated using (true) with check (true);

-- Realtime для списка диалогов и сообщений
alter publication supabase_realtime add table dialogs, messages;

-- Хранилище файлов (пункт 11)
insert into storage.buckets (id, name, public) values ('files', 'files', false)
on conflict (id) do nothing;
create policy staff_read_files on storage.objects
  for select to authenticated using (bucket_id = 'files');
create policy staff_upload_files on storage.objects
  for insert to authenticated with check (bucket_id = 'files');

-- После создания 2 пользователей в Authentication → Users выполнить:
-- insert into operators (id, name) values ('<uuid-1>', 'Айбек'), ('<uuid-2>', 'Алия');
