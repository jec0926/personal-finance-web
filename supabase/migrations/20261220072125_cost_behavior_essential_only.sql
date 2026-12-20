-- 고정비는 일상생활에 필수적인 것만: 주거·공과금·세금·통신·보험·교통·자동차
-- 구독서비스는 끊을 수 있으므로 변동비
update public.pnl_accounts set cost_behavior = 'VARIABLE', name_ko = '구독서비스(멤버십·앱 구독)' where code = 'OPEX_SUBSCRIPTION';
update public.pnl_accounts set cost_behavior = 'FIXED' where code in ('OPEX_TRANSPORT', 'OPEX_CAR');

-- 금융 > 세금/과태료는 과태료·발급수수료 같은 일회성 지출 → 기타 생활비(변동)
update public.pnl_mapping_rules set account_code = 'OPEX_OTHER', note = '과태료·증명서 발급 수수료 등 일회성'
where user_id is null and transaction_type = 'EXPENSE' and category_l1 = '금융' and category_l2 = '세금/과태료';

-- 매핑 변경을 기존 거래에 반영
update public.transactions t
set pnl_account_code = public.resolve_pnl_account_code(t.user_id, t.transaction_type, t.category_l1, t.category_l2)
where t.transaction_type = 'EXPENSE' and t.category_l1 = '금융' and t.category_l2 = '세금/과태료';
