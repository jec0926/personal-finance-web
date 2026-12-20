-- =========================================================
-- Gmail 자동 수집 이력
--  메일 한 통(첨부 1개)당 한 행. 이미 처리한 메일은 다시 내려받지 않는다.
--  FAILED는 다음 실행 때 다시 시도한다.
-- =========================================================

create table if not exists public.banksalad_mail_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  message_key text not null,
  received_at timestamptz,
  subject text,
  attachment_filename text,
  status text not null check (status in ('IMPORTED', 'DUPLICATE', 'FAILED')),
  batch_id uuid references public.upload_batches(id) on delete set null,
  inserted_count integer,
  error_message text,
  attempt_count integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, message_key)
);

create index if not exists idx_banksalad_mail_imports_user_created
  on public.banksalad_mail_imports (user_id, created_at desc);

alter table public.banksalad_mail_imports enable row level security;
