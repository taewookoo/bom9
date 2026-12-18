"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Account } from "../lib/account";
import { configureStore } from "../lib/store";

type Me = {
  user: { id: string; email: string; name: string; picture: string; approved: boolean; owner: boolean } | null;
  analyzeLeft?: number | null;
  analyzeLimit?: number;
  requestStatus?: string;
  requestNote?: string;
  pendingRequests?: number;
  error?: string;
};

type State =
  | { kind: "loading" }
  | { kind: "demo" }
  | { kind: "error"; message: string }
  | { kind: "signedOut"; message: string }
  | { kind: "pending"; email: string; request: string; note: string }
  | { kind: "ready"; account: Account };

function Mark() {
  return (
    <svg width="44" height="44" viewBox="8 2 46 59" aria-hidden="true">
      <path d="M38 11.88 A14 14 0 1 1 24 11.88" fill="none" stroke="var(--ink)" strokeWidth="7" strokeLinecap="round" />
      <path d="M45 24 V36 A18 18 0 0 1 27 54" fill="none" stroke="var(--ink)" strokeWidth="7" strokeLinecap="round" />
      <circle cx="31" cy="24" r="5.5" fill="var(--accent)" />
      <circle cx="31" cy="9.5" r="4" fill="var(--mark)" />
    </svg>
  );
}

async function signOut() {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  window.location.href = "/";
}

export function AuthGate({ render }: { render: (account: Account | null) => ReactNode }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");

  async function check() {
    const params = new URLSearchParams(window.location.search);
    if (params.has("demo")) {
      setState({ kind: "demo" });
      return;
    }
    const loginError = params.get("login_error") || "";
    if (loginError) window.history.replaceState(null, "", "/");
    try {
      const response = await fetch("/api/me", { cache: "no-store" });
      const me = await response.json() as Me;
      if (!response.ok && !me.user) {
        setState({ kind: "error", message: me.error || "로그인 정보를 확인하지 못했어요." });
        return;
      }
      if (!me.user) {
        // Visitors land on the sample app; the sign-in card only returns to explain a failed login.
        setState(loginError ? { kind: "signedOut", message: loginError } : { kind: "demo" });
        return;
      }
      if (!me.user.approved) {
        setState({ kind: "pending", email: me.user.email, request: me.requestStatus || "", note: me.requestNote || "" });
        return;
      }
      configureStore(me.user.id);
      setState({ kind: "ready", account: { ...me.user, analyzeLeft: me.analyzeLeft ?? null, analyzeLimit: me.analyzeLimit || 7, pendingRequests: me.pendingRequests || 0 } });
    } catch {
      setState({ kind: "error", message: "서버에 연결하지 못했어요. 잠시 뒤 새로고침해 주세요." });
    }
  }

  useEffect(() => {
    // The session lives in an httpOnly cookie, so only the server can say who this is.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void check();
  }, []);

  async function submitCode() {
    if (!code.trim() || busy) return;
    setBusy(true);
    setCodeError("");
    try {
      const response = await fetch("/api/invite", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        setCodeError(result.error || "가입하지 못했어요.");
        return;
      }
      await check();
    } finally {
      setBusy(false);
    }
  }

  async function sendRequest(cancel = false) {
    if (busy) return;
    setBusy(true);
    setCodeError("");
    try {
      const response = await fetch("/api/request", cancel ? { method: "DELETE" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }) });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        setCodeError(result.error || "신청하지 못했어요.");
        return;
      }
      setAsking(false);
      await check();
    } finally {
      setBusy(false);
    }
  }

  // While a request waits, look again now and then so approval opens the app without a reload.
  const waiting = state.kind === "pending" && state.request === "requested";
  useEffect(() => {
    if (!waiting) return;
    const again = () => { if (document.visibilityState === "visible") void check(); };
    const timer = window.setInterval(again, 30000);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [waiting]);

  if (state.kind === "demo") return <>
    <div className="demo-banner" role="region" aria-label="샘플 안내">
      <p><b>샘플로 둘러보는 중이에요.</b> <span>초대받았다면 로그인하고 바로 회의를 기록해 보세요.</span></p>
      <a className="demo-banner-cta" href="/api/auth/google">Google로 시작하기</a>
    </div>
    {render(null)}
  </>;
  if (state.kind === "ready") return <>{render(state.account)}</>;
  if (state.kind === "loading") return <div className="gate" aria-busy="true"><div className="gate-card is-loading"><Mark /></div></div>;

  return (
    <div className="gate">
      <div className="gate-card">
        <Mark />
        <h1>Pivot <span>구심점</span></h1>
        <p className="gate-lead">회의는 말로, 기록은 Pivot이 정리해요.</p>
        {state.kind === "error" && <p className="gate-error" role="alert">{state.message}</p>}
        {state.kind === "signedOut" && <>
          {state.message && <p className="gate-error" role="alert">{state.message}</p>}
          <a className="gate-google" href="/api/auth/google">
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>
            Google로 계속하기
          </a>
          <p className="gate-note">초대받은 분만 쓸 수 있어요.<br />로그인한 뒤 받은 초대 코드를 입력해 주세요.</p>
          <button type="button" className="gate-link" onClick={() => { window.location.href = "/"; }}>로그인 없이 샘플 둘러보기</button>
        </>}
        {state.kind === "pending" && state.request === "requested" && <div className="gate-form">
          <div className="gate-status is-waiting">
            <b>사용 신청을 보냈어요</b>
            <span>관리자가 승인하면 이 화면이 바로 열려요.</span>
            {state.note && <q>{state.note}</q>}
          </div>
          <button type="button" className="gate-primary" disabled={busy} onClick={() => void check()}>승인됐는지 확인</button>
          <form className="gate-inline" onSubmit={(event) => { event.preventDefault(); void submitCode(); }}>
            <label htmlFor="invite-code" className="sr-only">초대 코드</label>
            <input id="invite-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="초대 코드가 있다면 입력" autoComplete="off" autoCapitalize="characters" maxLength={20} />
            <button type="submit" disabled={!code.trim() || busy}>가입</button>
          </form>
          {codeError && <p className="gate-error" role="alert">{codeError}</p>}
          <div className="gate-links">
            <button type="button" className="gate-link" disabled={busy} onClick={() => void sendRequest(true)}>신청 취소</button>
            <button type="button" className="gate-link" onClick={() => void signOut()}>다른 계정으로 로그인</button>
          </div>
        </div>}
        {state.kind === "pending" && state.request !== "requested" && <div className="gate-form">
          <p className="gate-note"><b className="gate-email">{state.email}</b>로 로그인했어요.<br />받은 초대 코드를 입력하면 바로 쓸 수 있어요.</p>
          {state.request === "rejected" && <div className="gate-status is-rejected"><b>사용 신청이 거절됐어요</b><span>관리자에게 문의하거나, 내용을 보완해 다시 신청할 수 있어요.</span></div>}
          <form className="gate-form" onSubmit={(event) => { event.preventDefault(); void submitCode(); }}>
            <label htmlFor="invite-code" className="sr-only">초대 코드</label>
            <input id="invite-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="예: ABCD-2345" autoComplete="off" autoCapitalize="characters" maxLength={20} />
            <button type="submit" className="gate-primary" disabled={!code.trim() || busy}>{busy && !asking ? "확인하는 중" : "가입하기"}</button>
          </form>
          {codeError && <p className="gate-error" role="alert">{codeError}</p>}
          <div className="gate-divider"><span>코드가 없나요?</span></div>
          {!asking && <button type="button" className="gate-secondary" onClick={() => setAsking(true)}>{state.request === "rejected" ? "다시 사용 신청하기" : "사용 신청하기"}</button>}
          {asking && <form className="gate-form" onSubmit={(event) => { event.preventDefault(); void sendRequest(); }}>
            <label htmlFor="request-note" className="sr-only">신청 내용</label>
            <textarea id="request-note" value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={200} placeholder="이름, 소속, 쓰려는 목적을 적어 주세요. (선택)" />
            <button type="submit" className="gate-secondary is-strong" disabled={busy}>{busy ? "보내는 중" : "관리자에게 신청 보내기"}</button>
          </form>}
          <button type="button" className="gate-link" onClick={() => void signOut()}>다른 계정으로 로그인</button>
        </div>}
      </div>
    </div>
  );
}

export { signOut };
