-- =========================================================
-- 종합 포트폴리오: 한국투자증권(KIS) 브로커, 종목 자산유형, 자산군 목표 비중
-- =========================================================
alter table public.invest_snapshots drop constraint if exists invest_snapshots_broker_check;
alter table public.invest_snapshots
  add constraint invest_snapshots_broker_check check (broker in ('UPBIT', 'SHINHAN', 'KIS'));

-- 종목 유형 (없으면 브로커로 판단: UPBIT=CRYPTO, 그 외=STOCK)
alter table public.invest_holdings
  add column if not exists asset_type text
  check (asset_type is null or asset_type in ('STOCK', 'ETF', 'BOND', 'CRYPTO', 'FUND', 'OTHER'));

create table if not exists public.portfolio_targets (
  user_id uuid not null references public.app_users(id) on delete cascade,
  asset_class text not null check (asset_class in ('CASH', 'SAVINGS', 'STOCK', 'CRYPTO')),
  target_pct numeric(5, 2) not null check (target_pct >= 0 and target_pct <= 100),
  updated_at timestamptz not null default now(),
  primary key (user_id, asset_class)
);
alter table public.portfolio_targets enable row level security;
