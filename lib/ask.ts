import { MEETING_TYPES, meetingTypeOf } from "./meeting-types";
import { transcriptText, type Segment } from "./transcript";

export type AskMeeting = {
  id: string;
  title: string;
  meetingDate: string;
  meetingTime?: string;
  meetingType?: string;
  attendees?: string[];
  summary: string;
  decisions: string[];
  actionItems: { task: string; owner: string; dueDate: string }[];
  workUpdates?: { title: string; details: string[] }[];
  scheduleItems?: { date: string; content: string }[];
  conclusion?: string;
  keywords?: string[];
  transcript: string;
  segments?: Segment[];
};

export type AskContext = { index: string; details: string };

const DETAIL_COUNT = 5;
const INDEX_COUNT = 60;
const TRANSCRIPT_CHARS = 6000;
const CURRENT_TRANSCRIPT_CHARS = 12000;

// Korean has no spaces between particles and stems, so overlap is counted on two-letter pieces.
function pieces(text: string) {
  const compact = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
  const set = new Set<string>();
  for (const word of compact.split(" ")) {
    if (word.length === 1) continue;
    for (let i = 0; i < word.length - 1; i += 1) set.add(word.slice(i, i + 2));
  }
  return set;
}

function overlap(question: Set<string>, text: string) {
  const lower = text.toLowerCase();
  let hits = 0;
  question.forEach((piece) => { if (lower.includes(piece)) hits += 1; });
  return hits;
}

function headline(meeting: AskMeeting) {
  return [meeting.title, meeting.summary, meeting.conclusion || "", ...(meeting.keywords || []), ...(meeting.attendees || [])].join(" ");
}

function body(meeting: AskMeeting) {
  return [
    ...meeting.decisions,
    ...meeting.actionItems.flatMap((item) => [item.task, item.owner]),
    ...(meeting.workUpdates || []).flatMap((update) => [update.title, ...update.details]),
    ...(meeting.scheduleItems || []).map((item) => item.content),
  ].join(" ");
}

function transcriptOf(meeting: AskMeeting) {
  return meeting.segments?.length ? transcriptText(meeting.segments) : meeting.transcript;
}

function detailOf(meeting: AskMeeting, limit: number) {
  const transcript = transcriptOf(meeting) || "";
  const lines = [
    `<meeting id="${meeting.id}">`,
    `제목: ${meeting.title}`,
    `일시: ${meeting.meetingDate}${meeting.meetingTime ? ` ${meeting.meetingTime}` : ""}`,
    `유형: ${MEETING_TYPES[meetingTypeOf(meeting.meetingType)].label}`,
    meeting.attendees?.length ? `참석자: ${meeting.attendees.join(", ")}` : "",
    `요약: ${meeting.summary}`,
    meeting.decisions.length ? `결정 사항:\n${meeting.decisions.map((item) => `- ${item}`).join("\n")}` : "",
    meeting.actionItems.length ? `할 일:\n${meeting.actionItems.map((item) => `- ${item.task}${item.owner ? ` (담당 ${item.owner})` : ""}${item.dueDate ? ` (기한 ${item.dueDate})` : ""}`).join("\n")}` : "",
    (meeting.workUpdates || []).length ? `논의:\n${(meeting.workUpdates || []).map((update) => `- ${update.title}: ${update.details.join(" / ")}`).join("\n")}` : "",
    (meeting.scheduleItems || []).length ? `일정:\n${(meeting.scheduleItems || []).map((item) => `- ${item.date} ${item.content}`).join("\n")}` : "",
    meeting.conclusion ? `결론: ${meeting.conclusion}` : "",
    `원문${transcript.length > limit ? " (앞부분)" : ""}:\n${transcript.slice(0, limit)}`,
    "</meeting>",
  ];
  return lines.filter(Boolean).join("\n");
}

// Picks what to send with a question: the meeting on screen, then the ones whose words
// overlap the question most, newest first on ties; with no overlap at all, the latest few.
// Every meeting still appears in a one-line index so "언제 했지?" questions can be answered.
export function askContext(meetings: AskMeeting[], question: string, currentId?: string): AskContext {
  const wanted = pieces(question);
  const sorted = [...meetings].sort((a, b) => (b.meetingDate + (b.meetingTime || "")).localeCompare(a.meetingDate + (a.meetingTime || "")));
  const scored = sorted.map((meeting, order) => ({ meeting, order, score: overlap(wanted, headline(meeting)) * 3 + overlap(wanted, body(meeting)) * 2 + overlap(wanted, transcriptOf(meeting) || "") }));
  const current = sorted.find((meeting) => meeting.id === currentId);
  const ranked = scored.filter((item) => item.meeting.id !== currentId && item.score > 0).sort((a, b) => b.score - a.score || a.order - b.order).map((item) => item.meeting);
  const picked = [...(current ? [current] : []), ...(ranked.length ? ranked : sorted.filter((meeting) => meeting.id !== currentId))].slice(0, DETAIL_COUNT);
  return {
    index: sorted.slice(0, INDEX_COUNT).map((meeting) => `${meeting.id} | ${meeting.meetingDate} | ${meeting.title} | ${meeting.summary.slice(0, 80)}`).join("\n"),
    details: picked.map((meeting) => detailOf(meeting, meeting.id === currentId ? CURRENT_TRANSCRIPT_CHARS : TRANSCRIPT_CHARS)).join("\n\n"),
  };
}

function spoken(date: string) {
  const match = date.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return match ? `${Number(match[1])}월 ${Number(match[2])}일` : date;
}

const DEMO_NOTE = "\n\n샘플 화면이라 샘플 회의로만 답해요. 로그인하면 내 회의록으로 답해 드려요.";

// Visitors without an account get answers built from the sample meetings in the browser, so the preview costs nothing.
export function demoAnswer(meetings: AskMeeting[], question: string, today: string, currentId?: string): { answer: string; meetingIds: string[] } {
  const scope = currentId ? meetings.filter((meeting) => meeting.id === currentId) : meetings;
  const recent = [...scope].sort((a, b) => b.meetingDate.localeCompare(a.meetingDate));
  const cite = (meeting: AskMeeting) => `「${meeting.title}」(${spoken(meeting.meetingDate)})`;
  const done = (answer: string, used: AskMeeting[]) => ({ answer: answer + DEMO_NOTE, meetingIds: [...new Set(used.map((meeting) => meeting.id))].slice(0, 4) });

  if (/할\s?일|담당|액션|누가|맡/.test(question)) {
    const items = recent.flatMap((meeting) => meeting.actionItems.filter((item) => !item.dueDate || item.dueDate >= today).map((item) => ({ item, meeting }))).sort((a, b) => (a.item.dueDate || "9").localeCompare(b.item.dueDate || "9")).slice(0, 6);
    if (items.length) return done(`남은 할 일은 이렇게 있어요.\n${items.map(({ item, meeting }) => `• ${item.task} — ${item.owner || "담당 미정"}${item.dueDate ? `, ${spoken(item.dueDate)}까지` : ""}\n  ${cite(meeting)}`).join("\n")}`, items.map(({ meeting }) => meeting));
  }
  if (/일정|언제|마감|날짜|이번\s?달|다음\s?주/.test(question)) {
    const items = recent.flatMap((meeting) => (meeting.scheduleItems || []).filter((item) => item.date >= today).map((item) => ({ item, meeting }))).sort((a, b) => a.item.date.localeCompare(b.item.date)).slice(0, 6);
    if (items.length) return done(`앞으로 잡힌 일정이에요.\n${items.map(({ item, meeting }) => `• ${spoken(item.date)} ${item.content}\n  ${cite(meeting)}`).join("\n")}`, items.map(({ meeting }) => meeting));
  }
  if (/결정|정한|합의|확정/.test(question)) {
    const items = recent.flatMap((meeting) => meeting.decisions.map((decision) => ({ decision, meeting }))).slice(0, 6);
    if (items.length) return done(`결정된 내용은 이래요.\n${items.map(({ decision, meeting }) => `• ${decision}\n  ${cite(meeting)}`).join("\n")}`, items.map(({ meeting }) => meeting));
  }
  if (/요약|요점|정리|세\s?줄|어땠/.test(question) || currentId) {
    const picked = recent.slice(0, currentId ? 1 : 3);
    if (picked.length) return done(`${currentId ? "이 회의" : "최근 회의"} 요점이에요.\n${picked.map((meeting) => `• ${cite(meeting)}\n  ${meeting.summary}`).join("\n")}`, picked);
  }
  const words = pieces(question);
  const best = [...scope].map((meeting) => ({ meeting, score: overlap(words, headline(meeting)) * 3 + overlap(words, body(meeting)) + overlap(words, transcriptOf(meeting) || "") }))
    .sort((a, b) => b.score - a.score)[0];
  if (best && best.score > 0) {
    const meeting = best.meeting;
    const lines = (meeting.workUpdates || []).flatMap((update) => update.details.map((detail) => ({ text: `${update.title}: ${detail}`, score: overlap(words, `${update.title} ${detail}`) })))
      .filter((line) => line.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map((line) => `• ${line.text}`);
    return done(`${cite(meeting)}에서 찾았어요.\n${lines.length ? lines.join("\n") : meeting.summary}${meeting.conclusion ? `\n\n결론: ${meeting.conclusion}` : ""}`, [meeting]);
  }
  return done("샘플 회의에서 관련 내용을 찾지 못했어요. '남은 할 일', '다음 일정', '결정된 것'처럼 물어보세요.", []);
}
