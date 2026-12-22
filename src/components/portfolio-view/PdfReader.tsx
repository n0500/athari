"use client";
import { useEffect, useRef, useState } from "react";
import type { openPdfium } from "./openPdfium";

type Book = Awaited<ReturnType<typeof openPdfium>>;
const limit = 30 * 1024 * 1024;
async function readPublicPdf(id: string, signal: AbortSignal) {

  const key = process.env.NEXT_PUBLIC_GOOGLE_PICKER_API_KEY;
  if (!key || !/^[\w-]+$/.test(id)) throw Error();
  const response = await fetch("https://www.googleapis.com/drive/v3/files/" + id + "?alt=media", {
    signal, credentials:"omit", cache:"no-store", headers:{"X-Goog-Api-Key":key}
  });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) throw Error();
  const reader = response.body.getReader();
  const parts:BlobPart[] = [];
  let size = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > limit) { await reader.cancel(); throw Error(); }
    parts.push(new Uint8Array(chunk.value));
  }
  const file = new File(parts,"preview.pdf",{type:"application/pdf"});
  if (!(await file.slice(0,1024).text()).includes("%PDF-")) throw Error();
  return file;
}

export function PdfReader({ id, fallback }: { id:string; fallback:React.ReactNode }) {
  const [failed, fail] = useState(false);
  const [book,setBook] = useState<Book>();
  const [page,select] = useState(0);
  const [zoom,scale] = useState(1);
  const [full,expand] = useState(false);
  const [sheet,setSheet] = useState("");
  const [thumbs,setThumbs] = useState<Record<number,string>>({});
  const queue = useRef(Promise.resolve());
  const viewport = useRef<HTMLDivElement>(null);
  const touch = useRef(0);
  const count:number = book?.documentHandle.pages.length || 0;
  const start = Math.max(0, Math.min(page-2,count-5));
  useEffect(()=>{
    const controller = new AbortController();
    let active:Book|undefined;
    const timer = setTimeout(()=>controller.abort(),15000);
    (async()=>{
      const file=await readPublicPdf(id,controller.signal);
      const {openPdfium}=await import("./openPdfium");
      if(controller.signal.aborted) throw Error();
      const pdf=await openPdfium(file);
      if(controller.signal.aborted || !pdf.documentHandle.pages?.length) {await pdf.close(); throw Error();}
      active=pdf;
      setBook(pdf);
    })().catch(()=>{if(!cancelled) fail(true);}).finally(()=>clearTimeout(timer));
    let cancelled=false;
    return ()=>{cancelled=true;clearTimeout(timer);controller.abort();if(active) void queue.current.then(()=>active?.close());};
  },[id]);
  useEffect(()=>{
    if (!book || failed) return;
    let stopped=false;
    const urls:string[]=[];
    setSheet(""); setThumbs({}); scale(1);
    viewport.current?.scrollTo(0,0);
    async function draw(pdf:Book,i:number,width:number){
      const p=pdf.documentHandle.pages[i];
      const w=p.size.width,h=p.size.height;
      const scaleFactor=Math.min(width/w, 2400/h, 3);
      const blob:Blob=await pdf.engine.renderPage(pdf.documentHandle,p,{scaleFactor,dpr:1,imageType:"image/png",withAnnotations:true}).toPromise();
      if(stopped) return;
      const url=URL.createObjectURL(blob);
      urls.push(url);
      if(width>200) setSheet(url);
      setThumbs(t=>({...t,[i]:url}));
    }
    queue.current=queue.current.then(async()=>{
      if(stopped) return;
      await draw(book,page,1500);
      for(let i=start;i<Math.min(start+5,count)&&!stopped;i++){
        if(i!==page) await draw(book,i,136).catch(()=>{});
      }
    }).catch(()=>{if(!stopped) fail(true);});
    return ()=>{stopped=true;urls.forEach(u=>URL.revokeObjectURL(u));};
  },[book,page,count,start,failed]);
  useEffect(()=>{
    if(!full||failed) return;
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.stopPropagation();expand(false);}};
    const prev=document.body.style.overflow;
    document.body.style.overflow="hidden";
    window.addEventListener("keydown",escape,true);
    return ()=>{document.body.style.overflow=prev;window.removeEventListener("keydown",escape,true);};
  },[full,failed]);
  if(failed) return <>{fallback}</>;
  if(!count) return <div className="ev-wait" role="status">جارٍ تجهيز صفحات الملف…</div>;
  return <div className={full?"ev-reader expanded":"ev-reader"}>
    <div className="ev-tools">
      <button disabled={!page} aria-label="الصفحة السابقة" onClick={()=>select(page-1)}>→</button>
      <b aria-live="polite">{page+1} من {count}</b>
      <button disabled={page+1>=count} aria-label="الصفحة التالية" onClick={()=>select(page+1)}>←</button>
      <button aria-label="تكبير" disabled={zoom>=3} onClick={()=>scale(zoom+.5)}>＋</button>
      <button aria-label="تصغير" disabled={zoom<=1} onClick={()=>scale(zoom-.5)}>−</button>
      <button aria-label={full?"إنهاء ملء الشاشة":"ملء الشاشة"} onClick={()=>expand(!full)}>{full?"إغلاق":"⛶"}</button>
    </div>
    <div className="ev-paper" ref={viewport} onTouchStart={e=>touch.current=e.touches[0].clientX}
      onTouchEnd={e=>{const delta=e.changedTouches[0].clientX-touch.current;if(zoom===1&&Math.abs(delta)>65) select(Math.min(count-1,Math.max(0,page+Math.sign(delta))));}}>
      {(sheet)?<img src={sheet} style={{width:zoom*100+"%"}} alt={"الصفحة "+(page+1)}/>: "جارٍ عرض الصفحة…"}
    </div>
    <div className="ev-strip">{Array.from({length:Math.min(5,count)},(_,offset)=>{
      const i=start+offset;
      return <button key={i} aria-current={i===page} onClick={()=>select(i)}>{(thumbs[i])&&<img alt="" src={thumbs[i]}/>}{i+1}</button>;
    })}</div>
  </div>;
}
