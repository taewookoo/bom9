import { NextResponse } from "next/server";
import { db, koreaDay } from "./db";
import { currentUser, type User } from "./session";

// Members get this many Claude summaries per Korea-time day; the owner is not limited.
export const DAILY_LIMITS = { analyze: 7, ask: 20 } as const;
export type UsageKind = keyof typeof DAILY_LIMITS | "invite" | "visit" | "transcribe" | "request";

type Need = "approved" | "owner";

export async function requireUser(request: Request, need: Need = "approved"): Promise<User | NextResponse> {
  const user = await currentUser(request).catch(() => null);
  if (!user) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  if (!user.approved) return NextResponse.json({ error: "초대 코드를 입력해 가입하면 쓸 수 있어요." }, { status: 403 });
  if (need === "owner" && !user.owner) return NextResponse.json({ error: "관리자만 쓸 수 있는 기능이에요." }, { status: 403 });
  return user;
}

export async function usageToday(userId: string, kind: UsageKind) {
  const result = await (await db()).execute({ sql: "SELECT count FROM usage WHERE user_id = ? AND day = ? AND kind = ?", args: [userId, koreaDay(), kind] });
  return Number(result.rows[0]?.count || 0);
}

export async function addUsage(userId: string, kind: UsageKind) {
  await (await db()).execute({
    sql: "INSERT INTO usage (user_id, day, kind, count) VALUES (?, ?, ?, 1) ON CONFLICT (user_id, day, kind) DO UPDATE SET count = count + 1",
    args: [userId, koreaDay(), kind],
  });
}

// One page load counts as one visit; the admin panel reads the days and the last time.
export async function recordVisit(userId: string) {
  const client = await db();
  await client.batch([
    { sql: "UPDATE users SET last_seen_at = ? WHERE id = ?", args: [new Date().toISOString(), userId] },
    { sql: "INSERT INTO usage (user_id, day, kind, count) VALUES (?, ?, 'visit', 1) ON CONFLICT (user_id, day, kind) DO UPDATE SET count = count + 1", args: [userId, koreaDay()] },
  ], "write");
}

// Returns a refusal when a member has used up today's allowance, otherwise null.
export async function overLimit(user: User, kind: keyof typeof DAILY_LIMITS) {
  if (user.owner) return null;
  const used = await usageToday(user.id, kind);
  if (used < DAILY_LIMITS[kind]) return null;
  const label = kind === "analyze" ? "회의록 정리" : "질문";
  return NextResponse.json({ error: `오늘 ${label} ${DAILY_LIMITS[kind]}회를 모두 썼어요. 내일 다시 쓸 수 있어요.`, limit: true }, { status: 429 });
}
