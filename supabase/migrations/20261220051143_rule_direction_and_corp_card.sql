-- =========================================================
-- 1) 분류 규칙 입출금 방향
--    같은 상대방이라도 받은 돈과 보낸 돈의 의미가 다를 수 있다.
--    (예: 가족에게 받은 돈 = 영업외수익, 보낸 돈 = 지출)
--    amount_direction: IN(입금만) / OUT(출금만) / NULL(모두)
-- =========================================================

alter table public.classification_rules
  add column if not exists amount_direction text
    check (amount_direction is null or amount_direction in ('IN', 'OUT'));

-- 기존 규칙: 거래 유형으로 방향이 정해지는 경우 채워 둔다
update public.classification_rules
set amount_direction = case
  when transaction_type in ('INCOME', 'REIMBURSEMENT', 'REFUND') then 'IN'
  when transaction_type in ('EXPENSE', 'DEBT_PAYMENT', 'CARD_SETTLEMENT') then 'OUT'
end
where amount_direction is null;

alter table public.classification_rules
  drop constraint if exists classification_rules_user_id_source_type_match_field_match__key;

alter table public.classification_rules
  add constraint classification_rules_match_unique
  unique nulls not distinct
    (user_id, source_type, match_field, match_operator, match_value_normalized, amount_direction);

-- =========================================================
-- 2) 법인카드 선지출·정산
--    법카 사용액을 개인 계좌에서 먼저 내고(카드대금 출금),
--    회사가 같은 금액을 정산해 준다.
--    둘 다 회사 돈이 지나가는 것일 뿐이라 P&L에서 제외하고,
--    누적 합계(= 아직 정산받지 못한 금액)만 따로 본다.
-- =========================================================

insert into public.pnl_accounts (code, name_ko, section, cost_behavior, is_contra, sort_order, description)
values ('EXC_CORP_CARD', '법인카드 선지출·정산', 'EXCLUDED', null, false, 940,
        '법카 대금 출금(-)과 회사 정산 입금(+). 합계가 음수면 미정산 금액')
on conflict (code) do nothing;

insert into public.pnl_mapping_rules (user_id, transaction_type, category_l1, category_l2, account_code) values
  (null, 'REIMBURSEMENT',   '내계좌이체', '법카정산', 'EXC_CORP_CARD'),
  (null, 'CARD_SETTLEMENT', '카드대금',   '법카',     'EXC_CORP_CARD')
on conflict do nothing;
