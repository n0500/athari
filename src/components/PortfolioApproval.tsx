"use client";

import { useEffect, useState } from "react";
import type { PortfolioShare } from "@/lib/portfolioShare";
import { approve, ownerInvitation, readApproval, type Approval } from "@/lib/portfolioApproval";

export function PortfolioApproval({ share, owner, onSigned }: {
  share: PortfolioShare; owner: boolean; onSigned: (value: Approval | null) => void;
}) {
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const { id, version, active } = share;

  useEffect(() => {
    let stopped = false;
    const secret = new URLSearchParams(location.hash.slice(1)).get("approve");
    setKey("");
    setMessage("");
    setConsent(false);
    setName("");
    onSigned(null);
    if (!active || !version || (!owner && !secret)) return;
    async function check() {
      if (!version) return;
      const invite = secret || (owner ? (await ownerInvitation(id))?.key : "");
      if (!invite) return;
      const signed = await readApproval(id, invite, version);
      if (stopped) return;
      if (signed) {
        onSigned(signed);
        setMessage("تم اعتماد هذه النسخة باسم " + signed.name + " بتاريخ " + signed.date);
      } else if (secret) setKey(invite);
      else setMessage("بانتظار اعتماد المديرة.");
    }
    check().catch(() => {
      if (!stopped) setMessage(secret ? "تعذر التحقق من رابط الاعتماد. قد تكون النسخة تغيّرت أو أُلغي الطلب." : "تعذر التحقق من حالة الاعتماد.");
    });
    return () => { stopped = true; };
  }, [id, version, active, owner, onSigned]);

  if (!key && !message) return null;
  return <section className="ath-panel no-print" aria-live="polite">
    {message && <p>{message}</p>}
    {key && version && <form style={{display:"grid",gap:14}} onSubmit={async event => {
      event.preventDefault();
      if (!consent || busy || name.trim().length < 3) return;
      setBusy(true);
      try {
        const signed = await approve(id, key, version, name);
        if (!signed) throw Error("Missing receipt");
        onSigned(signed);
        setKey("");
        setMessage("تم اعتماد هذه النسخة باسم " + signed.name + " بتاريخ " + signed.date);
      } catch {
        setMessage("تعذر تأكيد الاعتماد. أعيدي فتح الرابط للتحقق من حالة الطلب قبل المحاولة مجددًا.");
      } finally { setBusy(false); }
    }}>
      <h2>اعتماد ملف الأداء</h2>
      <p>يشمل توقيعك جميع تقارير هذه النسخة وعددها {share.evidence.length}، حتى لو لم تفتحي كل تقرير على حدة.</p>
      <label>اسم المديرة للتوقيع
        <input required autoComplete="name" maxLength={80} disabled={busy} value={name}
          style={{width:"100%",padding:12,font:"inherit",borderRadius:10}}
          onChange={event => setName(event.target.value)} />
      </label>
      <label style={{display:"flex",alignItems:"center",gap:10}}>
        <input type="checkbox" required disabled={busy} checked={consent} style={{width:20,height:20,flexShrink:0}}
          onChange={event => setConsent(event.target.checked)} />
        أعتمد هذه النسخة وأوافق على إضافة اسمي وتاريخ الاعتماد إلى جميع تقاريرها.
      </label>
      <button type="submit" className="ath-btn primary" disabled={busy || !consent || name.trim().length < 3}>
        {busy ? "جارٍ الحفظ…" : "توقيع الملف واعتماده"}
      </button>
    </form>}
  </section>;
}
