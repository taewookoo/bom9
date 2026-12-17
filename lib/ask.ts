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
