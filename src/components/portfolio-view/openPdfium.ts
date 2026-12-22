// Cache only the public decoder binary, never PDF data or engines.
let decoderBytes: Promise<ArrayBuffer> | undefined;
function loadDecoder(url: string): Promise<ArrayBuffer> {
  if (!decoderBytes) {
    decoderBytes = fetch(url).then(response => {
      if (!response.ok) throw new Error(`PDFIUM_WASM_HTTP_${response.status}`);
      return response.arrayBuffer();
    }).catch(error => {
      decoderBytes = undefined;
      throw error;
    });
  }
  return decoderBytes.then(bytes => bytes.slice(0));
}

export async function openPdfium(file: File) {
  const [
    { init, DEFAULT_PDFIUM_WASM_URL },
    { PdfiumNative, PdfEngine },
    { browserImageDataToBlobConverter },
  ] = await Promise.all([
    import("@embedpdf/pdfium"),
    import("@embedpdf/engines/pdfium"),
    import("@embedpdf/engines/converters"),
  ]);
  const pdfiumModule = await init({ wasmBinary: await loadDecoder(DEFAULT_PDFIUM_WASM_URL) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const engine: any = new PdfEngine(new PdfiumNative(pdfiumModule), { imageConverter: browserImageDataToBlobConverter });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let documentHandle: any = null;
  try {
    documentHandle = await engine
      .openDocumentBuffer({ id: `athari-${crypto.randomUUID()}`, content: new Uint8Array(await file.arrayBuffer()) })
      .toPromise();
  } catch (error) {
    try { await engine.destroy().toPromise(); } catch { /* best-effort */ }
    throw error;
  }
  return {
    engine,
    documentHandle,
    async close() {
      try { await engine.closeDocument(documentHandle).toPromise(); } catch { /* best-effort */ }
      try { await engine.destroy().toPromise(); } catch { /* best-effort */ }
    },
  };
}

