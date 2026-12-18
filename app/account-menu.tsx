"use client";

import { useEffect, useState } from "react";
import type { Account } from "../lib/account";
import { signOut } from "./auth-gate";
import { MembersPanel } from "./members-panel";

export function AccountMenu({ account, analyzeLeft }: { account: Account; analyzeLeft: number | null }) {
  const [open, setOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [pending, setPending] = useState(account.pendingRequests || 0);

  // New access requests show as a count on the avatar; look again every minute and on returning to the tab.
  useEffect(() => {
    if (!account.owner) return;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      const response = await fetch("/api/admin?summary", { cache: "no-store" }).catch(() => null);
      const result = await response?.json().catch(() => null) as { pendingRequests?: number } | null;
      if (typeof result?.pendingRequests === "number") setPending(result.pendingRequests);
    };
    const timer = window.setInterval(() => void refresh(), 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [account.owner]);

  const badge = pending > 99 ? "99+" : String(pending);

  const initial = (account.name || account.email).trim().slice(0, 1).toUpperCase();
  return (
    <div className="account">
      <button type="button" className={`account-button${open ? " is-on" : ""}`} onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label="내 계정">
        {account.picture ? (
          // eslint-disable-next-line @next/next/no-img-element -- a 44px Google profile photo needs no optimizing
          <img src={account.picture} alt="" referrerPolicy="no-referrer" />
        ) : <span>{initial}</span>}
      </button>
      {account.owner && pending > 0 && <span className="count-badge account-badge" aria-label={`사용 신청 ${pending}건`}>{badge}</span>}
      {open && <>
        <button type="button" className="menu-backdrop" aria-label="닫기" onClick={() => setOpen(false)} />
        <div className="account-menu" role="dialog" aria-label="내 계정">
          <div className="account-who">
            <b>{account.name || account.email}</b>
            <span>{account.email}{account.owner ? " · 관리자" : ""}</span>
          </div>
          {!account.owner && <p className="account-usage">오늘 남은 회의록 정리 <b>{analyzeLeft ?? account.analyzeLimit}</b> / {account.analyzeLimit}회</p>}
          {account.owner && <button type="button" className="account-manage" onClick={() => { setOpen(false); setMembersOpen(true); }}>
            <span>멤버 관리 · 초대 코드 발급</span>
            {pending > 0 && <span className="count-badge">{badge}</span>}
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>}
          <button type="button" className="account-signout" onClick={() => void signOut()}>로그아웃</button>
        </div>
      </>}
      {account.owner && <MembersPanel open={membersOpen} onClose={() => setMembersOpen(false)} onPendingChange={setPending} />}
    </div>
  );
}
