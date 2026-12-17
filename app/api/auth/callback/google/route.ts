import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "../../../../../lib/server/db";
import { ownerEmail, sessionCookie, sessionToken } from "../../../../../lib/server/session";

export const runtime = "nodejs";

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
  const expected = request.headers.get("cookie")?.match(/(?:^|;\s*)pivot_oauth_state=([^;]+)/)?.[1];
  if (url.searchParams.get("error")) return back(origin, "로그인을 취소했어요.");
  if (!code || !state || !expected || state !== decodeURIComponent(expected)) return back(origin, "로그인 요청이 만료됐어요. 다시 시도해 주세요.");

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
    if (!token.access_token) return back(origin, "Google 로그인에 실패했어요.");
    const profile = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${token.access_token}` } })
      .then((response) => response.json()) as { email?: string; email_verified?: boolean; name?: string; picture?: string };
    const email = (profile.email || "").toLowerCase();
    if (!email || profile.email_verified === false) return back(origin, "확인된 Google 이메일이 필요해요.");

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
    const response = back(origin);
    response.cookies.set(sessionCookie(sessionToken(userId)));
    return response;
  } catch {
    return back(origin, "로그인 처리 중 문제가 생겼어요.");
  }
}
