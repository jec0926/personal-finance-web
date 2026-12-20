-- =========================================================
-- 1) 세금·공적보험 계정 정리
--    자동차세·지방세·건강보험료(지역가입)는 선택할 수 없는 고정 지출.
--    공과금(전기·가스·수도)과 함께 고정비로 본다.
-- =========================================================

update public.pnl_accounts
set name_ko = '세금·공적보험(자동차세·지방세·건강보험)',
    cost_behavior = 'FIXED',
    sort_order = 217,
    description = '피할 수 없는 공적 부담. 뱅크샐러드 금융>세금/과태료 및 세금/공과금 분류'
where code = 'OPEX_TAX';

insert into public.pnl_mapping_rules (user_id, transaction_type, category_l1, category_l2, account_code) values
  (null, 'EXPENSE', '세금/공과금', null,     'OPEX_TAX'),
  (null, 'EXPENSE', '세금/공과금', '전기세', 'OPEX_UTILITIES'),
  (null, 'EXPENSE', '세금/공과금', '가스비', 'OPEX_UTILITIES'),
  (null, 'EXPENSE', '세금/공과금', '수도세', 'OPEX_UTILITIES')
on conflict do nothing;

-- =========================================================
-- 2) 간편결제 이중기록 자동 정리
--    뱅크샐러드는 같은 결제를 'OO페이 간편결제'와 'OO페이 머니'에
--    각각 기록하는 경우가 있다 (같은 날짜·가맹점·금액).
--    간편결제 쪽을 남기고 머니 쪽을 DUPLICATE로 확정해 집계에서 제외한다.
--    (행은 삭제하지 않음. 앱의 중복 처리와 동일하게 include_in_ledger=false)
-- =========================================================

create or replace function public.mark_banksalad_pay_double_entries(p_user_id uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  marked integer;
begin
  with pay as (
    select
      t.id,
      t.transaction_date,
      t.amount,
      t.counterparty,
      split_part(t.payment_method, ' ', 1) as wallet,
      case
        when t.payment_method like '%간편결제%' then 'CHECKOUT'
        when t.payment_method like '%머니' then 'MONEY'
      end as side,
      t.transaction_time
    from public.transactions t
    where t.user_id = p_user_id
      and t.source_system = 'BANKSALAD'
      and t.source_type = 'PAY'
      and t.include_in_ledger
      and t.transaction_type in ('EXPENSE', 'REFUND')
  ),
  ranked as (
    select
      pay.*,
      row_number() over (
        partition by transaction_date, amount, counterparty, wallet, side
        order by transaction_time nulls last, id
      ) as rn
    from pay
    where side is not null
  ),
  pairs as (
    select a.id as keep_id, b.id as duplicate_id
    from ranked a
    join ranked b
      on a.side = 'CHECKOUT'
     and b.side = 'MONEY'
     and a.transaction_date = b.transaction_date
     and a.amount = b.amount
     and a.counterparty = b.counterparty
     and a.wallet = b.wallet
     and a.rn = b.rn
  ),
  inserted as (
    insert into public.transaction_duplicate_candidates (
      user_id, transaction_a_id, transaction_b_id, reason, score, status,
      kept_transaction_id, duplicate_transaction_id, resolved_at
    )
    select
      p_user_id, keep_id, duplicate_id, 'BANKSALAD_PAY_DOUBLE_ENTRY', 100, 'DUPLICATE',
      keep_id, duplicate_id, now()
    from pairs
    on conflict (user_id, transaction_a_id, transaction_b_id) do nothing
    returning duplicate_transaction_id
  )
  update public.transactions t
  set include_in_ledger = false,
      updated_at = now()
  where t.id in (select duplicate_transaction_id from inserted);

  get diagnostics marked = row_count;
  return marked;
end;
$$;
