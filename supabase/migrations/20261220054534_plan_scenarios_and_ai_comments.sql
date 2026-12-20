-- =========================================================
-- 재무 시뮬레이션: 목표 KPI · 할부/정기 지출 일정 · 시나리오
-- =========================================================

-- 1) KPI 목표: 금융 순자산(동산 제외) 코드와 '언제까지' 목표일 추가
alter table public.kpi_targets drop constraint if exists kpi_targets_kpi_code_check;
alter table public.kpi_targets add constraint kpi_targets_kpi_code_check check (kpi_code in (
  'REVENUE', 'OPEX_NET', 'OPERATING_INCOME', 'NET_INCOME', 'OPERATING_MARGIN',
  'SAVINGS_RATE', 'FIXED_COST_RATIO', 'EMERGENCY_FUND_MONTHS', 'DEBT_TO_ASSET',
  'NET_WORTH', 'NET_WORTH_CHANGE', 'ALLOC_SAVING', 'ALLOC_INVEST', 'CREDIT_SCORE',
  'FINANCIAL_NET_WORTH'
));
alter table public.kpi_targets add column if not exists target_date date;

-- 2) 할부·정기 지출 일정 (끝나는 달이 있으면 그 다음 달부터 비용에서 빠진다)
create table if not exists public.plan_obligations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  kind text not null check (kind in ('INSTALLMENT', 'SUBSCRIPTION', 'OTHER')),
  monthly_amount numeric(14, 0) not null check (monthly_amount > 0),
  start_month date not null check (extract(day from start_month) = 1),
  end_month date check (end_month is null or extract(day from end_month) = 1),
  counterparty text,
  is_active boolean not null default true,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_month is null or end_month >= start_month)
);
create index if not exists idx_plan_obligations_user on public.plan_obligations (user_id, is_active);
alter table public.plan_obligations enable row level security;

-- 3) 시나리오 (가정값은 params JSON: 연봉 인상률, 생활비 조정, 여유자금 배분, 기대수익률 등)
create table if not exists public.plan_scenarios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  name text not null check (length(name) between 1 and 40),
  sort_order integer not null default 0,
  params jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_plan_scenarios_user on public.plan_scenarios (user_id, sort_order);
alter table public.plan_scenarios enable row level security;

-- =========================================================
-- 월간 AI 코멘트
--  input_hash: 코멘트를 만들 때 넣은 집계 숫자의 해시.
--  지금 숫자의 해시와 다르면 화면에서 '데이터가 바뀜'으로 표시한다.
-- =========================================================
create table if not exists public.ai_monthly_comments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  year_month date not null check (extract(day from year_month) = 1),
  model text not null,
  input_hash text not null,
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_ai_monthly_comments_user on public.ai_monthly_comments (user_id, created_at desc);
alter table public.ai_monthly_comments enable row level security;
