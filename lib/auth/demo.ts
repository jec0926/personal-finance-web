/*
 * 시연 모드: 실제 데이터 대신 데모 사용자(가상 데이터)를 보여준다.
 * 쿠키 pf_demo=1 이면 로그인 세션의 이메일을 데모 사용자로 바꿔, 모든 화면·API가 데모 데이터를 읽는다.
 * 데모 데이터는 scripts/demo-seed.sql 로 만든다.
 */
export const DEMO_COOKIE = "pf_demo";
export const DEMO_EMAIL = "demo@personal-finance.local";

export function isDemoEmail(email: string | null | undefined) {
  return email?.trim().toLowerCase() === DEMO_EMAIL;
}
