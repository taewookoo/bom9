import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "../../../../lib/server/session";

export async function POST() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set({ name: SESSION_COOKIE, value: "", path: "/", maxAge: 0 });
  // The next sign-in shows Google's account chooser, so another account can be picked.
  response.cookies.set({ name: "pivot_choose", value: "1", httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 30 * 86400 });
  return response;
}
