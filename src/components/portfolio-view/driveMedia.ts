const limit = 30 * 1024 * 1024;

// Read only the selected attachment. Never embed a Drive login or HTML response.
export async function driveMedia(id:string, mime:string, signal:AbortSignal, ownerToken?:()=>string|null) {
  if (!/^[\w-]+$/.test(id)) throw Error();
  const native = /^application\/vnd\.google-apps\.(document|spreadsheet|presentation|drawing)$/.test(mime);
  const useCover = /word|officedocument|ms-excel|ms-powerpoint|zip/i.test(mime);
  const url = "https://www.googleapis.com/drive/v3/files/" + id +
    (useCover ? "?fields=thumbnailLink" : native ? "/export?mimeType=application%2Fpdf" : "?alt=media");
  const key = process.env.NEXT_PUBLIC_GOOGLE_PICKER_API_KEY;
  const request = (headers:Record<string,string>) =>
    fetch(url,{signal,credentials:"omit",cache:"no-store",headers});
  let res = key ? await request({"X-Goog-Api-Key":key}) : undefined;
  if (!res?.ok && !signal.aborted) {
    const token = ownerToken?.();
    if (token) res = await request({Authorization:"Bearer "+token});
  }
  if (!res?.ok || !res.body) throw Error();
  if (Number(res.headers.get("content-length")) > limit) {
    await res.body.cancel();
    throw Error();
  }
  const reader = res.body.getReader();
  const parts:BlobPart[] = [];
  let size = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > limit) { await reader.cancel(); throw Error(); }
    parts.push(new Uint8Array(chunk.value));
  }
  const blob = new Blob(parts);
  if (useCover) {
    const {thumbnailLink} = JSON.parse(await blob.text());
    const thumb = new URL(thumbnailLink);
    if(thumb.protocol!=="https:" || !thumb.hostname.endsWith(".googleusercontent.com")) throw Error();
    return thumb.href;
  }
  const magic = await blob.slice(0,32).text();
  if (magic.startsWith("%PDF-")) return new File([blob],"preview.pdf",{type:"application/pdf"});
  const type = res.headers.get("content-type")?.split(";")[0] || "";
  if (/^(video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|wav))$/i.test(type)) {
    return new File([blob],"preview",{type});
  }
  if (/^image\/(jpeg|jpg|png|gif|webp|avif|heic|heif|bmp)$/i.test(type) ||
      (type === "application/octet-stream" && /^image\/(jpeg|png|gif|webp|avif)$/i.test(mime))) {
    return new File([blob],"preview",{type:type.startsWith("image/")?type:mime});
  }
  throw Error();
}
