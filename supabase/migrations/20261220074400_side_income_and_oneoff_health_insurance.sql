-- 부수입(멘토링·강의 등)은 매출(부업·사업소득), 상여는 매출(상여·성과급)
-- 지역가입 기간 건강보험료는 일회성 → 기타 생활비(변동), 세금 연간 평균에서 제외
insert into public.pnl_mapping_rules (user_id, transaction_type, category_l1, category_l2, account_code, priority, is_active, note)
values
  (null, 'INCOME', '부수입', null, 'REV_SIDE', 100, true, '멘토링·강의·부업'),
  (null, 'INCOME', '급여', '상여/성과급', 'REV_BONUS', 100, true, '상여·성과급'),
  (null, 'EXPENSE', '세금/공과금', '건강보험료(지역가입)', 'OPEX_OTHER', 100, true, '직장 공백기 지역가입 보험료');
