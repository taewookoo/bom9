"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { cleanAnalysisText, cleanDate, recoverLeakedFields } from "../lib/analysis-cleanup";
import { DEMO_MEETINGS } from "../lib/demo-meetings";
import { deleteAudio, hasPending, importLegacy, legacyCount, loadAudio, loadMeetings, loadTodos, pullRemote, pushNow, saveAudio, saveMeetings, saveTodos } from "../lib/store";
import type { Account } from "../lib/account";
import { AuthGate } from "./auth-gate";
import { AccountMenu } from "./account-menu";
import { paragraphsOf, transcriptText, type Segment } from "../lib/transcript";
import { TOUR_STEPS, Tour } from "./tour";
import { StatusPill, TodoPage } from "./todo-page";
import { linkMeetingTodos, newTodo, todoFor, type Todo, type TodoStatus } from "../lib/todos";
import { CalendarPage } from "./calendar-page";
import { AskPanel } from "./ask-panel";
import { ChunkTranscriber, isMobileBrowser, segmentsFromChunks, type ChunkText } from "../lib/mobile-transcribe";
import { NATIVE_EVENT, nativeRecorder, nativeResults, nativeState } from "../lib/native-recorder";
import { MEETING_TYPES, MEETING_TYPE_KEYS, meetingTypeOf, parseNames, type MeetingType } from "../lib/meeting-types";

type ActionItem = { task: string; owner: string; dueDate: string };
type WorkUpdate = { title: string; details: string[] };
type ScheduleItem = { date: string; content: string };

type Minutes = {
  title: string;
  summary: string;
  decisions: string[];
  actionItems: ActionItem[];
  discussionPoints: string[];
};

type TimedNote = { id: string; elapsed: number; text: string; highlight?: boolean };

type SavedMeeting = Minutes & {
  id: string;
  transcript: string;
  createdAt: string;
  meetingDate: string;
  meetingTime?: string;
  duration?: number;
  audioSize?: number;
  notes?: TimedNote[];
  vocabulary?: string[];
  meetingType?: MeetingType;
  attendees?: string[];
  workUpdates?: WorkUpdate[];
  scheduleItems?: ScheduleItem[];
  conclusion?: string;
  keywords?: string[];
  segments?: Segment[];
  // analyzing: Claude is summarising. scheduled: shown on the web, written to Notion at
  // notionDueAt. syncing: Notion write in flight.
  notionState?: "analyzing" | "scheduled" | "syncing" | "complete" | "failed";
  notionDueAt?: number;
  notionUrl?: string;
  notionPageIds?: string[];
  // The title Notion last confirmed; when it differs from title, the next sync pushes the rename.
  notionTitle?: string;
  actionPageIds?: (string | null)[];
  actionPageUrls?: (string | null)[];
  todosLinked?: boolean;
};

type Analysis = Partial<Pick<SavedMeeting, "summary" | "decisions" | "actionItems" | "workUpdates" | "scheduleItems" | "conclusion" | "keywords">>;

type RecognitionResultItem = {
  isFinal: boolean;
  0: { transcript: string };
};

type RecognitionEvent = Event & {
  resultIndex: number;
  results: ArrayLike<RecognitionResultItem>;
};

type BrowserRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  phrases?: unknown[];
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: Event & { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type BrowserRecognitionConstructor = new () => BrowserRecognition;
type SpeechRecognitionPhraseConstructor = new (phrase: string, boost?: number) => unknown;

declare global {
  interface Window {
    SpeechRecognition?: BrowserRecognitionConstructor;
    webkitSpeechRecognition?: BrowserRecognitionConstructor;
    SpeechRecognitionPhrase?: SpeechRecognitionPhraseConstructor;
  }
}

type View = "home" | "detail" | "focus" | "todo" | "calendar";
type Panel = "memo" | "text" | null;

// Storage keys keep the old bom9 prefix so data saved before the Pivot rebrand still loads.
const VOCABULARY_KEY = "bom9-vocabulary";
const TYPE_KEY = "bom9-meeting-type";
const ATTENDEES_KEY = "bom9-attendees";
const TOUR_KEY = "bom9-tour-done";
const EMPTY_MEETINGS: SavedMeeting[] = [];
const WAVE_BARS = [8, 14, 20, 12, 24, 18, 10, 22, 16, 24, 12, 18, 8, 6];
const RAW_SUMMARY = "브라우저 실시간 음성 인식으로 생성된 회의 원문입니다.";
const MOBILE_PENDING_TRANSCRIPT = "녹음을 글자로 바꾸는 중이에요…";
const MOBILE_SUMMARY = "녹음 파일을 서버에서 글자로 바꾼 회의 원문입니다.";
const EMPTY_SUMMARY = "음성 인식 결과를 받지 못해 원문 없이 저장된 회의 기록입니다.";
const WEEKDAYS = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

function parseVocabulary(value: string) {
  return value.split(/[\n,]/).map((term) => term.trim()).filter(Boolean).slice(0, 30);
}

function textList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").map(cleanAnalysisText).filter(Boolean) : [];
}

// Records saved before the analysis fix keep tool markup and "<UNKNOWN>" dates in
// localStorage; repair them on load so old meetings read like their Notion page.
function repairMeeting(meeting: SavedMeeting): SavedMeeting {
  const summary = meeting.summary || "";
  const leaked = /<\/?(?:summary|parameter)\b/i.test(summary);
  const dirtyDates = [...(meeting.scheduleItems || []).map((item) => item.date), ...(meeting.actionItems || []).map((item) => item.dueDate)]
    .some((date) => Boolean(date) && cleanDate(date) !== date);
  if (!leaked && !dirtyDates) return meeting;
  const source = leaked ? recoverLeakedFields(meeting as unknown as Record<string, unknown>) : (meeting as unknown as Record<string, unknown>);
  const objects = (value: unknown) => Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : [];
  return {
    ...meeting,
    summary: leaked ? cleanAnalysisText(summary) : summary,
    decisions: textList(source.decisions),
    conclusion: typeof source.conclusion === "string" ? cleanAnalysisText(source.conclusion) : meeting.conclusion,
    workUpdates: objects(source.workUpdates).map((item) => ({ title: cleanAnalysisText(String(item.title || "")), details: textList(item.details) })).filter((item) => item.title || item.details.length),
    scheduleItems: objects(source.scheduleItems).map((item) => ({ date: cleanDate(item.date), content: cleanAnalysisText(String(item.content || "")) })).filter((item) => item.content),
    actionItems: objects(source.actionItems).map((item) => ({ task: cleanAnalysisText(String(item.task || "")), owner: cleanAnalysisText(String(item.owner || "")), dueDate: cleanDate(item.dueDate) })).filter((item) => item.task),
  };
}

const DEMO_STATUSES: TodoStatus[] = ["진행 중", "시작 전", "완료", "미실시"];

function demoTodos() {
  let turn = 0;
  return (DEMO_MEETINGS as SavedMeeting[]).reduce<Todo[]>((todos, meeting) => linkMeetingTodos(todos, meeting), [])
    .map((todo) => ({ ...todo, status: DEMO_STATUSES[turn++ % DEMO_STATUSES.length], notionUrl: "https://www.notion.so/" }));
}

// Meetings saved before the to-do list existed get their action items linked once.
function backfillTodos(meetings: SavedMeeting[], todos: Todo[]) {
  let nextTodos = todos;
  const nextMeetings = meetings.map((meeting) => {
    if (meeting.todosLinked || !meeting.actionItems?.length || !hasAnalysis(meeting)) return meeting;
    nextTodos = linkMeetingTodos(nextTodos, meeting);
    return { ...meeting, todosLinked: true };
  });
  return { meetings: nextMeetings, todos: nextTodos, changed: nextTodos !== todos };
}

function repairAll(stored: SavedMeeting[]) {
  const repaired = stored.map(repairMeeting);
  return { repaired, changed: repaired.some((meeting, index) => meeting !== stored[index]) };
}

function transcriptOf(meeting: SavedMeeting) {
  return meeting.segments?.length ? transcriptText(meeting.segments) : meeting.transcript;
}

function matchesQuery(meeting: SavedMeeting, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [
    meeting.title, meeting.summary, meeting.conclusion, meeting.transcript,
    ...(meeting.keywords || []), ...(meeting.decisions || []),
    ...workUpdatesOf(meeting).flatMap((update) => [update.title, ...update.details]),
    ...(meeting.actionItems || []).flatMap((item) => [item.task, item.owner]),
    ...(meeting.notes || []).map((note) => note.text),
  ].some((value) => value?.toLowerCase().includes(needle));
}

// MediaRecorder WebM files carry no duration, so the player cannot seek until
// it has scanned to the end once.
function fixStreamDuration(audio: HTMLAudioElement) {
  if (audio.duration !== Infinity) return;
  audio.ondurationchange = () => {
    audio.ondurationchange = null;
    audio.currentTime = 0;
  };
  audio.currentTime = 1e101;
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const rest = (seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${rest}`;
}

function formatLength(seconds?: number) {
  if (!seconds) return "";
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes >= 60 ? `${Math.floor(minutes / 60)}시간 ${minutes % 60}분` : `${minutes}분`;
}

function fileExtension(type: string) {
  if (type.includes("mp4")) return "mp4";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("wav")) return "wav";
  return "webm";
}

function koreaDateParts(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

function dateParts(meetingDate: string) {
  const [year, month, day] = meetingDate.split("-").map(Number);
  if (!year || !month || !day) return null;
  return { month, day, weekday: WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] };
}

function formatWhen(meetingDate: string, meetingTime?: string) {
  const parts = dateParts(meetingDate);
  if (!parts) return "날짜 미정";
  let time = "";
  if (meetingTime && /^\d{2}:\d{2}$/.test(meetingTime)) {
    const [hour, minute] = meetingTime.split(":").map(Number);
    time = ` ${hour < 12 ? "오전" : "오후"} ${hour % 12 || 12}:${String(minute).padStart(2, "0")}`;
  }
  return `${parts.month}월 ${parts.day}일 ${parts.weekday}${time}`;
}

function suggestedMeetingTitle(meetingDate: string, meetings: SavedMeeting[]) {
  const [, month = "", day = ""] = meetingDate.split("-");
  const sequence = meetings.filter((meeting) => meeting.meetingDate === meetingDate).length + 1;
  return `${month}/${day}일 ${sequence}번 회의`;
}

function meetingDateTime(meetingDate: string, meetingTime: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate) || !/^\d{2}:\d{2}$/.test(meetingTime)) return new Date().toISOString();
  return new Date(`${meetingDate}T${meetingTime}:00+09:00`).toISOString();
}

// Delay between showing the summary on the web and writing it to Notion, so it can be read
// and corrected first.
const NOTION_DELAY_MS = 60 * 1000;

function isBusy(meeting: SavedMeeting) {
  return meeting.notionState === "analyzing" || meeting.notionState === "syncing";
}

function notionDueTime() {
  return Date.now() + NOTION_DELAY_MS;
}

// clock is refreshed every second only while something is scheduled, so it can lag a tick.
function secondsLeft(meeting: SavedMeeting, now: number) {
  return Math.min(NOTION_DELAY_MS / 1000, Math.max(0, Math.ceil(((meeting.notionDueAt || 0) - now) / 1000)));
}

async function withMeetingLock<T>(id: string, fallback: T, run: () => Promise<T>) {
  // Two open tabs must not both write the same meeting to Notion.
  if (typeof navigator === "undefined" || !navigator.locks) return run();
  return navigator.locks.request(`pivot-notion-${id}`, { ifAvailable: true }, (lock) => lock ? run() : fallback);
}

function hasAnalysis(meeting: SavedMeeting) {
  return Boolean(meeting.summary) && meeting.summary !== RAW_SUMMARY && meeting.summary !== EMPTY_SUMMARY;
}

function cardGist(meeting: SavedMeeting) {
  if (meeting.notionState === "analyzing") return "요점을 정리하는 중이에요.";
  if (hasAnalysis(meeting)) return meeting.summary;
  return meeting.summary === EMPTY_SUMMARY ? "음성 인식 결과 없이 저장됐어요." : "원문만 저장됐어요.";
}

function workUpdatesOf(meeting: SavedMeeting): WorkUpdate[] {
  if (meeting.workUpdates?.length) return meeting.workUpdates;
  return meeting.discussionPoints?.length ? [{ title: "주요 논의", details: meeting.discussionPoints }] : [];
}

function sectionsOf(meeting: SavedMeeting) {
  return MEETING_TYPES[meetingTypeOf(meeting.meetingType)].sections;
}

function toMarkdown(meeting: SavedMeeting) {
  const [work, schedule, actions, conclusion] = sectionsOf(meeting);
  const lines = ["# " + meeting.title, "", "회의일: " + formatWhen(meeting.meetingDate, meeting.meetingTime), "유형: " + MEETING_TYPES[meetingTypeOf(meeting.meetingType)].label];
  if (meeting.attendees?.length) lines.push("참석자: " + meeting.attendees.join(", "));
  lines.push("", meeting.summary);
  if (meeting.keywords?.length) lines.push("", "키워드: " + meeting.keywords.join(", "));
  if (workUpdatesOf(meeting).length) lines.push("", "## 1. " + work);
  for (const update of workUpdatesOf(meeting)) lines.push("", "### " + update.title, ...update.details.map((item) => "- " + item));
  if (meeting.scheduleItems?.length) lines.push("", "## 2. " + schedule, ...meeting.scheduleItems.map((item) => `- ${item.date || "날짜 미정"} · ${item.content}`));
  if (meeting.actionItems?.length) lines.push("", "## 3. " + actions, ...meeting.actionItems.map((item) => `- [ ] ${item.task} · 담당: ${item.owner || "미정"}${item.dueDate ? ` · ${item.dueDate}` : ""}`));
  if (meeting.conclusion || meeting.decisions?.length) lines.push("", "## 4. " + conclusion, meeting.conclusion || "", ...(meeting.decisions || []).map((item) => "- " + item));
  if (meeting.notes?.length) lines.push("", "## 실시간 메모", ...meeting.notes.map((note) => "- " + (note.highlight ? "★ " : "") + formatDuration(note.elapsed) + " · " + note.text));
  lines.push("", "## 원문", transcriptOf(meeting), "");
  return lines.join("\n");
}

// The mic button's highlight follows the pointer like light on a water drop,
// and a press sends a ripple out from where it was touched.
function dropletPoint(event: ReactPointerEvent<HTMLButtonElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top, box };
}

function trackDroplet(event: ReactPointerEvent<HTMLButtonElement>) {
  const { x, y, box } = dropletPoint(event);
  event.currentTarget.style.setProperty("--mx", `${(x / box.width) * 100}%`);
  event.currentTarget.style.setProperty("--my", `${(y / box.height) * 100}%`);
}

function resetDroplet(event: ReactPointerEvent<HTMLButtonElement>) {
  event.currentTarget.style.removeProperty("--mx");
  event.currentTarget.style.removeProperty("--my");
}

function splashDroplet(event: ReactPointerEvent<HTMLButtonElement>) {
  const { x, y, box } = dropletPoint(event);
  const ripple = document.createElement("span");
  const size = Math.max(box.width, box.height) * 2;
  ripple.className = "droplet-ripple";
  ripple.style.cssText = `left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px`;
  ripple.addEventListener("animationend", () => ripple.remove());
  event.currentTarget.appendChild(ripple);
}

function TileArrow() {
  return <svg className="tile-arrow" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" /></svg>;
}

function MicIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>;
}

function PivotMark({ size = 24 }: { size?: number }) {
  return (
    <svg className="pivot-mark" width={size} height={size} viewBox="8 2 46 59" aria-hidden="true">
      <path d="M38 11.88 A14 14 0 1 1 24 11.88" fill="none" stroke="var(--ink)" strokeWidth="7" strokeLinecap="round" />
      <path d="M45 24 V36 A18 18 0 0 1 27 54" fill="none" stroke="var(--ink)" strokeWidth="7" strokeLinecap="round" />
      <circle cx="31" cy="24" r="5.5" fill="var(--accent)" />
      <circle cx="31" cy="9.5" r="4" fill="var(--mark)" />
    </svg>
  );
}

function StarIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" /></svg>;
}

function CloseIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>;
}

export default function Home() {
  return <AuthGate render={(account) => <MeetingApp account={account} />} />;
}

function MeetingApp({ account }: { account: Account | null }) {
  // Notion belongs to the owner's workspace; members keep meetings on the web only.
  const canNotion = Boolean(account?.owner);
  const [analyzeLeft, setAnalyzeLeft] = useState<number | null>(account?.analyzeLeft ?? null);
  const [meetingTitle, setMeetingTitle] = useState("");
  const [meetingDate, setMeetingDate] = useState("");
  const [meetingTime, setMeetingTime] = useState("");
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [meetings, setMeetings] = useState<SavedMeeting[]>(EMPTY_MEETINGS);
  const [noteDraft, setNoteDraft] = useState("");
  const [liveNotes, setLiveNotes] = useState<TimedNote[]>([]);
  const [captions, setCaptions] = useState<string[]>([]);
  const [interim, setInterim] = useState("");
  const [vocabulary, setVocabulary] = useState("");
  const [vocabularyOpen, setVocabularyOpen] = useState(false);
  const [meetingType, setMeetingType] = useState<MeetingType>("minutes");
  const [attendees, setAttendees] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [todoFocus, setTodoFocus] = useState("");
  const [pillOpen, setPillOpen] = useState(false);
  const [tour, setTour] = useState<number | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [clock, setClock] = useState(0);
  const [askOpen, setAskOpen] = useState(false);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [todoSyncing, setTodoSyncing] = useState(false);
  const [memoOpen, setMemoOpen] = useState(false);
  const [view, setView] = useState<View>("home");
  const [selectedId, setSelectedId] = useState("");
  const [panel, setPanel] = useState<Panel>(null);
  const [query, setQuery] = useState("");
  const [audio, setAudio] = useState<{ id: string; url: string; blob: Blob } | null>(null);
  const [editing, setEditing] = useState<{ id: string; draft: Segment[] } | null>(null);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const recognition = useRef<BrowserRecognition | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const recognitionRestartTimer = useRef<number | null>(null);
  const shouldListen = useRef(false);
  const shouldSave = useRef(false);
  const saveStarted = useRef(false);
  const finalTranscript = useRef("");
  const interimTranscript = useRef("");
  const titleWasEdited = useRef(false);
  const demo = useRef(false);
  const meetingsRef = useRef<SavedMeeting[]>([]);
  const todosRef = useRef<Todo[]>([]);
  const todoNotionOff = useRef(!canNotion);
  const elapsedRef = useRef(0);
  const segmentsRef = useRef<Segment[]>([]);
  const interimStart = useRef<number | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const vocabularyRef = useRef<string[]>([]);
  const attendeesRef = useRef<string[]>([]);
  const todoCreates = useRef(new Map<string, Promise<unknown>>());
  const meetingTitleSync = useRef(false);
  const publishRef = useRef<(id: string) => void>(() => undefined);
  const publishing = useRef(new Set<string>());
  const syncTitlesRef = useRef<() => void>(() => undefined);
  const saveRef = useRef<(transcript: string, recorded: File) => void>(() => undefined);
  const viewRef = useRef<View>("home");
  const chunker = useRef<ChunkTranscriber | null>(null);
  const serverTranscribe = useRef(false);
  const transcriptsReady = useRef<Promise<ChunkText[]> | null>(null);
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  const [mobileRecording, setMobileRecording] = useState(false);
  const nativeSession = useRef<string | null>(null);
  const nativeWaiters = useRef(new Map<string, (pieces: ChunkText[]) => void>());
  const nativeHandled = useRef(new Set<string>());
  const nativeSyncRef = useRef<() => void>(() => undefined);
  // Only inside the Android app: whether the volume keys can start a recording with the screen off.
  const [standby, setStandby] = useState<boolean | null>(() => nativeRecorder()?.standby() ?? null);

  useEffect(() => () => {
    if (timer.current !== null) window.clearInterval(timer.current);
    if (recognitionRestartTimer.current !== null) window.clearTimeout(recognitionRestartTimer.current);
    recognition.current?.stop();
    chunker.current?.cancel();
    void wakeLock.current?.release().catch(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("bom9");
    async function refreshMeetings(first: boolean) {
      demo.current = !account;
      if (first && account && !demo.current) {
        const pulled = await pullRemote();
        if (!pulled.ok) setNotice(pulled.status === 401 || pulled.status === 403 ? "로그인이 풀렸어요. 새로고침해 다시 로그인해 주세요." : "서버에 연결하지 못해 이 기기에 저장된 기록을 보여 드려요.");
      }
      const loadedMeetings = repairAll(demo.current ? DEMO_MEETINGS as SavedMeeting[] : await loadMeetings<SavedMeeting>());
      const linked = demo.current ? { meetings: loadedMeetings.repaired, todos: demoTodos(), changed: false } : backfillTodos(loadedMeetings.repaired, await loadTodos<Todo>());
      if (!active) return;
      // A tab closed mid-request leaves a meeting stuck; on a fresh load offer a retry instead.
      const repaired = first && !demo.current ? linked.meetings.map((meeting) => isBusy(meeting) ? { ...meeting, notionState: "failed" as const } : meeting) : linked.meetings;
      if (repaired.some((meeting, index) => meeting !== linked.meetings[index])) linked.changed = true;
      if ((loadedMeetings.changed || linked.changed) && !demo.current) void saveMeetings(repaired);
      if (linked.changed && !demo.current) void saveTodos(linked.todos);
      meetingsRef.current = repaired;
      setMeetings(repaired);
      todosRef.current = linked.todos;
      setTodos(linked.todos);
      setLoaded(true);
      if (!first) return;
      const savedVocabulary = window.localStorage.getItem(VOCABULARY_KEY) || "";
      setVocabulary(savedVocabulary);
      vocabularyRef.current = parseVocabulary(savedVocabulary);
      const savedAttendees = window.localStorage.getItem(ATTENDEES_KEY) || "";
      setAttendees(savedAttendees);
      attendeesRef.current = parseNames(savedAttendees);
      setMeetingType(meetingTypeOf(window.localStorage.getItem(TYPE_KEY) || undefined));
      const now = koreaDateParts();
      setMeetingDate(now.date);
      setMeetingTime(now.time);
      setMeetingTitle(suggestedMeetingTitle(now.date, repaired));
      if (!demo.current && repaired.length === 0 && !window.localStorage.getItem(TOUR_KEY)) setWelcome(true);
      if (account?.owner && !demo.current && await legacyCount() > 0) {
        const count = await importLegacy().catch(() => -1);
        if (!active) return;
        if (count < 0) {
          setError("이 기기에 있던 이전 회의록을 가져오지 못했어요. 새로고침하면 다시 시도해요.");
        } else {
          const imported = repairAll(await loadMeetings<SavedMeeting>()).repaired;
          meetingsRef.current = imported;
          setMeetings(imported);
          todosRef.current = await loadTodos<Todo>();
          setTodos(todosRef.current);
          setNotice(`이 기기에 있던 이전 회의록 ${count}개를 내 계정으로 가져왔어요.`);
        }
      }
    }
    void refreshMeetings(true);
    if (channel) channel.onmessage = () => void refreshMeetings(false);
    return () => {
      active = false;
      channel?.close();
    };
  }, [account]);

  function persist(next: SavedMeeting[]) {
    meetingsRef.current = next;
    setMeetings(next);
    if (demo.current) return;
    void saveMeetings(next).then(() => {
      if (typeof BroadcastChannel === "undefined") return;
      const channel = new BroadcastChannel("bom9");
      channel.postMessage("meetings");
      channel.close();
    });
  }

  function currentMeetings() {
    return meetingsRef.current;
  }

  function persistTodos(next: Todo[]) {
    todosRef.current = next;
    setTodos(next);
    if (!demo.current) void saveTodos(next);
  }

  async function todoRequest(body: Record<string, unknown>) {
    if (todoNotionOff.current) throw new Error("off");
    const response = await fetch("/api/todos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    // Without a configured to-do database the list still works locally: say so once, then stop asking.
    if (response.status === 503) {
      todoNotionOff.current = true;
      setNotice("Notion 할 일 DB가 아직 연결되지 않아 To-do는 이 기기에만 저장돼요.");
      throw new Error("off");
    }
    const result = await response.json().catch(() => ({})) as { error?: string; pageId?: string; url?: string; items?: Record<string, { status?: TodoStatus; title: string; dueDate: string; notes?: string; url?: string; removed: boolean }> };
    if (!response.ok) throw new Error(result.error || "Notion 요청에 실패했습니다.");
    return result;
  }

  function patchTodo(id: string, patch: Partial<Todo>) {
    persistTodos(todosRef.current.map((todo) => todo.id === id ? { ...todo, ...patch } : todo));
  }

  // Status, title, due date and the memo go to the Notion to-do page; owner stays in bom9.
  async function pushTodo(id: string, patch: Partial<Todo>) {
    // A second change can arrive while the first one is still creating the Notion
    // page (title, then memo); it waits for that page instead of making another.
    const pending = todoCreates.current.get(id);
    if (pending) await pending.catch(() => undefined);
    const todo = todosRef.current.find((item) => item.id === id);
    if (!todo || demo.current || !todo.title.trim()) return;
    try {
      if (!todo.notionPageId) {
        const creating = todoRequest({ action: "create", title: todo.title, status: todo.status, dueDate: todo.dueDate, notes: todo.notes });
        todoCreates.current.set(id, creating);
        try {
          const created = await creating;
          if (created.pageId) patchTodo(id, { notionPageId: created.pageId, notionUrl: created.url });
        } finally {
          todoCreates.current.delete(id);
        }
      } else {
        await todoRequest({ action: "update", pageId: todo.notionPageId, status: patch.status, title: patch.title, dueDate: patch.dueDate, notes: patch.notes });
      }
    } catch (reason) {
      if (reason instanceof Error && reason.message === "off") return;
      setError(`Notion 할 일에 반영하지 못했어요: ${reason instanceof Error ? reason.message : "알 수 없는 오류"}`);
    }
  }

  function updateTodo(id: string, patch: Partial<Todo>, push = false) {
    patchTodo(id, patch);
    if (push) void pushTodo(id, patch);
  }

  function createTodo() {
    const todo = newTodo({ title: "" });
    persistTodos([todo, ...todosRef.current]);
    return todo.id;
  }

  function deleteTodo(id: string) {
    const todo = todosRef.current.find((item) => item.id === id);
    persistTodos(todosRef.current.filter((item) => item.id !== id));
    if (todo?.notionPageId && !demo.current) void todoRequest({ action: "remove", pageId: todo.notionPageId }).catch(() => undefined);
  }

  async function pullTodos() {
    const ids = todosRef.current.map((todo) => todo.notionPageId).filter((id): id is string => Boolean(id));
    if (demo.current || !ids.length) return;
    setTodoSyncing(true);
    try {
      const { items = {} } = await todoRequest({ action: "pull", pageIds: ids });
      persistTodos(todosRef.current.map((todo) => {
        const item = todo.notionPageId ? items[todo.notionPageId] : undefined;
        if (!item) return todo;
        if (item.removed) return { ...todo, notionPageId: undefined, notionUrl: undefined };
        return { ...todo, status: item.status || todo.status, title: item.title || todo.title, dueDate: item.dueDate, notes: item.notes ?? todo.notes, notionUrl: item.url || todo.notionUrl };
      }));
    } catch (reason) {
      if (!(reason instanceof Error && reason.message === "off")) setNotice("Notion 진행 상태를 불러오지 못해 이 기기에 저장된 상태로 보여 드려요.");
    } finally {
      setTodoSyncing(false);
    }
  }

  function openTodos(focus = "") {
    setTodoFocus(focus);
    setView("todo");
    setPanel(null);
    setVocabularyOpen(false);
    void pullTodos();
  }

  function toggleActionItem(meeting: SavedMeeting, task: string, done: boolean) {
    const todo = todoFor(todosRef.current, meeting.id, task);
    if (todo) {
      updateTodo(todo.id, { status: done ? "완료" : "시작 전" }, true);
      return;
    }
    const item = meeting.actionItems.find((action) => action.task === task);
    const created = newTodo({ title: task, owner: item?.owner || "", dueDate: item?.dueDate || "", meetingId: meeting.id, sourceTask: task, status: done ? "완료" : "시작 전" });
    persistTodos([created, ...todosRef.current]);
  }

  function replaceMeeting(updated: SavedMeeting) {
    persist(currentMeetings().map((meeting) => meeting.id === updated.id ? updated : meeting));
  }

  function openMeeting(id: string) {
    setSelectedId(id);
    setPanel(null);
    setEditing(null);
    setView("detail");
  }

  function renameMeeting(id: string) {
    const meeting = currentMeetings().find((item) => item.id === id);
    if (!meeting) return;
    const nextTitle = window.prompt("회의 제목을 수정하세요.", meeting.title);
    if (nextTitle === null || !nextTitle.trim()) return;
    replaceMeeting({ ...meeting, title: nextTitle.trim() });
    void syncMeetingTitles();
  }

  // Pushes renames made here to the Notion meeting pages and pulls renames made in
  // Notion. Runs after a rename, on load, when the tab regains focus, and every few minutes.
  async function syncMeetingTitles() {
    if (demo.current || !canNotion || meetingTitleSync.current) return;
    const linked = currentMeetings().filter((meeting) => meeting.notionState === "complete" && meeting.notionPageIds?.[0]);
    const pending = linked.filter((meeting) => meeting.notionTitle !== meeting.title);
    const recent = linked.filter((meeting) => meeting.notionTitle === meeting.title).slice(0, 30);
    const batch = [...pending, ...recent].slice(0, 30);
    if (!batch.length) return;
    meetingTitleSync.current = true;
    try {
      const sent = new Map(batch.map((meeting) => [meeting.id, meeting.title]));
      const response = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: batch.map((meeting) => ({ pageId: meeting.notionPageIds![0], title: meeting.notionTitle !== meeting.title ? meeting.title : undefined })) }),
      });
      if (!response.ok) return;
      const { pages = {} } = await response.json().catch(() => ({})) as { pages?: Record<string, { title: string; removed: boolean }> };
      let changed = false;
      const next = currentMeetings().map((meeting) => {
        const page = meeting.notionPageIds?.[0] ? pages[meeting.notionPageIds[0]] : undefined;
        // Skip pages that vanished and meetings renamed again while the request was out.
        if (!page || page.removed || !page.title || sent.get(meeting.id) !== meeting.title) return meeting;
        if (meeting.notionTitle === page.title && meeting.title === page.title) return meeting;
        changed = true;
        return { ...meeting, title: page.title, notionTitle: page.title };
      });
      if (changed) persist(next);
    } catch {
      // Offline or Notion down: the next round retries.
    } finally {
      meetingTitleSync.current = false;
    }
  }

  function deleteMeeting(id: string) {
    const meeting = currentMeetings().find((item) => item.id === id);
    if (!meeting || !window.confirm(`"${meeting.title}" 기록을 이 목록에서 삭제할까요? Notion에 등록된 회의록은 삭제되지 않습니다.`)) return;
    persist(currentMeetings().filter((item) => item.id !== id));
    if (!demo.current) void deleteAudio(id);
    setView("home");
  }

  useEffect(() => {
    if (!recording || !mobileRecording) return;
    const again = () => {
      if (document.visibilityState === "visible" && !wakeLock.current) void keepScreenOn();
    };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [recording, mobileRecording]);

  function startTimer() {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = window.setInterval(() => {
      elapsedRef.current += 1;
      setElapsed(elapsedRef.current);
      chunker.current?.tick(elapsedRef.current);
    }, 1000);
  }

  function resetRecording() {
    finalTranscript.current = "";
    interimTranscript.current = "";
    segmentsRef.current = [];
    interimStart.current = null;
    saveStarted.current = false;
    shouldSave.current = false;
    setError("");
    setNotice("");
    setNoteDraft("");
    setLiveNotes([]);
    setCaptions([]);
    setInterim("");
    chunker.current?.cancel();
    chunker.current = null;
    transcriptsReady.current = null;
    if (recognitionRestartTimer.current !== null) window.clearTimeout(recognitionRestartTimer.current);
    recognitionRestartTimer.current = null;
  }

  function updateVocabulary(value: string) {
    setVocabulary(value);
    vocabularyRef.current = parseVocabulary(value);
    window.localStorage.setItem(VOCABULARY_KEY, value);
  }

  function updateAttendees(value: string) {
    setAttendees(value);
    attendeesRef.current = parseNames(value);
    window.localStorage.setItem(ATTENDEES_KEY, value);
  }

  function updateMeetingType(value: MeetingType) {
    setMeetingType(value);
    window.localStorage.setItem(TYPE_KEY, value);
  }

  function addLiveNote() {
    const text = noteDraft.trim();
    if (!text) return;
    setLiveNotes((notes) => [...notes, { id: crypto.randomUUID(), elapsed, text }]);
    setNoteDraft("");
  }

  // A highlight keeps the words being spoken when it was pressed, so the memo
  // list and the analysis both know what was marked.
  function addHighlight() {
    const at = elapsedRef.current;
    const recent = segmentsRef.current.filter((segment) => segment.start >= at - 20).map((segment) => segment.text);
    const spoken = [...recent, interimTranscript.current].join(" ").replace(/\s+/g, " ").trim();
    const text = spoken ? (spoken.length > 120 ? "…" + spoken.slice(-119) : spoken) : "중요 표시";
    setLiveNotes((notes) => [...notes, { id: crypto.randomUUID(), elapsed: at, text, highlight: true }]);
  }

  function removeLiveNote(id: string) {
    setLiveNotes((notes) => notes.filter((note) => note.id !== id));
  }

  // Step 2: Claude summarises the transcript already saved on the web, the result is
  // shown here, and the Notion write is scheduled NOTION_DELAY_MS later.
  async function analyzeMeeting(saved: SavedMeeting) {
    replaceMeeting({ ...saved, notionState: "analyzing", notionDueAt: undefined });
    try {
      const response = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...saved, transcript: transcriptOf(saved), mode: "analyze" }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; analysis?: Analysis; analysisWarning?: string; limit?: boolean };
      if (result.limit) setAnalyzeLeft(0);
      if (!response.ok || !result.analysis) throw new Error(result.error || "요점 정리에 실패했습니다.");
      const latest = currentMeetings().find((item) => item.id === saved.id) || saved;
      const analyzed: SavedMeeting = {
        ...latest,
        ...(result.analysisWarning ? {} : result.analysis),
        meetingType: saved.meetingType,
        notionState: canNotion ? "scheduled" : undefined,
        notionDueAt: canNotion ? notionDueTime() : undefined,
      };
      replaceMeeting(analyzed);
      if (!canNotion && !result.analysisWarning) {
        persistTodos(linkMeetingTodos(todosRef.current, analyzed));
        setAnalyzeLeft((left) => left === null ? null : Math.max(0, left - 1));
      }
      if (result.analysisWarning) setNotice(canNotion ? `요점 정리는 끝내지 못해 원문만 1분 뒤 Notion에 기록해요: ${result.analysisWarning}` : `요점 정리를 끝내지 못했어요: ${result.analysisWarning}`);
      return true;
    } catch (reason) {
      const latest = currentMeetings().find((item) => item.id === saved.id) || saved;
      replaceMeeting({ ...latest, notionState: "failed", notionDueAt: undefined });
      setError(reason instanceof Error ? reason.message : "요점 정리에 실패했습니다.");
      return false;
    }
  }

  // Step 3: writes what the web shows now (edits included) to Notion, without calling Claude again.
  async function publishMeeting(id: string) {
    if (demo.current || !canNotion || publishing.current.has(id)) return;
    publishing.current.add(id);
    try {
      await publishClaimed(id);
    } finally {
      publishing.current.delete(id);
    }
  }

  async function publishClaimed(id: string) {
    const claimed = await withMeetingLock(id, false, async () => {
      const stored = (await loadMeetings<SavedMeeting>()).find((item) => item.id === id);
      const current = currentMeetings().find((item) => item.id === id);
      if (!current || isBusy(current) || current.notionState === "complete") return false;
      if (stored && (isBusy(stored) || stored.notionState === "complete")) return false;
      const next = currentMeetings().map((item) => item.id === id ? { ...item, notionState: "syncing" as const, notionDueAt: undefined } : item);
      meetingsRef.current = next;
      setMeetings(next);
      await saveMeetings(next);
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("bom9");
        channel.postMessage("meetings");
        channel.close();
      }
      return true;
    });
    if (!claimed) return;
    const saved = currentMeetings().find((item) => item.id === id);
    if (!saved) return;
    try {
      const response = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...saved, transcript: transcriptOf(saved), replacePageIds: saved.notionPageIds, mode: "publish" }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; meetingUrl?: string; pageIds?: string[]; actionPageIds?: (string | null)[]; actionPageUrls?: (string | null)[] };
      if (!response.ok) throw new Error(result.error || "Notion 기록에 실패했습니다.");
      // A rename made while Notion was writing must survive; the title sync pushes it.
      const latest = currentMeetings().find((item) => item.id === id) || saved;
      const done: SavedMeeting = { ...latest, notionTitle: saved.title, notionState: "complete", notionDueAt: undefined, notionUrl: result.meetingUrl, notionPageIds: result.pageIds, actionPageIds: result.actionPageIds, actionPageUrls: result.actionPageUrls, todosLinked: true };
      replaceMeeting(done);
      if (hasAnalysis(done)) persistTodos(linkMeetingTodos(todosRef.current, done));
    } catch (reason) {
      const latest = currentMeetings().find((item) => item.id === id) || saved;
      replaceMeeting({ ...latest, notionState: "failed", notionDueAt: undefined });
      setError(reason instanceof Error ? reason.message : "Notion 기록에 실패했습니다.");
    }
  }

  function cancelPublish(meeting: SavedMeeting) {
    replaceMeeting({ ...meeting, notionState: undefined, notionDueAt: undefined });
    setNotice("Notion 기록을 멈췄어요. 준비되면 'Notion에 기록'을 눌러 주세요.");
  }

  async function saveToNotion(transcript: string, recorded: File) {
    if (saveStarted.current) return;
    saveStarted.current = true;
    const pieces = transcriptsReady.current;
    transcriptsReady.current = null;
    if (pieces) {
      await saveMobileMeeting(transcript, recorded, pieces);
      return;
    }
    const normalized = transcript.trim();
    const transcriptForNotion = normalized || "음성 인식 결과를 받지 못했습니다. 녹음 파일은 기록을 만든 기기의 브라우저에서 내려받을 수 있습니다.";
    const title = meetingTitle.trim() || suggestedMeetingTitle(meetingDate, currentMeetings());
    const saved: SavedMeeting = {
      title,
      summary: normalized ? RAW_SUMMARY : EMPTY_SUMMARY,
      decisions: [],
      actionItems: [],
      discussionPoints: [],
      transcript: transcriptForNotion,
      segments: segmentsRef.current.length ? [...segmentsRef.current] : undefined,
      id: crypto.randomUUID(),
      createdAt: meetingDateTime(meetingDate, meetingTime),
      meetingDate,
      meetingTime,
      duration: elapsed,
      audioSize: recorded.size,
      notes: liveNotes,
      vocabulary: vocabularyRef.current,
      meetingType,
      attendees: attendeesRef.current,
      notionState: "analyzing",
    };
    persist([saved, ...currentMeetings()]);
    if (recorded.size) void saveAudio(saved.id, recorded).catch(() => setNotice("녹음 파일을 이 브라우저에 보관하지 못했어요. 저장 공간을 확인해 주세요."));
    const now = koreaDateParts();
    titleWasEdited.current = false;
    setMeetingDate(now.date);
    setMeetingTime(now.time);
    setMeetingTitle(suggestedMeetingTitle(now.date, currentMeetings()));
    // Step 1 is done: the full transcript is saved on the web before Claude sees it.
    const ok = await analyzeMeeting(saved);
    if (ok && viewRef.current === "home") openMeeting(saved.id);
  }
  // Phones: the meeting is saved at once, then filled with the server's text from the recorded pieces.
  // `native` is set for a recording made by the Android app. `startedAt` marks one the page never
  // saw running (started and stopped with the volume keys while the app was in the background).
  async function saveMobileMeeting(transcript: string, recorded: File, pieces: Promise<ChunkText[]>, native?: { id: string; duration: number; startedAt?: number }) {
    const live = transcript.trim();
    const liveSegments = segmentsRef.current.length ? [...segmentsRef.current] : undefined;
    const duration = native ? native.duration : elapsedRef.current;
    const nativeKey = native ? `pivot-native:${native.id}` : "";
    const earlier = nativeKey ? currentMeetings().find((item) => item.id === window.localStorage.getItem(nativeKey)) : undefined;
    const started = native?.startedAt ? koreaDateParts(new Date(native.startedAt)) : null;
    const date = started ? started.date : meetingDate;
    const time = started ? started.time : meetingTime;
    const title = (!started && meetingTitle.trim()) || suggestedMeetingTitle(date, currentMeetings());
    const saved: SavedMeeting = earlier || {
      title,
      summary: MOBILE_SUMMARY,
      decisions: [],
      actionItems: [],
      discussionPoints: [],
      transcript: MOBILE_PENDING_TRANSCRIPT,
      id: crypto.randomUUID(),
      createdAt: meetingDateTime(date, time),
      meetingDate: date,
      meetingTime: time,
      duration,
      audioSize: recorded.size,
      notes: started ? [] : liveNotes,
      vocabulary: vocabularyRef.current,
      meetingType,
      attendees: attendeesRef.current,
      notionState: "analyzing",
    };
    if (!earlier) {
      persist([saved, ...currentMeetings()]);
      // A reload while the app is still turning the audio into text must fill this meeting, not add another.
      if (nativeKey) window.localStorage.setItem(nativeKey, saved.id);
      if (recorded.size) void saveAudio(saved.id, recorded).catch(() => setNotice("녹음 파일을 이 브라우저에 보관하지 못했어요. 저장 공간을 확인해 주세요."));
      if (!started) {
        const now = koreaDateParts();
        titleWasEdited.current = false;
        setMeetingDate(now.date);
        setMeetingTime(now.time);
        setMeetingTitle(suggestedMeetingTitle(now.date, currentMeetings()));
      }
    }
    setNotice(native ? "녹음을 글자로 바꾸고 있어요. 앱을 닫아도 이어서 처리해요." : "녹음을 글자로 바꾸고 있어요. 이 화면을 닫지 말고 잠시만 기다려 주세요.");

    const results = await pieces;
    if (native) {
      window.localStorage.removeItem(nativeKey);
      nativeRecorder()?.ack(native.id);
    }
    const text = results.map((piece) => piece.text).filter(Boolean).join(" ").trim();
    const failed = results.filter((piece) => piece.failed).length;
    const latest = currentMeetings().find((item) => item.id === saved.id) || saved;
    if (!text && !live) {
      const why = results.find((piece) => piece.error)?.error;
      replaceMeeting({ ...latest, summary: EMPTY_SUMMARY, transcript: `녹음을 글자로 바꾸지 못했어요.${why ? ` (${why})` : ""}`, notionState: "failed", notionDueAt: undefined });
      setNotice("");
      const reason = results.find((piece) => piece.error)?.error;
      setError(failed ? reason || "녹음을 글자로 바꾸지 못했어요. 인터넷 연결을 확인한 뒤 다시 녹음해 주세요." : "녹음에서 말소리를 찾지 못했어요.");
      return;
    }
    const updated: SavedMeeting = text
      ? { ...latest, transcript: text, segments: segmentsFromChunks(results, duration) }
      : { ...latest, summary: RAW_SUMMARY, transcript: live, segments: liveSegments };
    replaceMeeting(updated);
    setNotice(failed ? `녹음 ${results.length}개 구간 중 ${failed}개를 글자로 바꾸지 못해, 나머지로 정리해요.` : "");
    const ok = await analyzeMeeting(updated);
    if (ok && viewRef.current === "home") openMeeting(saved.id);
  }

  useEffect(() => {
    viewRef.current = view;
    saveRef.current = (transcript, recorded) => void saveToNotion(transcript, recorded);
    syncTitlesRef.current = () => void syncMeetingTitles();
    publishRef.current = (id) => void publishMeeting(id);
    nativeSyncRef.current = syncNative;
  });

  useEffect(() => {
    if (!loaded || !nativeRecorder()) return;
    const run = () => nativeSyncRef.current();
    run();
    const prompt = () => nativeRecorder()?.setPrompt([...new Set([...vocabularyRef.current, ...attendeesRef.current])].join(", "));
    prompt();
    const visible = () => { if (document.visibilityState === "visible") { prompt(); run(); } };
    window.addEventListener(NATIVE_EVENT, run);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener(NATIVE_EVENT, run);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [loaded]);

  useEffect(() => {
    if (!loaded) return;
    const tick = () => {
      const now = Date.now();
      const scheduled = meetingsRef.current.filter((meeting) => meeting.notionState === "scheduled");
      if (scheduled.length) setClock(now);
      scheduled.filter((meeting) => (meeting.notionDueAt || 0) <= now).forEach((meeting) => publishRef.current(meeting.id));
    };
    tick();
    const interval = window.setInterval(tick, 1000);
    // Send unsaved changes to the server before the tab goes to the background or closes.
    const flush = () => { if (document.visibilityState === "hidden") void pushNow(); };
    document.addEventListener("visibilitychange", flush);
    // A save that failed (offline, server down) is retried until it goes through.
    const retry = window.setInterval(() => { if (hasPending()) void pushNow(); }, 30 * 1000);
    return () => {
      window.clearInterval(interval);
      window.clearInterval(retry);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [loaded]);

  useEffect(() => {
    if (!loaded) return;
    const run = () => { if (document.visibilityState === "visible") syncTitlesRef.current(); };
    run();
    const interval = window.setInterval(run, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
    };
  }, [loaded]);

  function retrySync(meeting: SavedMeeting) {
    if (demo.current) return;
    setError("");
    // With a summary in hand only the Notion write is retried; otherwise start from Claude.
    if (hasAnalysis(meeting)) {
      if (canNotion) void publishMeeting(meeting.id);
      else replaceMeeting({ ...meeting, notionState: undefined });
    } else void analyzeMeeting(meeting);
  }

  function moveTour(index: number) {
    const step = TOUR_STEPS[index];
    if (step.screen === "home") {
      setView("home");
      setPanel(null);
      setPillOpen(step.target === "setup");
    } else {
      setSelectedId(DEMO_MEETINGS[0].id);
      setEditing(null);
      setView("detail");
      setPanel(step.screen === "transcript" ? "text" : null);
    }
    setTour(index);
  }

  function startTour() {
    if (recording) return;
    setWelcome(false);
    setVocabularyOpen(false);
    setQuery("");
    demo.current = true;
    meetingsRef.current = DEMO_MEETINGS as SavedMeeting[];
    setMeetings(meetingsRef.current);
    todosRef.current = demoTodos();
    setTodos(todosRef.current);
    moveTour(0);
  }

  async function endTour() {
    window.localStorage.setItem(TOUR_KEY, "1");
    setWelcome(false);
    setTour(null);
    setView("home");
    setPanel(null);
    setPillOpen(false);
    demo.current = !account;
    if (demo.current) return;
    const { repaired } = repairAll(await loadMeetings<SavedMeeting>());
    meetingsRef.current = repaired;
    setMeetings(repaired);
    todosRef.current = await loadTodos<Todo>();
    setTodos(todosRef.current);
  }

  function reanalyze(meeting: SavedMeeting) {
    if (demo.current) {
      setNotice("샘플 화면에서는 다시 분석하지 않아요.");
      return;
    }
    const warning = !canNotion ? `원문을 다시 분석할까요?${analyzeLeft === null ? "" : ` 오늘 남은 정리 ${analyzeLeft}회 중 1회를 써요.`}`
      : !meeting.notionUrl ? "원문을 다시 분석할까요? 정리된 내용은 1분 뒤 Notion에 기록돼요."
      : meeting.notionPageIds?.length ? "원문을 다시 분석할까요? 1분 뒤 Notion 페이지를 새로 만들고, 이전 페이지는 휴지통으로 옮겨요."
        : "원문을 다시 분석할까요? 1분 뒤 Notion 페이지를 새로 만들어요. 이 기록은 이전 페이지를 찾을 수 없어 직접 지워 주셔야 해요.";
    if (!window.confirm(warning)) return;
    setError("");
    void analyzeMeeting(meeting);
  }

  function changeMeetingType(meeting: SavedMeeting, value: MeetingType) {
    if (demo.current) {
      setNotice("샘플 화면에서는 다시 분석하지 않아요.");
      return;
    }
    const label = MEETING_TYPES[value].label;
    const note = meeting.notionPageIds?.length ? " 이전 Notion 페이지는 휴지통으로 옮겨요." : "";
    if (!window.confirm(`'${label}' 형식으로 다시 분석할까요?${note}`)) return;
    setError("");
    void analyzeMeeting({ ...meeting, meetingType: value });
  }

  function printMeeting() {
    setExportOpen(false);
    window.setTimeout(() => window.print(), 50);
  }

  async function copyMarkdown(meeting: SavedMeeting) {
    setExportOpen(false);
    try {
      await navigator.clipboard.writeText(toMarkdown(meeting));
      setNotice("회의록을 Markdown으로 복사했어요. Notion·Slack에 붙여 넣을 수 있어요.");
    } catch {
      setError("클립보드에 복사하지 못했어요.");
    }
  }

  function transcriptDraftOf(meeting: SavedMeeting): Segment[] {
    return meeting.segments?.length ? paragraphsOf(meeting.segments) : [{ start: -1, text: meeting.transcript }];
  }

  function saveTranscript(meeting: SavedMeeting, draft: Segment[]) {
    const kept = draft.map((paragraph) => ({ ...paragraph, text: paragraph.text.trim() })).filter((paragraph) => paragraph.text);
    const timed = kept.length > 0 && kept.every((paragraph) => paragraph.start >= 0);
    replaceMeeting({
      ...meeting,
      segments: timed ? kept : undefined,
      transcript: timed ? kept.map((paragraph) => paragraph.text).join(" ") : kept.map((paragraph) => paragraph.text).join("\n\n"),
    });
    setEditing(null);
    setNotice("원문을 고쳤어요. 요점에 반영하려면 다시 분석을 눌러 주세요.");
  }

  async function copyTranscript(meeting: SavedMeeting) {
    try {
      await navigator.clipboard.writeText(transcriptOf(meeting));
      setNotice("원문을 복사했어요.");
    } catch {
      setError("원문을 복사하지 못했어요.");
    }
  }

  function seek(seconds: number) {
    const element = player.current;
    if (!element || seconds < 0) return;
    element.currentTime = seconds;
    void element.play();
  }

  function clearRecognitionRestart() {
    if (recognitionRestartTimer.current !== null) window.clearTimeout(recognitionRestartTimer.current);
    recognitionRestartTimer.current = null;
  }

  function restartRecognitionSoon() {
    if (!shouldListen.current || recognitionRestartTimer.current !== null) return;
    recognitionRestartTimer.current = window.setTimeout(() => {
      recognitionRestartTimer.current = null;
      if (!shouldListen.current) return;
      if (!startRecognition() && shouldListen.current) restartRecognitionSoon();
    }, 500);
  }

  function startRecognition() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      if (!serverTranscribe.current) setError("실시간 음성 인식은 Chrome 또는 Edge에서 사용할 수 있습니다.");
      return false;
    }

    const instance = new Recognition();
    instance.lang = "ko-KR";
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 3;
    const Phrase = window.SpeechRecognitionPhrase;
    const phrases = [...new Set([...vocabularyRef.current, ...attendeesRef.current])];
    if (Phrase && phrases.length) {
      instance.phrases = phrases.map((term) => new Phrase(term, 8));
    }
    instance.onresult = (event) => {
      let nextInterim = "";
      let finalChunk = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalChunk += result[0].transcript + " ";
        else nextInterim += result[0].transcript;
      }
      const chunk = finalChunk.trim();
      if (chunk) {
        finalTranscript.current = (finalTranscript.current + " " + chunk).trim();
        segmentsRef.current.push({ start: interimStart.current ?? elapsedRef.current, text: chunk });
        interimStart.current = null;
        setCaptions((lines) => [...lines, chunk].slice(-3));
      }
      if (nextInterim && interimStart.current === null) interimStart.current = elapsedRef.current;
      interimTranscript.current = nextInterim;
      setInterim(nextInterim);
    };
    instance.onerror = (event) => {
      const reason = event.error || "unknown";
      if (reason === "aborted" || reason === "no-speech") return;
      if (reason === "not-allowed" || reason === "service-not-allowed") {
        shouldListen.current = false;
        clearRecognitionRestart();
        if (!serverTranscribe.current) setError("음성 인식 권한이 없습니다. 브라우저 설정에서 마이크 권한을 허용해 주세요.");
      }
    };
    instance.onend = () => {
      if (recognition.current === instance) recognition.current = null;
      if (shouldListen.current) restartRecognitionSoon();
    };
    recognition.current = instance;
    try {
      instance.start();
      return true;
    } catch {
      if (recognition.current === instance) recognition.current = null;
      if (!serverTranscribe.current) setError("음성 인식을 시작하지 못했습니다. Chrome 앱에서 마이크 권한과 인터넷 연결을 확인해 주세요.");
      return false;
    }
  }

  // A phone that dims and locks mid-meeting stops the microphone, so the screen stays on while recording.
  async function keepScreenOn() {
    try {
      if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
      const lock = await navigator.wakeLock.request("screen");
      // The browser drops the lock whenever the tab is hidden; coming back takes a new one.
      lock.addEventListener("release", () => { if (wakeLock.current === lock) wakeLock.current = null; });
      wakeLock.current = lock;
    } catch {
      wakeLock.current = null;
    }
  }

  async function startRecording() {
    if (recording) return;
    if (demo.current) {
      setNotice("샘플 화면에서는 녹음하지 않아요. 위쪽 'Google로 시작하기'로 로그인하면 바로 기록할 수 있어요.");
      return;
    }
    resetRecording();
    setVocabularyOpen(false);
    const bridge = nativeRecorder();
    if (bridge) {
      const started = bridge.start([...new Set([...vocabularyRef.current, ...attendeesRef.current])].join(", "));
      const state = nativeState();
      if (started !== "ok" || !state?.recording) {
        setError(started && started !== "ok" ? started : "녹음을 시작하지 못했어요. 마이크 권한을 확인해 주세요.");
        return;
      }
      nativeSession.current = state.id;
      serverTranscribe.current = true;
      setMobileRecording(true);
      elapsedRef.current = 0;
      setElapsed(0);
      setRecording(true);
      setPaused(false);
      setView("home");
      startTimer();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError("이 브라우저에서는 녹음을 지원하지 않습니다. Chrome 또는 Edge에서 열어 주세요.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      const mobile = isMobileBrowser();
      serverTranscribe.current = mobile;
      setMobileRecording(mobile);
      shouldListen.current = true;
      // On a phone the live captions are only a preview, so recording goes on without them.
      if (!startRecognition()) {
        shouldListen.current = false;
        if (!mobile) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
      }
      const recorder = new MediaRecorder(stream);
      chunks.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.current.push(event.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || "audio/webm";
        const name = (meetingTitle.trim() || "meeting").replace(/[\\/:*?"<>|]/g, "-");
        const recorded = new File([new Blob(chunks.current, { type })], `${name}.${fileExtension(type)}`, { type });
        stream.getTracks().forEach((track) => track.stop());
        if (shouldSave.current) window.setTimeout(() => saveRef.current(finalTranscript.current, recorded), 500);
      };
      recorder.start();
      mediaRecorder.current = recorder;
      if (mobile) {
        chunker.current = new ChunkTranscriber(stream, () => [...new Set([...vocabularyRef.current, ...attendeesRef.current])].join(", "));
        chunker.current.start(0);
        void keepScreenOn();
      }
      elapsedRef.current = 0;
      setElapsed(0);
      setRecording(true);
      setPaused(false);
      setView("home");
      startTimer();
    } catch {
      shouldListen.current = false;
      setError("마이크 권한을 허용한 뒤 다시 시도해 주세요.");
    }
  }

  // The app finished a recording (the stop button or the volume keys); the meeting is saved now
  // and filled when the app has turned every piece into text.
  function finishNativeRecording() {
    const id = nativeSession.current;
    if (!id) return;
    nativeSession.current = null;
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    setRecording(false);
    setPaused(false);
    setMemoOpen(false);
    setInterim("");
    setView("home");
    const pieces = new Promise<ChunkText[]>((resolve) => nativeWaiters.current.set(id, resolve));
    void saveMobileMeeting("", new File([], "meeting.m4a", { type: "audio/mp4" }), pieces, { id, duration: elapsedRef.current });
  }

  function syncNative() {
    const bridge = nativeRecorder();
    if (!bridge || !account) return;
    const state = nativeState();
    if (state?.recording) {
      if (!nativeSession.current) {
        // Started with the volume keys.
        resetRecording();
        nativeSession.current = state.id;
        serverTranscribe.current = true;
        setMobileRecording(true);
        setRecording(true);
        setView("home");
      }
      elapsedRef.current = state.elapsed;
      setElapsed(state.elapsed);
      setPaused(state.paused);
      if (state.paused) {
        if (timer.current !== null) window.clearInterval(timer.current);
        timer.current = null;
      } else if (timer.current === null) {
        startTimer();
      }
    } else if (nativeSession.current) {
      if (state && state.id === nativeSession.current) elapsedRef.current = state.elapsed;
      finishNativeRecording();
    }
    for (const result of nativeResults()) {
      if (!result.done || nativeHandled.current.has(result.id)) continue;
      nativeHandled.current.add(result.id);
      const waiter = nativeWaiters.current.get(result.id);
      if (waiter) {
        nativeWaiters.current.delete(result.id);
        waiter(result.chunks);
      } else {
        void saveMobileMeeting("", new File([], "meeting.m4a", { type: "audio/mp4" }), Promise.resolve(result.chunks), { id: result.id, duration: result.duration, startedAt: result.startedAt });
      }
    }
  }

  function stopRecording() {
    const bridge = nativeRecorder();
    if (bridge && nativeSession.current) {
      bridge.stop();
      finishNativeRecording();
      syncNative();
      return;
    }
    shouldListen.current = false;
    shouldSave.current = true;
    if (interimTranscript.current.trim()) {
      finalTranscript.current = `${finalTranscript.current} ${interimTranscript.current}`.trim();
      segmentsRef.current.push({ start: interimStart.current ?? elapsedRef.current, text: interimTranscript.current.trim() });
      interimTranscript.current = "";
      interimStart.current = null;
    }
    clearRecognitionRestart();
    recognition.current?.stop();
    recognition.current = null;
    if (chunker.current) {
      transcriptsReady.current = chunker.current.finish();
      chunker.current = null;
    }
    void wakeLock.current?.release().catch(() => undefined);
    wakeLock.current = null;
    mediaRecorder.current?.stop();
    mediaRecorder.current = null;
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    setRecording(false);
    setPaused(false);
    setMemoOpen(false);
    setInterim("");
    setView("home");
  }

  function togglePause() {
    const bridge = nativeRecorder();
    if (bridge && nativeSession.current) {
      if (paused) bridge.resume();
      else bridge.pause();
      syncNative();
      return;
    }
    const recorder = mediaRecorder.current;
    if (!recorder) return;
    if (recorder.state === "recording") {
      recorder.pause();
      chunker.current?.pause();
      shouldListen.current = false;
      clearRecognitionRestart();
      recognition.current?.stop();
      recognition.current = null;
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
      setPaused(true);
      return;
    }
    if (recorder.state === "paused") {
      recorder.resume();
      chunker.current?.resume();
      shouldListen.current = true;
      if (!startRecognition()) {
        shouldListen.current = false;
        if (!serverTranscribe.current) setError("음성 인식을 다시 시작하지 못했습니다. Chrome 앱에서 다시 시도해 주세요.");
      }
      startTimer();
      setPaused(false);
    }
  }

  function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  }

  function downloadMarkdown(meeting: SavedMeeting) {
    download(new Blob([toMarkdown(meeting)], { type: "text/markdown;charset=utf-8" }), `${meeting.title.replace(/[\\/:*?"<>|]/g, "-") || "meeting"}.md`);
  }

  const detailId = view === "detail" ? selectedId : "";
  useEffect(() => {
    if (!detailId || demo.current) return;
    let url = "";
    let active = true;
    void loadAudio(detailId).then((blob) => {
      if (!active || !blob) return;
      url = URL.createObjectURL(blob);
      setAudio({ id: detailId, url, blob });
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [detailId]);

  const selected = meetings.find((meeting) => meeting.id === selectedId);
  const detail = view === "detail" ? selected : undefined;
  const detailAudio = detail && audio?.id === detail.id ? audio : null;
  const draft = detail && editing?.id === detail.id ? editing.draft : null;
  const visibleMeetings = meetings.filter((meeting) => matchesQuery(meeting, query));
  const syncedCount = meetings.filter((meeting) => meeting.notionState === "complete").length;
  const toast = error || notice;
  const captionLines = (interim ? [...captions, interim] : captions).slice(-3);

  const memoComposer = <>
    <ol className="memo-list">
      {liveNotes.map((note) => <li key={note.id} className={note.highlight ? "is-highlight" : undefined}>
        <time>{note.highlight ? "★ " : ""}{formatDuration(note.elapsed)}</time><span>{note.text}</span>
        <button type="button" onClick={() => removeLiveNote(note.id)} aria-label={`${formatDuration(note.elapsed)} 메모 삭제`}><CloseIcon /></button>
      </li>)}
    </ol>
    <label className="memo-input">
      <span className="sr-only">메모 입력</span>
      <input value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          addLiveNote();
        }
      }} placeholder={`${formatDuration(elapsed)}에 메모`} />
      <button type="button" onClick={addLiveNote} disabled={!noteDraft.trim()}>추가</button>
    </label>
  </>;

  if (view === "focus" && recording) {
    return (
      <div className="app focus-view">
        <header className="topbar">
          <div className="brand-row">
            <button type="button" className="ghost-link" onClick={() => setView("home")}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>회의 기록
            </button>
            <span className="muted">{meetingTitle}</span>
          </div>
          <span className={`timer-chip${paused ? " is-paused" : ""}`}><span className="live-dot" />{formatDuration(elapsed)}</span>
        </header>
        <main className="captions" aria-live="polite">
          {mobileRecording && (nativeSession.current
            ? <p className="caption-hint">화면을 꺼도 계속 녹음해요.<br />볼륨 줄이기 1번은 일시정지·재개, 3번은 녹음 종료예요.</p>
            : <p className="caption-hint">휴대폰에서는 자막이 미리보기예요. 녹음을 마치면 녹음 파일로 정확하게 다시 받아 적어요. 녹음 중에는 화면을 켜 두세요.</p>)}
          {captionLines.length === 0 && <p className="caption-now">{paused ? "일시정지했어요." : mobileRecording ? "녹음하고 있어요." : "말씀을 기다리고 있어요."}</p>}
          {captionLines.map((line, index) => <p key={`${captionLines.length}-${index}`} className={index === captionLines.length - 1 ? "caption-now" : index === captionLines.length - 2 ? "caption-mid" : "caption-old"}>{line}</p>)}
        </main>
        <div className="focus-controls">
          <button type="button" className="round-button" onClick={togglePause} aria-label={paused ? "녹음 다시 시작" : "일시정지"}>
            {paused ? <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg> : <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M9 6v12M15 6v12" /></svg>}
          </button>
          <button type="button" className="round-button is-stop" onClick={stopRecording} aria-label="녹음 완료"><span /></button>
          <button type="button" className="round-button is-mark" onClick={addHighlight} aria-label="지금 중요 표시"><StarIcon /></button>
          <button type="button" className={`round-button${memoOpen ? " is-on" : ""}`} onClick={() => setMemoOpen((open) => !open)} aria-label="메모">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
          </button>
        </div>
        {memoOpen && <aside className="sheet focus-sheet" aria-label="실시간 메모">
          <div className="sheet-head"><h2>메모 {liveNotes.length || ""}</h2><button type="button" className="icon-button" onClick={() => setMemoOpen(false)} aria-label="닫기"><CloseIcon /></button></div>
          {memoComposer}
        </aside>}
        {toast && <div className="toast" role="alert"><span>{toast}</span><button type="button" onClick={() => { setError(""); setNotice(""); }} aria-label="닫기"><CloseIcon /></button></div>}
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <button type="button" className="wordmark" onClick={() => setView("home")} aria-label="Pivot 홈"><PivotMark size={28} /><span>Pivot</span><span className="wordmark-sub">구심점</span></button>
        <nav className="tabs" aria-label="화면" data-tour="tabs">
          <button type="button" className={view !== "todo" && view !== "calendar" ? "is-on" : ""} aria-current={view !== "todo" && view !== "calendar" ? "page" : undefined} onClick={() => { setView("home"); setPanel(null); }}>회의록</button>
          <button type="button" className={view === "todo" ? "is-on" : ""} aria-current={view === "todo" ? "page" : undefined} onClick={() => openTodos()}>To-do<small className="tab-extra"> 리스트</small>{todos.filter((todo) => todo.status !== "완료").length ? <span>{todos.filter((todo) => todo.status !== "완료").length}</span> : null}</button>
          <button type="button" className={view === "calendar" ? "is-on" : ""} aria-current={view === "calendar" ? "page" : undefined} onClick={() => { setView("calendar"); setPanel(null); setVocabularyOpen(false); }}>캘린더</button>
        </nav>
        <button type="button" className={`ask-toggle${askOpen ? " is-on" : ""}`} onClick={() => setAskOpen((open) => !open)} aria-expanded={askOpen} aria-label="AI 비서">
          <PivotMark size={20} />
          <span>AI 비서</span>
        </button>
        {account && <AccountMenu account={account} analyzeLeft={analyzeLeft} />}
      </header>


      <AskPanel
        open={askOpen}
        meetings={meetings}
        currentMeetingId={view === "detail" ? selectedId || undefined : undefined}
        today={koreaDateParts().date}
        onClose={() => setAskOpen(false)}
        onOpenMeeting={(id) => {
          openMeeting(id);
          if (window.innerWidth <= 860) setAskOpen(false);
        }}
        demo={!account}
      />

      {view === "calendar" && loaded && <CalendarPage
        meetings={meetings}
        todos={todos}
        today={koreaDateParts().date}
        onOpenMeeting={openMeeting}
        onOpenTodo={(id) => openTodos(id)}
      />}

      {view === "todo" && loaded && <TodoPage
        focusId={todoFocus}
        todos={todos}
        meetingTitles={Object.fromEntries(meetings.map((meeting) => [meeting.id, meeting.title]))}
        syncing={todoSyncing}
        onUpdate={updateTodo}
        onCreate={createTodo}
        onDelete={deleteTodo}
        onOpenMeeting={openMeeting}
      />}

      {!detail && view !== "todo" && view !== "calendar" && loaded && <main className="home is-ready">
        <div className="section-head">
          <div className="section-title">
            <h1>회의 기록</h1>
            <span className="muted">{query ? `${visibleMeetings.length}/${meetings.length}개` : `${meetings.length}개`}{syncedCount ? ` · Notion 연동 ${syncedCount}개` : ""}</span>
          </div>
          {meetings.length > 0 && <label className="search" data-tour="search">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <span className="sr-only">회의 검색</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="제목, 키워드, 원문, 담당자 검색" />
          </label>}
        </div>
        <div className="card-grid">
          {recording && <button type="button" className="tile is-live" onClick={() => setView("focus")}>
            <div className="tile-top">
              <div className="tile-badge is-live"><span className="live-dot" />{paused ? "일시정지" : "녹음 중"} · {formatDuration(elapsed)}</div>
              <TileArrow />
            </div>
            <div className="tile-body">
              <div className="tile-meta">지금</div>
              <div className="tile-title">{meetingTitle || "새 회의"}</div>
              <div className="tile-captions">
                {captionLines.length > 1 && <div className="cover-old">{captionLines[captionLines.length - 2]}</div>}
                <div className="cover-now">{captionLines[captionLines.length - 1] || (paused ? "일시정지했어요." : "말씀을 기다리고 있어요.")}</div>
              </div>
            </div>
            <div className="tile-cta">자막 크게 보기</div>
          </button>}
          {visibleMeetings.map((meeting, index) => {
            const parts = dateParts(meeting.meetingDate);
            const state = meeting.notionState || "none";
            return <button type="button" className="tile" key={meeting.id} onClick={() => openMeeting(meeting.id)} data-tour={index === 0 ? "cards" : undefined}>
              <div className="tile-top">
                <div className={`tile-badge is-${state}`}>
                  {state === "analyzing" || state === "syncing" ? <span className="live-dot" /> : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>}
                  {state === "complete" ? "Notion 기록됨" : state === "failed" ? "업로드 실패" : state === "analyzing" ? "정리하는 중" : state === "scheduled" ? "Notion 기록 대기" : state === "syncing" ? "Notion에 기록 중" : canNotion ? "미연동" : "웹 저장"}
                </div>
                <TileArrow />
              </div>
              <div className="tile-body">
                <div className="tile-meta">{parts ? `${parts.month}월 ${parts.day}일 · ${parts.weekday}` : "날짜 미정"}{meeting.duration ? ` · ${formatLength(meeting.duration)}` : ""}</div>
                <div className="tile-title">{meeting.title}</div>
                <div className="tile-gist">{cardGist(meeting)}</div>
                <div className="tile-stats">
                  <div><b>{meeting.actionItems?.length || 0}</b>할 일</div>
                  <div><b>{meeting.scheduleItems?.length || 0}</b>일정</div>
                  <div><b>{meeting.keywords?.length || 0}</b>키워드</div>
                </div>
              </div>
              <div className="tile-cta">회의록 보기</div>
            </button>;
          })}
        </div>
        {meetings.length > 0 && visibleMeetings.length === 0 && <div className="empty">
          <p>&lsquo;{query}&rsquo;에 맞는 회의가 없어요.</p>
          <span>다른 단어로 찾아보거나 검색어를 지워 주세요.</span>
        </div>}
        {meetings.length === 0 && !recording && <div className="empty is-intro">
          <div className="empty-copy">
            <p>아직 기록한 회의가 없어요.</p>
            <span>아래에서 제목을 확인하고 마이크 버튼을 누르면 녹음이 시작돼요.</span>
          </div>
          <a className="tile is-sample" href="/?demo" target="_blank" rel="noreferrer" aria-label="샘플 회의록 사이트 새 탭에서 열기">
            <div className="tile-top">
              <div className="tile-badge"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>샘플 회의록</div>
              <TileArrow />
            </div>
            <div className="tile-body">
              <div className="tile-title">{DEMO_MEETINGS[0].title}</div>
              <div className="tile-gist">{DEMO_MEETINGS[0].summary}</div>
              <div className="tile-stats">
                <div><b>{DEMO_MEETINGS[0].actionItems.length}</b>할 일</div>
                <div><b>{DEMO_MEETINGS[0].scheduleItems.length}</b>일정</div>
                <div><b>{DEMO_MEETINGS[0].keywords.length}</b>키워드</div>
              </div>
            </div>
            <div className="tile-cta">샘플 회의록 보기</div>
          </a>
        </div>}
        <p className="footnote">데스크톱 Chrome·Edge와 모바일 Chrome에서 동작해요. 모바일은 화면을 켠 채로 사용해 주세요. 녹음 전에 참석자 모두의 동의를 받아 주세요. {!recording && <button type="button" className="inline-link" onClick={startTour}>기능 둘러보기</button>}</p>
      </main>}

      {detail && <main className="detail">
        <div className="detail-tools">
          <button type="button" className="ghost-link" onClick={() => setView("home")}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>회의 기록
          </button>
          <div className="tool-row" data-tour="tools">
            {hasAnalysis(detail) && detail.transcript && <label className="type-select">
              <span className="sr-only">회의 유형</span>
              <select value={meetingTypeOf(detail.meetingType)} disabled={isBusy(detail)} onChange={(event) => changeMeetingType(detail, event.target.value as MeetingType)}>
                {MEETING_TYPE_KEYS.map((key) => <option key={key} value={key}>{MEETING_TYPES[key].label}</option>)}
              </select>
            </label>}
            <span className="export">
              <button type="button" className="text-button" onClick={() => setExportOpen((open) => !open)} aria-expanded={exportOpen}>내보내기</button>
              {exportOpen && <>
                <div className="menu-backdrop" onClick={() => setExportOpen(false)} />
                <div className="export-menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => void copyMarkdown(detail)}>Markdown 복사<em>Notion·Slack에 붙여 넣기</em></button>
                  <button type="button" role="menuitem" onClick={() => { setExportOpen(false); downloadMarkdown(detail); }}>Markdown 파일<em>.md로 내려받기</em></button>
                  <button type="button" role="menuitem" onClick={printMeeting}>PDF로 저장<em>인쇄 창에서 PDF 선택</em></button>
                </div>
              </>}
            </span>
            {detailAudio && <button type="button" className="text-button" onClick={() => download(detailAudio.blob, `${detail.title.replace(/[\\/:*?"<>|]/g, "-") || "meeting"}.${fileExtension(detailAudio.blob.type)}`)}>녹음 파일</button>}
            {detail.transcript && detail.summary !== EMPTY_SUMMARY && <button type="button" className="text-button" onClick={() => reanalyze(detail)} disabled={isBusy(detail)}>다시 분석</button>}
            <button type="button" className="text-button" onClick={() => renameMeeting(detail.id)}>이름 수정</button>
            <button type="button" className="text-button is-danger" onClick={() => deleteMeeting(detail.id)}>삭제</button>
          </div>
        </div>
        <div className="detail-head" data-tour="detail-head">
          <div className="meta-row">
            <span>{formatWhen(detail.meetingDate, detail.meetingTime)}{detail.duration ? ` · ${formatLength(detail.duration)}` : ""} · {MEETING_TYPES[meetingTypeOf(detail.meetingType)].label}{detail.attendees?.length ? ` · ${detail.attendees.join(", ")}` : ""}</span>
            {detail.notionState === "complete" && <span className="badge is-complete">Notion 기록됨</span>}
            {detail.notionState === "analyzing" && <span className="badge is-syncing"><span className="live-dot" />정리하는 중</span>}
            {detail.notionState === "scheduled" && <span className="badge is-syncing">{secondsLeft(detail, clock)}초 뒤 Notion에 기록<button type="button" className="badge-action" onClick={() => cancelPublish(detail)}>취소</button></span>}
            {detail.notionState === "syncing" && <span className="badge is-syncing"><span className="live-dot" />Notion에 기록하는 중</span>}
            {detail.notionState === "failed" && <button type="button" className="badge is-failed" onClick={() => retrySync(detail)}>{canNotion || !hasAnalysis(detail) ? "정리·업로드 실패 · 다시 시도" : "다시 시도"}</button>}
          </div>
          <h1>{detail.title}</h1>
          {(detail.keywords?.length || 0) > 0 && <div className="keyword-row">{detail.keywords?.map((keyword) => <button type="button" className="keyword" key={keyword} onClick={() => { setQuery(keyword); setView("home"); }}>#{keyword}</button>)}</div>}
          <p className="lead">{detail.notionState === "analyzing" ? "Claude가 회의 원문을 읽고 요점을 정리하고 있어요. 잠시만 기다려 주세요." : hasAnalysis(detail) ? detail.summary : cardGist(detail)}</p>
        </div>
        {hasAnalysis(detail) && <>
          <section className="block">
            <h2>1. {sectionsOf(detail)[0]}</h2>
            {workUpdatesOf(detail).length ? workUpdatesOf(detail).map((update, index) => <div className="work-group" key={index}>
              {update.title && <h3>{update.title}</h3>}
              <ul className="dot-list">{update.details.map((line, lineIndex) => <li key={lineIndex}>{line}</li>)}</ul>
            </div>) : <p className="muted">기록된 주요 업무 현황이 없어요.</p>}
          </section>
          <section className="block">
            <h2>2. {sectionsOf(detail)[1]}</h2>
            {(detail.scheduleItems?.length || 0) > 0 ? <div className="schedule-list">{detail.scheduleItems?.map((item, index) => <div key={index}><strong>{item.date || "날짜 미정"}</strong><span>{item.content}</span></div>)}</div> : <p className="muted">확정된 일정이 없어요.</p>}
          </section>
          <section className="block" data-tour="actions">
            <h2>3. {sectionsOf(detail)[2]}</h2>
            {(detail.actionItems?.length || 0) > 0 ? <div className="todo-list">{detail.actionItems.map((item, index) => {
              const linkedTodo = todoFor(todos, detail.id, item.task);
              return <label className="todo" key={index}>
                <input type="checkbox" checked={linkedTodo?.status === "완료"} onChange={(event) => toggleActionItem(detail, item.task, event.target.checked)} />
                <span>{item.task}</span>
                <em>{linkedTodo && linkedTodo.status !== "완료" && linkedTodo.status !== "시작 전" && <StatusPill status={linkedTodo.status} />}담당: {item.owner || "미정"}{item.dueDate ? ` · ${item.dueDate}` : ""}</em>
              </label>;
            })}</div> : <p className="muted">정해진 액션 아이템이 없어요.</p>}
          </section>
          <section className="block">
            <h2>4. {sectionsOf(detail)[3]}</h2>
            <p className="body-text">{detail.conclusion && detail.conclusion !== RAW_SUMMARY ? detail.conclusion : detail.summary}</p>
            {(detail.decisions?.length || 0) > 0 && <ul className="dot-list">{detail.decisions.map((item, index) => <li key={index}>{item}</li>)}</ul>}
          </section>
        </>}
      </main>}

      {view === "home" && !recording && <div className={`setup-pill${pillOpen ? "" : " is-collapsed"}`} role="region" aria-label="새 회의" data-tour="setup">
        <label className="pill-field pill-title">
          <span>회의</span>
          <input value={meetingTitle} onChange={(event) => { titleWasEdited.current = Boolean(event.target.value.trim()); setMeetingTitle(event.target.value); }} placeholder="회의 제목" />
        </label>
        <div className="pill-field">
          <span>일시</span>
          <div className="pill-datetime">
            <input type="date" aria-label="회의 날짜" value={meetingDate} onChange={(event) => { const next = event.target.value; setMeetingDate(next); if (!titleWasEdited.current) setMeetingTitle(suggestedMeetingTitle(next, meetings)); }} />
            <input type="time" aria-label="회의 시간" value={meetingTime} onChange={(event) => setMeetingTime(event.target.value)} />
          </div>
        </div>
        <label className="pill-field pill-type">
          <span>유형</span>
          <select value={meetingType} onChange={(event) => updateMeetingType(event.target.value as MeetingType)} title={MEETING_TYPES[meetingType].hint}>
            {MEETING_TYPE_KEYS.map((key) => <option key={key} value={key}>{MEETING_TYPES[key].label}</option>)}
          </select>
        </label>
        <label className="pill-field pill-people">
          <span>참석자</span>
          <input value={attendees} onChange={(event) => updateAttendees(event.target.value)} placeholder="예: 김민지, 박서준" />
        </label>
        <div className="pill-field pill-vocab">
          <button type="button" onClick={() => setVocabularyOpen((open) => !open)} aria-expanded={vocabularyOpen}>
            <span>인식 용어</span>
            <em>{parseVocabulary(vocabulary).length ? `${parseVocabulary(vocabulary)[0]}${parseVocabulary(vocabulary).length > 1 ? ` 외 ${parseVocabulary(vocabulary).length - 1}개` : ""}` : "추가하기"}</em>
          </button>
          {vocabularyOpen && <div className="popover">
            <label>
              <strong>인식 보조 용어</strong>
              <textarea value={vocabulary} onChange={(event) => updateVocabulary(event.target.value)} rows={3} placeholder="예: 구심점, 화웨이, 홍길동 (쉼표로 구분)" />
            </label>
            <p>고유명사를 등록하면 음성 인식과 요점 정리에 함께 참고해요.</p>
          </div>}
        </div>
        {standby !== null && <div className="pill-field pill-vocab pill-standby">
          <button type="button" onClick={() => setStandby(Boolean(nativeRecorder()?.setStandby(!standby)))} aria-pressed={standby}>
            <span>볼륨키 녹음</span>
            <em className={standby ? "is-on" : ""}>{standby ? "켜짐 · 볼륨↓ 2번 시작" : "꺼짐"}</em>
          </button>
        </div>}
        <span className="record-wrap">
          <span className="record-wave" aria-hidden="true">{WAVE_BARS.map((height, index) => <i key={index} style={{ height: height * 1.4, animationDelay: `${index * -0.11}s` }} />)}</span>
  <button type="button" className="record-button" onClick={startRecording} onPointerMove={trackDroplet} onPointerLeave={resetDroplet} onPointerDown={splashDroplet} disabled={recording} aria-label="녹음 시작"><MicIcon /></button>
        </span>
        <button type="button" className="pill-toggle" onClick={() => { setPillOpen((open) => !open); setVocabularyOpen(false); }} aria-expanded={pillOpen} aria-label={pillOpen ? "회의 설정 접기" : "회의 설정 펼치기"}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
        </button>
      </div>}

      {detail && !recording && <div className="dock" role="region" aria-label="자세히 보기" data-tour="dock">
        <button type="button" className={panel === "memo" ? "is-on" : ""} onClick={() => setPanel(panel === "memo" ? null : "memo")}>메모 {detail.notes?.length || ""}</button>
        <button type="button" className={panel === "text" ? "is-on" : ""} onClick={() => setPanel(panel === "text" ? null : "text")}>{detailAudio ? "원문·녹음" : "원문"}</button>
        {!canNotion ? (detail.notionState === "failed" && <button type="button" className="dock-primary" onClick={() => retrySync(detail)}>다시 정리</button>) : detail.notionUrl ? <a className="dock-primary" href={detail.notionUrl} target="_blank" rel="noreferrer">Notion 열기</a> : <button type="button" className="dock-primary" onClick={() => retrySync(detail)} disabled={isBusy(detail)}>{detail.notionState === "scheduled" ? "지금 Notion에 기록" : "Notion에 기록"}</button>}
      </div>}

      {detail && panel && <aside className="sheet side-sheet" aria-label="상세 내용" data-tour="sheet">
        <div className="sheet-head">
          <h2>{panel === "memo" ? "실시간 메모" : "회의 원문"}</h2>
          <div className="sheet-actions">
            {panel === "text" && !draft && <>
              <button type="button" className="text-button" onClick={() => void copyTranscript(detail)}>복사</button>
              <button type="button" className="text-button" onClick={() => setEditing({ id: detail.id, draft: transcriptDraftOf(detail) })}>편집</button>
            </>}
            {panel === "text" && draft && <>
              <button type="button" className="text-button" onClick={() => setEditing(null)}>취소</button>
              <button type="button" className="text-button is-accent" onClick={() => saveTranscript(detail, draft)}>저장</button>
            </>}
            <button type="button" className="icon-button" onClick={() => { setPanel(null); setEditing(null); }} aria-label="닫기"><CloseIcon /></button>
          </div>
        </div>
        {panel === "memo" && (detail.notes?.length ? detail.notes.map((note) => <div className={`sheet-item is-timed${note.highlight ? " is-highlight" : ""}`} key={note.id}><time>{note.highlight ? "★ " : ""}{formatDuration(note.elapsed)}</time><span>{note.text}</span></div>) : <p className="muted">남긴 메모가 없어요.</p>)}
        {panel === "text" && detailAudio && <audio ref={player} className="player" controls preload="metadata" src={detailAudio.url} onLoadedMetadata={(event) => fixStreamDuration(event.currentTarget)} />}
        {panel === "text" && draft && <div className="transcript-edit">{draft.map((paragraph, index) => <label key={index}>
          {paragraph.start >= 0 && <time>{formatDuration(paragraph.start)}</time>}
          <textarea value={paragraph.text} rows={Math.min(12, Math.max(2, Math.ceil(paragraph.text.length / 38)))} onChange={(event) => setEditing({ id: detail.id, draft: draft.map((item, itemIndex) => itemIndex === index ? { ...item, text: event.target.value } : item) })} />
        </label>)}</div>}
        {panel === "text" && !draft && (detail.segments?.length ? <div className="transcript-list">{paragraphsOf(detail.segments).map((paragraph, index, all) => <p key={index} className={(detail.notes || []).some((note) => note.highlight && note.elapsed >= paragraph.start - 1 && note.elapsed < (all.at(index + 1)?.start ?? Infinity)) ? "is-highlight" : undefined}>
          <button type="button" className="time-link" onClick={() => seek(paragraph.start)} disabled={!detailAudio} aria-label={`${formatDuration(paragraph.start)}부터 듣기`}>{formatDuration(paragraph.start)}</button>
          <span>{paragraph.text}</span>
        </p>)}</div> : <p className="transcript">{detail.transcript}</p>)}
      </aside>}

      {recording && memoOpen && <aside className="sheet memo-sheet" aria-label="실시간 메모">
        <div className="sheet-head"><h2>실시간 메모</h2><button type="button" className="link-button" onClick={() => setView("focus")}>자막 크게 보기</button></div>
        {memoComposer}
      </aside>}

      {recording && <div className="dock" role="region" aria-label="녹음 컨트롤">
        <span className="dock-status"><span className={`live-dot${paused ? " is-paused" : ""}`} />{paused ? "일시정지" : "녹음 중"}</span>
        <span className="dock-timer">{formatDuration(elapsed)}</span>
        <span className={`wave${paused ? " is-paused" : ""}`} aria-hidden="true">{WAVE_BARS.map((height, index) => <i key={index} style={{ height, animationDelay: `${index * -0.09}s` }} />)}</span>
        <button type="button" className={memoOpen ? "is-on" : ""} onClick={() => setMemoOpen((open) => !open)}>메모 {liveNotes.filter((note) => !note.highlight).length || ""}</button>
        <button type="button" className="dock-mark" onClick={addHighlight} aria-label="지금 중요 표시"><StarIcon />중요{liveNotes.filter((note) => note.highlight).length ? ` ${liveNotes.filter((note) => note.highlight).length}` : ""}</button>
        <button type="button" onClick={togglePause}>{paused ? "다시 시작" : "일시정지"}</button>
        <button type="button" className="dock-primary is-stop" onClick={stopRecording} aria-label="녹음 완료"><span className="stop-mark" aria-hidden="true" />완료</button>
      </div>}

      {welcome && tour === null && <div className="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
        <div className="welcome-card">
          <span className="welcome-mark"><PivotMark size={22} />Pivot</span>
          <h2 id="welcome-title">회의는 말로, 기록은 Pivot이 기록할게요!</h2>
          <p>녹음하면 실시간 자막이 뜨고, 끝나면 요점과 할 일이 Notion에 정리돼요. 샘플 회의로 1분 만에 둘러볼까요?</p>
          <button type="button" className="welcome-primary" onClick={startTour}>둘러보기</button>
          <a className="welcome-link" href="/?demo" target="_blank" rel="noreferrer">샘플 회의록 사이트 열기 ↗</a>
          <button type="button" className="welcome-secondary" onClick={() => void endTour()}>바로 시작할게요</button>
        </div>
      </div>}

      {tour !== null && <Tour index={tour} onMove={moveTour} onClose={() => void endTour()} />}

      {toast && <div className="toast" role="alert"><span>{toast}</span><button type="button" onClick={() => { setError(""); setNotice(""); }} aria-label="닫기"><CloseIcon /></button></div>}
    </div>
  );
}
