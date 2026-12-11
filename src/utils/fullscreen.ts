export function isBrowserFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as any;
  return Boolean(
    doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.mozFullScreenElement ||
      doc.msFullscreenElement
  );
}

export function enterBrowserFullscreen(): void {
  if (typeof document === 'undefined') return;
  try {
    if (isBrowserFullscreen()) return;
    const el = document.documentElement as any;
    const req =
      el.requestFullscreen ||
      el.webkitRequestFullscreen ||
      el.mozRequestFullScreen ||
      el.msRequestFullscreen;
    if (typeof req === 'function') {
      const promise = req.call(el);
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {});
      }
    }
  } catch {
    // Gracefully fall back to full-viewport CSS mode if iframe blocks native fullscreen
  }
}

export function exitBrowserFullscreen(): void {
  if (typeof document === 'undefined') return;
  try {
    if (!isBrowserFullscreen()) return;
    const doc = document as any;
    const exit =
      doc.exitFullscreen ||
      doc.webkitExitFullscreen ||
      doc.mozCancelFullScreen ||
      doc.msExitFullscreen;
    if (typeof exit === 'function') {
      const promise = exit.call(doc);
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {});
      }
    }
  } catch {}
}
