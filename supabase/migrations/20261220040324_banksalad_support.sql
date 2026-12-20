-- =========================================================
-- 뱅크샐러드 내보내기(zip/xlsx) 지원
--   1) transactions: 원천 시스템, 결제수단, 거래시각 추가
--   2) source_type: 간편결제(PAY)·기타(OTHER) 허용
--   3) 내보내기 시점의 재무현황 스냅샷 테이블
-- 서버 API만 Secret Key로 접근하므로 RLS는 켜고 정책은 만들지 않는다.
-- =========================================================

-- 1) transactions 확장 ------------------------------------
alter table public.transactions
  add column if not exists source_system text,
  add column if not exists payment_method text,
  add column if not exists transaction_time time;

alter table public.transactions
  drop constraint if exists transactions_source_system_check,
  add constraint transactions_source_system_check
    check (source_system is null or source_system in ('WOORI_BANK', 'WOORI_CARD', 'BANKSALAD'));

create index if not exists idx_transactions_user_source_system
  on public.transactions (user_id, source_system);

-- 2) source_type 허용값 확장 -------------------------------
alter table public.transactions
  drop constraint if exists transactions_source_type_check,
  add constraint transactions_source_type_check
    check (source_type in ('BANK', 'CARD', 'PAY', 'OTHER'));

alter table public.classification_rules
  drop constraint if exists classification_rules_source_type_check,
  add constraint classification_rules_source_type_check
    check (source_type in ('BANK', 'CARD', 'PAY', 'OTHER'));

alter table public.monthly_actual_snapshots
  drop constraint if exists monthly_actual_snapshots_source_type_check,
  add constraint monthly_actual_snapshots_source_type_check
    check (source_type in ('BANK', 'CARD', 'PAY', 'OTHER'));

alter table public.financial_plan_actual_mappings
  drop constraint if exists financial_plan_actual_mappings_source_type_check,
  add constraint financial_plan_actual_mappings_source_type_check
    check (source_type is null or source_type in ('BANK', 'CARD', 'PAY', 'OTHER'));

-- upload_batches.source_type은 "업로드한 파일의 종류"
alter table public.upload_batches
  drop constraint if exists upload_batches_source_type_check,
  add constraint upload_batches_source_type_check
    check (source_type in ('BANK', 'CARD', 'BANKSALAD'));

-- 3) 재무현황 스냅샷 ---------------------------------------
-- 뱅크샐러드 내보내기 1회 = 스냅샷 1건 (같은 날 재업로드 시 교체)
create table if not exists public.asset_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  upload_batch_id uuid null references public.upload_batches(id) on delete set null,
  as_of_date date not null,
  period_start date null,
  period_end date null,
  credit_score integer null check (credit_score between 0 and 1000),
  credit_bureau text null,
  total_assets numeric not null default 0,
  total_liabilities numeric not null default 0,
  net_worth numeric generated always as (total_assets - total_liabilities) stored,
  liquid_assets numeric not null default 0,
  raw_summary jsonb null,
  created_at timestamptz not null default now(),
  unique (user_id, as_of_date)
);

create index if not exists idx_asset_snapshots_user_date
  on public.asset_snapshots (user_id, as_of_date desc);

-- 재무현황의 자산/부채 항목 (계좌, 적금, 페이머니, 증권, 차량, 대출 등)
create table if not exists public.asset_snapshot_items (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.asset_snapshots(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  side text not null check (side in ('ASSET', 'LIABILITY')),
  asset_class text not null,            -- 원본 구분값 예: 자유입출금 자산, 저축성 자산, 동산, 장기대출
  product_name text not null,
  amount numeric not null default 0,
  is_liquid boolean not null default false,  -- 비상금 계산용 (자유입출금·현금·전자금융)
  sort_order integer not null default 0
);

create index if not exists idx_asset_snapshot_items_snapshot
  on public.asset_snapshot_items (snapshot_id);
create index if not exists idx_asset_snapshot_items_user
  on public.asset_snapshot_items (user_id);

create table if not exists public.loan_snapshots (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.asset_snapshots(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  loan_type text null,
  lender text null,
  product_name text not null,
  principal numeric not null default 0,
  balance numeric not null default 0,
  interest_rate numeric(6, 3) null,     -- 연 % (예: 1.700)
  opened_on date null,
  matures_on date null                  -- 원본의 9999-12-31(취업후상환)은 null
);

create index if not exists idx_loan_snapshots_snapshot
  on public.loan_snapshots (snapshot_id);
create index if not exists idx_loan_snapshots_user
  on public.loan_snapshots (user_id);

create table if not exists public.insurance_snapshots (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.asset_snapshots(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  insurer text null,
  product_name text not null,
  contract_status text null,
  total_paid numeric null,
  contract_date date null,
  maturity_date date null
);

create index if not exists idx_insurance_snapshots_snapshot
  on public.insurance_snapshots (snapshot_id);
create index if not exists idx_insurance_snapshots_user
  on public.insurance_snapshots (user_id);

create table if not exists public.investment_snapshots (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.asset_snapshots(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  product_type text null,
  institution text null,
  product_name text not null,
  principal numeric null,
  valuation numeric null,
  return_rate numeric null,
  opened_on date null,
  matures_on date null
);

create index if not exists idx_investment_snapshots_snapshot
  on public.investment_snapshots (snapshot_id);
create index if not exists idx_investment_snapshots_user
  on public.investment_snapshots (user_id);

alter table public.asset_snapshots enable row level security;
alter table public.asset_snapshot_items enable row level security;
alter table public.loan_snapshots enable row level security;
alter table public.insurance_snapshots enable row level security;
alter table public.investment_snapshots enable row level security;
