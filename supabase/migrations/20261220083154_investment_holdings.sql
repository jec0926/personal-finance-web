-- =========================================================
-- 투자 보유 현황 (업비트 등 API 연동, 수집할 때마다 스냅샷 1건)
-- =========================================================
create table if not exists public.invest_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  broker text not null check (broker in ('UPBIT', 'SHINHAN')),
  captured_at timestamptz not null default now(),
  cash_balance numeric(18, 2) not null default 0,  -- 원화 예수금
  total_principal numeric(18, 2) not null default 0, -- 코인/종목 매수 원금
  total_valuation numeric(18, 2) not null default 0, -- 현재가 평가금
  created_at timestamptz not null default now()
);
create index if not exists invest_snapshots_user_broker_time_idx on public.invest_snapshots (user_id, broker, captured_at desc);

create table if not exists public.invest_holdings (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.invest_snapshots(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  symbol text not null,
  name text,
  quantity numeric(30, 10) not null,
  avg_buy_price numeric(24, 8) not null default 0,
  current_price numeric(24, 8),
  principal numeric(18, 2) not null default 0,
  valuation numeric(18, 2),
  created_at timestamptz not null default now()
);
create index if not exists invest_holdings_snapshot_idx on public.invest_holdings (snapshot_id);

alter table public.invest_snapshots enable row level security;
alter table public.invest_holdings enable row level security;
