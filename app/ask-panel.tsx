"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { askContext, demoAnswer, type AskMeeting } from "../lib/ask";

type Message = { id: string; role: "user" | "assistant"; text: string; meetingIds?: string[]; failed?: boolean };

type Props = {
  open: boolean;
  meetings: AskMeeting[];
  currentMeetingId?: string;
  today: string;
  onClose: () => void;
  onOpenMeeting: (id: string) => void;
  demo?: boolean;
};

type SuggestionIcon = "summary" | "todo" | "calendar" | "decide";

const ICON_PATHS: Record<SuggestionIcon, string> = {
  summary: "M5 6h14M5 11h14M5 16h9",
  todo: "M4 7l2 2 4-4M4 16l2 2 4-4M13 8h7M13 17h7",
  calendar: "M5 6h14v13H5zM5 10h14M9 3v5M15 3v5",
  decide: "M5 12l4 4 10-10",
};

// The assistant speaks as Pivot, so its avatar is the Pivot mark on a thin AI-colored ring.
function AssistantMark() {
  return (
    <span className="assistant-mark" aria-hidden="true">
      <svg viewBox="8 2 46 59">
        <path d="M38 11.88 A14 14 0 1 1 24 11.88" fill="none" stroke="var(--ink)" strokeWidth="7" strokeLinecap="round" />
        <path d="M45 24 V36 A18 18 0 0 1 27 54" fill="none" stroke="var(--ink)" strokeWidth="7" strokeLinecap="round" />
        <circle cx="31" cy="24" r="5.5" fill="var(--accent)" />
        <circle cx="31" cy="9.5" r="4" fill="var(--mark)" />
      </svg>
    </span>
  );
}

function shortDate(date: string) {
  const match = date.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return match ? `${Number(match[1])}월 ${Number(match[2])}일` : date;
}

export function AskPanel({ open, meetings, currentMeetingId, today, onClose, onOpenMeeting, demo = false }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages, pending]);

  const current = meetings.find((meeting) => meeting.id === currentMeetingId);
  const suggestions: { text: string; icon: SuggestionIcon }[] = current
    ? [{ text: "이 회의에서 결정된 건 뭐야?", icon: "decide" }, { text: "이 회의의 할 일과 담당자 알려줘", icon: "todo" }, { text: "이 회의를 세 줄로 요약해줘", icon: "summary" }]
    : [{ text: "최근 회의들 요점 정리해줘", icon: "summary" }, { text: "아직 남은 할 일과 담당자 알려줘", icon: "todo" }, { text: "이번 달 정해진 일정 알려줘", icon: "calendar" }];

  async function ask(text: string) {
    const question = text.trim();
    if (!question || pending) return;
    if (!meetings.length) {
      setMessages((items) => [...items, { id: crypto.randomUUID(), role: "user", text: question }, { id: crypto.randomUUID(), role: "assistant", text: "아직 저장된 회의록이 없어요. 회의를 녹음하면 그 내용으로 답해 드릴게요." }]);
      setDraft("");
      return;
    }
    const history = messages.filter((message) => !message.failed).map(({ role, text: content }) => ({ role, text: content }));
    setMessages((items) => [...items, { id: crypto.randomUUID(), role: "user", text: question }]);
    setDraft("");
    setPending(true);
    if (demo) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      const local = demoAnswer(meetings, question, today, currentMeetingId);
      setMessages((items) => [...items, { id: crypto.randomUUID(), role: "assistant", text: local.answer, meetingIds: local.meetingIds }]);
      setPending(false);
      return;
    }
    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history, today, ...askContext(meetings, question, currentMeetingId) }),
      });
      const result = await response.json().catch(() => ({})) as { answer?: string; meetingIds?: string[]; error?: string };
      if (!response.ok || !result.answer) throw new Error(result.error || "답을 만들지 못했어요.");
      const known = (result.meetingIds || []).filter((id) => meetings.some((meeting) => meeting.id === id));
      setMessages((items) => [...items, { id: crypto.randomUUID(), role: "assistant", text: result.answer!, meetingIds: known }]);
    } catch (reason) {
      setMessages((items) => [...items, { id: crypto.randomUUID(), role: "assistant", text: reason instanceof Error ? reason.message : "답을 만들지 못했어요.", failed: true }]);
    } finally {
      setPending(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter while composing Hangul only confirms the syllable.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void ask(draft);
    }
  }

  return (
    <aside className={`ask-panel${open ? " is-open" : ""}`} aria-label="AI 비서" aria-hidden={!open} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <div className="ask-head">
        <AssistantMark />
        <div className="ask-title">
          <h2>AI 비서</h2>
          <p>{current ? `지금 보는 회의: ${current.title}` : `저장된 회의록 ${meetings.length}개에서 찾아 답해요`}</p>
        </div>
        <div className="ask-head-actions">
          {messages.length > 0 && <button type="button" className="text-button" onClick={() => setMessages([])} disabled={pending}>새 대화</button>}
          <button type="button" className="icon-button" onClick={onClose} aria-label="닫기">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      </div>

      <div className="ask-thread" aria-live="polite">
        {messages.length === 0 && <div className="ask-empty">
          <h3>무엇이든 물어보세요</h3>
          <p>{meetings.length ? <>회의에서 나온 결정, 할 일, 일정,<br />누가 무슨 말을 했는지 찾아서 답해 드려요.</> : <>아직 저장된 회의록이 없어요.<br />회의를 녹음하면 그 내용으로 답해 드려요.</>}</p>
          <div className="ask-suggestions">
            {suggestions.map(({ text, icon }) => <button type="button" key={text} onClick={() => void ask(text)}>
              <span className="ask-suggestion-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={ICON_PATHS[icon]} /></svg></span>
              <span>{text}</span>
            </button>)}
          </div>
        </div>}
        {messages.map((message) => <div key={message.id} className={`ask-message is-${message.role}${message.failed ? " is-failed" : ""}`}>
          {message.role === "assistant" && <AssistantMark />}
          <div className="ask-bubble">
          <p>{message.text}</p>
          {(message.meetingIds?.length || 0) > 0 && <div className="ask-sources">
            {message.meetingIds!.map((id) => {
              const meeting = meetings.find((item) => item.id === id);
              return meeting ? <button type="button" key={id} onClick={() => onOpenMeeting(id)}>{meeting.title} · {shortDate(meeting.meetingDate)}</button> : null;
            })}
          </div>}
          </div>
        </div>)}
        {pending && <div className="ask-message is-assistant is-pending"><AssistantMark /><span className="ask-dots" aria-label="답을 찾는 중"><i /><i /><i /></span></div>}
        <div ref={endRef} />
      </div>

      <form className="ask-form" onSubmit={(event) => { event.preventDefault(); void ask(draft); }}>
        <label className="sr-only" htmlFor="ask-input">질문</label>
        <textarea id="ask-input" ref={inputRef} rows={2} value={draft} maxLength={500} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} placeholder="예: 울산 프로젝트 담당자가 누구였지?" />
        <button type="submit" className="ask-send" disabled={!draft.trim() || pending} aria-label="보내기">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
        </button>
      </form>
    </aside>
  );
}
