import { NextResponse } from "next/server";
import { db } from "../../../lib/server/db";
import { addUsage, usageToday } from "../../../lib/server/guard";
import { currentUser } from "../../../lib/server/session";

export const runtime = "nodejs";

// Three requests a day is enough to fix a typo or re-apply after a refusal, not enough to pester the owner.
const MAX_REQUESTS = 3;

export async function POST(request: Request) {
  const user = await currentUser(request).catch(() => null);
  if (!user) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  if (user.approved) return NextResponse.json({ ok: true, approved: true });
  if (await usageToday(user.id, "request") >= MAX_REQUESTS) return NextResponse.json({ error: "오늘은 더 신청할 수 없어요. 내일 다시 신청해 주세요." }, { status: 429 });
  const body = await request.json().catch(() => null) as { note?: string } | null;
  const note = String(body?.note || "").replace(/\s+/g, " ").trim().slice(0, 200);
  await (await db()).execute({
    sql: "UPDATE users SET request_status = 'requested', request_note = ?, requested_at = ? WHERE id = ?",
    args: [note, new Date().toISOString(), user.id],
  });
  await addUsage(user.id, "request");
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const user = await currentUser(request).catch(() => null);
  if (!user) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  await (await db()).execute({ sql: "UPDATE users SET request_status = '' WHERE id = ? AND approved = 0", args: [user.id] });
  return NextResponse.json({ ok: true });
}
