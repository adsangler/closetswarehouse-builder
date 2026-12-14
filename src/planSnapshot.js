// After a plan is saved, draw its Recent Plans card preview in a hidden frame and store a picture of it.
// This runs in the background: any failure is ignored and the gallery falls back to the live 3D drawing.
const width = 640;
const height = 400;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve) => { canvas.toBlob(resolve, type, quality); });
}

function blobBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function captureFrame(drawingPath) {
  const separator = drawingPath.includes('?') ? '&' : '?';
  const [path, hash = ''] = drawingPath.split('#');
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none;z-index:-1`;
  frame.src = `${path}${separator}thumbnail=1&capture=1${hash ? `#${hash}` : ''}`;
  document.body.append(frame);
  try {
    let canvas = null;
    for (let attempt = 0; attempt < 60 && !canvas; attempt += 1) {
      await wait(250);
      canvas = frame.contentDocument?.querySelector('canvas');
    }
    if (!canvas) return null;
    await wait(2500);
    const webp = await canvasBlob(canvas, 'image/webp', 0.82);
    if (webp?.type === 'image/webp' && webp.size > 2000) return webp;
    const jpeg = await canvasBlob(canvas, 'image/jpeg', 0.86);
    return jpeg?.size > 2000 ? jpeg : null;
  } finally {
    frame.remove();
  }
}

export function startPlanSnapshot(preview) {
  if (!preview?.drawingPath || !preview.token || typeof document === 'undefined') return;
  (async () => {
    try {
      const blob = await captureFrame(preview.drawingPath);
      if (!blob) return;
      await fetch('/api/public-plans?snapshot=save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recordId: preview.recordId, quoteId: preview.quoteId, token: preview.token, image: await blobBase64(blob) }),
        keepalive: blob.size < 48000,
      });
    } catch {
      // The gallery shows the live 3D drawing when no snapshot was saved.
    }
  })();
}
