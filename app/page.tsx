"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";

type Minutes = {
  title: string;
  summary: string;
  decisions: string[];
  actionItems: { task: string; owner: string; dueDate: string }[];
  discussionPoints: string[];
};

type SavedMeeting = Minutes & {
  id: string;
  transcript: string;
  createdAt: string;
  meetingDate: string;
  audioSize?: number;
  notionState?: "syncing" | "complete" | "failed";
  notionUrl?: string;
};

const STORAGE_KEY = "bom9-meetings";
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const EMPTY_MEETINGS: SavedMeeting[] = [];
const WAVE_BARS = [18, 31, 48, 64, 42, 74, 92, 58, 36, 71, 96, 62, 38, 78, 51, 29, 16];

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

function toMarkdown(meeting: SavedMeeting) {
  const actions = meeting.actionItems.length
    ? meeting.actionItems.map((item) => `- [ ] ${item.task}${item.owner ? ` — ${item.owner}` : ""}${item.dueDate ? ` (${item.dueDate})` : ""}`).join("\n")
    : "- 없음";
  const decisions = meeting.decisions.length ? meeting.decisions.map((item) => `- ${item}`).join("\n") : "- 없음";
  const points = meeting.discussionPoints.length ? meeting.discussionPoints.map((item) => `- ${item}`).join("\n") : "- 없음";

  return `# ${meeting.title}\n\n회의일: ${meeting.meetingDate || "미정"}\n\n${meeting.summary}\n\n## 결정 사항\n${decisions}\n\n## 할 일\n${actions}\n\n## 주요 논의\n${points}\n\n## 원문\n${meeting.transcript}\n`;
}

export default function Home() {
  const [meetingTitle, setMeetingTitle] = useState("");
  const [meetingDate, setMeetingDate] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState<"transcribing" | "summarizing" | "syncing" | null>(null);
  const [error, setError] = useState("");
  const [transcript, setTranscript] = useState("");
  const [minutes, setMinutes] = useState<Minutes | null>(null);
  const [notionStatus, setNotionStatus] = useState("");
  const [notionUrl, setNotionUrl] = useState("");
  const [meetings, setMeetings] = useState<SavedMeeting[]>(EMPTY_MEETINGS);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => () => {
    if (timer.current !== null) window.clearInterval(timer.current);
  }, []);

  useEffect(() => {
    function refreshMeetings() {
      setMeetings(getStoredMeetings());
    }
    refreshMeetings();
    window.addEventListener("storage", refreshMeetings);
    window.addEventListener("bom9-storage", refreshMeetings);
    return () => {
      window.removeEventListener("storage", refreshMeetings);
      window.removeEventListener("bom9-storage", refreshMeetings);
    };
  }, []);

  function persist(next: SavedMeeting[]) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setMeetings(next);
    window.dispatchEvent(new Event("bom9-storage"));
  }

  function startTimer() {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = window.setInterval(() => setElapsed((current) => current + 1), 1000);
  }

  function resetResult() {
    setTranscript("");
    setMinutes(null);
    setError("");
    setNotionStatus("");
    setNotionUrl("");
  }

  async function processRecordedFile(recorded: File) {
    if (recorded.size > MAX_UPLOAD_BYTES) {
      setFile(recorded);
      setError("자동 기록은 25MB 이하의 녹음 파일에서 사용할 수 있습니다.");
      return;
    }

    const title = meetingTitle.trim() || `회의 ${new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" }).format(new Date())}`;
    setMeetingTitle(title);
    setFile(recorded);
    setError("");
    setNotionUrl("");
    let saved: SavedMeeting | null = null;
    try {
      setBusy("transcribing");
      setNotionStatus("원문을 만드는 중…");
      const audio = new FormData();
      audio.append("audio", recorded);
      const transcriptResponse = await fetch("/api/transcribe", { method: "POST", body: audio });
      const transcriptResult = (await transcriptResponse.json()) as { text?: string; error?: string };
      if (!transcriptResponse.ok || !transcriptResult.text) throw new Error(transcriptResult.error || "전사에 실패했습니다.");
      setTranscript(transcriptResult.text);

      setBusy("summarizing");
      setNotionStatus("회의록을 정리하는 중…");
      const summaryResponse = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: transcriptResult.text, title }),
      });
      const summary = (await summaryResponse.json()) as Minutes & { error?: string };
      if (!summaryResponse.ok) throw new Error(summary.error || "회의록 생성에 실패했습니다.");
      setMinutes(summary);

      saved = {
        ...summary,
        title: title || summary.title || "제목 없는 회의",
        transcript: transcriptResult.text,
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        meetingDate,
        audioSize: recorded.size,
        notionState: "syncing",
      };
      persist([saved, ...getStoredMeetings()]);

      setBusy("syncing");
      setNotionStatus("Notion에 기록하는 중…");
      const notionResponse = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(saved),
      });
      const notionResult = (await notionResponse.json()) as { error?: string; meetingUrl?: string; actionCount?: number };
      if (!notionResponse.ok) throw new Error(notionResult.error || "Notion 기록에 실패했습니다.");
      const updated = { ...saved, notionState: "complete" as const, notionUrl: notionResult.meetingUrl };
      persist([updated, ...getStoredMeetings().filter((meeting) => meeting.id !== updated.id)]);
      setNotionUrl(notionResult.meetingUrl || "");
      setNotionStatus(`Notion 일정과 할 일 ${notionResult.actionCount ?? 0}건에 기록했습니다.`);
    } catch (reason) {
      if (saved) {
        const updated = { ...saved, notionState: "failed" as const };
        persist([updated, ...getStoredMeetings().filter((meeting) => meeting.id !== saved?.id)]);
      }
      setError(reason instanceof Error ? reason.message : "자동 회의록 처리에 실패했습니다.");
      setNotionStatus("");
    } finally {
      setBusy(null);
    }
  }

  async function startRecording() {
    resetResult();
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError("이 브라우저에서는 녹음을 지원하지 않습니다. 음성 파일을 올려 주세요.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunks.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.current.push(event.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || "audio/webm";
        const name = meetingTitle.trim() || "meeting";
        const safeName = name.replace(/[\\/:*?\"<>|]/g, "-");
        const recorded = new File([new Blob(chunks.current, { type })], `${safeName}.${fileExtension(type)}`, { type });
        void processRecordedFile(recorded);
        stream.getTracks().forEach((track) => track.stop());
      };
      recorder.start();
      mediaRecorder.current = recorder;
      setElapsed(0);
      setRecording(true);
      setPaused(false);
      startTimer();
    } catch {
      setError("마이크 권한을 허용한 뒤 다시 시도해 주세요.");
    }
  }

  function stopRecording() {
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
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
      setPaused(true);
      return;
    }
    if (recorder.state === "paused") {
      recorder.resume();
      startTimer();
      setPaused(false);
    }
  }

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setError("");
    resetResult();
    if (selected && selected.size > MAX_UPLOAD_BYTES) {
      setFile(null);
      setError("음성 파일은 25MB 이하만 올릴 수 있습니다.");
      return;
    }
    setFile(selected);
  }

  async function transcribe() {
    if (!file) {
      setError("녹음하거나 음성 파일을 선택해 주세요.");
      return;
    }
    setBusy("transcribing");
    setError("");
    try {
      const data = new FormData();
      data.append("audio", file);
      const response = await fetch("/api/transcribe", { method: "POST", body: data });
      const result = (await response.json()) as { text?: string; error?: string };
      if (!response.ok || !result.text) throw new Error(result.error || "전사에 실패했습니다.");
      setTranscript(result.text);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "전사에 실패했습니다.");
    } finally {
      setBusy(null);
    }
  }

  async function summarize() {
    if (!transcript.trim()) return;
    setBusy("summarizing");
    setError("");
    try {
      const response = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript, title: meetingTitle }),
      });
      const result = (await response.json()) as Minutes & { error?: string };
      if (!response.ok) throw new Error(result.error || "회의록 생성에 실패했습니다.");
      setMinutes(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "회의록 생성에 실패했습니다.");
    } finally {
      setBusy(null);
    }
  }

  async function saveMeeting() {
    if (!minutes) return;
    const saved: SavedMeeting = {
      ...minutes,
      title: meetingTitle.trim() || minutes.title || "제목 없는 회의",
      transcript,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      meetingDate,
      audioSize: file?.size,
      notionState: "syncing",
    };
    persist([saved, ...meetings]);
    setBusy("syncing");
    setNotionStatus("Notion에 기록하는 중…");
    setNotionUrl("");
    try {
      const response = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(saved),
      });
      const result = (await response.json()) as { error?: string; meetingUrl?: string; actionCount?: number };
      if (!response.ok) throw new Error(result.error || "Notion 기록에 실패했습니다.");
      const updated = { ...saved, notionState: "complete" as const, notionUrl: result.meetingUrl };
      persist([updated, ...meetings.filter((meeting) => meeting.id !== saved.id)]);
      setNotionUrl(result.meetingUrl || "");
      setNotionStatus(`Notion 일정과 할 일 ${result.actionCount ?? 0}건에 기록했습니다.`);
    } catch (reason) {
      const updated = { ...saved, notionState: "failed" as const };
      persist([updated, ...meetings.filter((meeting) => meeting.id !== saved.id)]);
      setNotionStatus(reason instanceof Error ? `Notion 기록 실패: ${reason.message}` : "Notion 기록에 실패했습니다.");
    } finally {
      setBusy(null);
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
        <p className="eyebrow">BOM9 / RECORDS</p>
        <h1>기록하라 구심점</h1>
      </header>

      <div className="studio-layout">
      <div className="studio-main">
      <section className="recorder" aria-label="회의 녹음과 전사">
        <div className="recorder-heading"><div><p className="eyebrow">VOICE RECORDER</p><h2>회의를 녹음하세요</h2></div><span className={recording ? "device-state live" : "device-state"}>{recording ? "REC" : "MIC READY"}</span></div>
        <label className="field">
          <span>회의 제목</span>
          <input value={meetingTitle} onChange={(event) => setMeetingTitle(event.target.value)} placeholder="예: 12월 제품 주간 회의" />
        </label>
        <label className="field date-field">
          <span>회의 날짜</span>
          <input type="date" value={meetingDate} onChange={(event) => setMeetingDate(event.target.value)} />
        </label>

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
          <div className="upload-row"><span>또는</span><input ref={input} className="visually-hidden" type="file" accept="audio/*,.mp3,.m4a,.wav,.webm,.ogg" onChange={selectFile} /><button className="secondary" type="button" onClick={() => input.current?.click()}>음성 파일 업로드</button></div>
        </div>
        {file && <div className="file-name">선택한 파일: {file.name} · {(file.size / 1024 / 1024).toFixed(1)}MB <button className="text-button" type="button" onClick={downloadAudio}>녹음 파일 내려받기</button></div>}
        <p className="privacy">음성은 전사를 위해서만 처리되며 이 브라우저에 저장되지 않습니다.</p>
        {error && <p className="error" role="alert">{error}</p>}
        {busy && !minutes && <p className="notion-status" role="status">{busy === "transcribing" ? "원문을 만드는 중…" : busy === "summarizing" ? "회의록을 정리하는 중…" : "Notion에 기록하는 중…"}</p>}
        <button className="primary" onClick={transcribe} type="button" disabled={!file || busy !== null}>
          {busy === "transcribing" ? "전사하는 중…" : "원문 만들기"}
        </button>
      </section>

      {transcript && <section className="workspace">
        <div className="transcript-panel">
          <div className="section-heading"><p className="eyebrow">01</p><h2>회의 원문</h2></div>
          <textarea value={transcript} onChange={(event) => setTranscript(event.target.value)} aria-label="회의 원문" />
          <button className="primary" onClick={summarize} type="button" disabled={busy !== null}>
            {busy === "summarizing" ? "회의록 정리 중…" : "회의록 정리하기"}
          </button>
        </div>
        {minutes && <div className="minutes-panel">
          <div className="section-heading"><p className="eyebrow">02</p><h2>{minutes.title}</h2></div>
          <p className="summary">{minutes.summary}</p>
          <h3>결정 사항</h3>
          <ul>{minutes.decisions.length ? minutes.decisions.map((item, index) => <li key={index}>{item}</li>) : <li>기록된 결정 사항이 없습니다.</li>}</ul>
          <h3>할 일</h3>
          <ul>{minutes.actionItems.length ? minutes.actionItems.map((item, index) => <li key={index}><strong>{item.task}</strong>{item.owner && <span> · {item.owner}</span>}{item.dueDate && <span> · {item.dueDate}</span>}</li>) : <li>기록된 할 일이 없습니다.</li>}</ul>
          <button className="primary" type="button" onClick={saveMeeting} disabled={busy !== null}>{busy === "syncing" ? "Notion에 기록 중…" : "저장하고 Notion에 기록"}</button>
          {notionStatus && <p className={notionStatus.startsWith("Notion 기록 실패") ? "error" : "notion-status"} role="status">{notionStatus} {notionUrl && <a href={notionUrl} target="_blank" rel="noreferrer">Notion에서 열기 ↗</a>}</p>}
        </div>}
      </section>}
      </div>

      <aside className="history-sidebar" aria-label="회의 기록 이력">
        <div className="history-heading"><div><p className="eyebrow">HISTORY</p><h2>회의 기록</h2></div><span>{meetings.length}</span></div>
        <p className="history-description">저장한 회의록과 Notion 등록 상태를 확인하세요.</p>
        <div className="history-list">
          {meetings.length === 0 ? <div className="history-empty"><span>⌁</span><p>아직 저장한 회의가 없습니다.</p></div> : meetings.map((meeting) => <article className="history-item" key={meeting.id}>
            <div className="history-item-top"><div><h3>{meeting.title}</h3><p>{formatMeetingDateTime(meeting.createdAt)}</p></div><span className={`notion-badge ${meeting.notionState || "none"}`}>{meeting.notionState === "complete" ? "업로드 완료" : meeting.notionState === "failed" ? "업로드 실패" : meeting.notionState === "syncing" ? "업로드 중" : "미연동"}</span></div>
            <div className="history-meta"><span>{formatFileSize(meeting.audioSize)}</span><span>회의록 {meeting.notionState === "complete" ? "등록됨" : "준비 중"}</span></div>
            <div className="history-actions">{meeting.notionUrl ? <a className="text-button" href={meeting.notionUrl} target="_blank" rel="noreferrer">회의록 보기 ↗</a> : <span>회의록 링크 없음</span>}<button className="text-button" type="button" onClick={() => downloadMarkdown(meeting)}>기록 다운로드</button></div>
          </article>)}
        </div>
      </aside>
      </div>
    </main>
  );
}
