import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "../../../../../lib/server/db";
import { appChallengeOk, handoffToken, ownerEmail, sessionCookie, sessionToken } from "../../../../../lib/server/session";

export const runtime = "nodejs";

function cookieOf(request: Request, name: string) {
  const value = request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1];
  return value ? decodeURIComponent(value) : null;
}

// The browser tab that finished Google sign-in for the Android app sends the result back to it.
function backToApp(token: string | null, error?: string) {
  const target = `pivot://auth?${new URLSearchParams(token ? { token } : { error: error || "로그인에 실패했어요." }).toString()}`;
  const html = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pivot</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111214;color:#f2f2f2;font-family:system-ui,sans-serif;text-align:center}a{display:inline-block;margin-top:16px;padding:14px 22px;border-radius:12px;background:#3dd68c;color:#111214;font-weight:600;text-decoration:none}p{color:#a6a7ab;word-break:keep-all}</style></head>
<body><main><h2>${token ? "로그인했어요" : "로그인하지 못했어요"}</h2><p>Pivot 앱으로 돌아가요.</p><a href="${target}">Pivot 앱 열기</a></main>
<script>location.href=${JSON.stringify(target)}</script></body></html>`;
  const response = new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  response.cookies.set({ name: "pivot_oauth_state", value: "", path: "/", maxAge: 0 });
  response.cookies.set({ name: "pivot_oauth_app", value: "", path: "/", maxAge: 0 });
  return response;
}

function back(origin: string, error?: string) {
  const response = NextResponse.redirect(`${origin}/${error ? `?login_error=${encodeURIComponent(error)}` : ""}`);
  response.cookies.set({ name: "pivot_oauth_state", value: "", path: "/", maxAge: 0 });
  return response;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expected = cookieOf(request, "pivot_oauth_state");
  const appChallenge = cookieOf(request, "pivot_oauth_app");
  const app = appChallengeOk(appChallenge) ? appChallenge : null;
  const fail = (message: string) => app ? backToApp(null, message) : back(origin, message);
  if (url.searchParams.get("error")) return fail("로그인을 취소했어요.");
  if (!code || !state || !expected || state !== expected) return fail("로그인 요청이 만료됐어요. 다시 시도해 주세요.");

  try {
    const token = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID || "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
        redirect_uri: `${origin}/api/auth/callback/google`,
        grant_type: "authorization_code",
      }),
    }).then((response) => response.json()) as { access_token?: string };
    if (!token.access_token) return fail("Google 로그인에 실패했어요.");
    const profile = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${token.access_token}` } })
      .then((response) => response.json()) as { email?: string; email_verified?: boolean; name?: string; picture?: string };
    const email = (profile.email || "").toLowerCase();
    if (!email || profile.email_verified === false) return fail("확인된 Google 이메일이 필요해요.");

    const client = await db();
    const existing = await client.execute({ sql: "SELECT id FROM users WHERE email = ?", args: [email] });
    let userId = existing.rows[0]?.id ? String(existing.rows[0].id) : "";
    if (userId) {
      await client.execute({ sql: "UPDATE users SET name = ?, picture = ? WHERE id = ?", args: [profile.name || "", profile.picture || "", userId] });
    } else {
      userId = crypto.randomUUID();
      await client.execute({
        sql: "INSERT INTO users (id, email, name, picture, approved, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        args: [userId, email, profile.name || "", profile.picture || "", email === ownerEmail() ? 1 : 0, new Date().toISOString()],
      });
    }
    if (app) return backToApp(handoffToken(userId, app));
    const response = back(origin);
    response.cookies.set(sessionCookie(sessionToken(userId)));
    return response;
  } catch {
    return fail("로그인 처리 중 문제가 생겼어요.");
  }
}
