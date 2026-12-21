-- =========================================================
-- 시연용 가상 데이터 (데모 사용자 전용, 실제 데이터와 분리)
--   데모 사용자: demo@personal-finance.local
--   다시 실행하면 데모 사용자 데이터만 지우고 새로 만든다.
--   기간: 2026-01-01 ~ 2026-12-20, 모든 이름·금액은 가상
--   페르소나: 컨설팅펌 컨설턴트 2년차, 연봉 5,000만원(세후 월 352만원)
--   직급별 연봉(추정, 공식 테이블 아님): 컨설턴트 4,400~5,000만 / 시니어 5,500~6,500만
--                                     / 매니저 7,500~9,000만 / 시니어 매니저 1억 이상
-- =========================================================
do $$
declare
  v_user uuid;
  v_snapshot uuid;
  v_month integer;
  v_date date;
  v_i integer;
  v_cash numeric;
  v_savings numeric;
  v_inv uuid;
  v_day_offset integer;
  v_btc numeric;
  v_eth numeric;
  v_xrp numeric;
  v_sam numeric;
  v_k200 numeric;
  v_spx numeric;
  v_bond numeric;
  v_end date := date '2026-12-20';
begin
  perform setseed(0.42);

  insert into public.app_users (email, display_name)
  values ('demo@personal-finance.local', '시연용 데모')
  on conflict (email) do update set display_name = excluded.display_name
  returning id into v_user;

  -- 기존 데모 데이터 정리 (데모 사용자만)
  delete from public.invest_snapshots where user_id = v_user;
  delete from public.asset_snapshots where user_id = v_user;
  delete from public.transactions where user_id = v_user;
  delete from public.kpi_targets where user_id = v_user;
  delete from public.plan_obligations where user_id = v_user;
  delete from public.plan_scenarios where user_id = v_user;
  delete from public.ai_monthly_comments where user_id = v_user;
  delete from public.portfolio_targets where user_id = v_user;

  create temp table demo_tx (
    d date, src text, acct text, cp text, typ text, l1 text, l2 text, amt numeric
  ) on commit drop;

  for v_month in 1..12 loop
    -- ---------- 수입 ----------
    v_date := make_date(2026, v_month, 25);
    if v_date <= v_end then
      insert into demo_tx values (v_date, 'BANK', '데모 주거래통장', '(주)데모컴퍼니', 'INCOME', '급여', null,
        3520000); -- 연봉 5,000만원(컨설턴트 2년차 가정)의 세후 월 실수령액
    end if;
    insert into demo_tx values (make_date(2026, v_month, 20), 'BANK', '데모 주거래통장', '예금이자', 'INCOME', '금융수입', null,
      round(1000 + random() * 1200));
    if v_month = 2 then
      insert into demo_tx values (date '2026-02-10', 'BANK', '데모 주거래통장', '(주)데모컴퍼니 성과급', 'INCOME', '급여', '상여/성과급', 1200000);
    elsif v_month = 7 then
      insert into demo_tx values (date '2026-07-10', 'BANK', '데모 주거래통장', '(주)데모컴퍼니 성과급', 'INCOME', '급여', '상여/성과급', 800000);
    elsif v_month = 4 then
      insert into demo_tx values (date '2026-04-20', 'BANK', '데모 주거래통장', '데모대학교 멘토링', 'INCOME', '부수입', '멘토링·강의', 150000);
    elsif v_month = 10 then
      insert into demo_tx values (date '2026-10-20', 'BANK', '데모 주거래통장', '데모대학교 멘토링', 'INCOME', '부수입', '멘토링·강의', 200000);
    end if;

    -- ---------- 고정비 ----------
    insert into demo_tx values
      (make_date(2026, v_month, 5), 'BANK', '데모 주거래통장', '데모 임대인', 'EXPENSE', '주거/통신', '월세', -400000),
      (make_date(2026, v_month, 3), 'BANK', '데모 주거래통장', '데모생명', 'EXPENSE', '금융', '보험', -120000),
      (make_date(2026, v_month, 12), 'CARD', '데모카드', '데모텔레콤', 'EXPENSE', '주거/통신', '휴대폰', -65000),
      (make_date(2026, v_month, 12), 'CARD', '데모카드', '데모인터넷', 'EXPENSE', '주거/통신', '인터넷', -33000),
      (make_date(2026, v_month, 15), 'BANK', '데모 주거래통장', '데모도시가스', 'EXPENSE', '세금/공과금', '가스비',
        -(array[85000, 78000, 52000, 35000, 22000, 15000, 13000, 13000, 15000, 25000, 48000, 70000])[v_month]),
      (make_date(2026, v_month, 17), 'BANK', '데모 주거래통장', '데모전력', 'EXPENSE', '세금/공과금', '전기세', -round(30000 + random() * 15000)),
      (make_date(2026, v_month, 28), 'BANK', '데모 주거래통장', '데모장학재단', 'EXPENSE', '금융', '이자/대출', -150000);
    for v_i in 1..4 loop
      insert into demo_tx values (make_date(2026, v_month, 2 + v_i * 6), 'CARD', '데모카드', '데모교통', 'EXPENSE', '교통', '대중교통',
        -round(20000 + random() * 10000));
    end loop;
    insert into demo_tx values
      (make_date(2026, v_month, 9), 'CARD', '데모카드', '데모주유소', 'EXPENSE', '자동차', '주유', -round(55000 + random() * 15000)),
      (make_date(2026, v_month, 23), 'CARD', '데모카드', '데모주유소', 'EXPENSE', '자동차', '주유', -round(55000 + random() * 15000));
    if v_month in (6, 12) then
      insert into demo_tx values (make_date(2026, v_month, 16), 'BANK', '데모 주거래통장', '자동차세', 'EXPENSE', '세금/공과금', '자동차세', -145000);
    elsif v_month = 8 then
      insert into demo_tx values (date '2026-08-10', 'BANK', '데모 주거래통장', '지방세', 'EXPENSE', '세금/공과금', '지방세', -38000);
    end if;

    -- ---------- 변동비 ----------
    for v_i in 1..15 loop
      insert into demo_tx values (make_date(2026, v_month, 1 + (v_i * 2) % 27), 'CARD', '데모카드',
        (array['데모식당', '데모분식', '데모배달', '데모마트 식품'])[1 + (v_i % 4)], 'EXPENSE', '식비', null, -round(8000 + random() * 27000));
    end loop;
    for v_i in 1..8 loop
      insert into demo_tx values (make_date(2026, v_month, 1 + (v_i * 3) % 27), 'CARD', '데모카드', '데모카페', 'EXPENSE', '카페/간식', '커피/음료',
        -round(4500 + random() * 2500));
    end loop;
    for v_i in 1..3 loop
      insert into demo_tx values (make_date(2026, v_month, 4 + v_i * 7), 'CARD', '데모카드', '데모온라인몰', 'EXPENSE', '온라인쇼핑', '인터넷쇼핑',
        -round(20000 + random() * 100000));
      insert into demo_tx values (make_date(2026, v_month, 2 + v_i * 8), 'CARD', '데모카드', '데모편의점', 'EXPENSE', '생활', '편의점',
        -round(8000 + random() * 22000));
    end loop;
    insert into demo_tx values
      (make_date(2026, v_month, 7), 'CARD', '데모카드', '데모 영상구독', 'EXPENSE', '온라인쇼핑', '서비스구독', -13900),
      (make_date(2026, v_month, 20), 'CARD', '데모카드', '데모 멤버십', 'EXPENSE', '온라인쇼핑', '서비스구독', -7890),
      (make_date(2026, v_month, 17), 'CARD', '데모카드', '데모 AI 구독', 'EXPENSE', '온라인쇼핑', '서비스구독', -29000),
      (make_date(2026, v_month, 13), 'CARD', '데모카드', '데모영화관', 'EXPENSE', '문화/여가', '영화', -round(15000 + random() * 45000)),
      (make_date(2026, v_month, 19), 'CARD', '데모카드', '데모호프', 'EXPENSE', '술/유흥', '맥주/호프', -round(30000 + random() * 40000));
    if v_month % 2 = 0 then
      insert into demo_tx values (make_date(2026, v_month, 14), 'CARD', '데모카드', '데모헤어', 'EXPENSE', '뷰티/미용', '헤어샵', -35000);
    end if;
    if v_month % 3 = 0 then
      insert into demo_tx values (make_date(2026, v_month, 11), 'CARD', '데모카드', '데모의원', 'EXPENSE', '의료/건강', '내과/가정의학', -15000);
    end if;
  end loop;

  -- 큰 지출과 환불
  insert into demo_tx values
    (date '2026-05-02', 'CARD', '데모카드', '데모항공', 'EXPENSE', '여행/숙박', '항공', -420000),
    (date '2026-05-03', 'CARD', '데모카드', '데모호텔', 'EXPENSE', '여행/숙박', '숙박', -230000),
    (date '2026-08-04', 'CARD', '데모카드', '데모항공', 'EXPENSE', '여행/숙박', '항공', -680000),
    (date '2026-08-05', 'CARD', '데모카드', '데모리조트', 'EXPENSE', '여행/숙박', '숙박', -420000),
    (date '2026-10-11', 'CARD', '데모카드', '데모펜션', 'EXPENSE', '여행/숙박', '숙박', -280000),
    (date '2026-09-06', 'CARD', '데모카드', '데모피부과', 'EXPENSE', '의료/건강', '피부과', -350000),
    (date '2026-08-20', 'CARD', '데모카드', '데모온라인몰', 'REFUND', '온라인쇼핑', '인터넷쇼핑', 45000),
    (date '2026-11-08', 'BANK', '데모 주거래통장', '데모친구 더치페이', 'REIMBURSEMENT', '이체', null, 60000);
  -- 노트북 할부 (9월~다음 해 2월)
  for v_month in 9..12 loop
    insert into demo_tx values (make_date(2026, v_month, 10), 'CARD', '데모카드', '데모전자 노트북 할부', 'EXPENSE', '온라인쇼핑', '가전/전자', -110000);
  end loop;

  -- 저축: 청약 매달 10만원, 적금 7월부터 50만원 (주계좌 출금은 내 계좌 이체)
  for v_month in 1..12 loop
    v_date := make_date(2026, v_month, 2);
    insert into demo_tx values
      (v_date, 'BANK', '주택청약종합저축', '입금', 'INTERNAL_TRANSFER', '저축', null, 100000),
      (v_date, 'BANK', '데모 주거래통장', '주택청약 이체', 'INTERNAL_TRANSFER', '내계좌이체', null, -100000);
    if v_month >= 7 then
      v_date := make_date(2026, v_month, 18);
      insert into demo_tx values
        (v_date, 'BANK', '데모 청년적금', '입금', 'INTERNAL_TRANSFER', '저축', null, 500000),
        (v_date, 'BANK', '데모 주거래통장', '청년적금 이체', 'INTERNAL_TRANSFER', '내계좌이체', null, -500000);
    end if;
  end loop;

  -- 업비트 투자금 이체
  insert into demo_tx values
    (date '2026-03-26', 'BANK', '데모 주거래통장', '업비트 입금', 'INVESTMENT_TRANSFER', '투자', null, -1000000),
    (date '2026-09-26', 'BANK', '데모 주거래통장', '업비트 입금', 'INVESTMENT_TRANSFER', '투자', null, -500000),
    (date '2026-04-10', 'BANK', '데모 주거래통장', '한국투자증권 이체', 'INVESTMENT_TRANSFER', '투자', null, -3000000),
    (date '2026-10-12', 'BANK', '데모 주거래통장', '한국투자증권 이체', 'INVESTMENT_TRANSFER', '투자', null, -3700000);

  -- 카드대금: 전월 카드 사용액을 매달 14일 주계좌에서 결제
  insert into demo_tx
  select (date_trunc('month', d) + interval '1 month 13 days')::date, 'BANK', '데모 주거래통장', '데모카드 대금', 'CARD_SETTLEMENT', '카드대금', null, sum(amt)
  from demo_tx
  where src = 'CARD'
  group by date_trunc('month', d)
  having (date_trunc('month', d) + interval '1 month 13 days')::date <= v_end;

  delete from demo_tx where d > v_end;

  insert into public.transactions (
    user_id, transaction_id, transaction_date, source_type, source_system, account_name, counterparty, description,
    transaction_type, category_l1, category_l2, amount, include_in_ledger, review_required, payment_method
  )
  select v_user, 'demo-' || row_number() over (order by d, src, cp, amt), d, src, 'BANKSALAD', acct, cp, cp,
         typ, l1, l2, amt, true, false, acct
  from demo_tx;

  -- ---------- 재무현황 스냅샷 (12/20) ----------
  -- 주거래통장 잔액: 연초 150만원 + 올해 은행 거래 합계
  select 1500000 + coalesce(sum(amt), 0) into v_cash
  from demo_tx where src = 'BANK' and acct !~ '(적금|청약)';
  select 2400000 + coalesce(sum(amt), 0) into v_savings
  from demo_tx where src = 'BANK' and acct ~ '(적금|청약)';

  insert into public.asset_snapshots (user_id, as_of_date, credit_score, credit_bureau, total_assets, total_liabilities, liquid_assets)
  values (v_user, v_end, 912, 'NICE', v_cash + v_savings + 15000000, 8500000, v_cash)
  returning id into v_snapshot;

  insert into public.asset_snapshot_items (snapshot_id, user_id, side, asset_class, product_name, amount, is_liquid, sort_order) values
    (v_snapshot, v_user, 'ASSET', '자유입출금 자산', '데모 주거래통장', v_cash, true, 1),
    (v_snapshot, v_user, 'ASSET', '저축성 자산', '데모 청년적금', 3000000, false, 2),
    (v_snapshot, v_user, 'ASSET', '저축성 자산', '주택청약종합저축', v_savings - 3000000, false, 3),
    (v_snapshot, v_user, 'ASSET', '동산', '데모 소형차', 15000000, false, 4),
    (v_snapshot, v_user, 'LIABILITY', '장기대출', '데모 학자금대출', 8500000, false, 5);

  insert into public.loan_snapshots (snapshot_id, user_id, loan_type, lender, product_name, principal, balance, interest_rate)
  values (v_snapshot, v_user, '학자금대출', '데모장학재단', '데모 학자금대출', 12000000, 8500000, 1.7);

  -- ---------- 업비트 (최근 30일 매일 수집했다고 가정) ----------
  for v_day_offset in reverse 29..0 loop
    v_btc := 98000000 * (1 + 0.10 * (29 - v_day_offset) / 29.0 + (random() - 0.5) * 0.04);
    v_eth := 3150000 * (1 + 0.04 * (29 - v_day_offset) / 29.0 + (random() - 0.5) * 0.05);
    v_xrp := 2500 * (1 - 0.06 * (29 - v_day_offset) / 29.0 + (random() - 0.5) * 0.05);
    insert into public.invest_snapshots (user_id, broker, captured_at, cash_balance, total_principal, total_valuation)
    values (v_user, 'UPBIT', (date '2026-12-21' - v_day_offset) + time '13:00' - interval '9 hours', 12450,
            760000 + 480000 + 260000,
            round(0.008 * v_btc) + round(0.15 * v_eth) + round(104 * v_xrp))
    returning id into v_inv;
    insert into public.invest_holdings (snapshot_id, user_id, symbol, name, quantity, avg_buy_price, current_price, principal, valuation) values
      (v_inv, v_user, 'BTC', '비트코인', 0.008, 95000000, round(v_btc), 760000, round(0.008 * v_btc)),
      (v_inv, v_user, 'ETH', '이더리움', 0.15, 3200000, round(v_eth), 480000, round(0.15 * v_eth)),
      (v_inv, v_user, 'XRP', '리플', 104, 2500, round(v_xrp), 260000, round(104 * v_xrp));
  end loop;

  -- ---------- 한국투자증권 (가상 시세, 최근 30일 매일 수집했다고 가정) ----------
  for v_day_offset in reverse 29..0 loop
    v_sam := round(68000 * (1 + 0.05 * (29 - v_day_offset) / 29.0 + (random()::numeric - 0.5) * 0.03), -2);
    v_k200 := round(35500 * (1 + 0.035 * (29 - v_day_offset) / 29.0 + (random()::numeric - 0.5) * 0.02), -1);
    v_spx := round(21400 * (1 + 0.03 * (29 - v_day_offset) / 29.0 + (random()::numeric - 0.5) * 0.02), -1);
    v_bond := round(112500 * (1 + 0.004 * (29 - v_day_offset) / 29.0 + (random()::numeric - 0.5) * 0.004), -1);
    insert into public.invest_snapshots (user_id, broker, captured_at, cash_balance, total_principal, total_valuation)
    values (v_user, 'KIS', (date '2026-12-21' - v_day_offset) + time '13:05' - interval '9 hours', 214500,
            2480000 + 1700000 + 1950000 + 336000,
            40 * v_sam + 50 * v_k200 + 100 * v_spx + 3 * v_bond)
    returning id into v_inv;
    insert into public.invest_holdings (snapshot_id, user_id, symbol, name, asset_type, quantity, avg_buy_price, current_price, principal, valuation) values
      (v_inv, v_user, '005930', '삼성전자', 'STOCK', 40, 62000, v_sam, 2480000, 40 * v_sam),
      (v_inv, v_user, '069500', 'KODEX 200', 'ETF', 50, 34000, v_k200, 1700000, 50 * v_k200),
      (v_inv, v_user, '360750', 'TIGER 미국S&P500', 'ETF', 100, 19500, v_spx, 1950000, 100 * v_spx),
      (v_inv, v_user, '148070', 'KOSEF 국고채10년', 'BOND', 3, 112000, v_bond, 336000, 3 * v_bond);
  end loop;

  insert into public.portfolio_targets (user_id, asset_class, target_pct) values
    (v_user, 'CASH', 20), (v_user, 'SAVINGS', 30), (v_user, 'STOCK', 40), (v_user, 'CRYPTO', 10);

  -- ---------- 목표와 할부 ----------
  insert into public.kpi_targets (user_id, kpi_code, comparison, target_value, effective_from) values
    (v_user, 'SAVINGS_RATE', 'GTE', 0.5, date '2026-12-01'),
    (v_user, 'MONTHLY_SAVING', 'GTE', 1800000, date '2026-12-01'),
    (v_user, 'FIXED_COST_RATIO', 'LTE', 0.3, date '2026-12-01'),
    (v_user, 'VARIABLE_COST_RATIO', 'LTE', 0.25, date '2026-12-01');

  insert into public.plan_obligations (user_id, name, kind, monthly_amount, start_month, end_month, counterparty, is_active)
  values (v_user, '노트북 할부', 'INSTALLMENT', 110000, date '2026-09-01', date '2027-02-01', '데모전자 노트북 할부', true);

  -- 시나리오: 직급 경로(2028 시니어, 2031 매니저 승진, 매년 3% 인상 + 승진 시 15%)
  insert into public.plan_scenarios (user_id, name, sort_order, params) values
  (v_user, '컨설턴트 경로 (승진)', 0, jsonb_build_object(
    'salaryGrowthPct', 3, 'livingCostChangePct', 0, 'inflationPct', 2,
    'extraIncomeMonthly', 30000, 'bonusAnnual', 2000000, 'bonusMonth', 7,
    'promotionStartYear', 2028, 'promotionIntervalYears', 3, 'promotionRaisePct', 15,
    'allocSavingsPct', 50, 'allocInvestPct', 50, 'allocPrepayPct', 0,
    'savingsReturnPct', 3, 'investReturnPct', 5, 'movableDepreciationPct', 15)),
  (v_user, '승진 경로 + 생활비 10% 절감', 1, jsonb_build_object(
    'salaryGrowthPct', 3, 'livingCostChangePct', -10, 'inflationPct', 2,
    'extraIncomeMonthly', 30000, 'bonusAnnual', 2000000, 'bonusMonth', 7,
    'promotionStartYear', 2028, 'promotionIntervalYears', 3, 'promotionRaisePct', 15,
    'allocSavingsPct', 40, 'allocInvestPct', 60, 'allocPrepayPct', 0,
    'savingsReturnPct', 3, 'investReturnPct', 5, 'movableDepreciationPct', 15)),
  (v_user, '승진 없음 (인상 3%만)', 2, jsonb_build_object(
    'salaryGrowthPct', 3, 'livingCostChangePct', 0, 'inflationPct', 2,
    'extraIncomeMonthly', 30000, 'bonusAnnual', 2000000, 'bonusMonth', 7,
    'promotionStartYear', 0, 'promotionIntervalYears', 3, 'promotionRaisePct', 0,
    'allocSavingsPct', 50, 'allocInvestPct', 50, 'allocPrepayPct', 0,
    'savingsReturnPct', 3, 'investReturnPct', 5, 'movableDepreciationPct', 15));
end $$;
