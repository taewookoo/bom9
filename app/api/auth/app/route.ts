import { NextResponse } from "next/server";
import { readHandoff, sessionCookie, sessionToken } from "../../../../lib/server/session";

export const runtime = "nodejs";

// The Android app opens this inside its WebView with the token from the browser and the verifier it kept.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const userId = readHandoff(url.searchParams.get("token"), url.searchParams.get("verifier"));
  if (!userId) return NextResponse.redirect(`${url.origin}/?login_error=${encodeURIComponent("로그인 연결이 만료됐어요. 다시 로그인해 주세요.")}`);
  const response = NextResponse.redirect(`${url.origin}/`);
  response.cookies.set(sessionCookie(sessionToken(userId)));
  return response;
}
