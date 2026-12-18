import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { appChallengeOk } from "../../../../lib/server/session";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return NextResponse.json({ error: "GOOGLE_CLIENT_ID가 설정되지 않았습니다." }, { status: 503 });
  const origin = new URL(request.url).origin;
  const state = crypto.randomBytes(18).toString("base64url");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${origin}/api/auth/callback/google`,
    response_type: "code",
    scope: "openid email profile",
    state,
    // Google's account chooser only after signing out, so a phone with one Google account goes straight in.
    // The Android app signs in from a browser tab, which cannot see the app's cookie, so it asks with ?choose=1.
    ...(/(?:^|;\s*)pivot_choose=1/.test(request.headers.get("cookie") || "") || new URL(request.url).searchParams.get("choose") === "1" ? { prompt: "select_account" } : {}),
  }).toString();
  const response = NextResponse.redirect(url);
  const cookie = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: 600 };
  response.cookies.set({ name: "pivot_oauth_state", value: state, ...cookie });
  response.cookies.set({ name: "pivot_choose", value: "", path: "/", maxAge: 0 });
  const app = new URL(request.url).searchParams.get("app");
  response.cookies.set({ name: "pivot_oauth_app", value: appChallengeOk(app) ? app : "", ...cookie, maxAge: appChallengeOk(app) ? 600 : 0 });
  return response;
}
