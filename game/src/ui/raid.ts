/** Sky Siege panel (clan raids): the lobby and the 30 s attack flow. Design: docs/design/2026-11-14-sky-siege.md.
 *  `mountRaid` builds the panel once; `show`/`hide` follow its tab; the badge counts claimable mail + an attack or Horn ready.
 *  Network rhythm (PERF-BUDGET): nothing while the page is hidden; 1.5 s polls only during an attack or while spectating one;
 *  the lobby refreshes every 10 s while it is on screen, the badge every 60 s otherwise; errors back off exponentially.
 *  The fight scene (and its Phaser code) is a separate chunk, loaded on the first attack. */
import './raid.css';
import { h, setAttr, setShown, setText, span } from './dom';
import { fetchManifest } from '../app/assets';
import { ASSET_BASE, type AssetManifest } from '../core/assets';
import {
  AppliedMail, AttackSim, BatchSender, CLASS_NAME, RaidDefense, bossPlan, FeedCursor, GhostPlayer, RAID_TID, badgeCount, bestClassFor, cacheProgress, exact, fmt, pct, platesLeft, pollDelay,
  raidApi, rewardText, type AttackRecap, type Fail, type Ghost, type Mail, type PartId, type RaidDeps, type RaidState, type RaidStats, type RewardItem,
} from '../app/raid-client';
import type { RaidAttackHandle } from '../battle/raid-scene';
import type * as Phaser from 'phaser';

export type { RaidStats, RewardItem } from '../app/raid-client';
export interface RaidOpts {
  /** The host's raid endpoints are reachable in this build (false on vite preview / dev). */
  enabled: boolean;
  /** The player's live stats (wired from the game view at merge). */
  stats: () => RaidStats;
  /** Badge count changes (same as the handle's onBadge). */
  onBadge?: (n: number) => void;
  /** Claimed rewards for the game to apply: gold {minutes} and embers (clanCoins/gearKey/badge are server-side; listed for toasts). */
  onClaim?: (items: RewardItem[]) => void;
  /** Reuse a running Phaser.Game for the fight (raid-scene.ts header); default: the fight makes and frees its own. */
  game?: () => Phaser.Game | null | undefined;
  manifest?: Promise<AssetManifest>;
  fetch?: RaidDeps['fetch'];
  reduceMotion?: () => boolean;
}
export interface RaidHandle { el: HTMLElement; show(): void; hide(): void; onBadge(cb: (n: number) => void): void; destroy(): void }

const PART_IDS: PartId[] = ['plating', 'frame', 'heartstone'];
const ERR: Record<string, string> = {
  not_allowed: 'Only the clan owner or an officer can sound a Horn.', no_horns: 'No Horns left this week. They return Monday 00:00 UTC.',
  siege_active: 'A Siege is already under way.', no_clan: 'Join or found a clan to take part in Sky Siege.', no_siege: 'No Siege right now.',
  no_charges: 'No Rally Charges left. They refill at the next 12 h mark.', in_attack: 'You are already in an attack.', coins: 'Not enough Clan Coins.', limit: 'Weekly limit reached.',
};
const errText = (f: Fail): string => (f.reason === 'offline' ? 'Offline. Try again in a moment.' : f.reason === 'unauth' ? 'Log in again to reach the Siege.'
  : f.reason === 'off' ? 'Sky Siege is not on this host.' : f.reason === 'busy' || f.reason === 'slow' ? 'The host is busy. Try again in a moment.' : ERR[f.error ?? ''] ?? 'That did not work.');
const store = { get: (): string | null => { try { return localStorage.getItem('sky-raid-applied'); } catch { return null; } }, set: (v: string): void => { try { localStorage.setItem('sky-raid-applied', v); } catch { /* blocked */ } } };
const clsName = (c: string | null): string => (c ? CLASS_NAME[c] ?? c : 'Climber');

export function mountRaid(opts: RaidOpts): RaidHandle {
  const api = raidApi({ fetch: opts.fetch ?? ((u, i) => fetch(u, i)) });
  const applied = new AppliedMail(store);
  const manifest = opts.manifest ?? fetchManifest();
  const badgeCbs = new Set<(n: number) => void>();
  if (opts.onBadge) badgeCbs.add(opts.onBadge);
  let state: RaidState | null = null, skew = 0, shown = false, errors = 0, timer = 0, tick = 0, badge = -1, busy = false, fighting = false, dead = false;
  const now = () => Date.now() + skew;

  // ---------- skeleton (built once; sections fill in place) ----------
  const note = h('p', { class: 'rd-note', tid: RAID_TID.note, hidden: true });
  const emblem = h('span', { class: 'rd-emblem', tid: RAID_TID.emblem, 'aria-hidden': 'true', hidden: true });
  const tierChip = h('span', { class: 'rd-chip' }), hornChip = h('span', { class: 'rd-chip' });
  const head = h('header', { class: 'rd-head' }, emblem, h('h3', {}, 'Sky Siege'), tierChip, hornChip);
  const sec = (cls: string, tid?: string) => h('section', { class: `rd-sec ${cls}`, tid });
  const boss = sec('rd-boss', RAID_TID.boss), act = sec('rd-act'), board = sec('rd-board', RAID_TID.board), track = sec('rd-track', RAID_TID.track);
  const chest = sec('rd-chest', RAID_TID.chest);
  const stars = sec('rd-stars', RAID_TID.stars), mail = sec('rd-mail', RAID_TID.mail), clan = sec('rd-clan', RAID_TID.altitude), last = sec('rd-last', RAID_TID.last);
  const toastEl = h('div', { class: 'rd-toast', tid: RAID_TID.toast, role: 'status', 'aria-live': 'polite' });
  const el = h('div', { class: 'raid', tid: RAID_TID.panel }, head, note, chest, boss, act, board, track, stars, mail, clan, last, toastEl);
  const keys = new Map<HTMLElement, string>();
  /** Re-render a section only when its data changed (no motion replays, no needless DOM work). */
  const fill = (s: HTMLElement, key: unknown, build: () => (Node | false | null | undefined)[]) => {
    const k = JSON.stringify(key);
    if (keys.get(s) === k) return;
    keys.set(s, k);
    s.replaceChildren(...build().filter((x): x is Node => !!x));
    setShown(s, s.childNodes.length > 0);
  };
  let toastT = 0;
  const toast = (msg: string) => { setText(toastEl, msg); toastEl.classList.remove('on'); void toastEl.offsetWidth; toastEl.classList.add('on'); clearTimeout(toastT); toastT = window.setTimeout(() => toastEl.classList.remove('on'), 2600); };

  // ---------- render ----------
  const bar = (frac: number, cls = '') => h('span', { class: `rd-bar ${cls}` }, h('i', { style: `transform:scaleX(${Math.max(0, Math.min(1, frac)).toFixed(4)})` }));
  const items = (list: RewardItem[]) => list.map((i) => rewardText(i)).join(' · ');
  function render(): void {
    const s = state;
    if (!opts.enabled) { setText(note, 'Sky Siege runs on the online host. Open the game from its link to join your clan.'); setShown(note, true); return; }
    if (!s) return;
    setShown(note, !s.clanId);
    if (!s.clanId) setText(note, 'Join or found a clan (Ranks → My clan) to take part in Sky Siege. Your mailbox still works.');
    setText(tierChip, s.tier ? `Tier ${s.tier.next}/${s.tier.max}` : 'No clan');
    setText(hornChip, s.horns ? `Horns ${s.horns.held}/${s.horns.max}` : '');
    setShown(hornChip, !!s.horns);
    const sg = s.siege;
    fill(boss, [sg && { ...sg, breaks: sg.breaks.length }, s.weather.id, s.tier?.next], () => {
      if (!s.clanId) return [];
      const w = h('p', { class: 'rd-weather', tid: RAID_TID.weather }, h('b', {}, s.weather.name), ` ${s.weather.text}`);
      if (!sg) return [h('div', { class: 'rd-boss-top' }, h('strong', {}, 'No Colossus yet'), h('span', { class: 'rd-dim' }, `Next: tier ${s.tier?.next ?? 1}`)),
        h('p', { class: 'rd-dim' }, 'An owner or officer sounds a Siege Horn to call one. Everyone then has 48 h to bring it down.'), w];
      const best = bestClassFor(sg.current, s.rules);
      return [
        h('div', { class: 'rd-boss-top' }, h('strong', {}, `${sg.name}`), h('span', { class: 'rd-chip hot' }, `Tier ${sg.tier}`), h('span', { class: 'rd-dim rd-ends', 'data-ends': String(sg.endsAt) }, '')),
        h('div', { class: 'rd-total' }, bar(sg.hp / sg.hpMax, 'total'), h('span', { class: 'rd-exact' }, `${exact(sg.hpMax - sg.hp)} / ${exact(sg.hpMax)} dealt`)),
        h('div', { class: 'rd-boss-body' }, h('div', { class: 'rd-art', 'data-part': sg.current ?? 'down', 'data-tier': String(sg.tier) }, h('img', { alt: '', 'data-guardian': String(sg.tier * 2).padStart(2, '0') })),
          h('div', { class: 'rd-parts' }, ...sg.parts.map((p) => h('div', { class: `rd-part${p.hp <= 0 ? ' broken' : ''}${p.id === sg.current ? ' cur' : ''}`, tid: RAID_TID.part(p.id), 'data-hp': String(p.hp) },
            h('span', { class: 'rd-pname' }, p.name), bar(p.hp / p.max, p.id), h('span', { class: 'rd-php' }, p.hp <= 0 ? 'broken' : fmt(p.hp)))),
          best ? h('p', { class: 'rd-hint' }, `${clsName(best)} hits the ${sg.parts.find((p) => p.id === sg.current)?.name} hardest.`) : null)),
        w,
      ];
    });
    paintBossArt();
    const ch = s.charges;
    fill(act, [ch?.left, ch?.cap, !!sg, s.canSound, s.role, s.attackers.map((a) => a.displayName), s.myAttack?.id], () => {
      if (!s.clanId || !ch) return [];
      const pips = h('span', { class: 'rd-pips', 'aria-label': `${ch.left} of ${ch.cap} Rally Charges` }, ...Array.from({ length: ch.cap }, (_, i) => h('i', { class: i < ch.left ? 'on' : '' })));
      const out: Node[] = [h('div', { class: 'rd-charges', tid: RAID_TID.charges }, h('span', {}, 'Rally Charges'), pips, h('span', { class: 'rd-dim rd-refill', 'data-at': String(ch.refillAt) }, ''))];
      if (sg) out.push(h('button', { class: 'rd-go', tid: RAID_TID.attack, disabled: ch.left < 1 || busy, onclick: () => void attack(false) }, ch.left < 1 ? 'No charges left' : 'Attack · 30 s'));
      else if (s.canSound) out.push(h('button', { class: 'rd-go horn', tid: RAID_TID.horn, disabled: busy, onclick: () => void sound() }, `Sound the Horn · tier ${s.tier?.next}`));
      else out.push(h('p', { class: 'rd-dim' }, s.horns?.held ? 'Waiting for the owner or an officer to sound a Horn.' : 'No Horns left this week. They return Monday 00:00 UTC.'));
      if (s.attackers.length) {
        out.push(h('div', { class: 'rd-live', tid: RAID_TID.live }, h('span', { class: 'rd-dot' }), h('span', {}, 'Fighting now:'), ...s.attackers.map((a) => h('span', { class: 'rd-who', style: `--c:${tint(a.classId)}` }, a.displayName))));
        if (sg) out.push(h('button', { class: 'rd-mini ghost', tid: RAID_TID.watch, onclick: () => void attack(true) }, 'Watch the fight'));
      }
      return out;
    });
    fill(board, [s.board, sg?.id], () => !sg || !s.board.length ? [] : [h('h4', {}, 'Contribution'),
      h('div', { class: 'rd-podium' }, ...[1, 0, 2].map((i) => s.board[i] ? h('div', { class: `rd-step p${i + 1}`, style: `--c:${tint(s.board[i].classId)}` },
        h('span', { class: 'rd-place' }, ['1st', '2nd', '3rd'][i]), h('span', { class: 'rd-name' }, s.board[i].displayName), h('span', { class: 'rd-dmg' }, fmt(s.board[i].damage))) : h('div', { class: `rd-step p${i + 1} empty` }))),
      h('ol', { class: 'rd-rows' }, ...s.board.slice(0, 30).map((r, i) => h('li', { class: `rd-row${r.me ? ' me' : ''}`, tid: RAID_TID.row },
      h('span', { class: 'rd-rank' }, String(i + 1)), h('span', { class: 'rd-cls', style: `--c:${tint(r.classId)}`, title: clsName(r.classId) }), h('span', { class: 'rd-name' }, r.displayName),
      h('span', { class: 'rd-dmg' }, fmt(r.damage)), h('span', { class: 'rd-share' }, pct(r.share)))))]);
    const cp = cacheProgress(s);
    fill(track, [s.caches?.reached, s.caches && Math.round(cp.next ? cp.next.progress * 50 : 50), sg?.id], () => {
      if (!sg || !s.caches) return [];
      return [h('h4', {}, `Summit Caches ${cp.reached}/${cp.total}`),
        h('div', { class: 'rd-nodes', style: `--n:${cp.total}` }, ...s.caches.track.map((t) => h('span', { class: `rd-node${t.i < cp.reached ? ' got' : ''}${cp.next?.i === t.i ? ' next' : ''}`, title: `${pct(t.share)}: ${items(t.items)}` },
          t.i === cp.next?.i ? h('i', { style: `transform:scaleY(${cp.next.progress.toFixed(3)})` }) : null))),
        h('p', { class: 'rd-dim' }, cp.next ? `Next at ${pct(s.caches.track[cp.next.i].share)} of the Colossus: ${items(s.caches.track[cp.next.i].items)}` : 'Every cache claimed. Legendary work.')];
    });
    fill(stars, [s.stars], () => !s.stars ? [] : [h('h4', {}, 'Clan Star Goals · this week'), h('ul', { class: 'rd-goals' }, ...s.stars.goals.map((g) => h('li', { class: g.done ? 'done' : '' },
      h('span', { class: 'rd-star' }, g.done ? '★' : '☆'), h('span', { class: 'rd-name' }, g.label), h('span', { class: 'rd-dim' }, g.done ? 'done' : `${Math.min(g.value, g.at)}/${g.at}`))))]);
    const open = s.mail.filter((m) => !m.claimedAt);
    // the Victory Chest (order 115): every attacker of a felled Colossus, downed or not, gets the full chest; shown big until claimed
    const vc = open.find((m) => m.kind === 'rally');
    fill(chest, [vc?.id, busy], () => !vc ? [] : [h('div', { class: 'rd-chest-glow', 'aria-hidden': 'true' }),
      h('div', { class: 'rd-chest-head' }, h('span', { class: 'rd-chest-lid', 'aria-hidden': 'true' }), h('div', {}, h('strong', {}, 'Victory Chest'), h('small', {}, vc.title.replace(/^Victory Chest: /, '')))),
      h('p', { class: 'rd-chest-sub' }, 'The Colossus fell. Everyone who attacked it shares the spoils, even if they went down.'),
      h('ul', { class: 'rd-chest-items' }, ...vc.items.map((i, n) => h('li', { class: `k-${i.kind}`, style: `--i:${n}` }, rewardText(i)))),
      h('button', { class: 'rd-go rd-chest-claim', tid: RAID_TID.chestClaim, disabled: busy, onclick: () => void claim([vc.id]) }, 'Claim the chest')]);
    fill(mail, [s.mail.map((m) => [m.id, !!m.claimedAt]), busy], () => [h('div', { class: 'rd-mailhead' }, h('h4', {}, `Mailbox${open.length ? ` · ${open.length}` : ''}`),
      open.length ? h('button', { class: 'rd-mini', tid: RAID_TID.claimAll, disabled: busy, onclick: () => void claim() }, 'Claim all') : null),
      s.mail.length ? h('ul', { class: 'rd-rows' }, ...s.mail.slice(0, 40).map((m: Mail) => h('li', { class: `rd-mailrow${m.claimedAt ? ' done' : ''}`, tid: RAID_TID.mailRow, 'data-id': m.id },
        h('span', { class: 'rd-mt' }, h('b', {}, m.title), h('small', {}, items(m.items))),
        m.claimedAt ? h('span', { class: 'rd-dim' }, 'claimed') : h('button', { class: 'rd-mini', tid: RAID_TID.claim, disabled: busy, onclick: () => void claim([m.id]) }, 'Claim'))))
        : h('p', { class: 'rd-dim' }, 'Rewards from Summit Caches, the Victory Chest and the shop arrive here.')]);
    fill(clan, [s.altitude, s.coins, s.shop, s.keys, s.badges, busy], () => {
      const al = s.altitude, out: Node[] = [];
      if (al) out.push(h('div', { class: 'rd-alt' }, h('h4', {}, `Clan Altitude ${al.level}`), h('span', { class: 'rd-dim' }, al.nextAt ? `${al.xp}/${al.nextAt} XP` : `${al.xp} XP · top level`)),
        bar(al.nextAt ? (al.xp - al.levelAt) / (al.nextAt - al.levelAt) : 1, 'alt'),
        h('p', { class: 'rd-dim' }, `Members up to ${al.memberCap} · ${al.officerSlots} officers · you today ${al.today}/${al.dailyCap}`));
      out.push(h('div', { class: 'rd-wallet' }, h('span', { tid: RAID_TID.coins }, `${s.coins}/${s.rules.coinCap} Clan Coins`),
        s.badges.topClimber || s.badges.skybreaker ? h('span', { class: 'rd-badges' }, s.badges.topClimber ? h('span', { class: 'rd-badge top' }, `Top Climber ×${s.badges.topClimber}`) : null, s.badges.skybreaker ? h('span', { class: 'rd-badge sky' }, `Skybreaker ×${s.badges.skybreaker}`) : null) : null));
      out.push(h('ul', { class: 'rd-shop' }, ...s.shop.map((it) => h('li', {}, h('span', { class: 'rd-mt' }, h('b', {}, it.name), h('small', {}, `${it.text} · ${it.bought}/${it.limit} this week`)),
        h('button', { class: 'rd-mini', tid: RAID_TID.buy(it.id), disabled: busy || it.bought >= it.limit || s.coins < it.price, onclick: () => void buy(it.id) }, `${it.price}`)))));
      return out;
    });
    fill(last, [s.last], () => !s.last ? [] : [h('h4', {}, s.last.status === 'cleared' ? `Last Siege: ${s.last.name} felled` : `Last Siege: ${s.last.name} withdrew`),
      h('p', { class: 'rd-dim' }, s.last.status === 'cleared' ? `Top Climber ${s.last.topClimber ?? '-'} · Skybreaker ${s.last.skybreaker ?? '-'}` : 'The 48 h ran out. Caches already earned stay yours.'),
      h('ol', { class: 'rd-rows' }, ...s.last.board.slice(0, 5).map((r, i) => h('li', { class: 'rd-row' }, h('span', { class: 'rd-rank' }, String(i + 1)), h('span', { class: 'rd-cls', style: `--c:${tint(r.classId)}` }), h('span', { class: 'rd-name' }, r.displayName), h('span', { class: 'rd-dmg' }, fmt(r.damage)))))]);
    clocks();
    const n = badgeCount(s);
    if (n !== badge) { badge = n; for (const cb of badgeCbs) cb(n); }
  }
  /** Countdowns (1 Hz while shown; text only on change). */
  function clocks(): void {
    for (const e of Array.from(el.querySelectorAll<HTMLElement>('[data-ends]'))) setText(e, `ends in ${span((Number(e.dataset.ends) - now()) / 1000)}`);
    for (const e of Array.from(el.querySelectorAll<HTMLElement>('[data-at]'))) setText(e, `refill in ${span((Number(e.dataset.at) - now()) / 1000)}`);
  }
  let art: AssetManifest | null = null;
  void manifest.then((m) => { art = m; paintBossArt(); }).catch(() => undefined);
  function paintBossArt(): void {
    const img = boss.querySelector<HTMLImageElement>('img[data-guardian]');
    if (!img || !art) return;
    const a = art.sprites[`guardian-${img.dataset.guardian}` as keyof AssetManifest['sprites']];
    if (a && !img.getAttribute('src')) img.src = ASSET_BASE + a.file;
  }
  const tint = (c: string | null): string => ({ breaker: '#ff7a4d', captain: '#ffc94d', seeker: '#48e0a4', stormcaller: '#9a86ff' } as Record<string, string>)[c ?? ''] ?? '#8ff5e6';

  /** The clan emblem from GET /__clan (slice-chat): an image, or a design spec drawn as a tinted shield with the tag. */
  let emblemFor: unknown = undefined;
  async function loadEmblem(): Promise<void> {
    if (!opts.enabled || !state?.clanId || emblemFor === state.clanId) return;
    emblemFor = state.clanId;
    try {
      const r = await (opts.fetch ?? ((u, i) => fetch(u, i)))('/__clan', { credentials: 'same-origin', cache: 'no-store' });
      const j = (await r.json()) as { clan?: { tag?: string; emblem?: { kind?: string; url?: string; spec?: Record<string, unknown> } } | null };
      const c = j.clan, e = c?.emblem;
      emblem.replaceChildren();
      if (e?.kind === 'image' && typeof e.url === 'string' && /^(\/|https:)/.test(e.url)) emblem.append(h('img', { src: e.url, alt: '' }));
      else if (c?.tag) {
        const sp = e?.spec ?? {}, col = (k: string) => (typeof sp[k] === 'string' && /^#[0-9a-f]{3,8}$/i.test(sp[k] as string) ? (sp[k] as string) : null);
        let hue = 0; for (const ch of c.tag) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
        emblem.style.setProperty('--e1', col('bg') ?? col('color') ?? `hsl(${hue} 70% 46%)`);
        emblem.style.setProperty('--e2', col('fg') ?? '#fff');
        emblem.append(h('b', {}, c.tag.slice(0, 4)));
      }
      setShown(emblem, emblem.childNodes.length > 0);
    } catch { emblemFor = undefined; }
  }

  // ---------- network ----------
  async function load(): Promise<void> {
    if (!opts.enabled || dead) return;
    const r = await api.state(0);
    if (!r.ok) { errors++; if (r.reason !== 'offline' && shown) { setText(note, errText(r)); setShown(note, true); } return; }
    errors = 0;
    state = r.data; skew = r.data.serverTime - Date.now();
    render();
    if (shown) void loadEmblem();
  }
  function schedule(): void {
    clearTimeout(timer);
    if (!opts.enabled || dead || fighting || document.visibilityState === 'hidden') return;
    timer = window.setTimeout(async () => { await load(); schedule(); }, pollDelay(shown ? 'lobby' : 'badge', state?.rules ?? null, errors));
  }
  const onVis = () => { if (document.visibilityState === 'visible') { void load().then(schedule); } else clearTimeout(timer); };
  document.addEventListener('visibilitychange', onVis);
  async function act1<T>(fn: () => Promise<{ ok: true; data: T } | Fail>, done: (d: T) => void): Promise<void> {
    if (busy) return;
    busy = true; render();
    const r = await fn();
    busy = false;
    if (r.ok) done(r.data); else toast(errText(r));
    await load();
  }
  const sound = () => act1(() => api.horn(opts.stats()), (d) => toast(`The Horn sounds: ${d.siege.name} (tier ${d.siege.tier}) has 48 h.`));
  const buy = (id: string) => act1(() => api.shop(id), (d) => toast(`${d.mail.title} is in your mailbox.`));
  const claim = (ids?: string[]) => act1(() => api.claim(ids), (d) => {
    const got = applied.take(d);
    if (got.length) opts.onClaim?.(got);
    const shown1 = [...d.claimed, ...d.already].flatMap((m) => m.items).map(rewardText);
    toast(d.blocked.length && !shown1.length ? 'Your Clan Coin wallet is full: spend some first.' : `Claimed: ${shown1.slice(0, 4).join(', ')}${shown1.length > 4 ? '…' : ''}`);
  });

  // ---------- the attack (and spectating) ----------
  async function attack(spectate: boolean): Promise<void> {
    if (busy || fighting || !state?.siege) return;
    busy = true;
    const st = opts.stats();
    let sim: AttackSim, attackId = '', ghost: Ghost | null = null, s = state;
    if (!spectate) {
      const r = await api.start(st);
      if (!r.ok) { busy = false; toast(errText(r)); await load(); return; }
      s = state = r.data.state; ghost = r.data.ghost; attackId = r.data.attack.id;
      const b = r.data.attack.stats; // the server's bounded stats: what it will cap against
      sim = new AttackSim({ ...st, tapDamage: b.tapDamage, crewDps: b.crewDps, critChance: b.critChance, critMult: b.critMult }, s.rules, s.weather, s.siege!.parts, performance.now(), attackId);
    } else sim = new AttackSim({ ...st, tapDamage: 0, crewDps: 0 }, s.rules, s.weather, s.siege!.parts, performance.now() - s.rules.attackSeconds * 1000 - 1);
    busy = false;
    fighting = true; clearTimeout(timer);
    render();
    await fight(sim, attackId, ghost, spectate, s);
    fighting = false;
    await load(); schedule();
  }

  function fight(sim: AttackSim, attackId: string, ghost: Ghost | null, spectate: boolean, s0: RaidState): Promise<void> {
    return new Promise((resolve) => {
      const sg = s0.siege!;
      const partEls = new Map<PartId, { row: HTMLElement; fill: HTMLElement }>();
      const seg = h('div', { class: 'rf-hp', tid: RAID_TID.fightHp }, ...PART_IDS.map((id) => {
        const p = sg.parts.find((x) => x.id === id)!, fillEl = h('i', {});
        const row = h('span', { class: `rf-seg ${id}`, tid: RAID_TID.fightPart(id), style: `flex:${s0.rules.partShare[id]}` }, fillEl, h('b', {}, p.name));
        partEls.set(id, { row, fill: fillEl });
        return row;
      }));
      const plates = h('span', { class: 'rf-plates', title: 'Plates left on the Plating' });
      partEls.get('plating')!.row.append(plates);
      const hpText = h('span', { class: 'rf-hptext' }), harmony = h('span', { class: 'rf-harmony', tid: RAID_TID.harmony, hidden: true }, `Harmony ×${s0.rules.harmony}`);
      const withEl = h('span', { class: 'rf-with', tid: RAID_TID.with });
      const leave = h('button', { class: 'rf-x', tid: RAID_TID.leave, 'aria-label': 'Leave the fight' }, '✕');
      const top = h('div', { class: 'rf-top' }, h('div', { class: 'rf-title' }, h('strong', {}, sg.name), h('span', { class: 'rf-weather' }, s0.weather.name), leave), seg, h('div', { class: 'rf-sub' }, hpText, harmony, withEl));
      const mine = h('strong', { class: 'rf-mine', tid: RAID_TID.myDamage }, '0'), taps = h('span', { class: 'rf-taps' }, spectate ? 'Watching' : 'Tap anywhere to strike');
      // order 115: the Colossus strikes back. GUARD (button, Space / C / S) blocks; the party bar empties; 0 = down for this attack, no revive
      const defense = spectate ? null : new RaidDefense(bossPlan(attackId || String(sim.startMs), sim.durationMs));
      const partyFill = h('i', {}), party = h('div', { class: 'rf-party', tid: RAID_TID.party, hidden: !defense }, h('small', {}, 'Party'), h('span', { class: 'rf-pbar' }, partyFill));
      const guardB = h('button', { class: 'rf-guard', tid: RAID_TID.guard, type: 'button', 'aria-label': 'Guard: block the Colossus', hidden: !defense }, 'GUARD');
      const bot = h('div', { class: 'rf-bot' }, party, h('div', { class: 'rf-me' }, h('small', {}, spectate ? 'Spectating' : 'Your damage'), mine), taps);
      const stage = h('div', { class: 'rf-stage' });
      const root = h('div', { class: 'rd-fight', tid: RAID_TID.fight, role: 'dialog', 'aria-label': 'Sky Siege fight', 'data-spectate': spectate ? '1' : null, 'data-guard': defense ? '1' : null }, stage, top, bot, guardB);
      const doGuard = () => {
        const r = handle?.guard();
        if (!r) return;
        guardB.setAttribute('data-hit', r); guardB.classList.remove('pulse'); void guardB.offsetWidth; guardB.classList.add('pulse');
      };
      guardB.addEventListener('pointerdown', (e) => { e.preventDefault(); doGuard(); });
      guardB.addEventListener('click', (e) => { if (e.detail === 0) doGuard(); }); // keyboard activation (Enter on the focused button)
      const onKey = (e: KeyboardEvent) => { if (!e.repeat && (e.code === 'Space' || e.code === 'KeyC' || e.code === 'KeyS')) { e.preventDefault(); doGuard(); } };
      if (defense) window.addEventListener('keydown', onKey);
      let downShown = false;
      document.body.append(root);
      requestAnimationFrame(() => root.classList.add('in'));
      const rankBefore = (s0.board.findIndex((r) => r.me) + 1) || 0;
      let insets = { top: 110, bottom: 110 };
      const measure = () => { insets = { top: top.offsetHeight + 6, bottom: bot.offsetHeight + 6 }; };
      const ro = new ResizeObserver(measure); ro.observe(top); ro.observe(bot);
      measure();
      let handle: RaidAttackHandle | null = null, closed = false, ended = false, quietSince = 0, harmonyOn = false;
      const cursor = new FeedCursor();
      const ghostPlayer = ghost ? new GhostPlayer(ghost) : null;
      let live: { displayName: string; classId: string | null }[] = [];
      const sender = new BatchSender((b) => api.hit(b), (a, b) => { sim.ack(b.seq, a.siege?.parts ?? null); if (a.harmony !== undefined) harmonyOn = a.harmony; }, (ms) => new Promise((r) => setTimeout(r, ms)));
      const timers: number[] = [];
      let pollT = 0, pollErr = 0, raf = 0, lastPaint = 0, shownMine = '';
      const allies = () => handle?.setAllies(live.length ? live : ghostPlayer && !spectate ? [{ displayName: ghost!.displayName, classId: ghost!.classId, ghost: true }] : []);
      const poll = async () => {
        if (closed) return;
        const r = await api.state(cursor.after, attackId || undefined);
        if (closed) return;
        if (r.ok) {
          pollErr = 0;
          const st = r.data;
          if (st.siege && st.siege.id === sg.id) sim.setServer(st.siege.parts); else if (!st.siege) sim.setServer(sg.parts.map((p) => ({ ...p, hp: 0 })));
          live = st.attackers.map((a) => ({ displayName: a.displayName, classId: a.classId }));
          allies();
          for (const it of cursor.take(st.feed)) handle?.remoteHit({ displayName: it.displayName, classId: it.classId, amount: it.amount, crit: it.crit });
          setText(withEl, live.length ? `with ${live.map((a) => a.displayName).join(', ')}` : ghostPlayer && !spectate ? `echo of ${ghost!.displayName}` : '');
          if (spectate) { if (live.length) quietSince = 0; else if (!quietSince) quietSince = performance.now(); else if (performance.now() - quietSince > 15_000) { setText(taps, 'The fight went quiet.'); return; } }
        } else pollErr++;
        if (document.visibilityState !== 'hidden') pollT = window.setTimeout(poll, pollDelay('attack', s0.rules, pollErr));
      };
      const paint = (t: number) => { // the bars and my total, ~10 Hz, text and transforms only on change
        if (closed) return;
        raf = requestAnimationFrame(paint);
        if (t - lastPaint < 100) return;
        lastPaint = t;
        const parts = sim.parts();
        let hp = 0;
        for (const p of parts) {
          hp += p.hp;
          const e = partEls.get(p.id)!;
          e.fill.style.transform = `scaleX(${(p.hp / p.max).toFixed(4)})`;
          setAttr(e.row, 'data-broken', p.hp <= 0 ? '1' : null);
        }
        setText(hpText, `${exact(sg.hpMax - hp)} / ${exact(sg.hpMax)}`);
        const pl = parts[0], left = platesLeft(pl.hp, pl.max);
        setText(plates, String(left)); setAttr(plates, 'data-low', left <= 3 ? '1' : null); setShown(plates, left > 0);
        const m = fmt(sim.totalEff);
        if (m !== shownMine) { shownMine = m; setText(mine, m); mine.classList.remove('pop'); void mine.offsetWidth; mine.classList.add('pop'); }
        setShown(harmony, harmonyOn);
        if (defense) {
          partyFill.style.transform = `scaleX(${defense.hp.toFixed(3)})`;
          setAttr(party, 'data-low', defense.hp < 0.35 ? '1' : null);
          const el = performance.now() - sim.startMs, cur = defense.current(el);
          guardB.classList.toggle('cue', !!cur && (el - cur.teleAt) / Math.max(1, cur.hitAt - cur.teleAt) >= 0.55);
          if (defense.down && !downShown) {
            downShown = true;
            setAttr(root, 'data-down', '1'); guardB.disabled = true;
            setText(taps, 'Down - your raid fights on. If they fell the Colossus, your Victory Chest is still yours.');
          }
        }
        if (!spectate && !ended && sim.over(performance.now())) void finish();
      };
      const finish = async () => {
        ended = true;
        setShown(guardB, false); setAttr(root, 'data-guard', null); window.removeEventListener('keydown', onKey);
        for (const x of timers) clearInterval(x);
        setText(taps, 'Settling…');
        await sender.push(sim.take());
        const r = await api.end(sim.take());
        if (closed) return;
        const rec: AttackRecap | null = r.ok ? r.data.recap : null;
        const cleared = !!rec?.cleared || (r.ok && r.data.state.last?.id === sg.id && r.data.state.last.status === 'cleared');
        handle?.finish(cleared);
        results(rec, cleared, r.ok ? null : errText(r));
      };
      const results = (rec: AttackRecap | null, cleared: boolean, err: string | null) => {
        const was = rankBefore, moved = rec && rec.rank && was ? was - rec.rank : 0;
        const line = (k: string, v: string, cls = '') => h('div', { class: `rf-line ${cls}` }, h('span', {}, k), h('b', {}, v));
        const card = h('div', { class: 'rf-results', tid: RAID_TID.results },
          h('div', { class: 'rf-rhead' }, h('strong', {}, cleared ? 'The Colossus falls!' : 'Attack summary'), rec?.record ? h('span', { class: 'rf-record', tid: 'raid-record' }, '⚡ New Record') : null),
          ...(rec ? [
            line('Your damage', exact(rec.damage), 'big'),
            line('Board', rec.rank ? `#${rec.rank}${moved > 0 ? `  ▲${moved}` : moved < 0 ? `  ▼${-moved}` : was ? '  –' : '  new'}` : '-'),
            rec.broke.length ? line('Parts broken', rec.broke.map((p) => sg.parts.find((x) => x.id === p)?.name ?? p).join(', ')) : null,
            rec.caches ? line('Summit Caches', `+${rec.caches} (in your mailbox)`) : null,
            rec.finalBlow ? line('Final blow', 'Skybreaker!') : null,
            cleared ? line('Victory Chest', 'in your mailbox', 'big') : null,
            defense?.down ? line('Your party', 'down, the raid fought on') : null,
            rec.capped ? h('p', { class: 'rd-dim' }, 'Part of this charge was over the plausible limit and did not count.') : null,
          ].filter((x): x is HTMLDivElement | HTMLParagraphElement => !!x) : [h('p', {}, err ?? '')]),
          h('div', { class: 'rf-btns' }, cleared ? null : h('button', { class: 'rd-mini ghost', tid: RAID_TID.keepWatching, onclick: () => { card.remove(); setText(taps, 'Watching'); setShown(taps, true); setShown(bot.querySelector<HTMLElement>('.rf-me')!, true); setText(mine.previousElementSibling!, 'Spectating'); } }, 'Keep watching'),
            h('button', { class: 'rd-go', tid: RAID_TID.back, onclick: close }, 'Back to Siege')));
        setShown(bot.querySelector<HTMLElement>('.rf-me')!, false); setShown(taps, false); // the summary replaces the live row
        bot.append(card);
        requestAnimationFrame(() => card.classList.add('in'));
      };
      const onVis = () => { if (document.visibilityState === 'visible' && !closed) { clearTimeout(pollT); void poll(); } }; // polls stop while hidden
      document.addEventListener('visibilitychange', onVis);
      const close = () => {
        if (closed) return;
        closed = true;
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('keydown', onKey);
        cancelAnimationFrame(raf); clearTimeout(pollT); for (const x of timers) clearInterval(x);
        ro.disconnect(); handle?.destroy(); handle = null;
        if (dbg) dbg.handle = null;
        root.classList.remove('in');
        setTimeout(() => { root.remove(); resolve(); }, 220);
      };
      leave.addEventListener('click', () => { if (!spectate && !ended) void finish().then(close); else close(); });
      const dbg = new URLSearchParams(location.search).get('test') === '1' ? ((window as unknown as { __skyRaid?: { handle: RaidAttackHandle | null } }).__skyRaid ??= { handle: null }) : null;
      void import('../battle/raid-scene').then(({ startRaidAttack }) => {
        if (closed) return;
        handle = startRaidAttack(stage, { sim, tier: sg.tier, insets: () => insets, game: opts.game?.() ?? undefined, manifest, reduceMotion: opts.reduceMotion?.() ?? false, defense: defense ?? undefined });
        if (dbg) dbg.handle = handle;
        allies();
        raf = requestAnimationFrame(paint);
        void poll();
        if (!spectate) timers.push(window.setInterval(() => { if (!ended && !sim.idle()) void sender.push(sim.take()); }, s0.rules.batchSeconds * 1000));
        if (ghostPlayer && !spectate) timers.push(window.setInterval(() => {
          if (live.length || ended) return;
          for (const g of ghostPlayer.due(performance.now() - sim.startMs)) handle?.remoteHit({ displayName: ghost!.displayName, classId: ghost!.classId, amount: g[1], crit: !!g[2], ghost: true });
        }, 200));
      });
    });
  }

  const handle: RaidHandle = {
    el,
    show() { shown = true; render(); void load().then(schedule); clearInterval(tick); tick = window.setInterval(clocks, 1000); },
    hide() { shown = false; clearInterval(tick); schedule(); },
    onBadge(cb) { badgeCbs.add(cb); if (badge >= 0) cb(badge); },
    destroy() { dead = true; clearTimeout(timer); clearInterval(tick); document.removeEventListener('visibilitychange', onVis); },
  };
  if (opts.enabled) void load().then(schedule); else render();
  return handle;
}
