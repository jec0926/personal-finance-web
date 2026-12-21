import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { cookies } from "next/headers";

import { DEMO_COOKIE, DEMO_EMAIL } from "@/lib/auth/demo";

const allowedEmail = process.env.ALLOWED_EMAIL?.trim().toLowerCase();

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google],

  pages: {
    signIn: "/login",
    error: "/login",
  },

  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider !== "google") {
        return false;
      }

      const email = profile?.email?.trim().toLowerCase();

      if (!email || !allowedEmail) {
        return false;
      }

      return email === allowedEmail;
    },

    // 시연 모드면 세션 이메일을 데모 사용자로 바꿔 실제 데이터 대신 가상 데이터를 읽게 한다
    async session({ session }) {
      try {
        const store = await cookies();
        if (store.get(DEMO_COOKIE)?.value === "1" && session.user) {
          session.user.email = DEMO_EMAIL;
          session.user.name = "시연용 데모";
        }
      } catch {
        // 요청 밖(프록시 등)에서는 쿠키를 읽을 수 없으므로 그대로 둔다
      }
      return session;
    },

    authorized({ auth, request }) {
      const pathname = request.nextUrl.pathname;

      // OAuth 자체 경로와 로그인 페이지는 항상 접근 허용
      if (
        pathname === "/login" ||
        pathname.startsWith("/api/auth") ||
        // Vercel Cron: 세션 대신 route 안에서 CRON_SECRET을 확인한다
        pathname.startsWith("/api/cron/")
      ) {
        return true;
      }

      // 나머지는 로그인 필요
      return !!auth?.user;
    },
  },
});