"use client";

import { useState } from "react";
import type { Account } from "../lib/account";
import { signOut } from "./auth-gate";

type Member = { id: string; email: string; name: string; approved: boolean; usedToday: number };
type Admin = { code: string; members: Member[] };

export function AccountMenu({ account, analyzeLeft }: { account: Account; analyzeLeft: number | null }) {
  const [open, setOpen] = useState(false);
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function adminCall(body?: Record<string, string>) {
    setBusy(true);
    try {
      const response = await fetch("/api/admin", body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
      const result = await response.json().catch(() => ({})) as Admin & { error?: string };
      if (!response.ok) throw new Error(result.error || "불러오지 못했어요.");
      setAdmin(result);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "불러오지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    setMessage("");
    if (next && account.owner) void adminCall();
  }

  async function copyCode() {
    if (!admin) return;
    try {
      await navigator.clipboard.writeText(admin.code);
      setMessage("초대 코드를 복사했어요.");
    } catch {
      setMessage(admin.code);
    }
  }

  const initial = (account.name || account.email).trim().slice(0, 1).toUpperCase();
  return (
    <div className="account">
      <button type="button" className={`account-button${open ? " is-on" : ""}`} onClick={toggle} aria-expanded={open} aria-label="내 계정">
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
          {account.owner && <div className="account-admin">
            <div className="account-row">
              <div><span className="account-label">초대 코드</span><b className="account-code">{admin?.code || "불러오는 중"}</b></div>
              <div className="account-actions">
                <button type="button" className="text-button" onClick={() => void copyCode()} disabled={!admin}>복사</button>
                <button type="button" className="text-button" disabled={busy} onClick={() => { if (window.confirm("새 초대 코드를 만들까요? 이전 코드는 더 이상 쓸 수 없어요. 이미 승인된 사람은 그대로예요.")) void adminCall({ action: "rotate" }); }}>새로 만들기</button>
              </div>
            </div>
            <span className="account-label">멤버 {admin?.members.length ?? 0}명</span>
            <ul className="account-members">
              {(admin?.members || []).map((member) => <li key={member.id}>
                <div><b>{member.name || member.email}</b><span>{member.email} · {member.approved ? `오늘 정리 ${member.usedToday}회` : "승인 대기"}</span></div>
                <button type="button" className="text-button" disabled={busy} onClick={() => {
                  if (member.approved && !window.confirm(`${member.name || member.email}님의 승인을 취소할까요? 다시 쓰려면 초대 코드를 입력해야 해요.`)) return;
                  void adminCall({ action: member.approved ? "revoke" : "approve", userId: member.id });
                }}>{member.approved ? "승인 취소" : "승인"}</button>
              </li>)}
              {admin && !admin.members.length && <li className="account-empty">아직 초대한 사람이 없어요. 초대 코드와 사이트 주소를 보내 주세요.</li>}
            </ul>
          </div>}
          {message && <p className="account-message" role="status">{message}</p>}
          <button type="button" className="account-signout" onClick={() => void signOut()}>로그아웃</button>
        </div>
      </>}
    </div>
  );
}
