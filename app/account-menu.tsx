"use client";

import { useState } from "react";
import type { Account } from "../lib/account";
import { signOut } from "./auth-gate";
import { MembersPanel } from "./members-panel";

export function AccountMenu({ account, analyzeLeft }: { account: Account; analyzeLeft: number | null }) {
  const [open, setOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);

  const initial = (account.name || account.email).trim().slice(0, 1).toUpperCase();
  return (
    <div className="account">
      <button type="button" className={`account-button${open ? " is-on" : ""}`} onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label="내 계정">
        {account.picture ? (
          // eslint-disable-next-line @next/next/no-img-element -- a 44px Google profile photo needs no optimizing
          <img src={account.picture} alt="" referrerPolicy="no-referrer" />
        ) : <span>{initial}</span>}
      </button>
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
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>}
          <button type="button" className="account-signout" onClick={() => void signOut()}>로그아웃</button>
        </div>
      </>}
      {account.owner && <MembersPanel open={membersOpen} onClose={() => setMembersOpen(false)} />}
    </div>
  );
}
