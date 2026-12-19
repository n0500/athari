"use client";

import { useEffect, useState } from "react";
import { cancelInvitation, ownerInvitation, readApproval, type Approval } from "@/lib/portfolioApproval";

export function ApprovalDelivery({ id, url, copy, disabled }: {
  id: string; url: string; copy: (url: string) => Promise<void>; disabled: boolean;
}) {
  const [key, setKey] = useState("");
  const [signed, setSigned] = useState<Approval | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stopped = false;
    setBusy(true);
    setError("");
    setKey("");
    setSigned(null);
    ownerInvitation(id).then(async invite => {
      if (!invite || stopped) return;
      const result = await readApproval(id, invite.key, invite.version);
      if (!stopped) { setSigned(result); setKey(invite.key); }
    }).catch(() => { if (!stopped) setError("تعذر التحقق من حالة الاعتماد."); })
      .finally(() => { if (!stopped) setBusy(false); });
    return () => { stopped = true; };
  }, [id, attempt]);

  async function change() {
    setBusy(true);
    try {
      if (key) await cancelInvitation(id, key);
      else await ownerInvitation(id, true);
      setAttempt(n => n + 1);
    } catch {
      setError("تعذر تغيير الطلب. تحققي من حالته مجددًا.");
      setBusy(false);
    }
  }

  const href = url + "#approve=" + key;
  return <div aria-live="polite">
    {busy ? <p>جارٍ التحقق…</p> : error ? <p>{error}</p> : signed ?
      <p>اعتمدت {signed.name} هذه النسخة بتاريخ {signed.date}. افتحي معاينة ملف الأداء لتصدير التقارير الموقّعة.</p> :
      disabled ? <p>أكملي تحديث المشاركة أولًا.</p> :
      key ? <>
        <p>بانتظار الاعتماد. يبقى رابط الاطلاع منفصلًا.</p>
        <a className="ath-share-url" href={href} target="_blank" rel="noreferrer"><span>{href}</span></a>
        <div className="ath-actions">
          <button className="ath-btn primary" type="button" onClick={() => copy(href)}>نسخ رابط الاعتماد</button>
          <button className="ath-btn outline" type="button" onClick={change}>إلغاء طلب الاعتماد</button>
        </div>
      </> : <button className="ath-btn primary" type="button" onClick={change}>إنشاء رابط الاعتماد</button>}
    {!busy && (key || error) && <button type="button" className="ath-btn outline" onClick={() => setAttempt(n => n + 1)}>تحديث حالة الاعتماد</button>}
  </div>;
}
