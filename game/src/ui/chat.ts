/** Global chat: the Chat tab panel (`mountChat`) and the battle-focus ticker (`mountChatTicker`). Both render one shared hub: ONE poller per
 *  channel, so the tab and the ticker never poll twice. Channels: Global, and Clan (only while you are in one).
 *  `enabled` = the host's chat endpoints are reachable in this build (false on vite preview / dev unless ?chat=1): then the panel is a
 *  friendly note, the ticker renders nothing, and nothing is requested. All logic lives in app/chat-client.ts; this file renders state.
 *  Message text only ever goes in through a Text node (h() appends strings with Element.append): there is no innerHTML here. */
import './chat.css';
import { CHAT_TID, ChatClient, KEYBOARD_MIN_PX, MAX_CHARS, hueOf, keyboardInset, keyboardLift, prettyName, relTime } from '../app/chat-client';
import type { ChatMsg, ChatState } from '../app/chat-client';
import { getSocial, realDeps, tagged } from '../app/social-client';
import type { SocialStore } from '../app/social-client';
import { emblemEl, nameEditor, showPlayerCard } from './clan';
import { IDENT_TID, openIdentityScreen, paintName, portraitEl, titleEl } from './identity';
import type { Ident } from './identity';
import { h, setShown, setText } from './dom';

export { CHAT_TID };
export { playerCard, showPlayerCard } from './clan'; // the player card builder (Challenge calls ChatOpts.onPlayer): reused by the PvP slice

export interface ChatHandle {
  /** The panel root: the shell places it in the Chat tab's panel slot. */
  el: HTMLElement;
  /** The Chat tab became visible: start fast polling, mark everything read, focus nothing (no keyboard pop). */
  show(): void;
  /** The Chat tab was left: slow polling for the unread badge only. */
  hide(): void;
  /** Called with the unread count whenever it changes (0 after show()). Counts both channels and unseen clan invites. */
  onUnread(cb: (n: number) => void): void;
}

export interface ChatOpts {
  enabled: boolean;
  /** The player card's Challenge button: tapping any sender name (in the tab or the ticker) opens the card, and Challenge calls this with the display name. */
  onPlayer?: (displayName: string) => void;
}

export const CHAT_TEXT = {
  off: 'Chat works on the shared Skyreach link.',
  empty: 'Say hi to your fellow climbers',
  emptyClan: 'No clan messages yet. Say hi to your clan.',
  loading: 'Loading chat…',
  offline: 'Offline. Retrying…',
  unauth: 'Log in again on the Skyreach link.',
  slow: 'Slow down a little.',
  invalid: 'That message could not be sent.',
  kept: 'Offline. Your message is still in the box.',
  pill: 'New messages',
} as const;

type Channel = 'global' | 'clan';
const SEEN_KEY = 'skyreach.chat.seen';
// The clan channel's marker is "<clan id>:<message id>": a new clan starts from its own baseline.
const readSeen = (ch: Channel, clanId: number | null): number | null => {
  try {
    const raw = localStorage.getItem(ch === 'clan' ? `${SEEN_KEY}.clan` : SEEN_KEY);
    if (raw === null) return null;
    if (ch === 'global') return Number.isFinite(Number(raw)) ? Number(raw) : null;
    const [c, id] = raw.split(':').map(Number);
    return c === clanId && Number.isFinite(id) ? id : null;
  } catch { return null; }
};
const writeSeen = (ch: Channel, clanId: number | null, id: number): void => {
  try { localStorage.setItem(ch === 'clan' ? `${SEEN_KEY}.clan` : SEEN_KEY, ch === 'clan' ? `${clanId}:${id}` : String(id)); } catch { /* private mode: the badge restarts from now */ }
};

// ---------- the hub: one poller per channel, shared by the tab and the ticker ----------
interface Hub {
  store: SocialStore;
  global: ChatClient;
  clan: ChatClient | null;
  active: Channel;
  chatShown: boolean;
  tickerShown: boolean;
  listeners: Set<() => void>;
  emit(): void;
  sync(): void;
  unread(): number;
}
let hub: Hub | null = null;

function getHub(): Hub {
  if (hub) return hub;
  const deps = realDeps(), store = getSocial();
  let clanId: number | null = null;
  const hb: Hub = {
    store, global: null as unknown as ChatClient, clan: null, active: 'global', chatShown: false, tickerShown: false, listeners: new Set(),
    emit() { for (const l of this.listeners) l(); },
    sync() {
      const vis = !document.hidden;
      this.global.setView(this.tickerShown || (this.chatShown && this.active === 'global'), vis);
      this.clan?.setView(this.chatShown && this.active === 'clan', vis);
      store.setVisible(vis);
    },
    unread() { return this.global.state.unread + (this.clan?.state.unread ?? 0) + store.unseenInvites; },
  };
  hb.global = new ChatClient(deps, { channel: 'global', seen: readSeen('global', null), onChange: () => hb.emit(), onSeen: (id) => writeSeen('global', null, id) });
  const followClan = (): void => { // a clan channel exists exactly while the host says you are in a clan
    const id = store.state.clan?.id ?? null;
    if (id === clanId) return;
    hb.clan?.dispose();
    clanId = id;
    hb.clan = id === null ? null : new ChatClient(deps, { channel: 'clan', seen: readSeen('clan', id), onChange: () => hb.emit(), onSeen: (m) => writeSeen('clan', id, m) });
    if (id === null && hb.active === 'clan') hb.active = 'global';
    hb.sync();
  };
  store.on(() => { followClan(); hb.emit(); });
  document.addEventListener('visibilitychange', () => hb.sync());
  window.addEventListener('pageshow', () => hb.sync());
  hub = hb;
  hb.sync();
  return hb;
}

const labelOf = (m: ChatMsg): string => tagged(m.tag, m.displayName ?? prettyName(m.player));
const nameOf = (m: ChatMsg): string => m.displayName ?? prettyName(m.player);
/** A sender name as a button (opens the player card): their portrait, a slot for the clan emblem, the name in their name colour and
 *  (in the Chat tab) their title plaque. */
function nameButton(cls: string, tid: string | undefined, m: ChatMsg, store: SocialStore, open: () => void, withTitle = false): HTMLElement {
  const slot = h('span', { class: 'emb-slot' });
  const nm = h('span', { class: 'nm' }, labelOf(m));
  const b = h('button', { class: cls, type: 'button', tid, 'data-tag': m.tag ?? null, 'aria-label': `${nameOf(m)}: player card`, onClick: (e: Event) => { e.stopPropagation(); open(); } },
    portraitEl(m.ident?.portraitId, { size: withTitle ? 20 : 16, seed: m.player, label: '', cls: 'chat-av' }), slot, nm, withTitle ? titleEl(m.ident, 'chat-title') : null);
  hueStyle(b, m);
  paintName(nm, m.ident);
  decorate(b, store);
  return b;
}
/** My own rows follow my identity as soon as I change it (other players' rows update with their next messages). */
function reIdent(b: HTMLElement, ident: Ident | null | undefined, withTitle: boolean): void {
  b.querySelector('.chat-av')?.replaceWith(portraitEl(ident?.portraitId, { size: withTitle ? 20 : 16, seed: b.closest<HTMLElement>('[data-player]')?.dataset.player ?? '', label: '', cls: 'chat-av' }));
  b.querySelector(`[data-testid="${IDENT_TID.title}"]`)?.remove();
  const t = withTitle ? titleEl(ident, 'chat-title') : null;
  if (t) b.append(t);
  paintName(b.querySelector<HTMLElement>('.nm')!, ident);
}
/** Put the clan's emblem before the name when we know it (and ask for the clan list, at most once a minute, when we do not). */
function decorate(b: HTMLElement, store: SocialStore): void {
  const tag = b.dataset.tag;
  if (!tag) return;
  const e = store.emblems.get(tag), slot = b.firstElementChild as HTMLElement;
  if (e && slot.dataset.v !== String(store.emblemsVersion)) { slot.dataset.v = String(store.emblemsVersion); slot.replaceChildren(emblemEl(e, 14)); } else if (!e) void store.ensureEmblems();
}
const hueStyle = (el: HTMLElement, m: ChatMsg): void => { el.style.setProperty('--h', String(hueOf(m.player))); };

/** The one line that explains why chat is not behaving normally, most important first. */
function noteFor(s: ChatState, flash: string | null, now: number): { text: string; warn: boolean } | null {
  if (s.status === 'unauth') return { text: CHAT_TEXT.unauth, warn: true };
  if (s.status === 'off') return { text: CHAT_TEXT.off, warn: false };
  if (s.slowUntil > now) return { text: CHAT_TEXT.slow, warn: false };
  if (flash) return { text: flash, warn: true };
  if (s.status === 'offline') return { text: CHAT_TEXT.offline, warn: true };
  return null;
}

/** Send what is in `input` through `client`; keeps the text unless it was sent. `say` shows a short-lived note. */
async function submitFrom(input: HTMLInputElement, client: ChatClient, say: (t: string) => void): Promise<boolean> {
  const text = input.value;
  if (!text.trim()) return false;
  const res = await client.send(text);
  if (res.ok) { if (input.value === text) input.value = ''; return true; }
  if (res.reason === 'invalid') say(CHAT_TEXT.invalid);
  else if (res.reason === 'offline') say(CHAT_TEXT.kept);
  // slow / unauth / off are shown from the client state; empty / busy need no words
  return false;
}

// The list keeps only the newest ROWS_MAX rows in the DOM (the client state holds more): a long chat never grows the page.
const TIME_REFRESH_MS = 30_000, FLASH_MS = 4000, BOTTOM_SLACK_PX = 32, ROWS_MAX = 100;

// ---------- the Chat tab ----------
export function mountChat(opts: ChatOpts): ChatHandle {
  if (!opts.enabled) {
    const note = h('p', { class: 'chat-off', tid: CHAT_TID.note }, CHAT_TEXT.off);
    return { el: h('div', { class: 'chat chat-disabled', tid: CHAT_TID.panel }, note), show: () => undefined, hide: () => undefined, onUnread: () => undefined };
  }
  const hb = getHub(), store = hb.store;

  const chanG = h('button', { class: 'chat-chan', type: 'button', tid: CHAT_TID.chanGlobal, onClick: () => setActive('global') }, 'Global');
  const chanC = h('button', { class: 'chat-chan', type: 'button', tid: CHAT_TID.chanClan, onClick: () => setActive('clan') }, 'Clan');
  const idBtn = h('button', { class: 'chat-idbtn', type: 'button', tid: `chat-${IDENT_TID.open}`, title: 'Titles & Portraits', 'aria-label': 'Titles and portraits', onClick: () => openIdentityScreen() }, '\u2726');
  const head = h('div', { class: 'chat-head' }, h('div', { class: 'chat-chans', role: 'group', 'aria-label': 'Channel' }, chanG, chanC), nameEditor(store, 'chat-'), idBtn);
  const note = h('div', { class: 'chat-note', role: 'status', tid: CHAT_TID.note });
  const empty = h('p', { class: 'chat-empty' });
  const list = h('div', { class: 'chat-list', role: 'log', 'aria-live': 'polite', 'aria-label': 'Chat messages', tid: CHAT_TID.list }, empty);
  const pill = h('button', { class: 'chat-pill', type: 'button', tid: CHAT_TID.pill }, CHAT_TEXT.pill);
  const main = h('div', { class: 'chat-main' }, list, pill);
  const input = h('input', {
    class: 'chat-input', type: 'text', maxlength: MAX_CHARS, enterkeyhint: 'send', autocomplete: 'off', autocapitalize: 'sentences',
    placeholder: 'Message', 'aria-label': 'Message', tid: CHAT_TID.input,
  });
  // pointerdown is cancelled so tapping Send does not blur the field: the iOS keyboard stays up for the next message.
  const send = h('button', { class: 'chat-send', type: 'submit', tid: CHAT_TID.send, onPointerDown: (e: Event) => e.preventDefault() }, 'Send');
  const form = h('form', { class: 'chat-form', novalidate: true }, input, send);
  const el = h('div', { class: 'chat', tid: CHAT_TID.panel }, head, note, main, form);

  let rendered = 0; // highest message id in the DOM, for the active channel
  let renderedFor: Channel = 'global';
  let unreadCb: ((n: number) => void) | null = null;
  let lastUnread = -1;
  let flash: { text: string; until: number } | null = null;
  let flashTimer: number | undefined;
  let timeTimer: number | undefined;
  let names = ''; // my "[TAG] Name", to relabel my own rows when it changes
  let myIdent = ''; // my identity, to restyle my own rows when it changes
  let emblemsSeen = -1;

  const client = (): ChatClient => (hb.active === 'clan' && hb.clan ? hb.clan : hb.global);
  const atBottom = (): boolean => list.scrollHeight - list.scrollTop - list.clientHeight < BOTTOM_SLACK_PX;
  const toBottom = (): void => { list.scrollTop = list.scrollHeight; pill.hidden = true; };

  function setActive(c: Channel): void {
    if (c === hb.active || (c === 'clan' && !hb.clan)) return;
    hb.active = c;
    hb.sync();
    hb.emit();
    requestAnimationFrame(toBottom);
  }

  function row(m: ChatMsg, own: boolean): HTMLElement {
    const name = nameButton('chat-name', CHAT_TID.name, m, store, () => showPlayerCard({ displayName: nameOf(m), tag: m.tag ?? null, classId: null, bestFloor: null, own: own || undefined, ident: m.ident ?? null }, opts.onPlayer), true);
    const time = h('time', { class: 'chat-time', 'data-at': String(m.at) }, relTime(m.at, Date.now()));
    return h('div', { class: 'chat-msg', tid: CHAT_TID.msg, 'data-id': String(m.id), 'data-player': m.player, 'data-own': own ? '1' : null },
      h('div', { class: 'chat-meta' }, name, time), h('div', { class: 'chat-text' }, m.text));
  }

  function render(): void {
    const c = client(), s = c.state, now = Date.now();
    // header: the Clan tab exists only while you are in a clan; the other channel shows its unread count
    setShown(chanC, !!hb.clan);
    chanG.setAttribute('aria-pressed', String(hb.active === 'global'));
    chanC.setAttribute('aria-pressed', String(hb.active === 'clan'));
    setText(chanG, hb.active === 'clan' && hb.global.state.unread ? `Global · ${hb.global.state.unread}` : 'Global');
    setText(chanC, hb.active === 'global' && hb.clan?.state.unread ? `Clan · ${hb.clan.state.unread}` : 'Clan');
    // switching channel starts the list over
    if (renderedFor !== hb.active) { list.replaceChildren(empty); rendered = 0; renderedFor = hb.active; }
    // my own rows follow a rename / clan change
    const me = store.state.profile, mine = me ? tagged(me.tag, me.displayName) : '';
    if (mine !== names) {
      names = mine;
      if (mine) for (const r of list.querySelectorAll<HTMLElement>('.chat-msg[data-own] .chat-name .nm')) setText(r, mine);
    }
    const idSig = JSON.stringify(me?.ident ?? null);
    if (me && idSig !== myIdent) {
      const first = myIdent === '';
      myIdent = idSig;
      if (!first) for (const b of list.querySelectorAll<HTMLElement>('.chat-msg[data-own] .chat-name')) reIdent(b, me.ident, true);
    }
    if (emblemsSeen !== store.emblemsVersion) { emblemsSeen = store.emblemsVersion; for (const b of list.querySelectorAll<HTMLElement>('.chat-name[data-tag]')) decorate(b, store); }
    // messages: append only what the DOM does not have yet
    let from = s.msgs.length; // ids ascend: walk back from the end, so a poll with nothing new costs one comparison
    while (from > 0 && s.msgs[from - 1].id > rendered) from--;
    const fresh = s.msgs.slice(Math.max(from, s.msgs.length - ROWS_MAX));
    if (fresh.length) {
      const stick = !hb.chatShown || atBottom() || fresh.every((m) => m.player === s.player);
      for (const m of fresh) list.append(row(m, m.player === s.player));
      rendered = fresh[fresh.length - 1].id;
      while (list.childElementCount > ROWS_MAX + 1) list.children[1].remove();
      if (stick) toBottom();
      else pill.hidden = false;
    }
    const none = s.msgs.length === 0;
    setShown(empty, none && s.status !== 'unauth' && s.status !== 'off');
    setText(empty, s.status === 'ready' ? (hb.active === 'clan' ? CHAT_TEXT.emptyClan : CHAT_TEXT.empty) : CHAT_TEXT.loading);
    if (flash && flash.until <= now) flash = null;
    const n = noteFor(s, flash?.text ?? null, now);
    setShown(note, !!n);
    if (n) { setText(note, n.text); note.dataset.kind = n.warn ? 'warn' : 'info'; }
    const dead = s.status === 'unauth' || s.status === 'off';
    input.disabled = dead;
    send.disabled = dead || s.sending;
    // the shell's badge: 0 while this tab is open
    const total = hb.chatShown ? 0 : hb.unread();
    if (total !== lastUnread) { lastUnread = total; unreadCb?.(total); }
  }
  hb.listeners.add(render);

  function say(text: string): void {
    flash = { text, until: Date.now() + FLASH_MS };
    window.clearTimeout(flashTimer);
    flashTimer = window.setTimeout(render, FLASH_MS + 20);
    render();
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); void submitFrom(input, client(), say).then((ok) => { if (ok) toBottom(); }); });
  pill.addEventListener('click', toBottom);
  list.addEventListener('scroll', () => { if (atBottom()) pill.hidden = true; }, { passive: true });

  // iOS: the keyboard covers the bottom of the layout viewport, so while it is up the panel becomes an overlay exactly as big as
  // the visible area (see .chat-kb in chat.css): the list shrinks, the input stays on screen.
  const vv = window.visualViewport;
  function fitKeyboard(): void {
    if (!vv) return;
    const on = hb.chatShown && keyboardInset(innerHeight, vv.height, vv.offsetTop) >= KEYBOARD_MIN_PX, was = el.classList.contains('chat-kb');
    el.classList.toggle('chat-kb', on);
    if (on) { el.style.top = `${vv.offsetTop}px`; el.style.height = `${vv.height}px`; } else if (was) { el.style.removeProperty('top'); el.style.removeProperty('height'); }
    if (on !== was) requestAnimationFrame(toBottom);
  }
  vv?.addEventListener('resize', fitKeyboard);
  vv?.addEventListener('scroll', fitKeyboard);
  input.addEventListener('focus', () => window.setTimeout(fitKeyboard, 300)); // the keyboard animates in
  input.addEventListener('blur', () => window.setTimeout(fitKeyboard, 150));

  const refreshTimes = (): void => {
    const now = Date.now();
    for (const t of list.querySelectorAll<HTMLElement>('time.chat-time')) setText(t, relTime(Number(t.dataset.at), now));
  };

  render();
  return {
    el,
    show() {
      hb.chatShown = true;
      store.markInvitesSeen();
      hb.sync();
      render();
      refreshTimes();
      window.clearInterval(timeTimer);
      timeTimer = window.setInterval(refreshTimes, TIME_REFRESH_MS);
      requestAnimationFrame(() => { toBottom(); fitKeyboard(); }); // the panel had no height while hidden
    },
    hide() {
      hb.chatShown = false;
      window.clearInterval(timeTimer);
      input.blur();
      fitKeyboard();
      hb.sync();
      render();
    },
    onUnread(cb) { unreadCb = cb; if (lastUnread > 0) cb(lastUnread); },
  };
}

// ---------- the battle-focus ticker ----------
const TICKER_LINES = 3;

/** A strip with the newest global messages; tap it to type. Shares the global poller with the Chat tab. */
export function mountChatTicker(opts: ChatOpts): { el: HTMLElement; show(): void; hide(): void } {
  if (!opts.enabled) {
    const off = h('div', { class: 'chat-ticker', tid: CHAT_TID.ticker });
    off.hidden = true;
    return { el: off, show: () => undefined, hide: () => undefined };
  }
  const hb = getHub();
  const lines = h('div', { class: 'tk-lines', role: 'button', tabindex: '0', 'aria-label': 'Latest chat messages. Tap to write.' });
  const note = h('p', { class: 'tk-note', role: 'status' });
  const input = h('input', { class: 'tk-input', type: 'text', maxlength: MAX_CHARS, enterkeyhint: 'send', autocomplete: 'off', autocapitalize: 'sentences', placeholder: 'Message', 'aria-label': 'Message', tid: CHAT_TID.tickerInput });
  const send = h('button', { class: 'tk-send', type: 'submit', tid: CHAT_TID.tickerSend, onPointerDown: (e: Event) => e.preventDefault() }, 'Send');
  const form = h('form', { class: 'tk-form', novalidate: true }, input, send);
  form.hidden = true;
  const el = h('div', { class: 'chat-ticker', tid: CHAT_TID.ticker }, lines, note, form);

  const nodes = new Map<number, HTMLElement>();
  let expanded = false;
  let flash: { text: string; until: number } | null = null;
  let flashTimer: number | undefined;
  let lift = 0;
  let emblemsSeen = -1;

  function render(): void {
    const s = hb.global.state, now = Date.now();
    const last = s.msgs.slice(-TICKER_LINES);
    for (const [id, n] of nodes) if (!last.some((m) => m.id === id)) { n.remove(); nodes.delete(id); }
    last.forEach((m, i) => {
      let n = nodes.get(m.id);
      if (!n) {
        const name = nameButton('tk-name', undefined, m, hb.store, () => showPlayerCard({ displayName: nameOf(m), tag: m.tag ?? null, classId: null, bestFloor: null, own: m.player === s.player || undefined, ident: m.ident ?? null }, opts.onPlayer));
        n = h('div', { class: 'tk-line tk-new', tid: CHAT_TID.tickerLine, 'data-id': String(m.id) }, name, h('span', { class: 'tk-text' }, m.text));
        nodes.set(m.id, n);
      }
      n.dataset.age = String(last.length - 1 - i); // 0 = newest: full strength, older lines fade
      if (lines.children[i] !== n) lines.insertBefore(n, lines.children[i] ?? null);
    });
    if (emblemsSeen !== hb.store.emblemsVersion) { emblemsSeen = hb.store.emblemsVersion; for (const b of lines.querySelectorAll<HTMLElement>('.tk-name[data-tag]')) decorate(b, hb.store); }
    if (flash && flash.until <= now) flash = null;
    const nt = noteFor(s, flash?.text ?? null, now);
    // collapsed: a note only replaces an empty strip; expanded: it always shows above the input
    const text = nt ? nt.text : !last.length && s.status === 'ready' ? CHAT_TEXT.empty : '';
    setShown(note, !!text && (expanded || !last.length || !!nt));
    setText(note, text);
    const dead = s.status === 'unauth' || s.status === 'off';
    input.disabled = dead;
    send.disabled = dead || s.sending;
    el.dataset.expanded = expanded ? '1' : '';
  }
  hb.listeners.add(render);

  function say(text: string): void {
    flash = { text, until: Date.now() + FLASH_MS };
    window.clearTimeout(flashTimer);
    flashTimer = window.setTimeout(render, FLASH_MS + 20);
    render();
  }
  function expand(): void { expanded = true; form.hidden = false; render(); input.focus(); }
  function collapse(): void { expanded = false; form.hidden = true; input.blur(); render(); fitKeyboard(); }
  lines.addEventListener('click', expand);
  lines.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expand(); } });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') collapse(); });
  // leaving the field with nothing typed folds the strip back up (Send keeps focus, so a send never folds it)
  input.addEventListener('blur', () => window.setTimeout(() => { if (expanded && !input.value && document.activeElement !== input && document.activeElement !== send) collapse(); }, 200));
  form.addEventListener('submit', (e) => { e.preventDefault(); void submitFrom(input, hb.global, say); });

  // the keyboard must never hide the input: lift the whole strip by what the keyboard covers (it floats over the battle, so it can move)
  const vv = window.visualViewport;
  function fitKeyboard(): void {
    if (!vv) return;
    const next = expanded ? keyboardLift(lift, el.getBoundingClientRect().bottom, vv.offsetTop + vv.height) : 0;
    if (next === lift) return;
    lift = next;
    el.style.transform = lift ? `translateY(${-lift}px)` : '';
  }
  vv?.addEventListener('resize', fitKeyboard);
  vv?.addEventListener('scroll', fitKeyboard);
  input.addEventListener('focus', () => window.setTimeout(fitKeyboard, 300));

  render();
  return {
    el,
    show() { hb.tickerShown = true; hb.sync(); render(); },
    hide() { hb.tickerShown = false; if (expanded) collapse(); hb.sync(); },
  };
}
