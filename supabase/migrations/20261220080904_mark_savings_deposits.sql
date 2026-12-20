-- 적금·청약 계좌로 들어간 돈 = 저축(ALLOC_SAVING)
-- 같은 날 같은 금액이 다른 은행 계좌에서 나간 기록은 내 계좌 간 이체(EXC_INTERNAL)로 맞춰 이중 계산을 막는다.
create or replace function public.mark_savings_deposits(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_rows integer;
begin
  update public.transactions t
  set transaction_type = 'INTERNAL_TRANSFER', category_l1 = '저축', category_l2 = null, review_required = false
  where t.user_id = p_user_id
    and t.include_in_ledger
    and t.source_type = 'BANK'
    and t.account_name ~ '(적금|청약)'
    and t.amount > 0
    and (t.category_l1 is distinct from '저축' or t.transaction_type <> 'INTERNAL_TRANSFER');
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  update public.transactions o
  set transaction_type = 'INTERNAL_TRANSFER', category_l1 = '내계좌이체', category_l2 = null, review_required = false
  from public.transactions d
  where d.user_id = p_user_id
    and o.user_id = p_user_id
    and d.include_in_ledger and o.include_in_ledger
    and d.source_type = 'BANK' and o.source_type = 'BANK'
    and d.account_name ~ '(적금|청약)'
    and o.account_name !~ '(적금|청약)'
    and d.amount > 0
    and o.amount = -d.amount
    and o.transaction_date = d.transaction_date
    and (o.category_l1 is distinct from '내계좌이체' or o.transaction_type <> 'INTERNAL_TRANSFER');
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  return v_count;
end;
$$;

revoke all on function public.mark_savings_deposits(uuid) from public, anon, authenticated;
