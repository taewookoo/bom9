"use client";

import { useEffect, useRef, useState } from "react";

type Minutes = {
  title: string;
  summary: string;
  decisions: string[];
  actionItems: { task: string; owner: string; dueDate: string }[];
  discussionPoints: string[];
};

type TimedNote = { id: string; elapsed: number; text: string };

type SavedMeeting = Minutes & {
  id: string;
  transcript: string;
  createdAt: string;
  meetingDate: string;
  meetingTime?: string;
  audioSize?: number;
  notes?: TimedNote[];
  vocabulary?: string[];
  notionState?: "syncing" | "complete" | "failed";
  notionUrl?: string;
};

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

const STORAGE_KEY = "bom9-meetings";
const VOCABULARY_KEY = "bom9-vocabulary";
const EMPTY_MEETINGS: SavedMeeting[] = [];
const WAVE_BARS = [18, 31, 48, 64, 42, 74, 92, 58, 36, 71, 96, 62, 38, 78, 51, 29, 16];

function parseVocabulary(value: string) {
  return value.split(/[\n,]/).map((term) => term.trim()).filter(Boolean).slice(0, 30);
}

function getStoredMeetings() {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]") as SavedMeeting[];
  } catch {
    return EMPTY_MEETINGS;
  }
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const rest = (seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${rest}`;
}

function fileExtension(type: string) {
  if (type.includes("mp4")) return "mp4";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("wav")) return "wav";
  return "webm";
}

function formatFileSize(size?: number) {
  if (!size) return "용량 정보 없음";
  return size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;
}

function formatMeetingDateTime(value: string) {
  return new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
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

function suggestedMeetingTitle(meetingDate: string, meetings: SavedMeeting[]) {
  const [, month = "", day = ""] = meetingDate.split("-");
  const sequence = meetings.filter((meeting) => meeting.meetingDate === meetingDate).length + 1;
  return `${month}/${day}일 ${sequence}번 회의`;
}

function meetingDateTime(meetingDate: string, meetingTime: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate) || !/^\d{2}:\d{2}$/.test(meetingTime)) return new Date().toISOString();
  return new Date(`${meetingDate}T${meetingTime}:00+09:00`).toISOString();
}

function toMarkdown(meeting: SavedMeeting) {
  const notes = meeting.notes?.length
    ? "\n\n## 실시간 메모\n" + meeting.notes.map((note) => "- " + formatDuration(note.elapsed) + " · " + note.text).join("\n")
    : "";
  return "# " + meeting.title + "\n\n회의일: " + (meeting.meetingDate || "미정") + "\n\n" + meeting.summary + notes + "\n\n## 원문\n" + meeting.transcript + "\n";
}

export default function Home() {
  const [meetingTitle, setMeetingTitle] = useState("");
  const [meetingDate, setMeetingDate] = useState("");
  const [meetingTime, setMeetingTime] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [notionStatus, setNotionStatus] = useState("");
  const [notionUrl, setNotionUrl] = useState("");
  const [meetings, setMeetings] = useState<SavedMeeting[]>(EMPTY_MEETINGS);
  const [clock, setClock] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [liveNotes, setLiveNotes] = useState<TimedNote[]>([]);
  const [transcriptDraft, setTranscriptDraft] = useState("");
  const [vocabulary, setVocabulary] = useState("");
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
  const vocabularyRef = useRef<string[]>([]);

  useEffect(() => () => {
    if (timer.current !== null) window.clearInterval(timer.current);
    if (recognitionRestartTimer.current !== null) window.clearTimeout(recognitionRestartTimer.current);
    recognition.current?.stop();
  }, []);

  useEffect(() => {
    const savedVocabulary = window.localStorage.getItem(VOCABULARY_KEY) || "";
    setVocabulary(savedVocabulary);
    vocabularyRef.current = parseVocabulary(savedVocabulary);
  }, []);


  useEffect(() => {
    const updateClock = () => setClock(new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date()));
    updateClock();
    const clockTimer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(clockTimer);
  }, []);

  useEffect(() => {
    function refreshMeetings() {
      const stored = getStoredMeetings();
      setMeetings(stored);
      if (!meetingDate) {
        const now = koreaDateParts();
        setMeetingDate(now.date);
        setMeetingTime(now.time);
        setMeetingTitle(suggestedMeetingTitle(now.date, stored));
      }
    }
    refreshMeetings();
    window.addEventListener("storage", refreshMeetings);
    window.addEventListener("bom9-storage", refreshMeetings);
    return () => {
      window.removeEventListener("storage", refreshMeetings);
      window.removeEventListener("bom9-storage", refreshMeetings);
    };
  }, [meetingDate]);

  function persist(next: SavedMeeting[]) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setMeetings(next);
    window.dispatchEvent(new Event("bom9-storage"));
  }

  function renameMeeting(id: string) {
    const meeting = getStoredMeetings().find((item) => item.id === id);
    if (!meeting) return;
    const nextTitle = window.prompt("회의 제목을 수정하세요.", meeting.title);
    if (nextTitle === null || !nextTitle.trim()) return;
    persist(getStoredMeetings().map((item) => item.id === id ? { ...item, title: nextTitle.trim() } : item));
  }

  function deleteMeeting(id: string) {
    const meeting = getStoredMeetings().find((item) => item.id === id);
    if (!meeting || !window.confirm(`"${meeting.title}" 기록을 이 목록에서 삭제할까요? Notion에 등록된 회의록은 삭제되지 않습니다.`)) return;
    persist(getStoredMeetings().filter((item) => item.id !== id));
  }

  function startTimer() {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = window.setInterval(() => setElapsed((current) => current + 1), 1000);
  }

  function resetRecording() {
    finalTranscript.current = "";
    interimTranscript.current = "";
    saveStarted.current = false;
    shouldSave.current = false;
    setFile(null);
    setError("");
    setNotionStatus("");
    setNotionUrl("");
    setNoteDraft("");
    setLiveNotes([]);
    setTranscriptDraft("");
    if (recognitionRestartTimer.current !== null) window.clearTimeout(recognitionRestartTimer.current);
    recognitionRestartTimer.current = null;
  }

  function updateVocabulary(value: string) {
    setVocabulary(value);
    vocabularyRef.current = parseVocabulary(value);
    window.localStorage.setItem(VOCABULARY_KEY, value);
  }

  function addLiveNote() {
    const text = noteDraft.trim();
    if (!text) return;
    setLiveNotes((notes) => [...notes, { id: crypto.randomUUID(), elapsed, text }]);
    setNoteDraft("");
  }

  function removeLiveNote(id: string) {
    setLiveNotes((notes) => notes.filter((note) => note.id !== id));
  }

  async function saveToNotion(transcript: string, recorded: File) {
    if (saveStarted.current) return;
    saveStarted.current = true;
    const normalized = transcript.trim();
    const hasTranscript = Boolean(normalized);
    const transcriptForNotion = normalized || "음성 인식 결과를 받지 못했습니다. 녹음 파일은 기록을 만든 기기의 브라우저에서 내려받을 수 있습니다.";

    const storedMeetings = getStoredMeetings();
    const title = meetingTitle.trim() || suggestedMeetingTitle(meetingDate, storedMeetings);
    setMeetingTitle(title);
    const minutes: Minutes = {
      title,
      summary: hasTranscript ? "브라우저 실시간 음성 인식으로 생성된 회의 원문입니다." : "음성 인식 결과를 받지 못해 원문 없이 저장된 회의 기록입니다.",
      decisions: [],
      actionItems: [],
      discussionPoints: [],
    };
    const saved: SavedMeeting = {
      ...minutes,
      transcript: transcriptForNotion,
      id: crypto.randomUUID(),
      createdAt: meetingDateTime(meetingDate, meetingTime),
      meetingDate,
      meetingTime,
      audioSize: recorded.size,
      notes: liveNotes,
      vocabulary: vocabularyRef.current,
      notionState: "syncing",
    };
    persist([saved, ...getStoredMeetings()]);
    setSyncing(true);
    setNotionStatus("Notion에 원문을 기록하는 중…");
    try {
      const response = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(saved),
      });
      const result = (await response.json()) as {
        error?: string;
        meetingUrl?: string;
        analysis?: Pick<Minutes, "summary" | "decisions" | "actionItems" | "discussionPoints">;
        analysisWarning?: string;
      };
      if (!response.ok) throw new Error(result.error || "Notion 기록에 실패했습니다.");
      const updated = { ...saved, ...result.analysis, notionState: "complete" as const, notionUrl: result.meetingUrl };
      persist([updated, ...getStoredMeetings().filter((meeting) => meeting.id !== updated.id)]);
      setNotionUrl(result.meetingUrl || "");
      setNotionStatus(result.analysisWarning ? `Notion 원문은 등록됐지만 Claude 분석은 완료되지 않았습니다: ${result.analysisWarning}` : "Claude 분석 및 Notion 회의록 등록이 완료되었습니다.");
      const now = koreaDateParts();
      const nextMeetings = getStoredMeetings();
      titleWasEdited.current = false;
      setMeetingDate(now.date);
      setMeetingTime(now.time);
      setMeetingTitle(suggestedMeetingTitle(now.date, nextMeetings));
    } catch (reason) {
      const updated = { ...saved, notionState: "failed" as const };
      persist([updated, ...getStoredMeetings().filter((meeting) => meeting.id !== updated.id)]);
      setError(reason instanceof Error ? reason.message : "Notion 기록에 실패했습니다.");
      setNotionStatus("");
    } finally {
      setSyncing(false);
    }
  }

  function clearRecognitionRestart() {
    if (recognitionRestartTimer.current !== null) window.clearTimeout(recognitionRestartTimer.current);
    recognitionRestartTimer.current = null;
  }

  function restartRecognitionSoon() {
    if (!shouldListen.current || recognitionRestartTimer.current !== null) return;
    setNotionStatus("음성 인식 연결을 다시 시작하는 중…");
    recognitionRestartTimer.current = window.setTimeout(() => {
      recognitionRestartTimer.current = null;
      if (!shouldListen.current) return;
      if (!startRecognition() && shouldListen.current) restartRecognitionSoon();
    }, 500);
  }

  function startRecognition() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      setError("무료 실시간 음성 인식은 Chrome 또는 Edge에서 사용할 수 있습니다.");
      return false;
    }

    const instance = new Recognition();
    instance.lang = "ko-KR";
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 3;
    const Phrase = window.SpeechRecognitionPhrase;
    if (Phrase && vocabularyRef.current.length) {
      instance.phrases = vocabularyRef.current.map((term) => new Phrase(term, 8));
    }
    instance.onresult = (event) => {
      let interim = "";
      let finalChunk = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalChunk += result[0].transcript + " ";
        else interim += result[0].transcript;
      }
      if (finalChunk.trim()) {
        finalTranscript.current = (finalTranscript.current + " " + finalChunk).trim();
        setTranscriptDraft(finalTranscript.current);
      }
      interimTranscript.current = interim;
      setNotionStatus(interim ? `듣는 중: ${interim}` : "음성을 듣는 중…");
    };
    instance.onerror = (event) => {
      const reason = event.error || "unknown";
      if (reason === "aborted" || reason === "no-speech") return;
      if (reason === "not-allowed" || reason === "service-not-allowed") {
        shouldListen.current = false;
        clearRecognitionRestart();
        setError("음성 인식 권한이 없습니다. 브라우저 설정에서 마이크 권한을 허용해 주세요.");
        return;
      }
      setNotionStatus("음성 인식 연결이 끊겨 복구하는 중…");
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
      setError("음성 인식을 시작하지 못했습니다. Chrome 앱에서 마이크 권한과 인터넷 연결을 확인해 주세요.");
      return false;
    }
  }

  async function startRecording() {
    resetRecording();
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError("이 브라우저에서는 녹음을 지원하지 않습니다. Chrome 또는 Edge에서 열어 주세요.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      shouldListen.current = true;
      if (!startRecognition()) {
        shouldListen.current = false;
        stream.getTracks().forEach((track) => track.stop());
        return;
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
        setFile(recorded);
        stream.getTracks().forEach((track) => track.stop());
        if (shouldSave.current) window.setTimeout(() => void saveToNotion(finalTranscript.current, recorded), 500);
      };
      recorder.start();
      mediaRecorder.current = recorder;
      setElapsed(0);
      setRecording(true);
      setPaused(false);
      setNotionStatus("음성을 듣는 중…");
      startTimer();
    } catch {
      shouldListen.current = false;
      setError("마이크 권한을 허용한 뒤 다시 시도해 주세요.");
    }
  }

  function stopRecording() {
    shouldListen.current = false;
    shouldSave.current = true;
    if (interimTranscript.current.trim()) {
      finalTranscript.current = `${finalTranscript.current} ${interimTranscript.current}`.trim();
      setTranscriptDraft(finalTranscript.current);
      interimTranscript.current = "";
    }
    clearRecognitionRestart();
    recognition.current?.stop();
    recognition.current = null;
    mediaRecorder.current?.stop();
    mediaRecorder.current = null;
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    setRecording(false);
    setPaused(false);
  }

  function togglePause() {
    const recorder = mediaRecorder.current;
    if (!recorder) return;
    if (recorder.state === "recording") {
      recorder.pause();
      shouldListen.current = false;
      clearRecognitionRestart();
      recognition.current?.stop();
      recognition.current = null;
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
      setPaused(true);
      setNotionStatus("녹음을 일시 중단했습니다.");
      return;
    }
    if (recorder.state === "paused") {
      recorder.resume();
      shouldListen.current = true;
      if (!startRecognition()) {
        shouldListen.current = false;
        setError("음성 인식을 다시 시작하지 못했습니다. Chrome 앱에서 다시 시도해 주세요.");
      }
      startTimer();
      setPaused(false);
      setNotionStatus("음성을 듣는 중…");
    }
  }

  function downloadMarkdown(meeting: SavedMeeting) {
    const blob = new Blob([toMarkdown(meeting)], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${meeting.title.replace(/[\\/:*?"<>|]/g, "-") || "meeting"}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function downloadAudio() {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main>
      <header className="hero">
        <div>
          <p className="eyebrow">BOM9 / RECORDS</p>
          <h1>기록하라, 구심점!</h1>
        </div>
        <time className="current-clock" aria-label="현재 시각">{clock}</time>
      </header>

      <div className="studio-layout">
        <div className="studio-main">
          <section className="recorder" aria-label="무료 실시간 회의 녹음">
            <div className="recorder-heading">
              <div><p className="eyebrow">FREE LIVE TRANSCRIPT</p><h2>회의를 녹음하세요</h2></div>
              <span className={recording ? "device-state live" : "device-state"}>{recording ? "REC" : "MIC READY"}</span>
            </div>
            <label className="field">
              <span>회의 제목</span>
              <input value={meetingTitle} onChange={(event) => { titleWasEdited.current = Boolean(event.target.value.trim()); setMeetingTitle(event.target.value); }} placeholder="12/08일 1번 회의" />
            </label>
            <div className="date-time-fields">
              <label className="field date-field">
                <span>회의 날짜</span>
                <input type="date" value={meetingDate} onChange={(event) => { const nextDate = event.target.value; setMeetingDate(nextDate); if (!titleWasEdited.current) setMeetingTitle(suggestedMeetingTitle(nextDate, meetings)); }} />
              </label>
              <label className="field time-field">
                <span>회의 시간</span>
                <input type="time" value={meetingTime} onChange={(event) => setMeetingTime(event.target.value)} />
              </label>
            </div>
            <div className="transcription-tools">
              <label className="vocabulary-field">인식 보조 용어
                <input value={vocabulary} onChange={(event) => updateVocabulary(event.target.value)} placeholder="예: 구심점, 화웨이, 홍길동 (쉼표로 구분)" />
              </label>
              <p>지원 브라우저에서는 등록한 고유명사를 인식 보정에 사용합니다. Claude 분석에도 함께 참고됩니다.</p>
            </div>
            <div className="recording-console">
              {!recording ? <button className="record-orb" onClick={startRecording} type="button" aria-label="회의 녹음 시작">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="3" width="8" height="12" rx="4" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" /></svg>
                <strong>녹음 시작</strong><span>마이크를 눌러 회의를 기록하세요</span>
              </button> : <>
                <div className={`recorder-deck${paused ? " is-paused" : " is-recording"}`} aria-hidden="true">
                  <p>{paused ? "PAUSED" : `RECORDING · ${formatDuration(elapsed)}`}</p>
                  <div className="audio-wave">{WAVE_BARS.map((height, index) => <i key={index} style={{ height: `${height}%`, animationDelay: `${index * -0.09}s` }} />)}</div>
                </div>
                <div className="recording-live"><span className="live-dot" /> <strong>{paused ? "일시 중단됨" : "녹음 중"}</strong></div>
                <div className="recording-controls"><button className="pause-recording" onClick={togglePause} type="button">{paused ? "녹음 다시 시작" : "일시 중단"}</button><button className="finish-recording" onClick={stopRecording} type="button"><span /> 녹음 완료</button></div>
              </>}
            </div>
            {!recording && file && <section className="transcript-editor" aria-label="최종 음성 원문">
              <div className="live-notes-heading">
                <div><p className="eyebrow">LIVE TRANSCRIPT</p><h3>음성 원문 보정</h3></div>
                <span>최종 원문</span>
              </div>
              <textarea value={transcriptDraft || "음성 인식 결과를 받지 못했습니다."} readOnly aria-label="최종 음성 원문" rows={8} />
              <p className="note-hint">녹음 종료 시점의 전체 음성 원문입니다. Notion 회의록에도 함께 저장됩니다.</p>
            </section>}
            {recording && <section className="live-notes is-ready" aria-label="실시간 메모">
              <div className="live-notes-heading">
                <div><p className="eyebrow">LIVE MEMO</p><h3>실시간 메모</h3></div>
                <time>{formatDuration(elapsed)}</time>
              </div>
              <div className="note-composer">
                <textarea value={noteDraft} disabled={!recording} onChange={(event) => setNoteDraft(event.target.value)} onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    addLiveNote();
                  }
                }} placeholder="지금 논의 중인 내용을 메모하세요." rows={3} />
                <button type="button" onClick={addLiveNote} disabled={!recording || !noteDraft.trim()}>메모 추가</button>
              </div>
              <p className="note-hint">{recording ? "현재 녹음 시간에 맞춰 저장됩니다. Ctrl/⌘ + Enter로도 추가할 수 있습니다." : "녹음을 시작하면 현재 시간에 맞춰 메모를 추가할 수 있습니다."}</p>
              {liveNotes.length > 0 && <ol className="live-note-list">
                {liveNotes.map((note) => <li key={note.id}>
                  <time>{formatDuration(note.elapsed)}</time><p>{note.text}</p>
                  <button type="button" onClick={() => removeLiveNote(note.id)} aria-label={`${formatDuration(note.elapsed)} 메모 삭제`}>삭제</button>
                </li>)}
              </ol>}
            </section>}
            {file && <div className="file-name">최근 녹음: {file.name} · {(file.size / 1024 / 1024).toFixed(1)}MB <button className="text-button" type="button" onClick={downloadAudio}>녹음 파일 내려받기</button></div>}
            <p className="privacy">데스크톱 Chrome·Edge와 모바일 Chrome을 지원합니다. 모바일은 Chrome 앱에서 열고 화면을 켠 상태로 사용하세요. 업로드 파일 전사는 지원하지 않습니다.</p>
            {error && <p className="error" role="alert">{error}</p>}
            {notionStatus && <p className="notion-status" role="status">{syncing ? "Notion에 기록하는 중…" : notionStatus} {notionUrl && <a href={notionUrl} target="_blank" rel="noreferrer">Notion에서 열기 ↗</a>}</p>}
          </section>
        </div>

        <aside className="history-sidebar" aria-label="회의 기록 이력">
          <div className="history-heading"><div><p className="eyebrow">HISTORY</p><h2>회의 기록</h2></div><span>{meetings.length}</span></div>
          <p className="history-description">저장한 원문과 Notion 등록 상태를 확인하세요.</p>
          <div className="history-list">
            {meetings.length === 0 ? <div className="history-empty"><p>아직 저장한 회의가 없습니다.</p></div> : meetings.map((meeting) => <article className="history-item" key={meeting.id}>
              <div className="history-item-top"><div><h3>{meeting.title}</h3><p>{formatMeetingDateTime(meeting.createdAt)}</p></div><span className={`notion-badge ${meeting.notionState || "none"}`}>{meeting.notionState === "complete" ? "업로드 완료" : meeting.notionState === "failed" ? "업로드 실패" : meeting.notionState === "syncing" ? "업로드 중" : "미연동"}</span></div>
              <div className="history-meta"><span>{formatFileSize(meeting.audioSize)}</span><span>원문 기록</span></div>
              <div className="history-actions">{meeting.notionUrl ? <a className="text-button" href={meeting.notionUrl} target="_blank" rel="noreferrer">회의록 보기 ↗</a> : <span>회의록 링크 없음</span>}<button className="text-button" type="button" onClick={() => downloadMarkdown(meeting)}>기록 다운로드</button><button className="text-button" type="button" onClick={() => renameMeeting(meeting.id)}>이름 수정</button><button className="text-button delete-button" type="button" onClick={() => deleteMeeting(meeting.id)}>기록 삭제</button></div>
            </article>)}
          </div>
        </aside>
      </div>
    </main>
  );
}
