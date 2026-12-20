-- =========================================================
-- P&L 계정 보강 (뱅크샐러드 실데이터 검토 결과)
--   - 실업급여·근로장려금 등은 근로소득(매출)이 아닌 영업외수익
--   - 학자금 등 대출 실행 입금은 수입이 아닌 차입금 유입(손익 제외)
--   - 뱅크샐러드 '금융 > 이자/대출'은 DEBT_PAYMENT로 들어오며 원리금 미분리 계정으로 받는다
-- =========================================================

insert into public.pnl_accounts (code, name_ko, section, cost_behavior, is_contra, sort_order, description) values
  ('NOI_GOV_SUPPORT',   '정부지원금(실업급여·장려금)', 'NON_OP_INCOME', null, false, 425, '근로소득이 아닌 공적 이전소득'),
  ('EXC_LOAN_PROCEEDS', '대출 실행(차입금 유입)',      'EXCLUDED',      null, false, 730, '수입이 아니라 부채 증가')
on conflict (code) do nothing;

insert into public.pnl_mapping_rules (user_id, transaction_type, category_l1, category_l2, account_code) values
  (null, 'INCOME',            '정부지원금', null,        'NOI_GOV_SUPPORT'),
  (null, 'INTERNAL_TRANSFER', '대출실행',   null,        'EXC_LOAN_PROCEEDS'),
  (null, 'DEBT_PAYMENT',      '금융',       '이자/대출', 'ALLOC_DEBT_SERVICE')
on conflict do nothing;
