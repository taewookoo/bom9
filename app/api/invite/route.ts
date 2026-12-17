import { NextResponse } from "next/server";
import { addUsage, usageToday } from "../../../lib/server/guard";
import { redeemInvite } from "../../../lib/server/invite";
import { currentUser } from "../../../lib/server/session";

export const runtime = "nodejs";

const MAX_TRIES = 10;

export async function POST(request: Request) {
  const user = await currentUser(request).catch(() => null);
  if (!user) return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  if (user.approved) return NextResponse.json({ ok: true });
  // Ten wrong guesses a day keeps codes from being brute-forced.
  if (await usageToday(user.id, "invite") >= MAX_TRIES) return NextResponse.json({ error: "오늘은 더 시도할 수 없어요. 내일 다시 입력해 주세요." }, { status: 429 });
  const body = await request.json().catch(() => null) as { code?: string } | null;
  if (!await redeemInvite(String(body?.code || ""), user.id)) {
    await addUsage(user.id, "invite");
    return NextResponse.json({ error: "코드가 맞지 않거나 이미 사용된 코드예요. 관리자에게 새 코드를 받아 주세요." }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
