"use client";

import Link from "next/link";
import { PortfolioPreviewDialog } from "@/components/PortfolioPreviewDialog";
import { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged, User } from "firebase/auth";
import {
  AthShell,
  CountChip,
  ElementGrid,
  EvidenceTiles,
  Glyph,
  Notice,
  Panel,
  PortfolioHero,
  SectionHead,
  StatStrip,
  evidenceCountLabel,
} from "@/components/athari-ui/Ui";
import { Scene } from "@/components/athari-ui/Art";
import { Icon } from "@/components/Icon";
import { firebaseConfigured, requireAuth } from "@/lib/firebase";
import { ensureDriveAccessToken } from "@/lib/auth";
import { revokePortfolioPermissions } from "@/lib/drive";
import { listUserEvidence } from "@/lib/firestore";
import { getProfessionalProfile } from "@/lib/professionalProfile";
import { getActivePortfolioShare, revokePortfolioShare } from "@/lib/portfolioShare";
import { classificationsFor, refreshPortfolioShare, SHARE_NEEDS_UPDATE_MESSAGE } from "@/lib/shareRefresh";
import { InfoTip } from "@/components/InfoTip";
import type { ShareDrivePermission } from "@/lib/portfolioShare";
import { OFFICIAL_TEACHER_FRAMEWORK_V2 } from "@/data/official-teacher-framework";
import { MANDATORY_REQUIREMENT_COUNT } from "@/data/mandatory-requirements";
import { EvidenceRecord, ProfessionalProfile } from "@/types/athari";
import { useAthariTheme } from "@/components/athari-theme/ThemeRuntime";
import { ApprovalDelivery } from "@/components/ApprovalDelivery";
import { OasisHeader, OasisElementCards } from "@/components/athari-v2/OasisPortfolio";

export default function PortfolioPage() {
  const oasis = useAthariTheme() === "oasis";
  const [items, setItems] = useState<EvidenceRecord[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [professionalProfile, setProfessionalProfile] = useState<ProfessionalProfile | null>(null);
  const [loading, setLoading] = useState(firebaseConfigured);
  const [error, setError] = useState("");
  const [approvalMode, setApprovalMode] = useState(false);
  const [shareGeneration, setShareGeneration] = useState(0);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const [shareId, setShareId] = useState("");
  const [sharePermissions, setSharePermissions] = useState<ShareDrivePermission[]>([]);
  const [shareMessage, setShareMessage] = useState("");
  const [justAdded, setJustAdded] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [sharePending, setSharePending] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("share") === "1") setShareOpen(true);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("share_pending") === "1") setSharePending(true);
    if (params.get("added") !== "1") return;
    setJustAdded(true);
    window.history.replaceState(null, "", window.location.pathname);
    const timer = window.setTimeout(() => setJustAdded(false), 6000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!firebaseConfigured) {
      setLoading(false);
      return;
    }

    return onAuthStateChanged(requireAuth(), async (nextUser) => {
      setUser(nextUser);
      setApprovalMode(false);
      setShareUrl("");
      setShareId("");
      setShareMessage("");
      if (!nextUser) {
        setItems([]);
        setLoading(false);
        return;
      }

      try {
        setError("");
        const [all, activeShare, profile] = await Promise.all([
          listUserEvidence(nextUser.uid),
          getActivePortfolioShare(nextUser.uid).catch(() => null),
          getProfessionalProfile(nextUser.uid).catch(() => null),
        ]);

        setItems(all.filter((item) => item.status === "approved"));
        setProfessionalProfile(profile);

        if (activeShare && typeof window !== "undefined") {
          setShareId(activeShare.id);
          setSharePermissions(activeShare.drivePermissions ?? []);
          setShareUrl(`${window.location.origin}/share?token=${activeShare.id}`);
        }
      } catch {
        setError("تعذر تحميل ملف الأداء الآن. حاولي تحديث الصفحة.");
      } finally {
        setLoading(false);
      }
    });
  }, []);

  const evidenceByElement = useMemo(() => {
    const map = new Map<string, EvidenceRecord[]>();
    for (const item of items) {
      for (const classification of classificationsFor(item)) {
        const current = map.get(classification.elementId) ?? [];
        if (!current.some((entry) => entry.id === item.id)) {
          map.set(classification.elementId, [...current, item]);
        }
      }
    }
    return map;
  }, [items]);

  const covered = useMemo(
    () => new Set([...evidenceByElement.entries()].filter(([, list]) => list.length).map(([id]) => id)),
    [evidenceByElement]
  );

  const completedRequirementIds = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      for (const classification of classificationsFor(item)) {
        classification.requirementIds?.forEach((id) => set.add(id));
      }
    }
    return set;
  }, [items]);

  const year = process.env.NEXT_PUBLIC_ATHARI_ACADEMIC_YEAR || "1448هـ";
  const totalElements = OFFICIAL_TEACHER_FRAMEWORK_V2.length;

  async function copyShareLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setShareMessage("تم نسخ الرابط.");
    } catch {
      setShareMessage("تعذر النسخ التلقائي؛ اضغطي على الرابط مطولًا لنسخه.");
    }
  }

  async function createShare() {
    if (!items.length || !user) return;

    const ok = window.confirm(
      shareUrl
        ? "تحديث مشاركة ملف الأداء وإعادة تفعيل عرض المرفقات والوثائق لمن لديه الرابط؟ ستحتاج النسخة المحدّثة إلى طلب اعتماد جديد. احفظي التقارير الموقّعة قبل التحديث."
        : "إنشاء رابط لمشاركة ملف الأداء؟ يعرض الرابط الهوية المهنية والشواهد المعتمدة وجميع الوثائق المهنية الحالية دون الوصول إلى بقية ملفاتك."
    );
    if (!ok) return;

    try {
      setShareBusy(true);
      setShareMessage("");
      // Ask Google first, while still inside the tap, so the browser shows no pop-up warning.
      const token = await ensureDriveAccessToken();
      const result = await refreshPortfolioShare(user.uid, {
        token,
        create: true,
        // Check live permissions even for files recorded by an earlier share.
        fullCheck: true,
        fallbackName: user.displayName?.trim() || "",
      });
      if (!result.shareId) throw new Error("SHARE_NOT_SAVED");

      const share = await getActivePortfolioShare(user.uid).catch(() => null);
      const url = `${window.location.origin}/share?token=${result.shareId}`;
      setShareId(result.shareId);
      setSharePermissions(share?.drivePermissions ?? []);
      setShareUrl(url);
      setShareGeneration(n => n + 1);
      const failedFiles = result.failedFiles ?? [];
      setSharePending(failedFiles.length > 0 || Boolean(result.revokePending));
      if (failedFiles.length) {
        setShareMessage(`تم تحديث المشاركة مع الاحتفاظ بالرابط الحالي. تعذرت مشاركة بعض المرفقات: ${failedFiles.join("، ")}. تحققي من صلاحياتها في Google Drive ثم أعيدي التحديث.`);
      } else if (result.revokePending) {
        setShareMessage("تم تحديث الرابط، لكن تعذر إلغاء بعض صلاحيات الملفات السابقة. أعيدي التحديث لإكمال الإجراء.");
      } else {
        if (approvalMode) setShareMessage("الملف جاهز. أنشئي رابط الاعتماد الخاص بالمديرة.");
        else await copyShareLink(url);
      }
    } catch (caught) {
      const raw = caught instanceof Error ? caught.message : "UNKNOWN";
      setShareMessage(
        raw === "DRIVE_RECONNECT_REQUIRED"
          ? "يرجى تسجيل الدخول إلى Google ثم إعادة المحاولة."
          : raw === "DRIVE_ERROR_403" || raw === "DRIVE_ERROR_404"
            ? "تعذر الوصول إلى أحد ملفات Google Drive. تحققي من صلاحيات الملفات وأعيدي المحاولة؛ لم يتغير رابط المشاركة الحالي."
            : "تعذر حفظ المشاركة الآن، ولم يتغير رابط المشاركة الحالي."
      );
    } finally {
      setShareBusy(false);
    }
  }

  async function revokeShare() {
    if (!user || !shareId) return;

    const ok = window.confirm(
      "إيقاف مشاركة ملف الأداء؟ سيتوقف رابط الاطلاع ورابط الاعتماد. احفظي التقارير الموقّعة أولًا."
    );
    if (!ok) return;

    try {
      setShareBusy(true);
      setShareMessage("");
      const token = await ensureDriveAccessToken();
      const currentShare = await getActivePortfolioShare(user.uid).catch(() => null);
      const permissions = currentShare?.drivePermissions ?? sharePermissions;

      await revokePortfolioPermissions(token, permissions);
      await revokePortfolioShare(user.uid, shareId);

      setShareUrl("");
      setShareId("");
      setSharePermissions([]);
      setShareMessage("أُوقفت مشاركة ملف الأداء.");
    } catch (caught) {
      const raw = caught instanceof Error ? caught.message : "UNKNOWN";
      setShareMessage(
        raw === "DRIVE_RECONNECT_REQUIRED"
          ? "يرجى تسجيل الدخول إلى Google ثم إعادة المحاولة لإيقاف المشاركة."
          : "تعذر إيقاف المشاركة الآن. حاولي مرة أخرى."
      );
    } finally {
      setShareBusy(false);
    }
  }

  const elementSummaries = OFFICIAL_TEACHER_FRAMEWORK_V2.map((element) => ({
    id: element.id,
    name: element.officialName,
    count: evidenceByElement.get(element.id)?.length ?? 0,
  }));

  const tiles = items.slice(0, 4).map((item) => {
    const primary =
      classificationsFor(item).find((entry) => entry.isPrimary) ??
      classificationsFor(item)[0];
    return {
      id: item.id,
      title: item.approvedContent?.title || item.originalFileName,
      description: item.approvedContent?.description || "",
      elementId: primary?.elementId,
      elementName: primary?.elementName,
      view: { href: `/evidence/review?id=${encodeURIComponent(item.id)}` },
    };
  });

  const ownerName = professionalProfile?.fullName || user?.displayName?.trim() || "";

  return (
    <AthShell wide title={oasis ? undefined : "ملف الأداء المهني"} subtitle={oasis ? undefined : "عناصر التقييم والشواهد المرتبطة بها."}>
      {previewOpen ? <PortfolioPreviewDialog onClose={() => setPreviewOpen(false)} /> : null}
      {justAdded ? (
        <section className="ath-success ath-scene-card" role="status">
          <button type="button" className="x" onClick={() => setJustAdded(false)} aria-label="إغلاق"><span aria-hidden>×</span></button>
          <Scene kind="success" />
          <strong>أُضيف الشاهد إلى ملف الأداء</strong>
          <p>اعتُمد الشاهد واحتُسبت بنود المتابعة التي أكدتِها.</p>
        </section>
      ) : null}

      {sharePending ? (
        <Notice tone="error">{SHARE_NEEDS_UPDATE_MESSAGE}</Notice>
      ) : null}

      {oasis ? (
        <OasisHeader name={ownerName} profile={professionalProfile} covered={covered.size} total={totalElements} loading={loading}>
          <button type="button" className="ath-btn primary" onClick={() => setPreviewOpen(true)}>معاينة ملف الأداء</button>
          <Link className="ath-btn outline" href="/profile">الهوية المهنية</Link>
          <button type="button" className="ath-btn outline" aria-expanded={shareOpen} aria-controls="portfolio-share" onClick={() => setShareOpen((value) => !value)}>مشاركة ملف الأداء</button>
        </OasisHeader>
      ) : (
      <PortfolioHero
        year={year}
        name={ownerName}
        evidenceCount={items.length}
        covered={covered.size}
        total={totalElements}
        loading={loading}
        browse={{ onClick: () => setPreviewOpen(true) }}
        browseLabel="معاينة"
        extra={
          <>
            <Link className="ath-btn white" href="/profile"><Glyph name="user" size={18} /> الهوية المهنية</Link>
            <button
              type="button"
              className="ath-btn white"
              aria-expanded={shareOpen}
              aria-controls="portfolio-share"
              onClick={() => setShareOpen((value) => !value)}
            >
              <Icon name="share" size={18} /> مشاركة ملف الأداء
            </button>
          </>
        }
      />
      )}

      {shareOpen ? (
        <section className="ath-panel" id="portfolio-share">
          <div className="ath-ph">
            <span className="sq blue"><Icon name="share" size={22} /></span>
            <div style={{ flex: 1 }}>
              <h2 className="v7-inline">مشاركة ملف الأداء<InfoTip text="يعرض الرابط الهوية المهنية والشواهد المعتمدة فقط دون الوصول إلى بقية ملفاتك أو مجلداتك." /></h2>
              <p className="sub">الهوية المهنية، عناصر التقييم، بنود المتابعة والشواهد المعتمدة.</p>
            </div>
            <span className={`v7-share-status ${shareUrl ? "on" : "off"}`}>{shareUrl ? "مفعّلة" : "غير مفعّلة"}</span>
          </div>
          <div className="ath-share-body">
            <fieldset disabled={shareBusy} style={{display:"grid",gap:12,border:0,padding:0,margin:"12px 0"}}>
              <legend style={{fontWeight:700,marginBottom:8}}>طريقة الإرسال</legend>
              {[false,true].map(mode => (
                <label key={String(mode)} style={{display:"flex",alignItems:"center",gap:8,cursor:"pointer"}}>
                  <input type="radio" name="delivery" style={{width:20,height:20,accentColor:"var(--brand)"}} checked={approvalMode === mode} onChange={() => {setApprovalMode(mode); setShareMessage("");}} />
                  {mode ? "إرسال للاطلاع والاعتماد" : "إرسال للاطلاع فقط"}
                </label>
              ))}
            </fieldset>
            {approvalMode && <p className="ath-fine">رابط خاص للاعتماد مرة واحدة دون تسجيل دخول. أرسليه للمديرة وحدها، فكل من يملكه يستطيع التوقيع باسم يكتبه. أي تحديث للملف يتطلب اعتمادًا جديدًا.</p>}
            {shareUrl ? (
              <>
                {approvalMode ? <ApprovalDelivery key={shareId + ":" + shareGeneration} id={shareId} url={shareUrl} copy={copyShareLink} disabled={shareBusy || sharePending} /> :
                <a className="ath-share-url" href={shareUrl} target="_blank" rel="noreferrer"><span>{shareUrl}</span></a>}
                <div className="ath-actions">
                  {!approvalMode && <button type="button" className="ath-btn primary" onClick={() => copyShareLink(shareUrl)}><Icon name="copy" size={17} /> نسخ رابط الاطلاع</button>}
                  <button type="button" className="ath-btn outline" onClick={createShare} disabled={shareBusy || !items.length}>{shareBusy ? "جاري التحديث…" : "تحديث المشاركة"}</button>
                </div>
                <p className="ath-fine">تتحدّث المشاركة تلقائيًا عند اعتماد شاهد أو تعديله، أو تعديل الهوية المهنية أو الوثائق المهنية. استخدمي «تحديث المشاركة» عند ظهور تنبيه بذلك فقط.</p>
                <button type="button" className="ath-btn danger" onClick={revokeShare} disabled={shareBusy}>إيقاف المشاركة</button>
              </>
            ) : (
              <button type="button" className="ath-btn primary" onClick={createShare} disabled={shareBusy || !items.length}><Icon name="share" size={18} /> {shareBusy ? "جاري الإنشاء…" : approvalMode ? "تجهيز الملف للاعتماد" : "إنشاء رابط المشاركة"}</button>
            )}
            {!items.length && !loading ? <p className="ath-fine">تُتاح المشاركة بعد اعتماد شاهد واحد على الأقل.</p> : null}
            {shareMessage ? <Notice>{shareMessage}</Notice> : null}
          </div>
        </section>
      ) : null}

      <StatStrip
        first={shareUrl ? { title: "المشاركة مفعّلة", sub: "مشاركة ملف الأداء" } : { title: "المشاركة غير مفعّلة", sub: "مشاركة ملف الأداء" }}
        evidenceCount={items.length}
        covered={covered.size}
        total={totalElements}
      />

      <Panel
        icon={<Glyph name="bars" size={22} />}
        title="اكتمال بنود المتابعة الإلزامية"
        sub={`${completedRequirementIds.size} من ${MANDATORY_REQUIREMENT_COUNT} بندًا موثقًا بشواهد معتمدة`}
      >
        <div style={{ height: 10, borderRadius: 999, background: "rgba(0,0,0,.07)", overflow: "hidden" }}>
          <div style={{ width: `${MANDATORY_REQUIREMENT_COUNT ? Math.round((completedRequirementIds.size / MANDATORY_REQUIREMENT_COUNT) * 100) : 0}%`, height: "100%", borderRadius: 999, background: "currentColor" }} />
        </div>
        <p className="ath-fine" style={{ marginTop: 8 }}>وجود شاهد تحت العنصر لا يعني اكتمال جميع بنوده؛ يُحتسب فقط البند الذي تم تأكيده عند اعتماد الشاهد.</p>
      </Panel>

      {error ? <Notice tone="error">{error}</Notice> : null}

      <SectionHead icon={<Glyph name="bars" />} title="عناصر التقييم" side={<CountChip total={totalElements} />} />
      {oasis ? <OasisElementCards evidenceByElement={evidenceByElement} /> : <ElementGrid elements={elementSummaries} tapFor={(id) => ({ href: `/element?id=${encodeURIComponent(id)}` })} />}

      <SectionHead
        icon={<Glyph name="doc" className="ath-green-ico" />}
        title="الشواهد المعتمدة"
        sub={loading ? "جاري التحميل…" : items.length ? evidenceCountLabel(items.length) : "لا توجد شواهد معتمدة بعد."}
        side={<Link className="ath-link-btn" href="/evidence">عرض جميع الشواهد <Glyph name="chevLeft" size={14} /></Link>}
      />
      {tiles.length ? (
        <EvidenceTiles items={tiles} />
      ) : !loading ? (
        <section className="ath-panel ath-scene-card">
          <Scene kind="empty" />
          <strong>لا توجد شواهد معتمدة بعد</strong>
          <Link className="ath-btn primary fit" href="/evidence/new"><Glyph name="plus" />إضافة أول شاهد</Link>
        </section>
      ) : null}
    </AthShell>
  );
}
