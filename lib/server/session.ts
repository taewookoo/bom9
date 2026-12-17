import crypto from "node:crypto";
import { db } from "./db";

export const SESSION_COOKIE = "pivot_session";
const SESSION_DAYS = 60;

export type User = { id: string; email: string; name: string; picture: string; approved: boolean; owner: boolean };

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("SESSION_SECRET이 설정되지 않았습니다.");
  return value;
}

function sign(payload: string) {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function sessionToken(userId: string) {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + SESSION_DAYS * 86400 * 1000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function sessionCookie(token: string) {
  return { name: SESSION_COOKIE, value: token, httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: SESSION_DAYS * 86400 };
}

function readToken(token: string | undefined) {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  if (expected.length !== signature.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { uid?: string; exp?: number };
    return data.uid && data.exp && data.exp > Date.now() ? data.uid : null;
  } catch {
    return null;
  }
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export function ownerEmail() {
  return (process.env.OWNER_EMAIL || "").trim().toLowerCase();
}

export async function currentUser(request: Request): Promise<User | null> {
  let userId: string | null;
  try {
    userId = readToken(cookieValue(request, SESSION_COOKIE));
  } catch {
    return null;
  }
  if (!userId) return null;
  const result = await (await db()).execute({ sql: "SELECT id, email, name, picture, approved FROM users WHERE id = ?", args: [userId] });
  const row = result.rows[0];
  if (!row) return null;
  const owner = Boolean(ownerEmail()) && String(row.email).toLowerCase() === ownerEmail();
  return { id: String(row.id), email: String(row.email), name: String(row.name), picture: String(row.picture), approved: owner || Number(row.approved) === 1, owner };
}
