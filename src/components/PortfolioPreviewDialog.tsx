"use client";

import { useEffect, useRef } from "react";
import "./portfolio-preview-dialog.css";

/** Keep the teacher's page mounted, including its scroll position and open sections. */
export function PortfolioPreviewDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    if (typeof dialog.showModal !== "function") {
      window.location.assign("/preview");
      return () => { document.body.style.overflow = previousOverflow; };
    }
    try { if (!dialog.open) dialog.showModal(); }
    catch {
      window.location.assign("/preview");
      return () => { document.body.style.overflow = previousOverflow; };
    }
    const closeFromPreview = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.source === iframeRef.current?.contentWindow && event.data?.type === "athari-close-preview") onClose();
    };
    window.addEventListener("message", closeFromPreview);
    return () => {
      window.removeEventListener("message", closeFromPreview);
      if (dialog.open) dialog.close();
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="portfolio-preview-dialog"
      aria-label="معاينة"
      dir="rtl"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="portfolio-preview-toolbar">
        <strong>معاينة ملف الأداء</strong>
        <div className="portfolio-preview-actions">
          <a href="/preview">فتح المعاينة مباشرة</a>
          <button type="button" onClick={onClose}>إغلاق</button>
        </div>
      </div>
      <iframe ref={iframeRef} src="/preview?embedded=1" title="معاينة ملف الأداء" allow="web-share" />
    </dialog>
  );
}
