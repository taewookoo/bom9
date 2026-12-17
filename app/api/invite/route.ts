import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "../../../lib/server/db";
import { addUsage, usageToday } from "../../../lib/server/guard";
import { inviteCode, normalizeCode } from "../../../lib/server/invite";
import { currentUser } from "../../../lib/server/session";

export const runtime = "nodejs";

const MAX_TRIES = 10;

export async function POST(request: Request) {
  const user = await currentUser(request).catch(() => null);
  if (!user) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  if (user.approved) return NextResponse.json({ ok: true });
  // Ten wrong guesses a day keeps the code from being brute-forced.
  if (await usageToday(user.id, "invite") >= MAX_TRIES) return NextResponse.json({ error: "오늘은 더 시도할 수 없어요. 내일 다시 입력해 주세요." }, { status: 429 });
  const body = await request.json().catch(() => null) as { code?: string } | null;
  const given = normalizeCode(String(body?.code || ""));
  const actual = await inviteCode();
  const match = Boolean(actual) && given.length === actual.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(actual));
  if (!match) {
    await addUsage(user.id, "invite");
    return NextResponse.json({ error: actual ? "초대 코드가 맞지 않아요." : "아직 발급된 초대 코드가 없어요. 관리자에게 문의해 주세요." }, { status: 400 });
  }
  await (await db()).execute({ sql: "UPDATE users SET approved = 1 WHERE id = ?", args: [user.id] });
  return NextResponse.json({ ok: true });
}
