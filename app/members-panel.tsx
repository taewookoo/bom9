"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

type Member = {
  id: string; email: string; name: string; picture: string; owner: boolean; approved: boolean;
  joinedAt: string; lastSeenAt: string | null; meetings: number; todos: number;
  analyzeToday: number; analyzeTotal: number; askToday: number; askTotal: number; visitDays: number;
  requestStatus: string; requestNote: string; requestedAt: string | null;
};
type Invite = { code: string; label: string; createdAt: string; usedBy: string | null; usedEmail: string | null; usedAt: string | null };
type Overview = { issued?: string; today: string; limits: { analyze: number; ask: number }; invites: Invite[]; members: Member[] };

function shortDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

function fullDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : `${date.getFullYear()}. ${date.getMonth() + 1}. ${date.getDate()}.`;
}

function ago(iso: string | null, now: number) {
  if (!iso) return "기록 없음";
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "방금 전";
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}시간 전`;
  if (minutes < 60 * 24 * 30) return `${Math.floor(minutes / 1440)}일 전`;
  return shortDate(iso);
}

function isToday(iso: string | null, now: number) {
  if (!iso) return false;
  const day = (time: number) => new Date(time + 9 * 3600 * 1000).toISOString().slice(0, 10);
  return day(new Date(iso).getTime()) === day(now);
}

function inviteText(code: string, label: string) {
  const site = typeof window === "undefined" ? "" : window.location.origin;
  return `${label ? `${label}님, ` : ""}Pivot 회의록 서비스에 초대해요.\n1. ${site} 에 들어가 Google로 로그인해 주세요.\n2. 초대 코드 ${code} 를 입력하면 바로 쓸 수 있어요.\n(코드는 한 번만 쓸 수 있어요.)`;
}

export function MembersPanel({ open, onClose, onPendingChange }: { open: boolean; onClose: () => void; onPendingChange?: (count: number) => void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [label, setLabel] = useState("");
  const [issued, setIssued] = useState<{ code: string; label: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const reportPending = useRef(onPendingChange);
  useEffect(() => { reportPending.current = onPendingChange; }, [onPendingChange]);

  async function call(body?: Record<string, string>) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin", body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
      const result = await response.json().catch(() => ({})) as Overview & { error?: string };
      if (!response.ok) throw new Error(result.error || "불러오지 못했어요.");
      setData(result);
      setNow(Date.now());
      reportPending.current?.(result.members.filter((member) => !member.approved && member.requestStatus === "requested").length);
      return result;
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "불러오지 못했어요.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const timer = window.setTimeout(() => void call(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  async function issue(event: FormEvent) {
    event.preventDefault();
    const name = label.trim();
    const result = await call({ action: "issue", label: name });
    if (result?.issued) {
      setIssued({ code: result.issued, label: name });
      setLabel("");
    }
  }

  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(done);
    } catch {
      setMessage("복사하지 못했어요. 코드를 직접 선택해 복사해 주세요.");
    }
  }

  const waiting = (data?.invites || []).filter((invite) => !invite.usedBy);
  const used = (data?.invites || []).filter((invite) => invite.usedBy);
  const requests = (data?.members || []).filter((member) => !member.approved && member.requestStatus === "requested");
  const members = (data?.members || []).filter((member) => !requests.includes(member));

  return (
    <aside className={`ask-panel members-panel${open ? " is-open" : ""}`} aria-label="멤버 관리" aria-hidden={!open} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <div className="ask-head">
        <div>
          <h2>멤버 관리</h2>
          <p>초대할 사람마다 코드를 하나씩 발급해요</p>
        </div>
        <div className="ask-head-actions">
          <button type="button" className="icon-button" onClick={onClose} aria-label="닫기">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      </div>

      <div className="members-body">
        {requests.length > 0 && <section className="members-section">
          <h3 className="members-heading">사용 신청 <span className="count-badge">{requests.length}</span></h3>
          <ul className="members-list">
            {requests.map((member) => <li key={member.id} className="member-card is-request">
              <div className="member-top">
                <span className="member-avatar">
                  {member.picture
                    // eslint-disable-next-line @next/next/no-img-element -- a small Google profile photo needs no optimizing
                    ? <img src={member.picture} alt="" referrerPolicy="no-referrer" />
                    : (member.name || member.email).trim().slice(0, 1).toUpperCase()}
                </span>
                <div className="member-who">
                  <b>{member.name || member.email}</b>
                  <span>{member.email}</span>
                </div>
              </div>
              {member.requestNote && <q className="request-note">{member.requestNote}</q>}
              <div className="request-actions">
                <span>{member.requestedAt ? `${ago(member.requestedAt, now)} 신청` : ""}</span>
                <button type="button" className="text-button is-danger" disabled={busy} onClick={() => { if (window.confirm(`${member.name || member.email}님의 사용 신청을 거절할까요?`)) void call({ action: "reject", userId: member.id }); }}>거절</button>
                <button type="button" className="request-approve" disabled={busy} onClick={() => void call({ action: "approve", userId: member.id })}>승인</button>
              </div>
            </li>)}
          </ul>
        </section>}

        <section className="members-section">
          <h3>초대 코드 발급</h3>
          <form className="members-issue" onSubmit={(event) => void issue(event)}>
            <label htmlFor="invite-label" className="sr-only">받을 사람 이름</label>
            <input id="invite-label" ref={inputRef} value={label} onChange={(event) => setLabel(event.target.value)} placeholder="받을 사람 이름 (예: 김민지)" maxLength={40} autoComplete="off" />
            <button type="submit" disabled={busy}>발급</button>
          </form>
          {issued && <div className="members-issued" role="status">
            <span className="account-label">{issued.label ? `${issued.label}님 코드` : "새 코드"}</span>
            <b className="account-code">{issued.code}</b>
            <div className="account-actions">
              <button type="button" className="text-button is-accent" onClick={() => void copy(inviteText(issued.code, issued.label), "초대 안내문을 복사했어요. 메신저에 붙여넣어 보내 주세요.")}>안내문 복사</button>
              <button type="button" className="text-button" onClick={() => void copy(issued.code, "코드를 복사했어요.")}>코드만 복사</button>
            </div>
          </div>}
          {message && <p className="account-message" role="status">{message}</p>}
        </section>

        <section className="members-section">
          <h3>사용 전 코드 {waiting.length}개</h3>
          <ul className="account-members">
            {waiting.map((invite) => <li key={invite.code}>
              <div><b className="members-code">{invite.code}</b><span>{invite.label || "이름 없음"} · {shortDate(invite.createdAt)} 발급</span></div>
              <div className="account-actions">
                <button type="button" className="text-button" onClick={() => void copy(inviteText(invite.code, invite.label), "초대 안내문을 복사했어요.")}>복사</button>
                <button type="button" className="text-button is-danger" disabled={busy} onClick={() => { if (window.confirm(`${invite.code} 코드를 취소할까요? 취소하면 이 코드로 가입할 수 없어요.`)) void call({ action: "cancel", code: invite.code }); }}>취소</button>
              </div>
            </li>)}
            {data && !waiting.length && <li className="account-empty">사용 전인 코드가 없어요.</li>}
          </ul>
        </section>

        <section className="members-section">
          <h3>멤버 {members.length}명{members.length ? ` · 오늘 접속 ${members.filter((member) => isToday(member.lastSeenAt, now)).length}명` : ""}</h3>
          <ul className="members-list">
            {members.map((member) => {
              const via = used.find((invite) => invite.usedBy === member.id);
              const limits = data?.limits || { analyze: 7, ask: 20 };
              const initial = (member.name || member.email).trim().slice(0, 1).toUpperCase();
              return <li key={member.id} className="member-card">
                <div className="member-top">
                  <span className="member-avatar">
                    {member.picture
                      // eslint-disable-next-line @next/next/no-img-element -- a small Google profile photo needs no optimizing
                      ? <img src={member.picture} alt="" referrerPolicy="no-referrer" />
                      : initial}
                  </span>
                  <div className="member-who">
                    <b>{member.name || member.email}{member.owner ? <em className="member-badge is-owner">관리자</em> : !member.approved ? <em className="member-badge is-pending">{member.requestStatus === "rejected" ? "신청 거절됨" : "코드 입력 전"}</em> : null}</b>
                    <span>{member.email}</span>
                  </div>
                  {!member.owner && <button type="button" className={`text-button${member.approved ? " is-danger" : " is-accent"}`} disabled={busy} onClick={() => {
                    if (member.approved && !window.confirm(`${member.name || member.email}님의 이용을 중지할까요? 다시 쓰려면 새 코드가 필요해요.`)) return;
                    void call({ action: member.approved ? "revoke" : "approve", userId: member.id });
                  }}>{member.approved ? "이용 중지" : "코드 없이 가입"}</button>}
                </div>
                <dl className="member-stats">
                  <div><dt>회의록</dt><dd>{member.meetings}<small>개</small></dd></div>
                  <div><dt>할 일</dt><dd>{member.todos}<small>개</small></dd></div>
                  <div><dt>회의록 정리</dt><dd>{member.analyzeTotal}<small>회</small></dd><span>오늘 {member.analyzeToday}{member.owner ? "" : `/${limits.analyze}`}</span></div>
                  <div><dt>AI 비서 질문</dt><dd>{member.askTotal}<small>회</small></dd><span>오늘 {member.askToday}{member.owner ? "" : `/${limits.ask}`}</span></div>
                </dl>
                <p className="member-meta">
                  <span>가입 {fullDate(member.joinedAt)}</span>
                  <span className={isToday(member.lastSeenAt, now) ? "is-live" : ""}>최근 접속 {ago(member.lastSeenAt, now)}</span>
                  <span>접속한 날 {member.visitDays}일</span>
                  {via && <span>코드 {via.code}{via.label ? ` (${via.label})` : ""}</span>}
                </p>
              </li>;
            })}
            {data && !members.length && <li className="account-empty">아직 가입한 사람이 없어요. 위에서 코드를 발급해 보내 주세요.</li>}
          </ul>
        </section>
      </div>
    </aside>
  );
}
