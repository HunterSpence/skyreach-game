/** The session: state, the one rAF loop, resume, actions, saving, the battle seam and the test hook. */
import { engine, OFFLINE_MIN_SECONDS, TICK } from '../core';
import { grant as grantGear } from '../core/gear';
import { GEM_TIERS, type Reward as GearReward } from '../core/gear-data';
import type {
  Battle, BattleHost, BuyMode, ElapseResult, GameEvent, GameState, GameView, MountBattle, OfflineResult, Rng, SkyTestHook,
} from '../core/api';
import type { RenderRes, ResolvedGfx } from '../core/gfx';
import type { GfxSource } from '../core/gfx';
import { buildShell } from '../ui/shell';
import { hudCluster } from '../ui/hud';
import type { Actions, BackupEntry, DevControls, SaveCard, ShellPorts, Ui } from '../ui/types';
import type { AssetManifest } from '../core/assets';
import type { PickId } from '../core/api';
import { K } from '../core/balance';
import { applyPlayToRoot, createPrefStore } from './gfx-store';
import { setNumberStyle } from '../ui/fmt';
import { BUILD } from './build-info';
import { AUDIO_STORAGE_KEY, PLAY_STORAGE_KEY, sanitizeAudio, sanitizePlay } from '../core/gfx';
import { installKeys, keyLabel } from './keys';
import { createUpdater, fetchLiveSha, UPDATE_POLL_MS } from './update';
import type { KeysHandle } from './keys';
import { autoDetect, mountPerfOverlay, watchPlay } from './gfx-bench';
import { createGearHost, createHostClock, createRosterHost, deviceTz, rewardGold } from './hosts';
import type { HostDeps } from './hosts';
import { applyToWallet, Ledger } from './pvp-client';
import type { Settlement, Stakes } from './pvp-client';
import type { GearUi } from '../ui/gear';
import type { SettingsMenu, SettingsMenuDeps } from '../ui/settings-menu';
import { getSocial, rivalInfo } from './social-client';
import { comboInfo, guardInfo } from '../ui/panels';
import { mountProfileChip, setIdentitySource } from '../ui/identity';
import { registerPortraits, titleIdOfName } from '../core/identity';
import { ALLIES, ALLY_IDS, CREW_TO_ALLY } from '../core/allies-data';
import { PET_IDS, PETS } from '../core/pets-data';
import { span } from '../ui/dom';
import { TID } from '../ui/testids';
import { domAssets, setManifest } from '../ui/icons';
import { fetchManifest } from './assets';
import { previewMusic, setAudioPrefs, stopMusicPreview } from '../battle/audio';
import { nextGuardianFloor, toggleDevMode } from './dev';
import { applyGfxToRoot, createCadence, createGfxStore } from './gfx-store';
import {
  BUILD_LABEL, DPR_CAP, SAVE_NS, applySafeAreas, chatAllowed, clockAllowed, pvpAllowed, raidAllowed, fitBottom, viewportReport, applySilentMode, bootPaused, bootedAt, clampSpeed, cloudAllowed, devEmbersParam, devFloorParam, devGoldParam, devMode,
  devSpeedParam, errorLog, frameStats, isStandalone, listenForErrors, noteError,
  classParam, perfOverlay, pickerParam, pinnedScale, prefs, pushFrame, pushUpdate, rendererParam, testMode,
} from './platform';
import { cloudGet, cloudPut } from './cloud';
import { mountTitle } from '../ui/title';
import { browserStore, cloudChoice, createSaves, payableSeconds } from './save';

const RENDER_MS = 100; // the DOM re-renders at most 10 times a second
const AUTOSAVE_MS = 5000;
const EVENT_RING = 500;
const DEBUG_EVENTS = 50;
/** Spam that would bury the debug report's last 50 events. */
const NOISY: ReadonlySet<GameEvent['t']> = new Set(['hit', 'gold', 'spawn']);
/** Dev speed: at most this many ticks of game time per frame; the excess is dropped, so 50x never freezes the page. */
const DEV_MAX_TICKS = 120;
/** Dev mode: "+Embers" and "+Gold" shortcuts. */
const DEV_GOLD_MIN = 1e6;
const CADENCE_BEAT_MS = 500;
/** A: at most one cloud write per 30 s while visible; hiding the page flushes one (keepalive). */
const CLOUD_EVERY_MS = 30000;
const UPDATED_KEY = 'skyreach.updated'; // sessionStorage: this load is an update reload (skip the title)
const UNDO_MS = 4000; // Hunter 11-14 (order 107): a notice never lingers; the replaced save stays in Menu > Backups

const card = (st: GameState): SaveCard => ({ floor: st.floor, best: st.bestFloor, sparks: st.sparks, playSeconds: st.stats.playSeconds, savedAt: st.lastSeenMs });

/** The OS reduced-motion preference: the default for the Reduce motion setting. */
const osReduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** `&rscale` wins over the Resolution setting (tests pin the backing scale): the battle sees the pinned value. */
function pinnedGfx(src: GfxSource, scale: number): GfxSource {
  let seen: ResolvedGfx | null = null;
  let out: ResolvedGfx | null = null;
  const pin = (g: ResolvedGfx): ResolvedGfx => (g === seen ? out! : (out = { ...g, resolution: scale as RenderRes }, seen = g, out));
  return { get: () => pin(src.get()), subscribe: (fn) => src.subscribe((g) => fn(pin(g))) };
}

export function startApp(root: HTMLElement, mountBattle: MountBattle | undefined): void {
  applySafeAreas();
  listenForErrors();
  const gfx = createGfxStore((() => { try { return localStorage; } catch { return null; } })(), osReduced);
  const html = document.documentElement;
  applyGfxToRoot(gfx.get(), html);
  gfx.subscribe((g) => applyGfxToRoot(g, html));
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => gfx.refresh());
  const cadence = createCadence();
  const ls = ((): Storage | null => { try { return localStorage; } catch { return null; } })();
  const play = createPrefStore(ls, PLAY_STORAGE_KEY, sanitizePlay);
  const audioPrefs = createPrefStore(ls, AUDIO_STORAGE_KEY, sanitizeAudio);
  applyPlayToRoot(play.get(), html);
  setNumberStyle(play.get().numberFormat);
  let renderSoon = (): void => undefined; // set once the shell exists: a Play pref change re-renders the numbers
  play.subscribe((p) => { applyPlayToRoot(p, html); setNumberStyle(p.numberFormat); renderSoon(); });
  let devSpeed = devMode ? clampSpeed(devSpeedParam ?? 1) : 1;
  /** Hunter 84: the CLEARED moment holds the next wave 1.1 s (0.6 s with reduce motion or a dev speed); catch-up batches set 0. */
  // BREAK (order 109): unless Auto-continue is on, every live clear waits on the break card for NEXT FLOOR (Infinity)
  const clearHoldMs = (): number => (!play.get().autoContinue ? Infinity : gfx.get().reduceMotion || devSpeed > 1 ? 600 : 1100);
  engine.setClearHold(clearHoldMs());
  gfx.subscribe(() => engine.setClearHold(clearHoldMs()));
  play.subscribe(() => engine.setClearHold(clearHoldMs()));
  const manifestP = fetchManifest();
  let manifest: AssetManifest | null = null;
  void manifestP.then((m) => { manifest = m; setManifest(m); });
  const hostClock = createHostClock(clockAllowed);

  const saves = createSaves(browserStore, SAVE_NS);
  const loaded = saves.load();
  let s: GameState = loaded.state ?? engine.newGame();
  let hw = saves.readHw(); // F: the latest wall-clock time seen on this device (written with each save)
  let passive = false; // B: another tab owns the save; this one never writes again
  if (!(s.lastSeenMs > 0)) s.lastSeenMs = Date.now(); // a new game has nothing to catch up on
  const rng: Rng = engine.rng(testMode ? 1 : crypto.getRandomValues(new Uint32Array(1))[0]);
  let paused = bootPaused;
  let view: GameView = engine.view(s);
  let battle: Battle | null = null;
  let tappedYet = false;
  let taps = 0;
  const ring: GameEvent[] = [];
  const dbg: string[] = [];

  let clockT = 0; // the last frame's rAF timestamp: pacing for renders and saves
  let lastRender = -Infinity;
  let lastSave = 0;
  let lastSaveToast = -Infinity;

  // ---------- events, rendering, saving ----------
  function record(ev: readonly GameEvent[]): void {
    for (const e of ev) {
      ring.push(e);
      if (!NOISY.has(e.t)) dbg.push(`${(performance.now() / 1000).toFixed(1)}s ${JSON.stringify(e)}`);
    }
    if (ring.length > 2 * EVENT_RING) ring.splice(0, ring.length - EVENT_RING);
    if (dbg.length > 2 * DEBUG_EVENTS) dbg.splice(0, dbg.length - DEBUG_EVENTS);
  }
  const refresh = (): void => { view = engine.view(s); };
  function renderNow(): void {
    refresh();
    ui.render(view, s);
    lastRender = clockT;
  }
  /** force: the player chose this state (import, restore, cloud, reset), so the stale-tab check is skipped.
   *  flush: the page is going away, so the cloud gets a keepalive write now. */
  function saveNow(force = false, flush = false): void {
    lastSave = clockT;
    if (passive) return;
    const r = saves.write(s, force);
    if (r.ok) { cloudSync(flush); return; }
    if (r.stale) { goPassive(); return; }
    noteError(r.error);
    if (clockT - lastSaveToast > 30000) {
      lastSaveToast = clockT;
      ui.toast(`${r.error}. Export your save from the Menu tab.`, 6000);
    }
  }
  /** saveNow() that says whether this tab really stored the progress (not passive, the write took): reward paths that the host
   *  has already paid out must know (red-team 11-14 #7). */
  function persistNow(): boolean {
    if (passive) return false;
    lastSave = clockT;
    const r = saves.write(s, true);
    if (r.ok) { cloudSync(false); return true; }
    if (r.stale) goPassive(); else noteError(r.error);
    return false;
  }
  function emit(ev: readonly GameEvent[]): void {
    if (!ev.length) return;
    record(ev);
    battle?.consume(ev);
    let notable = false;
    let save = false;
    let gearEv: Extract<GameEvent, { t: 'gear' }>['e'][] | null = null;
    let roster = false;
    for (const e of ev) {
      if (e.t === 'buy' || e.t === 'boonPick' || e.t === 'reforge' || e.t === 'summit' || e.t === 'classPick' || e.t === 'dragon') save = notable = true;
      else if (e.t === 'unlock' || e.t === 'milestone' || e.t === 'boonOffer' || e.t === 'guardianFail' || e.t === 'floorClear' || e.t === 'spend') notable = true;
      else if (e.t === 'pick') save = notable = true;
      else if (e.t === 'gold' && e.src === 'bounty') notable = true;
      else if (e.t === 'gear') (gearEv ??= []).push(e.e);
      else if (e.t === 'roster') roster = true;
    }
    if (gearEv) { gearHost.notify(); gearUiRef?.events(gearEv); } // drops, quest progress, trophies: badges and "Delivered" toasts
    if (roster) rosterHost.notify();
    if (notable) {
      refresh();
      ui.events(ev, view);
      ui.render(view, s);
      lastRender = clockT;
    }
    if (save) saveNow();
  }

  // ---------- time: the one rule, shared by every frame and every resume ----------
  let welcomeBefore: { gold: number; floor: number; best: number } | null = null;
  let hiddenGap = false; // BREAK (order 109): the tab was hidden since the last advance: its catch-up runs through floor breaks
  function advanceTo(now: number): ElapseResult | null {
    const real = payableSeconds(now, s.lastSeenMs, hw, OFFLINE_MIN_SECONDS);
    hw = Math.max(hw, now);
    // Dev speed scales live time only (a real offline gap keeps its own rule); the cap drops a hitch's backlog.
    const away = devSpeed > 1 && real < OFFLINE_MIN_SECONDS ? Math.min(real * devSpeed, DEV_MAX_TICKS * TICK) : real;
    s.lastSeenMs = now;
    const neverPlayed = s.classPending && s.bestFloor <= 1 && s.stats.playSeconds < 1; // D18: no "Welcome back" before the first class pick
    if ((paused || ui.welcomeOpen() || ui.pickerOpen()) && (away < OFFLINE_MIN_SECONDS || neverPlayed)) return null; // live time waits for a pick
    const before = { gold: s.gold, floor: s.floor, best: s.bestFloor };
    const catchUp = away > 1; // a hitch, a resume or an offline gap: no CLEARED banner holds inside a batch (Hunter 84)
    // BREAK (order 109): a visible hitch keeps the break card up; a hidden tab's catch-up never stops on one
    if (catchUp) engine.setClearHold(clearHoldMs() === Infinity && !hiddenGap ? Infinity : 0);
    if (catchUp && hiddenGap) emit(engine.startNextFloor(s)); // the camp (order 127) or a break the hidden time runs through
    if (!document.hidden) hiddenGap = false;
    const r = engine.elapse(s, away, rng);
    if (catchUp) engine.setClearHold(clearHoldMs());
    emit(r.events);
    if (r.offline) {
      if (!ui.welcomeOpen()) welcomeBefore = before; // a second resume keeps the first "before"
      showWelcome(welcomeBefore ?? before, r.offline);
    }
    return r;
  }
  function showWelcome(before: { gold: number; floor: number; best: number }, off: OfflineResult): void {
    refresh();
    const after = { gold: s.gold, floor: s.floor, best: s.bestFloor };
    ui.welcome({ before, after, off, view }); // FAULT-SEAM:welcome-show
  }

  // ---------- actions ----------
  const actions: Actions = {
    tap(x, y) {
      tappedYet = true;
      taps++;
      if (play.get().vibrate) navigator.vibrate?.(8); // Settings > Gameplay > Vibration (absent on iPhone web)
      battle?.tapAt(x, y);
      emit(engine.tap(s, rng));
    },
    buy(u) {
      emit(engine.buy(s, u)); // FAULT-SEAM:buy-click
      renderNow();
    },
    setBuyMode(m: BuyMode) { s.buyMode = m; renderNow(); },
    /** Hunter 90: the share of gold auto-buy keeps (0 / 10 / 25 / 50%); null until the engine has setAutoReserve. */
    setAutoReserve: typeof (engine as { setAutoReserve?: unknown }).setAutoReserve === 'function'
      ? (x: number) => { emit((engine as unknown as { setAutoReserve(st: GameState, x: number): GameEvent[] }).setAutoReserve(s, x) ?? []); renderNow(); saveNow(); }
      : null,
    toggleAutoBuy() { // Hunter 90: open from the start (the engine's autoBuyAvailable is always true; no Steady Hands gate)
      s.autoBuy = !s.autoBuy;
      renderNow();
      saveNow();
    },
    useAbility(id) { emit(engine.useAbility(s, id)); renderNow(); },
    challenge() { emit(engine.challenge(s)); renderNow(); },
    pickBoon(i) { emit(engine.pickBoon(s, i)); renderNow(); },
    reforge() {
      emit(engine.reforge(s));
      if (play.get().autoBuyDefault && s.summit.steadyHands >= 1) s.autoBuy = true; // Settings > Gameplay > Auto-buy starts on
      autoPick();
      renderNow();
    },
    buySummit(id) { emit(engine.buySummit(s, id)); renderNow(); },
    pickClass(id) { emit(engine.pickClass(s, id)); renderNow(); },
    growDragon() { emit(engine.growDragon(s)); renderNow(); },
    exportSave: () => engine.exportSave(s),
    importSave: (code) => replaceWith(code, true, 'Save loaded'),
    describeSave(code) {
      const r = engine.importSave(code);
      return r.ok ? card(r.state) : { error: r.error };
    },
    backups,
    cloudLine: () => (cloud === 'off' ? 'Cloud save: off' : cloud === 'boot' ? 'Cloud save: checking\u2026'
      : `Cloud save: on as ${cloudPlayer}${cloudAt ? ` \u00b7 saved ${span((Date.now() - cloudAt) / 1000)} ago` : ''}`),
    setSettings(p, commit) {
      Object.assign(s.settings, p);
      if (commit) saveNow();
    },
    silentMode: {
      get: () => prefs.get().silent,
      set(on) { prefs.set({ silent: on }); applySilentMode(on); },
    },
    closeWelcome() { welcomeBefore = null; },
    nextFloor() { emit(engine.startNextFloor(s)); renderNow(); }, // BREAK (order 109)
    state: () => s,
    debugReport,
    errors: errorLog,
    gfx,
    measuredHz: cadence.hz,
    dev: null, // set below once the dev verbs exist
    toggleDev: toggleDevMode,
  };

  // ---------- C: the one way a code replaces the progress (import, restore, cloud) ----------
  /** With `undo`, the replaced save is stored first; if that fails nothing is replaced. */
  function replaceWith(code: string, undo: boolean, msg: string): { ok: true } | { ok: false; error: string } {
    const r = engine.importSave(code);
    if (!r.ok) return r;
    if (undo && !saves.keepUndo(engine.exportSave(s))) return { ok: false, error: 'Storage is full: export your save first' };
    r.state.lastSeenMs = Date.now(); // moving a save pays no offline gap
    s = r.state;
    autoPick();
    renderNow();
    saveNow(true);
    if (undo) ui.notice(msg, { label: 'Undo', run: undoReplace }, UNDO_MS);
    else ui.toast(msg);
    return { ok: true };
  }
  function undoReplace(): void {
    const code = saves.undo();
    if (code) replaceWith(code, true, 'Previous save restored');
  }

  // ---------- B: another tab took over ----------
  function goPassive(): void {
    if (passive) return;
    passive = true;
    paused = true;
    ui.passive();
  }

  // ---------- A: cloud save ----------
  let cloud: 'off' | 'boot' | 'ready' | 'asking' = cloudAllowed ? 'boot' : 'off';
  let cloudPlayer = '';
  let cloudAt = 0; // when the cloud last took a save from this player (0 = unknown)
  let cloudUnreached = false; // the boot check got no answer: try again when the page is shown (blue-verify 2026-11-13)
  let lastPut = -Infinity;
  function cloudSync(flush: boolean): void {
    if (cloud !== 'ready' || passive) return;
    const t = performance.now();
    if (!flush && (document.hidden || t - lastPut < CLOUD_EVERY_MS)) return;
    lastPut = t;
    void cloudPut(engine.exportSave(s), s.stats.playSeconds, false, flush).then((r) => {
      if (r.t === 'ok') cloudAt = Date.now();
      else if (r.t === 'off') {
        cloud = 'off';
        noteError(`cloud save refused by the host (${r.status})`);
        ui.toast(r.status === 401 ? 'Cloud save is off: log in again (reload the page).' : `Cloud save is off: the host refused it (${r.status}). Your progress is still saved on this device.`, 7000);
      }
      else if (r.t === 'newer' && cloud === 'ready') { cloud = 'asking'; void cloudCheck(); }
      // retry (429, no network): the next save after CLOUD_EVERY_MS tries again
    });
  }
  /** Boot, and after a 409: compare the cloud save with this device and load it, ask, or carry on. */
  async function cloudCheck(): Promise<void> {
    const c = await cloudGet();
    if (!c || passive) { if (!c && cloud === 'boot') { cloud = 'off'; cloudUnreached = true; } else cloud = 'ready'; return; }
    cloudUnreached = false;
    cloudPlayer = c.player;
    const cs = c.save;
    if (cs && !cloudAt) cloudAt = cs.savedAt;
    const got = cs ? engine.importSave(cs.code) : null;
    if (cs && got && !got.ok && cs.playSeconds > s.stats.playSeconds + 5) { // made by a newer build: touch neither copy
      cloud = 'off';
      noteError(`cloud save unreadable by this version: ${got.error}`);
      ui.toast('Your cloud save needs a newer Skyreach. Reload to update.', 6000);
      return;
    }
    const choice = cloudChoice(s.stats.playSeconds, got?.ok ? cs!.playSeconds : null);
    if (choice === 'none' || !cs || !got?.ok) { cloud = 'ready'; return; }
    if (choice === 'load') { replaceWith(cs.code, false, 'Loaded your cloud save'); cloud = 'ready'; return; }
    cloud = 'asking';
    ui.compare({
      tid: TID.cloudConflict, title: 'Newer progress in the cloud', cols: ['This device', 'Cloud'], left: card(s), right: card(got.state),
      note: 'Keep this device replaces the cloud save with this one.',
      yes: { label: 'Use cloud', tid: TID.cloudUse, run: () => { cloud = 'ready'; replaceWith(cs.code, true, 'Cloud save loaded'); } },
      no: { label: 'Keep this device', tid: TID.cloudKeep, run: () => {
        cloud = 'ready';
        lastPut = performance.now();
        void cloudPut(engine.exportSave(s), s.stats.playSeconds, true, false).then((r) => { if (r.t === 'ok') cloudAt = Date.now(); });
      } },
      dismiss: () => { cloud = 'ready'; }, // decide later: nothing is written; the next sync gets 409 and asks again
    });
  }

  // ---------- E: every copy this device can reach ----------
  async function backups(): Promise<BackupEntry[]> {
    const entry = (kind: BackupEntry['kind'], title: string, code: string, at: number | null, current?: boolean): BackupEntry => {
      const r = engine.importSave(code);
      return { kind, title, code, at, card: r.ok ? card(r.state) : null, current };
    };
    const out: BackupEntry[] = [];
    const c = cloud === 'off' ? null : await cloudGet();
    if (c?.save) out.push(entry('cloud', `Cloud save \u00b7 ${c.player}`, c.save.code, c.save.savedAt || null));
    for (const x of saves.copies()) {
      const slot = (x.slot ?? '').toUpperCase();
      const title = x.kind === 'undo' ? 'Last replaced save' : x.kind === 'corrupt' ? `Unreadable save (slot ${slot})`
        : `Slot ${slot} \u00b7 ${x.current ? 'in use' : 'previous save'}`;
      out.push(entry(x.kind, title, x.code, x.at, x.current));
    }
    return out;
  }

  // ---------- dev mode: verbs for the hidden panel; each reuses the engine call the test hook uses ----------
  function grantEmbersNow(n: number): void {
    if (!(n > 0) || !Number.isFinite(n)) return;
    s.embers = Math.min(1e300, s.embers + n);
    renderNow();
    saveNow();
  }
  /** "The phone was locked for N s": the real resume path, shared by the test hook and the dev panel. */
  function advanceBy(seconds: number): OfflineResult | null {
    s.lastSeenMs -= seconds * 1000;
    hw -= seconds * 1000; // the lock happened before the latest time seen
    const r = advanceTo(Date.now());
    renderNow();
    return r?.offline ?? null;
  }
  const jumpTo = (n: number): void => { emit(engine.setFloor(s, n)); renderNow(); };
  if (devMode) {
    const dev: DevControls = {
      speed: () => devSpeed,
      setSpeed(n) { devSpeed = clampSpeed(n); engine.setClearHold(clearHoldMs()); },
      addGold() { emit(engine.grant(s, Math.max(DEV_GOLD_MIN, s.gold * 10))); renderNow(); },
      addEmbers: grantEmbersNow,
      jumpToFloor: jumpTo,
      nextGuardian() { jumpTo(nextGuardianFloor(s.floor)); },
      advanceHour() { advanceBy(3600); },
      setClass(id) { s.classPending = true; emit(engine.pickClass(s, id)); renderNow(); saveNow(); }, // classPending is what a Reforge sets: the engine's own free pick
      resetSave() {
        s = engine.newGame();
        s.lastSeenMs = Date.now();
        welcomeBefore = null;
        autoPick();
        renderNow();
        saveNow(true);
      },
    };
    actions.dev = dev;
  }

  function debugReport(): string {
    const f = frameStats();
    return [
      'Skyreach debug report',
      `time: ${new Date().toISOString()}`,
      `UA: ${navigator.userAgent}`,
      `DPR: ${devicePixelRatio} (capped ${Math.min(devicePixelRatio, DPR_CAP)})`,
      `viewport: ${innerWidth}x${innerHeight}`,
      `standalone: ${isStandalone()}`,
      `layout: ${viewportReport(root)}`,
      `renderer: ${battle?.renderer() ?? 'none'} · render scale ${battle?.renderScale().toFixed(2) ?? '-'}`,
      `graphics: ${JSON.stringify(gfx.get())}${devMode ? ` · DEV MODE x${devSpeed}` : ''}`,
      `frame ms p50/p95/p99: ${f.p50.toFixed(1)} / ${f.p95.toFixed(1)} / ${f.p99.toFixed(1)} over ${f.n} frames; update avg ${f.update.toFixed(2)}`,
      `soak: ${Math.round((performance.now() - bootedAt) / 1000)} s since reload`,
      `taps since reload: ${taps}`,
      `state: floor ${s.floor}, best ${s.bestFloor}, sparks ${s.sparks}, played ${Math.round(s.stats.playSeconds)} s, class ${s.climberClass}, pet ${s.roster.pet ?? 'none'}${s.roster.pet ? ` L${s.roster.pets[s.roster.pet].level}` : ''}`, // INT-CORE: v3 has no s.dragon (Vesper is a roster pet)
      `last ${DEBUG_EVENTS} events:`,
      ...dbg.slice(-DEBUG_EVENTS),
      'errors:',
      ...(errorLog().length ? errorLog() : ['none']),
    ].join('\n');
  }

  /** Test mode skips the picker (G4c note): &class=<id>, else the current class (a new game's is CLASS_IDS[0]).
   *  Dev mode skips it only when &class=<id> names one. */
  const skipPicker = (testMode || (devMode && classParam !== null)) && !pickerParam;
  const pickCardParam = new URLSearchParams(location.search).get('pick') === '1';
  function autoPick(): void {
    if (skipPicker && s.classPending) emit(engine.pickClass(s, classParam ?? s.climberClass));
  }
  // ---------- v0.2 screens the shell opens through ports (each lazy: dynamic import on first use) ----------
  let atlasOpen: (() => void) | null = null;
  let gearUiRef: GearUi | null = null;
  let arenaRef: { challenge(name: string): void } | null = null;
  let menuRef: SettingsMenu | null = null;
  let rosterLayer: { show(sc: 'allies' | 'pets' | 'tree'): void; destroy(): void } | null = null;
  const reducedNow = (): boolean => html.classList.contains('reduce-motion') || osReduced();
  const hostDeps: HostDeps = {
    state: () => s, rng, emit: (ev) => { emit(ev); renderNow(); }, save: () => saveNow(), manifest: () => manifest, clock: hostClock,
    // the gear UI reads inFight only to hold the auto calendar: also while the title, the welcome or a pick (class, Atlas) is up
    reduced: reducedNow, inFight: () => view.isGuardian || ui.welcomeOpen() || ui.pickerOpen(),
    onCosmetics(title, color) {
      if (!chatAllowed) return;
      void getSocial().setIdentity({ titleId: titleIdOfName(title), nameColorId: color });
    },
  };
  const gearHost = createGearHost(hostDeps);
  const closeRoster = (): void => { rosterLayer?.destroy(); rosterLayer = null; };
  const rosterHost = createRosterHost(hostDeps, closeRoster);
  // Hunter 87: Hero -> Stats opens the stat sheet (lazy chunk); one sheet at a time.
  let statsOpen = false;
  window.addEventListener('sky:open-stats', () => {
    if (statsOpen) return;
    statsOpen = true;
    void import('../ui/stats-sheet').then(({ openStatsSheet }) => {
      openStatsSheet({ state: () => s, act: (run) => { const ev = run(s); emit(ev); renderNow(); saveNow(); return ev; }, fmt: engine.formatNumber, portrait: () => null, onClose: () => { statsOpen = false; } });
    }).catch((e: unknown) => { statsOpen = false; noteError(`stats failed to load: ${e instanceof Error ? e.message : String(e)}`); });
  });
  const ports: ShellPorts = {
    openAtlas: () => atlasOpen?.(),
    openRoster(sc) {
      if (rosterLayer) { rosterLayer.show(sc); return; }
      void import('../ui/roster').then(({ mountRoster }) => {
        if (rosterLayer) { rosterLayer.show(sc); return; }
        rosterLayer = mountRoster(document.body, rosterHost, { screen: sc });
      }).catch((e: unknown) => noteError(`roster failed to load: ${e instanceof Error ? e.message : String(e)}`));
    },
    challenge(name) {
      ui.go('arena');
      if (arenaRef) arenaRef.challenge(name);
      else arenaPending = name;
    },
    onGift(gifts) { // the clan mailbox's Claim: gold as given, a key into the gear wallet (chest keys)
      for (const g of gifts) {
        if (!(g.amount > 0) || !Number.isFinite(g.amount)) continue;
        if (g.kind === 'gold') emit(engine.grant(s, g.amount));
        else if (g.kind === 'key') s.gear.wallet.keys += Math.floor(g.amount);
      }
      gearHost.notify();
      renderNow();
      if (!persistNow()) ui.notice('Your clan gifts could not be saved on this device. Export your save from the Menu now.', null, 12000); // #7
    },
    openSettings: () => openMenu(),
    pick(id, optionId) { emit(engine.pick(s, id as PickId, optionId)); renderNow(); saveNow(); },
    atlasReroll() { emit(engine.atlasReroll(s)); renderNow(); saveNow(); },
    onGo(sub) { if (sub === 'menu' && !prefs.get().welcomedHome) { prefs.set({ welcomedHome: true }); ui.badge('menu', false); } },
  };
  let arenaPending: string | null = null;
  const ui: Ui = buildShell(root, actions, !skipPicker, ports);
  fitBottom(root);
  renderSoon = () => { lastRender = -Infinity; };
  // Hunter 82: the start screen (slice-title). A new player: splash, title, then the class picker; a returning one: title, then the climb.
  // Live time waits while it shows (like the picker). ?test=1 skips it unless &title=1.
  // an update reload (order 126) goes straight back to the climb
  const updated = ((): boolean => { try { const v = sessionStorage.getItem(UPDATED_KEY); sessionStorage.removeItem(UPDATED_KEY); return !!v; } catch { return false; } })();
  let titleOn = (!testMode || new URLSearchParams(location.search).get('title') === '1') && !updated;
  // Hunter 99 ("it shows another screen for a brief second"): the title is in the main bundle (a lazy chunk left the bare game on
  // screen while it downloaded) and index.html's boot cover hides everything until the title is up.
  const dropCover = (): void => { const c = document.getElementById('boot-cover'); if (!c) return; c.style.opacity = '0'; window.setTimeout(() => c.remove(), 300); };
  if (titleOn) {
    try {
      mountTitle(document.body, {
        build: BUILD, returning: s.stats.playSeconds > 60 || s.bestFloor > 1, reduceMotion: reducedNow(),
        onStart: () => { titleOn = false; renderNow(); if (!testMode) gearUiRef?.maybeAutoCalendar(); }, // the boot try was held by the title
        onSettings: () => openMenu(),
      });
    } catch (e: unknown) { titleOn = false; noteError(`title failed to load: ${e instanceof Error ? e.message : String(e)}`); }
    requestAnimationFrame(() => requestAnimationFrame(dropCover)); // the title has painted under the cover
  } else dropCover();
  const basePickerOpenTitle = ui.pickerOpen;
  ui.pickerOpen = () => titleOn || basePickerOpenTitle();
  // Settings > Gameplay > Open in Battle Focus: on at boot unless this device already chose (the shell restores that choice)
  try { if (play.get().focusDefault && localStorage.getItem('skyreach.focus') === null) ui.toggleFocus(); } catch { /* no storage */ }
  saves.watchTabs(goPassive); // before this tab's first save, so an older tab stops before it can write again
  autoPick();
  applySilentMode(prefs.get().silent);
  renderNow();

  // ---------- the battle seam ----------
  const host: BattleHost = {
    view: () => view,
    audio: () => s.settings,
    mood: () => (ui.welcomeOpen() || ui.pickerOpen() || !tappedYet ? 'title' : 'play'),
  };
  if (mountBattle) {
    try {
      battle = mountBattle(ui.stage, host, {
        renderer: rendererParam, dprCap: Math.min(DPR_CAP, gfx.get().dprCap ?? DPR_CAP), assets: manifestP, adaptive: pinnedScale === null, gfx: pinnedScale === null ? gfx : pinnedGfx(gfx, pinnedScale),
      });
    } catch (e) {
      noteError(`battle failed to mount: ${e instanceof Error ? e.message : String(e)}`);
    }
    // v0.3: a tap on a foe of a group focuses it (taps hit the focused foe); the battle owns the hit test
    const b = battle as (Battle & { onEnemyTap?: ((slot: number) => void) | null }) | null;
    if (b && 'onEnemyTap' in b) b.onEnemyTap = (slot) => { emit(engine.focus(s, slot)); renderNow(); };
    // Settings > Audio > Soundtrack (Hunter order 112): a new pick reaches the music engine at once (it reads the saved pick at mount)
    audioPrefs.subscribe(setAudioPrefs); // style, Master and Mute-in-background reach every live engine (D29)
  }

  // ---------- test hook ----------
  if (testMode) {
    const hook: SkyTestHook = {
      state: () => JSON.parse(JSON.stringify(s)) as GameState,
      view: () => engine.view(s),
      events: () => ring.slice(-EVENT_RING),
      step(seconds) {
        engine.setClearHold(0); // a scripted batch: the clear hold is the live loop's
        const n = Math.floor(seconds / TICK + 1e-9);
        let buf: GameEvent[] = [];
        for (let i = 0; i < n; i++) {
          buf.push(...engine.tick(s, TICK, rng));
          if (buf.length > 2000) { emit(buf); buf = []; }
        }
        if (seconds - n * TICK > 1e-9) buf.push(...engine.tick(s, seconds - n * TICK, rng));
        emit(buf);
        engine.setClearHold(clearHoldMs());
        renderNow();
        saveNow();
      },
      pause(p) { paused = p; },
      advance: advanceBy,
      grant(gold) { emit(engine.grant(s, gold)); renderNow(); },
      setFloor: jumpTo,
      forceGuardianFail() { emit(engine.failGuardian(s)); renderNow(); },
      pickClass(id) { actions.pickClass(id); },
      grantEmbers: grantEmbersNow,
      growDragon() { actions.growDragon(); },
      renderScale: () => battle?.renderScale() ?? 0,
      renderer: () => battle?.renderer() ?? 'none',
      assets() {
        const b = battle?.assets() ?? { loaded: [], failed: [] };
        const d = domAssets();
        return { loaded: [...new Set([...b.loaded, ...d.loaded])], failed: [...new Set([...b.failed, ...d.failed])] };
      },
    };
    window.__sky = Object.assign(hook, {
      gfx: (): ResolvedGfx => gfx.get(), // additive: the resolved graphics settings
      music: () => (battle as (Battle & { debug?(): { musicStyle: string; musicFile: string | null; audio: string } }) | null)?.debug?.() ?? null, // additive: the soundtrack engine
    });
    Object.assign(window, { __hudCluster: hudCluster }); // specs fill the top-right cluster the way wave 2 will
  }

  // ===== slice-atlas (v0.2, 2026-11-14): Sky Atlas + battle status strip (combo, party HP). The ONLY slice-atlas code here. =====
  // Lazy-loaded so this stays one block (no top-level imports). The atlas opens on its own when a pick is earned (under ?test=1
  // only with &atlas=1, ATLAS_TEST_PARAM); live time waits while it is open, like the class picker. The engine never sets
  // boonOffer any more, so the old Boon sheet never opens; nothing else needs gating.
  void Promise.all([import('../ui/atlas'), import('../ui/combo'), import('../core/api'), import('../core/engine')]).then(([{ mountAtlas }, { mountCombo }, api, core]) => {
    if (!testMode) core.setTapClock(() => performance.now()); // counted taps cap at K.tapCap/s (specs run uncapped and unit-test it)
    type NodeId = Parameters<typeof engine.pickAtlas>[1];
    const pickNode = (id: NodeId): void => { emit(engine.pickAtlas(s, id)); renderNow(); saveNow(); };
    const basePickerOpen = ui.pickerOpen;
    const atlas = mountAtlas(root, {
      state: () => s,
      pick: pickNode,
      autoOpen: !testMode || new URLSearchParams(location.search).get(api.ATLAS_TEST_PARAM) === '1',
      busy: () => basePickerOpen() || ui.welcomeOpen() || s.classPending || passive,
    });
    ui.pickerOpen = () => basePickerOpen() || atlas.isOpen();
    const guardNow = (atMs: number): readonly GameEvent[] => { const ev = engine.guard(s, atMs); emit(ev); return ev; };
    const stripHost = ui.stage.parentElement ?? ui.stage;
    const strip = mountCombo(stripHost, { state: () => s, openAtlas: () => atlas.open(), guard: guardNow });
    atlasOpen = () => atlas.open();
    root.querySelector('[data-testid="floor-label"]')?.append(strip.el); // the battle measures the label: the fight sits under the strip
    guardKey = () => strip.guard();
    const showKey = (): void => { const t = keys.bindings().guard[0]; strip.setGuardKey(t ? keyLabel(t) : null); };
    showKey();
    keys.subscribe(showKey);
    // hold / hover the Guard button or the combo counter: what it does, with the view's numbers (panels2's info card)
    const gBtn = stripHost.querySelector<HTMLElement>('[data-testid="guard"]'); // the Guard button sits on the battle host, not inside strip.el
    const cBox = strip.el.querySelector<HTMLElement>('[data-testid="combo"]');
    if (gBtn) ui.explain(gBtn, () => guardInfo(view));
    if (cBox) ui.explain(cBox, () => comboInfo(view));
    // Guard results and the coach line ride the engine's event stream: tap the battle's queue (it sees every event, in order).
    const b = battle;
    if (b) { const consume = b.consume.bind(b); b.consume = (ev) => { consume(ev); strip.events(ev); }; }
    if (window.__sky) Object.assign(window.__sky, {
      pickAtlas: pickNode,
      atlasOpen: (open?: boolean): boolean => { if (open === true) atlas.open(); else if (open === false) atlas.close(); return atlas.isOpen(); },
      guard: (atMs?: number): readonly GameEvent[] => { if (atMs !== undefined) return guardNow(atMs); strip.guard(); return []; },
    });
  }).catch((e: unknown) => noteError(`atlas failed to load: ${e instanceof Error ? e.message : String(e)}`));
  // ===== end slice-atlas =====

  // ===== v0.2 INT-UI: settings menu, keys, perf overlay, gear + live-ops, social (clan, arena, raid), Skyclock, rival =====
  // Settings: the gear button opens the v0.2 menu (code-split, its own CSS chunk); ?settings=1 opens it at boot.
  const menuDeps = (): SettingsMenuDeps => ({
    gfx, play, keys, measuredHz: cadence.hz,
    audio: menuAudio!,
    account: menuAccount!,
    data: {
      exportSave: actions.exportSave, describeSave: actions.describeSave, importSave: actions.importSave,
      openBackups: () => ui.openBackups(),
      resetProgress() {
        if (!saves.keepUndo(engine.exportSave(s))) { ui.toast('Storage is full: export your save first', 6000); return; }
        s = engine.newGame();
        s.lastSeenMs = Date.now();
        welcomeBefore = null;
        autoPick();
        renderNow();
        saveNow(true);
        ui.notice('Progress reset', { label: 'Undo', run: undoReplace }, UNDO_MS);
      },
    },
    redetect: () => autoDetect(gfx, window, true),
    renderScale: () => battle?.renderScale() ?? 0,
    build: `Skyreach ${BUILD.label}`,
    short: engine.formatNumber,
  });
  let menuAudio: SettingsMenuDeps['audio'] | null = null;
  let menuAccount: SettingsMenuDeps['account'] | null = null;
  async function loadMenu(): Promise<typeof import('../ui/settings-menu')> {
    const m = await import('../ui/settings-menu');
    menuAudio ??= m.createAudioPort({ game: { get: () => s.settings, set: actions.setSettings }, prefs: audioPrefs, silent: actions.silentMode, engine: { previewStyle: previewMusic, stopPreview: stopMusicPreview } });
    menuAccount ??= m.localAccount(ls);
    return m;
  }
  function openMenu(): void {
    if (menuRef) { menuRef.open(); return; }
    void loadMenu().then((m) => { menuRef ??= m.createSettingsMenu(menuDeps()); menuRef.open(); })
      .catch((e: unknown) => noteError(`settings failed to load: ${e instanceof Error ? e.message : String(e)}`));
  }
  if (new URLSearchParams(location.search).get('settings') === '1') void loadMenu().then((m) => { menuRef = m.maybeOpenFromUrl(menuDeps()); });

  // Keys: tap, abilities, Guard, Battle Focus, tabs, menu (quiet while a dialog shows or a field has focus).
  const keys: KeysHandle = installKeys({
    tap: () => { const st = ui.stage.getBoundingClientRect(); actions.tap(st.width * 0.7, st.height * 0.55); },
    ability1: () => actions.useAbility('overdrive'),
    ability2: () => actions.useAbility('goldRush'),
    ability3: () => actions.useAbility('skyfall'),
    guard: () => guardKey?.(),
    focus: () => ui.toggleFocus(),
    nextTab: () => ui.cycleTab(1),
    prevTab: () => ui.cycleTab(-1),
    // Esc: close the desktop drawer, else open the menu; never over a screen that closes on Esc itself (roster, atlas, sheets)
    menu: () => { if (!ui.closeDrawer()) openMenu(); },
  }, {
    // quiet while any screen that owns its keys is up (the settings menu, the roster, the atlas, a sheet): Esc is theirs then
    blocked: () => !!menuRef?.isOpen() || !!rosterLayer || !!document.querySelector('[data-testid="duel"]') // a Sky Duel reads its own keys
      || Array.from(document.querySelectorAll('[aria-modal="true"], [role="dialog"], [role="alertdialog"]')).some((d) => d.getClientRects().length > 0),
  });
  let guardKey: (() => void) | null = null;
  mountPerfOverlay(ui.fpsSlot, gfx); // Settings > Performance overlay: the number + a frame-time sparkline
  if (!testMode || new URLSearchParams(location.search).get('autobench') === '1') {
    requestAnimationFrame(() => { void autoDetect(gfx).catch(() => undefined); });
    watchPlay(gfx, (m) => ui.toast(m, 8000), () => host.mood() === 'play' && !menuRef?.isOpen());
  }

  // Gear + live-ops: the top-right cluster (Gems, Trophies, Calendar + the Skyhearts pill), the Hero tab's paper-doll.
  void import('../ui/gear').then(({ gearUi }) => {
    const g = gearUi(gearHost);
    gearUiRef = g;
    for (const b of g.cluster.buttons) hudCluster.add(b.el, b.order);
    hudCluster.addChip(g.cluster.chip);
    ui.heroSlot.replaceChildren();
    g.mountHero(ui.heroSlot);
    if (!testMode) g.maybeAutoCalendar();
  }).catch((e: unknown) => noteError(`gear failed to load: ${e instanceof Error ? e.message : String(e)}`));

  // Social: Clan (its own sub-tab over the shared social store), Arena (Sky Duels), Raid (Sky Siege). Each lazy.
  if (chatAllowed) {
    const store = getSocial(); // the Clan sub-tab is the leaderboard's My Clan view (the shell moves the one instance there)
    store.on(() => ui.badge('clan', store.state.invites.length && !store.state.clan ? store.state.invites.length : 0));
  }
  const PVP_LEDGER = `${SAVE_NS}pvp.ledger`; // shortcut: the ledger sits beside the save (GameState has no field for it); move it into the save when core adds one
  const stakes = (): Stakes => {
    const gems: Stakes['gems'] = {};
    for (const [k, t] of Object.entries(s.gear.gems)) gems[k as keyof Stakes['gems']] = [t[0] ?? 0, t[1] ?? 0];
    return { gold: s.gold, keys: s.gear.wallet.keys, glimmer: s.gear.wallet.glimmer, gems };
  };
  void import('../ui/pvp').then(({ mountArena }) => {
    const arena = mountArena({
      enabled: pvpAllowed,
      me: () => ({
        classId: s.climberClass, power: view.tapDamage * 5 + view.crewDps, crew: view.allies.map((x) => x.id),
        abilities: Object.entries(view.abilities).filter(([, x]) => x.unlocked).map(([id]) => id), bestFloor: s.bestFloor, dragon: view.pet?.id ?? null,
      }),
      stakes,
      onBadge: (n) => ui.badge('arena', n),
      applySettlement(st: Settlement): boolean {
        if (passive) return false; // another tab owns the save: leave it for that tab (the host repeats a settlement until it is acked)
        const before = engine.exportSave(s);
        const w = applyToWallet(stakes(), st);
        s.gold = w.gold;
        s.gear.wallet.keys = w.keys;
        s.gear.wallet.glimmer = w.glimmer;
        for (const [k, t] of Object.entries(w.gems)) { const cur = s.gear.gems[k as keyof typeof s.gear.gems]; if (cur && t) { cur[0] = t[0]; cur[1] = t[1]; } }
        if (!persistNow()) { // not stored: undo it in memory too, so the host's retry applies it exactly once
          const back = engine.importSave(before);
          if (back.ok) { back.state.lastSeenMs = s.lastSeenMs; s = back.state; }
          renderNow();
          return false;
        }
        gearHost.notify();
        renderNow();
        return true;
      },
      ledger: {
        load: () => { try { return new Ledger(JSON.parse(ls?.getItem(PVP_LEDGER) ?? '[]') as string[]).toJSON(); } catch { return []; } },
        save: (ids) => { try { ls?.setItem(PVP_LEDGER, JSON.stringify(ids)); } catch { /* storage full: a retry re-applies nothing (the server keeps the ack) */ } },
      },
      manifest: manifestP,
      audio: () => s.settings,
    });
    arenaRef = arena;
    ui.mount('arena', arena.el, arena);
    if (arenaPending) { arena.challenge(arenaPending); arenaPending = null; }
  }).catch((e: unknown) => noteError(`arena failed to load: ${e instanceof Error ? e.message : String(e)}`));
  void import('../ui/raid').then(({ mountRaid }) => {
    const raid = mountRaid({
      enabled: raidAllowed,
      stats: () => ({ tapDamage: view.tapDamage, crewDps: view.crewDps, critChance: view.critChance, critMult: K.critMult, classId: s.climberClass, displayName: '', bestFloor: s.bestFloor }),
      onBadge: (n) => ui.badge('raid', n),
      onClaim(items) {
        const gear: GearReward[] = []; // the Victory Chest's gear side (order 115): a cache of the key's grade + its key, gems, Skyhearts
        for (const it of items) {
          if (it.kind === 'gold' && it.minutes > 0) emit(engine.grant(s, rewardGold(s, it.minutes))); // gold per minute, not DPS (#2)
          else if (it.kind === 'embers' && it.amount > 0) grantEmbersNow(it.amount);
          else if (it.kind === 'gearKey' && it.amount > 0) gear.push({ t: 'cur', cur: 'keys', n: it.amount }, { t: 'cache', grade: it.rarity === 'epic' ? 'zenith' : it.rarity === 'rare' ? 'gale' : 'drift', n: it.amount });
          else if (it.kind === 'gem' && it.amount > 0) gear.push({ t: 'gem', gem: 'any', tier: Math.max(1, Math.min(GEM_TIERS, Math.round(it.tier))), n: it.amount });
          else if (it.kind === 'skyhearts' && it.amount > 0) gear.push({ t: 'cur', cur: 'skyhearts', n: it.amount });
        }
        if (gear.length) { emit(engine.gearAct(s, (g, c, r) => grantGear(g, gear, c, r, 'raid'), rng)); gearHost.notify(); }
        renderNow();
        if (!persistNow()) ui.notice('Your Siege rewards could not be saved on this device. Export your save from the Menu now.', null, 12000); // #7
      },
      manifest: manifestP,
      reduceMotion: reducedNow,
    });
    ui.mount('raid', raid.el, raid);
  }).catch((e: unknown) => noteError(`raid failed to load: ${e instanceof Error ? e.message : String(e)}`));

  // The Sky Clock: host time (GET /__time) + the device zone, at boot and every minute; v.sky stays neutral until it answers.
  const skyNow = (): void => { const t = hostClock.now(); if (t !== null) { emit(engine.setSky(s, t, deviceTz())); refresh(); } };
  void hostClock.ready.then(skyNow);
  setInterval(() => { if (!document.hidden) skyNow(); }, 60_000);

  // The rival chip: the next climber above on the best-floor board (cached by the social store; every 30 s while visible).
  if (chatAllowed) {
    const rivalTick = (): void => {
      if (document.hidden) return;
      void rivalInfo('bestFloor').then((r) => {
        const who = r ? (r.displayName ?? r.name ?? '') : '';
        ui.hud.rival(r && who && r.gap > 0 ? `\u25b2 ${who} +${engine.formatNumber(r.gap)}` : null, r && who ? `${who} is ${engine.formatNumber(r.gap)} floors ahead` : undefined);
      }).catch(() => undefined);
    };
    setTimeout(rivalTick, 4000);
    setInterval(rivalTick, 30_000);
  }
  // Identity (slice-identity): what this player has unlocked, the roster's portraits, the profile chip in the HUD cluster.
  registerPortraits('ally', ALLY_IDS.map((id) => ({ id, name: ALLIES[id].name, sprite: `ally-${id}` })));
  registerPortraits('pet', PET_IDS.map((id) => ({ id, name: PETS[id].name, sprite: `pet-${id}-3` })));
  const crewOf = Object.fromEntries(Object.entries(CREW_TO_ALLY).map(([c, x]) => [x, c])) as Record<string, string>;
  setIdentitySource(() => {
    const r = s.roster;
    const allies = ALLY_IDS.filter((id) => r.allies[id].owned);
    return {
      // Order 125: the save's real progress, also from before the v0.2 gear metrics existed (a v0.1 climber's floors and Guardians)
      metrics: { ...s.gear.metrics, bestFloor: Math.max(s.gear.metrics.bestFloor ?? 0, s.bestFloor), guardianKill: Math.max(s.gear.metrics.guardianKill ?? 0, s.stats.guardianKills),
        // QA N16: real Guardians (BOSS floors) only; reaching floor 10n+1 proves n of them fell (saves from before the metric)
        keeperKill: Math.max(s.gear.metrics.keeperKill ?? 0, Math.floor((s.bestFloor - 1) / 10)) },
      trophies: s.gear.trophies, classId: s.climberClass,
      allies: [...allies, ...allies.flatMap((id) => (crewOf[id] ? [crewOf[id]] : []))], // + the v0.2 crew ids an equipped portrait may name
      pets: PET_IDS.filter((id) => r.pets[id].owned && r.pets[id].hatch === 0),
    };
  });
  if (chatAllowed) hudCluster.add(mountProfileChip().el, 0); // compact: the portrait only (style.css), fight-first
  // ===== end v0.2 INT-UI =====

  // ---------- boot-time notices ----------
  for (const n of loaded.notes) noteError(n);
  if (loaded.kept) ui.notice('A save couldn\u2019t be read; it\u2019s kept in Menu \u2192 Backups.', { label: 'Backups', run: () => ui.openBackups() }, 12000);
  else if (loaded.notes.length) ui.toast(loaded.notes[0], 6000);
  // Add to Home Screen is an iPhone/iPad thing: never on a desktop (Hunter 11-14: the tip sat over the drawer header and tabs)
  else if (!isStandalone() && !prefs.get().welcomedHome && matchMedia('(pointer: coarse)').matches && html.dataset.layout !== 'drawer') {
    // Hunter 11-14 (88, D4): never a toast over gold or the rows: a dot on Menu until it is opened once; Menu shows the how-to card
    ui.badge('menu', true);
  }
  void navigator.storage?.persist?.().catch(() => undefined);

  if (devMode) { // dev params apply once per boot, to the dev slot only
    if (devFloorParam !== null) emit(engine.setFloor(s, devFloorParam));
    if (devGoldParam !== null) emit(engine.grant(s, devGoldParam));
    if (devEmbersParam !== null) grantEmbersNow(devEmbersParam);
  }
  advanceTo(Date.now()); // resume from the saved lastSeenMs: offline pay and the Welcome-back screen
  // BREAK (order 127): a session opens in CAMP, never mid-fight; Auto-continue skips it, and so does ?test=1 unless &camp=1
  if (!play.get().autoContinue && (!testMode || new URLSearchParams(location.search).get('camp') === '1')) engine.setCamp(s, true);
  renderNow();
  saveNow();
  if (cloud === 'boot') void cloudCheck();

  // ---------- the loop ----------
  let prevT = 0;
  let lastPerf = -Infinity;
  let lastFault = -Infinity;
  let lastBeat = 0;
  let perfShown = false;
  function frame(t: number): void {
    try {
      step(t);
    } catch (e) {
      // Keep the loop alive; surface the fault (to the error log and window.onerror) at most every 5 s.
      if (t - lastFault > 5000) { lastFault = t; setTimeout(() => { throw e; }); }
    }
    requestAnimationFrame(frame);
  }
  function step(t: number): void {
    const w0 = performance.now();
    clockT = t;
    if (prevT) { pushFrame(t - prevT); cadence.push(t - prevT); }
    prevT = t;
    advanceTo(Date.now());
    refresh(); // B1 pulls this once per frame through host.view()
    if (view.pick && testMode && !pickCardParam) { emit(engine.pick(s, view.pick.id, view.pick.options[0].id)); refresh(); }
    if (t - lastRender >= RENDER_MS) { ui.render(view, s); lastRender = t; }
    if (t - lastSave >= AUTOSAVE_MS) saveNow();
    if (t - lastBeat >= CADENCE_BEAT_MS) { // Low Power Mode throttles rAF to 30 Hz: suggest Battery Saver once, never force it
      const dtS = (t - lastBeat) / 1000;
      lastBeat = t;
      if (dtS < 5 && cadence.lowPower(dtS) && gfx.get().fps === 60 && gfx.get().preset !== 'battery') {
        ui.toast('Your phone is running at 30 fps. Battery Saver (Menu, Settings) keeps it smooth and cooler.', 6000);
      }
    }
    // ?perf=1: the detailed frame-time overlay (phone soak tests). Settings > Show FPS: one number, top-left.
    const showFps = !perfOverlay && gfx.get().showFps;
    if (!perfOverlay && !showFps && perfShown) { perfShown = false; ui.fps(null); }
    if ((perfOverlay || showFps) && t - lastPerf >= 500) {
      perfShown = true;
      lastPerf = t;
      const f = frameStats();
      if (perfOverlay) ui.perfLine(`p50 ${f.p50.toFixed(1)} ms\np95 ${f.p95.toFixed(1)} ms\np99 ${f.p99.toFixed(1)} ms\nupd ${f.update.toFixed(2)} ms\n${battle?.renderer() ?? 'none'} · DPR ${devicePixelRatio} / ${Math.min(devicePixelRatio, DPR_CAP)} · scale ${battle?.renderScale().toFixed(2) ?? '-'}`);
      else ui.fps(f.p50 > 0 ? Math.round(1000 / f.p50) : 0);
    }
    pushUpdate(performance.now() - w0);
  }
  requestAnimationFrame(frame);

  document.addEventListener('visibilitychange', () => {
    advanceTo(Date.now());
    if (document.hidden) hiddenGap = true;
    if (document.hidden) saveNow(false, true);
    else {
      renderNow();
      if (cloudUnreached && cloudAllowed && !passive) { cloud = 'boot'; void cloudCheck(); }
      if (!testMode) gearUiRef?.maybeAutoCalendar(); // once per local day, never in a Guardian fight
      skyNow();
    }
  });
  addEventListener('pageshow', () => { advanceTo(Date.now()); renderNow(); });
  addEventListener('pagehide', () => { advanceTo(Date.now()); saveNow(false, true); });

  // ---------- live update (order 126): a newer build on the host shows a banner; the page reloads (after a save) on a tap, at
  // the next floor-clear break, or when it comes back after 5+ min hidden. Off under ?test=1 unless &update=1. ----------
  if (import.meta.env.PROD && (!testMode || new URLSearchParams(location.search).get('update') === '1')) {
    const reloadNow = (): void => {
      advanceTo(Date.now());
      saveNow(false, true);
      try { sessionStorage.setItem(UPDATED_KEY, '1'); } catch { /* the title shows again: harmless */ }
      location.reload();
    };
    const modalUp = (): boolean => !!menuRef?.isOpen() || !!rosterLayer || !!document.querySelector('[data-testid="duel"]')
      || Array.from(document.querySelectorAll('[aria-modal="true"], [role="dialog"], [role="alertdialog"]')).some((d) => d.getClientRects().length > 0);
    const upd = createUpdater({
      sha: BUILD.sha, fetchSha: fetchLiveSha, now: () => Date.now(), reload: reloadNow,
      atBreak: () => view.clearHold > 0 && !modalUp(), // never mid-fight, mid-duel, mid-raid or over a sheet
      show() {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'update-banner';
        b.dataset.testid = 'update-banner';
        b.textContent = `Update ready \u2014 ${matchMedia('(pointer: fine)').matches ? 'click' : 'tap'} to refresh`;
        b.addEventListener('click', reloadNow);
        document.body.append(b);
        // phones: just under the top HUD (over it, it would hide the cluster's buttons); desktop: the CSS top-centre spot is clear
        const sub = document.querySelector('.hud-top .hud-sub'); // the HUD's last row (its chips arrive late: watch its size)
        const place = (): void => {
          b.style.top = sub && document.documentElement.dataset.layout !== 'drawer' ? `${Math.round(sub.getBoundingClientRect().bottom + 6)}px` : '';
        };
        place();
        addEventListener('resize', place);
        if (sub) new ResizeObserver(place).observe(sub);
        window.setInterval(() => upd.tick(), 250); // a clear hold is 0.6-1.1 s: sampled several times
      },
    });
    void upd.check();
    window.setInterval(() => void upd.check(), UPDATE_POLL_MS);
    addEventListener('focus', () => void upd.check());
    document.addEventListener('visibilitychange', () => { if (document.hidden) upd.hidden(); else void upd.visible(); });
  }

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch((e: unknown) => noteError(`service worker: ${e instanceof Error ? e.message : String(e)}`));
    });
  }
}
