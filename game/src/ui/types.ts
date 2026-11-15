import type { AbilityId, BuyMode, ClassId, GameEvent, GameState, GameView, OfflineResult, SummitId, UnitId } from '../core/api';
import type { GfxStore } from '../app/gfx-store';
import type { SubId, TabId } from './testids';
import type { Gift } from '../app/social-client';

/** What the shell asks of the app for screens the app mounts lazily (v0.2 INT-UI). Every port is optional: absent = no-op. */
export interface ShellPorts {
  /** The Sky Atlas chart (mounted by the app's atlas block). */
  openAtlas?(): void;
  /** The full-screen roster (allies, pets, the hero talent tree). */
  openRoster?(screen: 'allies' | 'pets' | 'tree'): void;
  /** A player card's Challenge (chat names, Ranks rows): the Arena composer. */
  challenge?(displayName: string): void;
  /** Gifts a clan mailbox Claim took out: the app credits them. */
  onGift?(gifts: Gift[]): void;
  /** The v0.2 settings menu (code-split). */
  openSettings?(): void;
  /** A panel was shown (the app clears one-time hints). */
  onGo?(sub: SubId): void;
  /** Hunter 85: resolve the pending choice card (partner / first pet). */
  pick?(id: string, optionId: string): void;
  /** Hunter 86: Atlas reroll for gold (the path clears, its picks return). */
  atlasReroll?(): void;
}
/** The HUD's v0.2 chips (phase of the Skyclock, the next rival). */
export interface HudChips {
  sky(s: { phase: string; moon: string; nextInMs: number; mods: readonly string[] } | null | undefined): void;
  rival(text: string | null, title?: string): void;
}

/** The hidden dev panel's verbs (null in `Actions.dev` unless dev mode is on). Each one reuses the engine calls the test hook uses. */
export interface DevControls {
  speed(): number;
  setSpeed(n: number): void;
  /** +gold: 10x the current gold, at least 1e6. */
  addGold(): void;
  addEmbers(n: number): void;
  jumpToFloor(n: number): void;
  nextGuardian(): void;
  /** The real resume path after "the phone was locked for an hour". */
  advanceHour(): void;
  setClass(id: ClassId): void;
  /** A new game in the dev slot only. */
  resetSave(): void;
}

/** What the DOM may ask of the app. The app owns state, time, saving and the battle. */
export interface Actions {
  tap(x: number, y: number): void;
  buy(u: UnitId): void;
  setBuyMode(m: BuyMode): void;
  toggleAutoBuy(): void;
  /** Hunter 90: auto-buy keeps this share of gold (0, 0.1, 0.25, 0.5); null until the engine offers it. */
  setAutoReserve: ((x: number) => void) | null;
  useAbility(id: AbilityId): void;
  challenge(): void;
  pickBoon(index: number): void;
  reforge(): void;
  buySummit(id: SummitId): void;
  pickClass(id: ClassId): void;
  growDragon(): void;
  exportSave(): string;
  /** Replace the progress with `code` (any confirm has already happened). The replaced save is kept as the undo copy and an
   *  Undo notice shows for 4 s (the replaced save stays in Backups); nothing changes when the code is unreadable or the undo copy can't be stored. */
  importSave(code: string): { ok: true } | { ok: false; error: string };
  /** A save code's summary for the confirm sheet and Backups, or why this version can't read it. */
  describeSave(code: string): SaveCard | { error: string };
  /** Every copy of the progress this device can reach (Menu, Backups); the cloud entry needs a fetch. */
  backups(): Promise<BackupEntry[]>;
  /** "Cloud save: on as hunter · saved 12 s ago" or "Cloud save: off". */
  cloudLine(): string;
  /** commit = write the save now (slider released), else just edit. */
  setSettings(p: Partial<GameState['settings']>, commit: boolean): void;
  silentMode: { get(): boolean; set(on: boolean): void };
  closeWelcome(): void;
  /** BREAK (order 109): NEXT FLOOR on the floor-clear break card. */
  nextFloor(): void;
  state(): Readonly<GameState>;
  debugReport(): string;
  errors(): readonly string[];
  /** Graphics settings (src/app/gfx-store.ts): stored apart from GameState, applied live. */
  gfx: GfxStore;
  /** Measured rAF rate in Hz (0 until enough frames): the Settings sheet shows the 120 Hz hint only above 100. */
  measuredHz(): number;
  dev: DevControls | null;
  /** Menu: the build label tapped 7 times. Reloads into (or out of) dev mode. */
  toggleDev(): void;
}

export interface SaveCard { floor: number; best: number; sparks: number; playSeconds: number; savedAt: number }
export interface BackupEntry {
  kind: 'cloud' | 'undo' | 'corrupt' | 'slot';
  title: string;
  code: string;
  /** When it was saved (ms), if known. */
  at: number | null;
  /** null: this version can't read it (Restore is off, Copy still works). */
  card: SaveCard | null;
  /** The slot the game is playing from: nothing to restore. */
  current?: boolean;
}
/** A two-choice sheet comparing two saves: the import confirm (C) and "newer progress in the cloud" (A). */
export interface Compare {
  tid: string;
  title: string;
  note: string;
  cols: [string, string];
  left: SaveCard;
  right: SaveCard;
  yes: { label: string; tid: string; run(): void; danger?: boolean };
  no: { label: string; tid: string; run(): void };
  /** Escape / dismiss. Absent: Escape = `no` (safe when `no` is Cancel). Present: `no` writes, so dismissing must not. */
  dismiss?: () => void;
}

export interface WelcomeInfo {
  before: { gold: number; floor: number; best: number };
  after: { gold: number; floor: number; best: number };
  off: OfflineResult;
  view: GameView;
}

export interface Ui {
  /** The element B1 mounts its canvas and feel overlay into. */
  stage: HTMLElement;
  render(view: GameView, st: Readonly<GameState>): void;
  events(ev: readonly GameEvent[], view: GameView): void;
  welcome(info: WelcomeInfo): void;
  welcomeOpen(): boolean;
  /** The class picker is showing (live time waits, like the Welcome-back screen). */
  pickerOpen(): boolean;
  toast(msg: string, ms?: number): void;
  /** The ?perf=1 frame-time overlay; an empty string hides it. */
  perfLine(text: string): void;
  /** Settings > Show FPS: one number top-left of the HUD; null hides it. */
  fps(n: number | null): void;
  /** A notice that stays put (a later toast can't push it out), with an optional action button. */
  notice(msg: string, action: { label: string; run(): void } | null, ms: number): void;
  compare(c: Compare): void;
  /** Blocking: another tab took over this save; "Play here" reloads. */
  passive(): void;
  openBackups(): void;
  /** Show a panel (its main tab, then the sub-tab). */
  go(sub: SubId): void;
  /** The panel showing now. */
  tab(): SubId;
  /** Next / previous main tab (keys). */
  cycleTab(dir: 1 | -1): void;
  toggleFocus(): void;
  /** Desktop drawer: close it if open (Esc). */
  closeDrawer(): boolean;
  /** Put a lazily built screen into a sub panel (clan, arena, raid); `life` starts and stops its polling with the panel. */
  mount(sub: SubId, el: HTMLElement, life?: { show?(): void; hide?(): void }): void;
  /** A tab or sub-tab badge: a count or a dot (true); 0 / false hides it. */
  badge(t: SubId | TabId, v: number | boolean): void;
  /** The Hero tab's gear slot (the paper-doll mounts here). */
  heroSlot: HTMLElement;
  /** Top-left: the FPS number's slot (the Performance overlay mounts beside it). */
  fpsSlot: HTMLElement;
  hud: HudChips;
  /** Hold / hover info card on any element (the Guard button, the combo counter). */
  explain(el: HTMLElement, content: () => import('./abilities').InfoContent): void;
  /** The last view rendered (for info cards the app attaches). */
  view(): GameView | null;
}
