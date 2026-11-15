/** Global chat client logic (host contract: tools/serve/serve.mjs header). Pure: `fetch` and the timers are injected, so
 *  tests/unit/chat.test.ts drives it with a fake clock. No DOM here; ui/chat.ts renders `state`.
 *  Polling: every 3 s while the Chat tab is shown, every 20 s while another tab is shown (badge only), none while the page
 *  is hidden; a wake (page visible again, tab opened) polls at once. Errors back off; 401 and "no chat here" stop the polling. */
import { cleanIdent, type Ident } from '../core/identity';

/** `displayName` / `tag` (the author's current display name and clan tag) come from the host; older hosts omit them. */
/** ident: the sender's CURRENT identity cosmetics (portrait, title, name colour, season frame), resolved by the host at read time. */
export interface ChatMsg { id: number; at: number; player: string; text: string; displayName?: string; tag?: string | null; ident?: Ident | null }
/** Test ids of the chat panel and the battle-focus ticker (kept here, pure, so e2e specs can import them without the CSS). */
export const CHAT_TID = {
  panel: 'chat-panel', input: 'chat-input', send: 'chat-send', list: 'chat-list', msg: 'chat-msg', note: 'chat-note', pill: 'chat-pill',
  chanGlobal: 'chat-chan-global', chanClan: 'chat-chan-clan', name: 'chat-name', ticker: 'chat-ticker', tickerLine: 'chat-ticker-line', tickerInput: 'chat-ticker-input', tickerSend: 'chat-ticker-send',
} as const;
export type ChatStatus = 'loading' | 'ready' | 'offline' | 'unauth' | 'off';
export interface ChatState {
  player: string | null;
  msgs: ChatMsg[];
  /** Other players' messages since the last read; always 0 while the Chat tab is shown. */
  unread: number;
  status: ChatStatus;
  /** ms timestamp until which sending is refused (host 429); 0 = free to send. */
  slowUntil: number;
  sending: boolean;
}
export type SendResult =
  | { ok: true }
  | { ok: false; reason: 'empty' | 'busy' | 'unauth' | 'off' | 'invalid' | 'offline' }
  | { ok: false; reason: 'slow'; retryAfter: number };

type Res = { status: number; json(): Promise<unknown>; headers?: { get(name: string): string | null } };
export interface ChatDeps {
  fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Blob; signal?: AbortSignal; cache?: 'no-store'; credentials?: 'same-origin'; keepalive?: boolean }): Promise<Res>;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(h: unknown): void;
}
export interface ChatOpts {
  /** Last read message id from storage; null = never opened, so the first fetch is the baseline (nothing is "unread"). */
  seen: number | null;
  onChange(): void;
  onSeen(id: number): void;
  /** 'clan' polls the clan's private channel (/__chat?channel=clan). Default 'global'. */
  channel?: 'global' | 'clan';
}

export const URL_CHAT = '/__chat';
const urlOf = (channel: 'global' | 'clan' | undefined, after: number): string => {
  const q = [channel === 'clan' ? 'channel=clan' : '', after ? `after=${after}` : ''].filter(Boolean).join('&');
  return q ? `${URL_CHAT}?${q}` : URL_CHAT;
};
export const POLL_MS = { fast: 3000, slow: 20_000 } as const;
export const MAX_KEPT = 500, MAX_CHARS = 280, FETCH_TIMEOUT_MS = 10_000, BACKOFF_CAP_MS = 60_000;
export type PollMode = 'fast' | 'slow' | 'off';

export const pollMode = (shown: boolean, pageVisible: boolean): PollMode => (!pageVisible ? 'off' : shown ? 'fast' : 'slow');
/** Delay after `fails` failures in a row: base x2, x4, ... capped at a minute. */
export const backoffMs = (base: number, fails: number): number => (fails <= 0 ? base : Math.min(BACKOFF_CAP_MS, base * 2 ** Math.min(fails, 6)));

const validMsg = (m: unknown): m is ChatMsg => {
  const x = m as Partial<ChatMsg> | null;
  return !!x && Number.isInteger(x.id) && (x.id as number) > 0 && typeof x.text === 'string' && typeof x.player === 'string' && Number.isFinite(x.at);
};
/** Union by id, ascending, trimmed to the newest `cap`. Unknown or malformed entries are dropped; the first copy of an id wins. */
export function mergeMsgs(cur: readonly ChatMsg[], incoming: readonly unknown[], cap = MAX_KEPT): ChatMsg[] {
  if (!incoming.length) return cur as ChatMsg[]; // the common poll: nothing new, nothing allocated
  const byId = new Map<number, ChatMsg>(cur.map((m) => [m.id, m]));
  for (const m of incoming) if (validMsg(m) && !byId.has(m.id)) byId.set(m.id, { id: m.id, at: m.at, player: m.player.slice(0, 40), text: m.text.slice(0, MAX_CHARS * 4), displayName: typeof m.displayName === 'string' ? m.displayName.slice(0, 40) : undefined, tag: typeof m.tag === 'string' ? m.tag.slice(0, 8) : null, ident: cleanIdent(m.ident) });
  const all = [...byId.values()].sort((a, b) => a.id - b.id);
  return all.length > cap ? all.slice(all.length - cap) : all;
}

export const countUnread = (msgs: readonly ChatMsg[], seen: number | null, me: string | null): number =>
  seen === null ? 0 : msgs.reduce((n, m) => n + (m.id > seen && m.player !== me ? 1 : 0), 0);

/** "now", "5 m", "3 h", "2 d". */
export function relTime(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'now';
  if (s < 3570) return `${Math.max(1, Math.round(s / 60))} m`;
  if (s < 86_400 - 1800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86_400)} d`;
}

/** The host sends the sign-in slug ("cousin-joe"); show it as "Cousin Joe". */
export const prettyName = (slug: string): string => slug.replace(/-+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase()).trim() || slug;
/** A stable hue (0-359) per name, so a player keeps one colour. */
export function hueOf(name: string): number {
  let x = 2166136261;
  for (let i = 0; i < name.length; i++) x = Math.imul(x ^ name.charCodeAt(i), 16777619) >>> 0;
  return x % 360;
}

/** Pixels to lift the input row so it clears the on-screen keyboard. `cur` = the lift applied now (rect includes it), `rectBottom` =
 *  the row's bottom edge and `visBottom` = visualViewport.offsetTop + height, both in layout-viewport px. 0 once the keyboard is gone. */
export const keyboardLift = (cur: number, rectBottom: number, visBottom: number, margin = 6): number => Math.max(0, Math.round(cur + rectBottom + margin - visBottom));

/** How many px of the layout viewport the on-screen keyboard covers (iOS: the layout viewport keeps its size, the visual one shrinks). */
export const keyboardInset = (layoutH: number, visH: number, visTop: number): number => Math.max(0, Math.round(layoutH - visH - visTop));
export const KEYBOARD_MIN_PX = 120; // anything smaller is browser chrome moving, not a keyboard

export class ChatClient {
  readonly state: ChatState = { player: null, msgs: [], unread: 0, status: 'loading', slowUntil: 0, sending: false };
  private seen: number | null;
  private mode: PollMode = 'off';
  private shown = false;
  private timer: unknown = null;
  private slowTimer: unknown = null;
  private inflight = false;
  private halted = false;
  private disposed = false;
  private fails = 0;
  private retryMs = 0;

  constructor(private readonly d: ChatDeps, private readonly o: ChatOpts) { this.seen = o.seen; }

  /** The one entry point from the UI: is the Chat tab shown, is the page visible. */
  setView(shown: boolean, visible: boolean): void {
    if (this.disposed) return;
    const prev = this.mode;
    this.shown = shown;
    this.mode = pollMode(shown, visible);
    if (shown) this.markRead();
    if (this.mode === 'off') return this.stopTimer();
    if (this.mode === prev) return;
    if (prev === 'off' || this.mode === 'fast') { this.halted = false; this.fails = 0; this.retryMs = 0; this.stopTimer(); void this.poll(); } // wake
    else if (!this.inflight) this.schedule();
  }

  async poll(): Promise<void> {
    if (this.inflight || this.halted || this.mode === 'off') return;
    this.inflight = true;
    this.stopTimer();
    const last = this.state.msgs.length ? this.state.msgs[this.state.msgs.length - 1].id : 0;
    const ac = new AbortController();
    const t = this.d.setTimer(() => ac.abort(), FETCH_TIMEOUT_MS);
    try {
      const r = await this.d.fetch(urlOf(this.o.channel, last), { cache: 'no-store', credentials: 'same-origin', signal: ac.signal });
      if (r.status === 401) this.halt('unauth');
      else if (r.status === 403 || r.status === 404 || r.status === 405 || r.status === 501) this.halt('off'); // 403: not (or no longer) in that clan
      else if (r.status === 429) this.fail(false, await retryAfterMs(r)); // throttled, not offline: back off without the offline note
      else if (r.status !== 200) this.fail(true);
      else {
        const j = (await r.json()) as { player?: unknown; msgs?: unknown };
        if (typeof j?.player !== 'string' || !Array.isArray(j.msgs)) this.halt('off'); // a 200 that is not our JSON: this host has no chat
        else { this.fails = 0; this.retryMs = 0; this.state.player = j.player; this.state.status = 'ready'; this.merge(j.msgs); }
      }
    } catch (e) {
      if (e instanceof SyntaxError) this.halt('off'); // 200 with an HTML body (vite preview / dev server)
      else this.fail(true);
    } finally { this.d.clearTimer(t); this.inflight = false; }
    this.o.onChange();
    this.schedule();
  }

  async send(text: string): Promise<SendResult> {
    const t = text.trim();
    if (!t) return { ok: false, reason: 'empty' };
    if (this.state.sending) return { ok: false, reason: 'busy' };
    const wait = this.state.slowUntil - this.d.now();
    if (wait > 0) return { ok: false, reason: 'slow', retryAfter: Math.ceil(wait / 1000) };
    this.state.sending = true;
    this.o.onChange();
    const ac = new AbortController();
    const to = this.d.setTimer(() => ac.abort(), FETCH_TIMEOUT_MS);
    let out: SendResult;
    try {
      const r = await this.d.fetch(urlOf(this.o.channel, 0), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }), signal: ac.signal });
      if (r.status === 201) {
        const msg = ((await r.json().catch(() => null)) as { msg?: unknown } | null)?.msg;
        if (this.state.status === 'offline') this.state.status = 'ready';
        if (validMsg(msg)) { this.state.player = msg.player; this.merge([msg]); }
        out = { ok: true };
      } else if (r.status === 429) {
        const ms = await retryAfterMs(r);
        this.setSlow(ms || 2000);
        out = { ok: false, reason: 'slow', retryAfter: Math.ceil((ms || 2000) / 1000) };
      } else if (r.status === 401) { this.halt('unauth'); out = { ok: false, reason: 'unauth' }; }
      else if (r.status === 403 || r.status === 404 || r.status === 405) { this.halt('off'); out = { ok: false, reason: 'off' }; }
      else if (r.status === 400 || r.status === 413) out = { ok: false, reason: 'invalid' };
      else { this.state.status = 'offline'; out = { ok: false, reason: 'offline' }; }
    } catch {
      this.state.status = 'offline';
      out = { ok: false, reason: 'offline' };
    } finally { this.d.clearTimer(to); this.state.sending = false; }
    this.o.onChange();
    return out;
  }

  /** Stop for good (left the clan, view torn down). */
  dispose(): void { this.disposed = true; this.mode = 'off'; this.halted = true; this.stopTimer(); if (this.slowTimer !== null) this.d.clearTimer(this.slowTimer); }

  markRead(): void {
    const last = this.state.msgs.length ? this.state.msgs[this.state.msgs.length - 1].id : null;
    if (last !== null && last !== this.seen) { this.seen = last; this.o.onSeen(last); }
    this.state.unread = 0;
  }

  private merge(incoming: readonly unknown[]): void {
    this.state.msgs = mergeMsgs(this.state.msgs, incoming);
    if (this.seen === null) { this.seen = this.state.msgs.length ? this.state.msgs[this.state.msgs.length - 1].id : 0; this.o.onSeen(this.seen); } // first look: baseline
    if (this.shown) this.markRead();
    else this.state.unread = countUnread(this.state.msgs, this.seen, this.state.player);
  }

  private halt(s: 'unauth' | 'off'): void { this.state.status = s; this.halted = true; }
  private fail(offline: boolean, retryMs = 0): void { this.fails++; this.retryMs = retryMs; if (offline) this.state.status = 'offline'; }
  private setSlow(ms: number): void {
    this.state.slowUntil = this.d.now() + ms;
    if (this.slowTimer !== null) this.d.clearTimer(this.slowTimer);
    this.slowTimer = this.d.setTimer(() => { this.slowTimer = null; this.state.slowUntil = 0; this.o.onChange(); }, ms); // so the note clears itself
  }
  private stopTimer(): void { if (this.timer !== null) { this.d.clearTimer(this.timer); this.timer = null; } }
  private schedule(): void {
    this.stopTimer();
    if (this.halted || this.mode === 'off' || this.inflight) return;
    const base = POLL_MS[this.mode];
    this.timer = this.d.setTimer(() => { this.timer = null; void this.poll(); }, Math.max(backoffMs(base, this.fails), this.retryMs));
  }
}

async function retryAfterMs(r: Res): Promise<number> {
  try { const n = Number(((await r.json()) as { retryAfter?: unknown })?.retryAfter); return Number.isFinite(n) && n > 0 ? Math.min(n, 120) * 1000 : 0; } catch { return 0; }
}
