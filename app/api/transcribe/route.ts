import { NextResponse } from "next/server";
import { addUsage, overLimit, requireUser, usageToday } from "../../../lib/server/guard";

export const runtime = "nodejs";
export const maxDuration = 60;

// Vercel rejects request bodies above ~4.5MB before this code runs; phones send 2-minute pieces well under it.
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(["audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg"]);
// A member's pieces per day: 90 two-minute pieces is three hours of meetings.
const MEMBER_PIECES_PER_DAY = 90;
// The first model this OpenAI key can use wins; an unknown model name falls through to the next.
const MODELS = [process.env.OPENAI_TRANSCRIBE_MODEL, "gpt-4o-mini-transcribe", "whisper-1"].filter((model): model is string => Boolean(model));

async function transcribe(apiKey: string, audio: File, prompt: string): Promise<{ text: string } | { error: string; status: number }> {
  let lastError = "음성을 글자로 바꾸지 못했어요.";
  let status = 502;
  for (const model of MODELS) {
    const payload = new FormData();
    payload.append("file", audio, audio.name || "meeting.webm");
    payload.append("model", model);
    payload.append("language", "ko");
    if (prompt) payload.append("prompt", prompt);
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: payload,
    });
    const body = await response.json().catch(() => null) as { text?: string; error?: { message?: string; code?: string } } | null;
    if (response.ok) return { text: (body?.text || "").trim() };
    console.error("transcribe failed", { model, status: response.status, code: body?.error?.code, type: (body?.error as { type?: string } | undefined)?.type, message: body?.error?.message });
    // OpenAI answers 429 both for an empty balance and for a short burst limit; only the second is worth retrying.
    if (body?.error?.code === "insufficient_quota" || (body?.error as { type?: string } | undefined)?.type === "insufficient_quota") {
      return { error: "OpenAI 사용 크레딧이 부족해 음성을 글자로 바꾸지 못했어요. 관리자에게 알려 주세요.", status: 402 };
    }
    if (response.status === 401) return { error: "서버의 OpenAI API 키가 올바르지 않아요. 관리자에게 알려 주세요.", status: 502 };
    if (response.status === 429) return { error: "음성 변환 요청이 몰렸어요. 잠시 후 다시 시도해요.", status: 503 };
    lastError = body?.error?.message || lastError;
    status = response.status;
    const unknownModel = (response.status === 400 || response.status === 404) && (body?.error?.code === "model_not_found" || /model/i.test(body?.error?.message || ""));
    if (!unknownModel) break;
  }
  return { error: lastError, status };
}

export async function POST(request: Request) {
  const user = await requireUser(request);
  if (user instanceof NextResponse) return user;
  // A member out of summaries today could not use the text anyway, so the audio is not paid for.
  const refusal = await overLimit(user, "analyze");
  if (refusal) return refusal;
  if (!user.owner && await usageToday(user.id, "transcribe") >= MEMBER_PIECES_PER_DAY) {
    return NextResponse.json({ error: "오늘 녹음 변환 한도를 모두 썼어요. 내일 다시 쓸 수 있어요.", limit: true }, { status: 429 });
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "서버에 OPENAI_API_KEY가 설정되지 않았습니다." }, { status: 503 });

  const form = await request.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof File)) return NextResponse.json({ error: "음성 파일을 찾을 수 없습니다." }, { status: 400 });
  if (audio.size === 0 || audio.size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: "음성 조각이 너무 커요." }, { status: 413 });
  const audioType = audio.type.split(";", 1)[0].toLowerCase();
  if (audioType && !ACCEPTED_TYPES.has(audioType)) return NextResponse.json({ error: "지원하지 않는 음성 형식입니다." }, { status: 400 });
  const prompt = String(form?.get("prompt") || "").slice(0, 600);

  const result = await transcribe(apiKey, audio, prompt);
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status >= 400 && result.status < 600 ? result.status : 502 });
  await addUsage(user.id, "transcribe");
  return NextResponse.json({ text: result.text });
}
