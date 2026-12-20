-- =========================================================
-- 개인 관리회계 P&L / 월간 KPI
--
--   영업수익 (근로소득)
-- - 영업비용 (생활비: 고정비 + 변동비 - 비용회수)
-- = 영업이익
-- + 영업외수익 (이자·배당, 용돈·증여, 자산처분, 기타)
-- - 영업외비용 (이자비용, 금융수수료)
-- = 당기순이익 (= 저축 가능액)
--   └ 자금배분: 저축 / 투자 / 부채 원금상환 → 미배분 현금
--
-- 카드대금 결제·내 계좌 간 이체는 손익에서 제외(EXCLUDED)한다.
-- 대출 원리금(뱅크샐러드 '금융 > 이자/대출')은 원금과 이자가 섞여 있어
-- ALLOC_DEBT_SERVICE로 받은 뒤, 월 KPI 계산 시 대출 스냅샷의
-- 잔액 × 금리 / 12 로 이자를 추정해 NOE_INTEREST로 재분류한다.
-- =========================================================

-- 1) 계정과목 ----------------------------------------------
create table if not exists public.pnl_accounts (
  code text primary key check (code ~ '^[A-Z][A-Z0-9_]+$'),
  name_ko text not null,
  section text not null check (section in (
    'REVENUE', 'OPEX', 'NON_OP_INCOME', 'NON_OP_EXPENSE', 'ALLOCATION', 'EXCLUDED'
  )),
  cost_behavior text null check (cost_behavior is null or cost_behavior in ('FIXED', 'VARIABLE')),
  is_contra boolean not null default false,  -- 비용 차감 계정 (더치페이, 법카정산, 환불)
  sort_order integer not null default 100,
  description text null,
  is_active boolean not null default true
);

insert into public.pnl_accounts (code, name_ko, section, cost_behavior, is_contra, sort_order, description) values
  -- 영업수익
  ('REV_SALARY',        '근로소득(급여)',           'REVENUE',        null,       false, 110, '고정 근로소득 = 매출'),
  ('REV_BONUS',         '상여·성과급',              'REVENUE',        null,       false, 120, null),
  ('REV_SIDE',          '부업·사업소득',            'REVENUE',        null,       false, 130, null),
  -- 영업비용: 고정비
  ('OPEX_HOUSING',      '주거비(월세·관리비)',      'OPEX',           'FIXED',    false, 210, null),
  ('OPEX_UTILITIES',    '공과금(전기·가스·수도)',   'OPEX',           'FIXED',    false, 215, null),
  ('OPEX_TELECOM',      '통신비(휴대폰·인터넷)',    'OPEX',           'FIXED',    false, 220, null),
  ('OPEX_INSURANCE',    '보험료',                   'OPEX',           'FIXED',    false, 225, null),
  ('OPEX_SUBSCRIPTION', '구독서비스',               'OPEX',           'FIXED',    false, 230, null),
  -- 영업비용: 변동비
  ('OPEX_FOOD',         '식비',                     'OPEX',           'VARIABLE', false, 310, null),
  ('OPEX_CAFE',         '카페·간식',                'OPEX',           'VARIABLE', false, 315, null),
  ('OPEX_ALCOHOL',      '술·유흥',                  'OPEX',           'VARIABLE', false, 320, null),
  ('OPEX_TRANSPORT',    '교통',                     'OPEX',           'VARIABLE', false, 325, null),
  ('OPEX_CAR',          '자동차(주유·주차·통행료)', 'OPEX',           'VARIABLE', false, 330, null),
  ('OPEX_SHOPPING',     '쇼핑(온라인·패션)',        'OPEX',           'VARIABLE', false, 335, null),
  ('OPEX_LIVING',       '생활용품',                 'OPEX',           'VARIABLE', false, 340, null),
  ('OPEX_LEISURE',      '문화·여가',                'OPEX',           'VARIABLE', false, 345, null),
  ('OPEX_TRAVEL',       '여행·숙박',                'OPEX',           'VARIABLE', false, 350, null),
  ('OPEX_HEALTH',       '의료·건강',                'OPEX',           'VARIABLE', false, 355, null),
  ('OPEX_BEAUTY',       '뷰티·미용',                'OPEX',           'VARIABLE', false, 360, null),
  ('OPEX_EDUCATION',    '교육·자기계발',            'OPEX',           'VARIABLE', false, 365, null),
  ('OPEX_FAMILY',       '가족·육아·경조사',         'OPEX',           'VARIABLE', false, 370, null),
  ('OPEX_TAX',          '세금·과태료',              'OPEX',           'VARIABLE', false, 375, null),
  ('OPEX_OTHER',        '기타 생활비',              'OPEX',           'VARIABLE', false, 390, null),
  ('OPEX_RECOVERY',     '비용회수(더치페이·법카정산·환불)', 'OPEX',   'VARIABLE', true,  395, '영업비용 차감 계정'),
  -- 영업외수익
  ('NOI_INTEREST',      '이자·배당수익',            'NON_OP_INCOME',  null,       false, 410, null),
  ('NOI_GIFT',          '용돈·증여',                'NON_OP_INCOME',  null,       false, 420, null),
  ('NOI_ASSET_SALE',    '자산처분이익(중고거래)',   'NON_OP_INCOME',  null,       false, 430, null),
  ('NOI_OTHER',         '기타 영업외수익',          'NON_OP_INCOME',  null,       false, 490, null),
  -- 영업외비용
  ('NOE_INTEREST',      '이자비용',                 'NON_OP_EXPENSE', null,       false, 510, '대출 원리금에서 추정 분리 포함'),
  ('NOE_FIN_FEE',       '금융수수료·연회비',        'NON_OP_EXPENSE', null,       false, 520, null),
  ('NOE_OTHER',         '기타 영업외비용',          'NON_OP_EXPENSE', null,       false, 590, null),
  -- 자금배분 (손익 아래)
  ('ALLOC_SAVING',         '저축(적금·청약)',        'ALLOCATION',     null,       false, 610, null),
  ('ALLOC_INVEST',         '투자',                   'ALLOCATION',     null,       false, 620, null),
  ('ALLOC_DEBT_PRINCIPAL', '부채 원금상환',          'ALLOCATION',     null,       false, 630, null),
  ('ALLOC_DEBT_SERVICE',   '대출 원리금(미분리)',    'ALLOCATION',     null,       false, 635, 'KPI 계산 시 이자 추정분을 NOE_INTEREST로 재분류'),
  -- 손익 제외
  ('EXC_CARD_SETTLEMENT',  '카드대금 결제',          'EXCLUDED',       null,       false, 710, '카드 이용분과 이중계상 방지'),
  ('EXC_INTERNAL',         '내 계좌 간 이체·현금인출', 'EXCLUDED',     null,       false, 720, null),
  ('EXC_UNCLASSIFIED',     '미분류(검토 필요)',      'EXCLUDED',       null,       false, 790, null)
on conflict (code) do nothing;

-- 2) 거래 → 계정 매핑 규칙 --------------------------------
-- user_id가 null이면 시스템 기본 규칙. 사용자 규칙이 우선하고,
-- 같은 수준에서는 category_l2까지 일치하는 규칙 > category_l1만 일치 > 유형만 일치 순.
create table if not exists public.pnl_mapping_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid null references public.app_users(id) on delete cascade,
  transaction_type text not null,
  category_l1 text null,
  category_l2 text null,
  account_code text not null references public.pnl_accounts(code),
  priority integer not null default 100,
  is_active boolean not null default true,
  note text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists pnl_mapping_rules_unique
  on public.pnl_mapping_rules (
    coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid),
    transaction_type,
    coalesce(category_l1, ''),
    coalesce(category_l2, '')
  );

create index if not exists idx_pnl_mapping_rules_user
  on public.pnl_mapping_rules (user_id, is_active);

insert into public.pnl_mapping_rules (user_id, transaction_type, category_l1, category_l2, account_code) values
  -- 수입
  (null, 'INCOME',  '급여',       null,           'REV_SALARY'),
  (null, 'INCOME',  '금융수입',   null,           'NOI_INTEREST'),
  (null, 'INCOME',  '용돈',       null,           'NOI_GIFT'),
  (null, 'INCOME',  '중고거래',   null,           'NOI_ASSET_SALE'),
  (null, 'INCOME',  '기타수입',   null,           'NOI_OTHER'),
  (null, 'INCOME',  null,         null,           'NOI_OTHER'),
  -- 비용회수
  (null, 'REIMBURSEMENT', null,   null,           'OPEX_RECOVERY'),
  (null, 'REFUND',        null,   null,           'OPEX_RECOVERY'),
  -- 지출: 고정비
  (null, 'EXPENSE', '주거/통신',  null,           'OPEX_HOUSING'),
  (null, 'EXPENSE', '주거/통신',  '월세',         'OPEX_HOUSING'),
  (null, 'EXPENSE', '주거/통신',  '관리비',       'OPEX_HOUSING'),
  (null, 'EXPENSE', '주거/통신',  '전기세',       'OPEX_UTILITIES'),
  (null, 'EXPENSE', '주거/통신',  '가스비',       'OPEX_UTILITIES'),
  (null, 'EXPENSE', '주거/통신',  '수도세',       'OPEX_UTILITIES'),
  (null, 'EXPENSE', '주거/통신',  '휴대폰',       'OPEX_TELECOM'),
  (null, 'EXPENSE', '주거/통신',  '인터넷',       'OPEX_TELECOM'),
  (null, 'EXPENSE', '금융',       '보험',         'OPEX_INSURANCE'),
  (null, 'EXPENSE', '온라인쇼핑', '서비스구독',   'OPEX_SUBSCRIPTION'),
  -- 지출: 변동비
  (null, 'EXPENSE', '식비',       null,           'OPEX_FOOD'),
  (null, 'EXPENSE', '카페/간식',  null,           'OPEX_CAFE'),
  (null, 'EXPENSE', '술/유흥',    null,           'OPEX_ALCOHOL'),
  (null, 'EXPENSE', '교통',       null,           'OPEX_TRANSPORT'),
  (null, 'EXPENSE', '자동차',     null,           'OPEX_CAR'),
  (null, 'EXPENSE', '온라인쇼핑', null,           'OPEX_SHOPPING'),
  (null, 'EXPENSE', '패션/쇼핑',  null,           'OPEX_SHOPPING'),
  (null, 'EXPENSE', '생활',       null,           'OPEX_LIVING'),
  (null, 'EXPENSE', '문화/여가',  null,           'OPEX_LEISURE'),
  (null, 'EXPENSE', '여행/숙박',  null,           'OPEX_TRAVEL'),
  (null, 'EXPENSE', '의료/건강',  null,           'OPEX_HEALTH'),
  (null, 'EXPENSE', '뷰티/미용',  null,           'OPEX_BEAUTY'),
  (null, 'EXPENSE', '교육/학습',  null,           'OPEX_EDUCATION'),
  (null, 'EXPENSE', '자녀/육아',  null,           'OPEX_FAMILY'),
  (null, 'EXPENSE', '금융',       '세금/과태료',  'OPEX_TAX'),
  (null, 'EXPENSE', null,         null,           'OPEX_OTHER'),
  -- 지출: 영업외비용 / 원리금
  (null, 'EXPENSE', '금융',       '은행',         'NOE_FIN_FEE'),
  (null, 'EXPENSE', '금융',       '카드',         'NOE_FIN_FEE'),
  (null, 'EXPENSE', '금융',       '이자/대출',    'ALLOC_DEBT_SERVICE'),
  (null, 'EXPENSE', '금융',       null,           'NOE_OTHER'),
  -- 이체
  (null, 'INTERNAL_TRANSFER',   '저축', null,     'ALLOC_SAVING'),
  (null, 'INTERNAL_TRANSFER',   null,   null,     'EXC_INTERNAL'),
  (null, 'INVESTMENT_TRANSFER', null,   null,     'ALLOC_INVEST'),
  (null, 'DEBT_PAYMENT',        null,   null,     'ALLOC_DEBT_PRINCIPAL'),
  (null, 'CARD_SETTLEMENT',     null,   null,     'EXC_CARD_SETTLEMENT'),
  (null, 'OTHER',               null,   null,     'EXC_UNCLASSIFIED'),
  (null, 'REVIEW_REQUIRED',     null,   null,     'EXC_UNCLASSIFIED')
on conflict do nothing;

-- 거래별 확정 계정 (분류 시 규칙으로 채우고, 사용자 수정 가능)
alter table public.transactions
  add column if not exists pnl_account_code text null references public.pnl_accounts(code);

create index if not exists idx_transactions_user_pnl_account
  on public.transactions (user_id, pnl_account_code);

-- 3) 월 예산 (계정별) --------------------------------------
create table if not exists public.pnl_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  year_month date not null check (extract(day from year_month) = 1),
  account_code text not null references public.pnl_accounts(code),
  amount numeric not null default 0 check (amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, year_month, account_code)
);

-- 4) 월별 P&L 라인 (월마감 시 확정 저장) -------------------
create table if not exists public.monthly_pnl_lines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  year_month date not null check (extract(day from year_month) = 1),
  account_code text not null references public.pnl_accounts(code),
  actual_amount numeric not null default 0,   -- 섹션 기준 양수 (비용은 양수로 저장)
  budget_amount numeric null,
  transaction_count integer not null default 0,
  is_estimated boolean not null default false, -- 이자 추정 분리 등
  computed_at timestamptz not null default now(),
  unique (user_id, year_month, account_code)
);

create index if not exists idx_monthly_pnl_lines_user_month
  on public.monthly_pnl_lines (user_id, year_month);

-- 5) 월간 KPI 결과 ------------------------------------------
create table if not exists public.monthly_kpi_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  year_month date not null check (extract(day from year_month) = 1),
  monthly_close_id uuid null references public.monthly_closes(id) on delete set null,
  -- P&L
  revenue numeric not null default 0,
  opex_fixed numeric not null default 0,
  opex_variable numeric not null default 0,
  opex_recovery numeric not null default 0,
  opex_net numeric generated always as (opex_fixed + opex_variable - opex_recovery) stored,
  operating_income numeric generated always as (revenue - (opex_fixed + opex_variable - opex_recovery)) stored,
  non_op_income numeric not null default 0,
  non_op_expense numeric not null default 0,
  net_income numeric generated always as (
    revenue - (opex_fixed + opex_variable - opex_recovery) + non_op_income - non_op_expense
  ) stored,
  -- 자금배분
  alloc_saving numeric not null default 0,
  alloc_invest numeric not null default 0,
  alloc_debt_principal numeric not null default 0,
  -- 재무상태 (해당 월 마지막 스냅샷 기준)
  total_assets numeric null,
  total_liabilities numeric null,
  net_worth numeric null,
  net_worth_change numeric null,
  liquid_assets numeric null,
  credit_score integer null,
  -- 비율 KPI
  operating_margin numeric generated always as (
    case when revenue > 0
      then round((revenue - (opex_fixed + opex_variable - opex_recovery)) / revenue, 4) end
  ) stored,
  savings_rate numeric generated always as (
    case when revenue > 0
      then round((revenue - (opex_fixed + opex_variable - opex_recovery) + non_op_income - non_op_expense) / revenue, 4) end
  ) stored,
  fixed_cost_ratio numeric generated always as (
    case when revenue > 0 then round(opex_fixed / revenue, 4) end
  ) stored,
  emergency_fund_months numeric generated always as (
    case when (opex_fixed + opex_variable - opex_recovery) > 0 and liquid_assets is not null
      then round(liquid_assets / (opex_fixed + opex_variable - opex_recovery), 2) end
  ) stored,
  debt_to_asset numeric generated always as (
    case when total_assets > 0 then round(total_liabilities / total_assets, 4) end
  ) stored,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'FINAL')),
  computed_at timestamptz not null default now(),
  unique (user_id, year_month)
);

create index if not exists idx_monthly_kpi_results_user_month
  on public.monthly_kpi_results (user_id, year_month desc);

-- 6) KPI 목표 ------------------------------------------------
create table if not exists public.kpi_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  kpi_code text not null check (kpi_code in (
    'REVENUE', 'OPEX_NET', 'OPERATING_INCOME', 'NET_INCOME',
    'OPERATING_MARGIN', 'SAVINGS_RATE', 'FIXED_COST_RATIO',
    'EMERGENCY_FUND_MONTHS', 'DEBT_TO_ASSET', 'NET_WORTH',
    'NET_WORTH_CHANGE', 'ALLOC_SAVING', 'ALLOC_INVEST', 'CREDIT_SCORE'
  )),
  comparison text not null check (comparison in ('GTE', 'LTE')),
  target_value numeric not null,
  effective_from date not null check (extract(day from effective_from) = 1),
  note text null,
  created_at timestamptz not null default now(),
  unique (user_id, kpi_code, effective_from)
);

-- 7) 실시간 P&L 집계 뷰 (마감 전 미리보기) ------------------
-- security_invoker: 호출자의 권한/RLS를 그대로 적용
create or replace view public.v_monthly_pnl_live
with (security_invoker = true) as
select
  t.user_id,
  date_trunc('month', t.transaction_date)::date as year_month,
  coalesce(t.pnl_account_code, 'EXC_UNCLASSIFIED') as account_code,
  a.section,
  a.cost_behavior,
  a.is_contra,
  count(*)::integer as transaction_count,
  sum(t.amount) as signed_amount,
  abs(sum(t.amount)) as abs_amount
from public.transactions t
left join public.pnl_accounts a
  on a.code = coalesce(t.pnl_account_code, 'EXC_UNCLASSIFIED')
where t.include_in_ledger
group by 1, 2, 3, 4, 5, 6;

alter table public.pnl_accounts enable row level security;
alter table public.pnl_mapping_rules enable row level security;
alter table public.pnl_budgets enable row level security;
alter table public.monthly_pnl_lines enable row level security;
alter table public.monthly_kpi_results enable row level security;
alter table public.kpi_targets enable row level security;
