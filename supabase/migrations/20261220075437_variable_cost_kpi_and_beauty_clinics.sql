-- 변동비율(변동비 ÷ 매출) 목표 KPI 추가
alter table public.kpi_targets drop constraint if exists kpi_targets_kpi_code_check;
alter table public.kpi_targets add constraint kpi_targets_kpi_code_check check (kpi_code in (
  'REVENUE', 'OPEX_NET', 'OPERATING_INCOME', 'NET_INCOME', 'OPERATING_MARGIN',
  'SAVINGS_RATE', 'FIXED_COST_RATIO', 'VARIABLE_COST_RATIO', 'EMERGENCY_FUND_MONTHS', 'DEBT_TO_ASSET',
  'NET_WORTH', 'NET_WORTH_CHANGE', 'ALLOC_SAVING', 'ALLOC_INVEST', 'CREDIT_SCORE',
  'FINANCIAL_NET_WORTH'
));

-- 피부과·성형외과는 의료가 아니라 뷰티·미용
insert into public.pnl_mapping_rules (user_id, transaction_type, category_l1, category_l2, account_code, priority, is_active, note)
values
  (null, 'EXPENSE', '의료/건강', '성형외과', 'OPEX_BEAUTY', 100, true, '미용 목적 시술'),
  (null, 'EXPENSE', '의료/건강', '피부과', 'OPEX_BEAUTY', 100, true, '미용 목적 시술');

update public.transactions t
set pnl_account_code = public.resolve_pnl_account_code(t.user_id, t.transaction_type, t.category_l1, t.category_l2)
where t.transaction_type = 'EXPENSE' and t.category_l1 = '의료/건강' and t.category_l2 in ('성형외과', '피부과');
