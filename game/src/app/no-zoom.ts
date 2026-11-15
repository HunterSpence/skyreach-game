/** Hunter order 93: "I double click, and I guess because its a browser it zooms in". The CSS half lives at the end of style.css:
 *  touch-action does not carry across a scroll container (the upgrade list, sheets), so every element gets `pan-x pan-y`, which
 *  keeps scrolling but drops double-tap and pinch zoom. Safari still pinch-zooms through its own gesture events, cancelled here.
 *  No touchend trick: cancelling a second quick tap would also swallow its click, and rapid taps on +1 buttons must all count. */
export function blockBrowserZoom(doc: Document = document): void {
  const stop = (e: Event): void => { if (e.cancelable) e.preventDefault(); };
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) doc.addEventListener(t, stop, { passive: false });
  doc.addEventListener('dblclick', stop, { passive: false });
}
