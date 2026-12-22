"use client";
import { useState, useRef, useEffect } from "react";
import type { ShareAttachment, ShareEvidence } from "@/lib/portfolioShare";
import { attachmentKind, attachmentTitle } from "@/lib/attachmentDisplay";
import { excellenceIndicatorsFor } from "@/lib/excellenceIndicators";
import { Glyph } from "@/components/athari-ui/Ui";
import { PdfReader } from "./PdfReader";
import { driveMedia } from "./driveMedia";
import { getStoredDriveToken } from "@/lib/auth";
import { firebaseConfigured, requireAuth } from "@/lib/firebase";
import "./evidence-cards.css";

function driveThumbnailUrl(id:string,width:number){
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${width}`;
}
function driveViewUrl(id:string){
  return `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
}
type Props = {
  items:ShareEvidence[];
  requirements:{id:string;label:string}[];
  element:string;
  owner:string;
  ownerUid?:string;
  report:(item:ShareEvidence)=>void;
  previous:React.ReactNode;
};

function source(file:ShareAttachment) {
  return file.driveFileId ? driveViewUrl(file.driveFileId) : "";
}
function kind(file:ShareAttachment) {
  return attachmentKind(file.mimeType||"",file.originalFileName||"").label;
}
function Cover({file}:{file?:ShareAttachment}){
  const [broken,setBroken]=useState(false);
  const url=(file?.driveFileId?driveThumbnailUrl(file.driveFileId,720):"");
  return <span className={file&&kind(file)==="صورة"?"ev-cover photo":"ev-cover"}>
    {url&&!broken?<img loading="lazy" alt="" referrerPolicy="no-referrer" src={url} onError={()=>setBroken(true)}/>:<Glyph name={"docOutline"} size={48}/>}
    {file&&<small>{kind(file)}</small>}
  </span>;
}

function Preview({file,title,ownerUid}:{file:ShareAttachment;title:string;ownerUid?:string}){
  const [attempt,retry]=useState(0);
  const [data,setData]=useState<File|{src:string;type:string}|null>();
  const [broken,setBroken]=useState(false);
  const id=file.driveFileId||"";
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),20000);
    let mounted=true;
    let objectUrl="";
    const ownerToken=ownerUid?()=>firebaseConfigured&&requireAuth().currentUser?.uid===ownerUid
      ?getStoredDriveToken():null:undefined;
    setBroken(false);
    setData(undefined);
    driveMedia(id,file.mimeType,controller.signal,ownerToken).then(media=>{
      if(!mounted) return;
      if(typeof media==="string") setData({src:media,type:"image"});
      else if(media.type==="application/pdf") setData(media);
      else {
        objectUrl=URL.createObjectURL(media);
        setData({src:objectUrl,type:media.type});
      }
    }).catch(()=>{if(mounted) setData(null);}).finally(()=>clearTimeout(timer));
    return ()=>{
      mounted=false;
      clearTimeout(timer);
      controller.abort();
      if(objectUrl) URL.revokeObjectURL(objectUrl);
    };
  },[id,file.mimeType,attempt,ownerUid]);
  const fallback=broken?<div className="ev-unavailable">
    <Glyph name="docOutline" size={28}/>
    <strong>{file.originalFileName||kind(file)}</strong>
    <span>تعذّرت المعاينة هنا</span>
    <button type="button" onClick={()=>retry(n=>n+1)}>إعادة المحاولة</button>
  </div>:<img className="ev-photo" src={driveThumbnailUrl(id,1600)} referrerPolicy="no-referrer"
    alt={title} onError={()=>setBroken(true)}/>;
  if(data===undefined) return <div className="ev-wait" role="status">جارٍ تحميل المرفق…</div>;
  if(!data) return fallback;
  if(data instanceof File) return <PdfReader file={data} fallback={fallback}/>;
  if(data.type.startsWith("video/")) return <video playsInline controls className="ev-photo" src={data.src} onError={()=>setData(null)}/>;
  if(data.type.startsWith("audio/")) return <audio controls style={{width:"100%"}} src={data.src} onError={()=>setData(null)}/>;
  return <img className="ev-photo" src={data.src} alt={title} referrerPolicy="no-referrer" onError={()=>setData(null)}/>;
}

function Media({file,title,ownerUid}:{file:ShareAttachment;title:string;ownerUid?:string}){
  const url=source(file);
  const visible=useRef<HTMLDivElement>(null);
  const [near,setNear]=useState(false);
  useEffect(()=>{
    const node=visible.current;
    if(!node) return;
    if(!("IntersectionObserver" in window)){setNear(true);return;}
    const observer=new IntersectionObserver(([entry])=>setNear(entry.isIntersecting),{rootMargin:"600px"});
    observer.observe(node);
    return ()=>observer.disconnect();
  },[]);
  return <div ref={visible}>
    {!url?<div className="ev-unavailable">لا يوجد رابط لهذا المرفق</div>:near?
      <Preview file={file} title={title} ownerUid={ownerUid}/>:<Cover file={file}/>}
    {url&&<a className="ev-source" href={url} target="_blank" rel="noopener noreferrer">{"فتح الملف الأصلي"} ↗</a>}
  </div>;
}

// Only split an explicitly labelled method. Preserve unstructured approved wording.
function practiceSummary(value:string){
  const text=(value||"").trim();
  const marker=/(?:^|[\n.؛])\s*(?:آلية التنفيذ|طريقة التنفيذ|خطوات التنفيذ|التنفيذ)\s*[:：]\s*/u.exec(text);
  const first=marker?text.slice(0,marker.index+(/^[.؛]/.test(marker[0])?1:0)):text;
  const description=first.trim().replace(/^(?:وصف الممارسة|وصف الشاهد|الوصف)\s*[:：]\s*/u,"");
  const method=marker?text.slice(marker.index+marker[0].length).trim():"";
  return {description,method:method===description?"":method};
}

function Detail({item,props,labels}:{item:ShareEvidence;props:Props;labels:string[]}){
  const [index,choose]=useState(0);
  const file=item.attachments[index];
  const impact=item.impact;
  const indicators=excellenceIndicatorsFor(item);
  const {description,method}=practiceSummary(item.description);
  return <article className="ev-entry">
    <header className="ev-line">
      <div className="ev-heading">
        <h2>{item.title}</h2>
        {labels.length>0&&<div className="ev-requirements" aria-label="بنود المتابعة">
          {labels.map(label=><span key={label}><Glyph name="check" size={15}/>{label}</span>)}
        </div>}
      </div>
      <button type="button" onClick={()=>props.report(item)}><Glyph name="docOutline" size={18}/> عرض التقرير الرسمي</button>
    </header>
    <div className={file?"ev-two":""}>
      {file&&<div className="ev-media">
        <Media key={index+":"+(file.driveFileId||"")} ownerUid={props.ownerUid} file={file} title={item.title}/>
        {item.attachments.length>1&&<div className="ev-strip">{item.attachments.map((f,i)=>
          <button type="button" key={i} aria-current={i===index} onClick={()=>choose(i)}
            aria-label={attachmentTitle(f.originalFileName||"",props.owner,i)}>
            <Cover file={f}/><span>{kind(f)} {i+1}</span>
          </button>)}</div>}
      </div>}
      <aside className="ev-info">
        {description&&<section><h3><Glyph name="docOutline" size={18}/> وصف الممارسة</h3><div className="ev-brief">{description}</div></section>}
        {method&&<section><h3><Glyph name="layers" size={18}/> آلية التنفيذ</h3><div className="ev-brief">{method}</div></section>}
        {impact&&<section className="ev-result"><h3><Glyph name="chart" size={18}/> الأثر</h3><div className="ev-brief">{impact}</div></section>}
        {indicators.length>0&&<details><summary>مؤشرات التميز</summary>{indicators.map(t=><div key={t}>{t}</div>)}</details>}
      </aside>
    </div>
  </article>;
}

export function EvidenceCards(props:Props){
  const {items,requirements,element,previous}=props;
  const [list,toggle]=useState(false);
  return <div className="ev-cards">
    <div className="no-print">
      <div className="ev-tools">
        <button type="button" aria-pressed={!list} onClick={()=>toggle(false)}>عرض مباشر</button>
        <button type="button" aria-pressed={list} onClick={()=>toggle(true)}>قائمة</button>
      </div>
      {!list&&items.map(item=>{
        const labels=requirements.filter(r=>item.classifications.some(c=>c.elementId===element&&c.requirementIds?.includes(r.id))).map(r=>r.label);
        return <Detail key={item.id} props={props} item={item} labels={labels}/>;
      })}
    </div>
    <div className={list?"":"ev-print"}>{previous}</div>
  </div>;
}

