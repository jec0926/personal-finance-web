-- =========================================================
-- 1) 분류 규칙 적용 범위
--    우리은행/우리카드 원본 시절 규칙은 원본 분류 체계 기준이라
--    뱅크샐러드 거래에 적용하면 분류를 망가뜨린다.
--    (예: '카카오페이' → 페이충전(지출): 뱅크샐러드는 페이 결제가
--     별도로 들어오므로 충전까지 비용이면 이중계상)
--
--    source_system
--      null        : 모든 원본에 적용 (신규 규칙 기본값)
--      WOORI_BANK  : 우리은행 원본 XLS 전용
--      WOORI_CARD  : 우리카드 원본 XLS 전용
--      BANKSALAD   : 뱅크샐러드 전용
-- =========================================================

alter table public.classification_rules
  add column if not exists source_system text null;

alter table public.classification_rules
  drop constraint if exists classification_rules_source_system_check,
  add constraint classification_rules_source_system_check
    check (source_system is null or source_system in ('WOORI_BANK', 'WOORI_CARD', 'BANKSALAD'));

-- 뱅크샐러드 도입 이전(2026-12-20 이전)에 만든 규칙은 원본 전용으로 표시
update public.classification_rules
set source_system = case source_type when 'CARD' then 'WOORI_CARD' else 'WOORI_BANK' end
where source_system is null
  and created_at < '2026-12-20';

-- 기존 원본 거래에도 원천 시스템 표시
update public.transactions
set source_system = case source_type when 'CARD' then 'WOORI_CARD' else 'WOORI_BANK' end
where source_system is null;

-- =========================================================
-- 2) P&L 계정 자동 결정
--    거래 유형·분류가 어떤 경로로 바뀌든 (업로드, 검토, 중복 처리)
--    pnl_mapping_rules 기준으로 pnl_account_code를 다시 계산한다.
--    우선순위: 사용자 규칙 > 소분류 일치 > 대분류 일치 > 유형만 일치 > priority
--    (lib/finance/pnl/accounts.ts 의 resolvePnlAccountCode 와 동일)
-- =========================================================

create or replace function public.resolve_pnl_account_code(
  p_user_id uuid,
  p_transaction_type text,
  p_category_l1 text,
  p_category_l2 text
)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (
      select r.account_code
      from public.pnl_mapping_rules r
      where r.is_active
        and r.transaction_type = p_transaction_type
        and (r.category_l1 is null or r.category_l1 = p_category_l1)
        and (r.category_l2 is null or r.category_l2 = p_category_l2)
        and (r.user_id is null or r.user_id = p_user_id)
      order by
        (case when r.user_id is not null then 1000 else 0 end
         + case when r.category_l2 is not null then 20 else 0 end
         + case when r.category_l1 is not null then 10 else 0 end) desc,
        r.priority asc
      limit 1
    ),
    'EXC_UNCLASSIFIED'
  );
$$;

create or replace function public.transactions_set_pnl_account()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.pnl_account_code is null then
      new.pnl_account_code := public.resolve_pnl_account_code(
        new.user_id, new.transaction_type, new.category_l1, new.category_l2
      );
    end if;
  elsif (new.transaction_type, new.category_l1, new.category_l2)
          is distinct from (old.transaction_type, old.category_l1, old.category_l2)
        and new.pnl_account_code is not distinct from old.pnl_account_code then
    -- 분류만 바뀌고 계정을 직접 지정하지 않았으면 다시 계산
    new.pnl_account_code := public.resolve_pnl_account_code(
      new.user_id, new.transaction_type, new.category_l1, new.category_l2
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_transactions_set_pnl_account on public.transactions;

create trigger trg_transactions_set_pnl_account
  before insert or update on public.transactions
  for each row
  execute function public.transactions_set_pnl_account();

-- 기존 거래 계정 채우기
update public.transactions
set pnl_account_code = public.resolve_pnl_account_code(
  user_id, transaction_type, category_l1, category_l2
)
where pnl_account_code is null;
