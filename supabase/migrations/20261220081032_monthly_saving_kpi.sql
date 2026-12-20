alter table public.kpi_targets drop constraint if exists kpi_targets_kpi_code_check;
alter table public.kpi_targets add constraint kpi_targets_kpi_code_check check (kpi_code in (
  'REVENUE', 'OPEX_NET', 'OPERATING_INCOME', 'NET_INCOME', 'OPERATING_MARGIN',
  'SAVINGS_RATE', 'MONTHLY_SAVING', 'FIXED_COST_RATIO', 'VARIABLE_COST_RATIO', 'EMERGENCY_FUND_MONTHS', 'DEBT_TO_ASSET',
  'NET_WORTH', 'NET_WORTH_CHANGE', 'ALLOC_SAVING', 'ALLOC_INVEST', 'CREDIT_SCORE',
  'FINANCIAL_NET_WORTH'
));
