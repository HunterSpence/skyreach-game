export type Child = Node | string | false | null | undefined;

/** Tiny element builder: `class`, `tid` (data-testid), `onClick`-style listeners, everything else is an attribute. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'tid') el.setAttribute('data-testid', String(v));
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) el.append(c);
  return el;
}

export const setText = (el: Node, s: string): void => {
  if (el.textContent !== s) el.textContent = s;
};
export const setShown = (el: HTMLElement, on: boolean): void => {
  if (el.hidden === on) el.hidden = !on;
};
/** Replays a CSS animation class with no forced layout: alternates `cls` and `cls-2` (style.css gives both the same motion). */
export function replay(el: Element, cls: string): void {
  const alt = `${cls}-2`;
  const next = el.classList.contains(cls) ? alt : cls;
  el.classList.remove(cls, alt);
  el.classList.add(next);
}
export const setAttr = (el: Element, k: string, v: string | null): void => {
  if (v === null) el.removeAttribute(k);
  else if (el.getAttribute(k) !== v) el.setAttribute(k, v);
};

export function clock(sec: number): string {
  const t = Math.max(0, Math.ceil(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
export function span(seconds: number): string {
  const t = Math.max(0, Math.round(seconds));
  const d = Math.floor(t / 86400), hr = Math.floor((t % 86400) / 3600), mi = Math.floor((t % 3600) / 60);
  if (d) return `${d} d ${hr} h`;
  if (hr) return `${hr} h ${mi} m`;
  if (mi) return `${mi} m ${t % 60} s`;
  return `${t} s`;
}
