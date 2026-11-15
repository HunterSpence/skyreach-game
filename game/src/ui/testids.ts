/**
 * DOM data-testid contract. Frozen like api.ts. Owner of each id in brackets: [B2] app shell/UI, [B1] battle
 * feel overlay. Slice C targets them.
 * Rules for the owners:
 * - Conditional elements (fight, coach, boonOffer, welcome, reforgeConfirm, autoBuy, floorBanner, guardianPlate,
 *   toast, perfOverlay) are absent or carry `hidden` when not applicable. Tests use toBeVisible()/toBeHidden().
 * - A button that cannot act carries `disabled` (locked or unaffordable buy, reforge before unlock).
 * - The active tab has aria-selected="true"; inactive panels carry `hidden`. Buy-mode buttons use aria-pressed.
 * - Every touch target is >= 44x44 CSS px. DOM numbers are engine.formatNumber text; tests read numbers from
 *   window.__sky, never from text.
 * - No panel is ever empty: a tab with nothing to act on yet shows an explainer of what unlocks it (G7).
 */
import type { AbilityId, BuyMode, ClassId, SummitId, UnitId } from '../core/api';

/** v0.2 nav (INT-UI): five main tabs; Climb and Social carry sub-tabs that keep the v0.1/panels2 ids (tab-summit, tab-chat ...). */
export type TabId = 'climb' | 'atlas' | 'hero' | 'social' | 'menu';
export const TABS: readonly TabId[] = ['climb', 'atlas', 'hero', 'social', 'menu'];
/** A panel: each main tab's own panel plus the sub-tab panels (Summit inside Climb; Ranks, Chat, Clan, Arena, Raid inside Social). */
export type SubId = 'climb' | 'summit' | 'atlas' | 'hero' | 'ranks' | 'chat' | 'clan' | 'arena' | 'raid' | 'menu';
export const SUBS: Readonly<Record<TabId, readonly SubId[]>> = {
  climb: ['climb', 'summit'], atlas: ['atlas'], hero: ['hero'], social: ['ranks', 'chat', 'clan', 'arena', 'raid'], menu: ['menu'],
};
export const GROUP = Object.fromEntries(TABS.flatMap((t) => SUBS[t].map((x) => [x, t]))) as Readonly<Record<SubId, TabId>>;
export type FloaterKind = 'damage' | 'crit' | 'gold';

export const TID = {
  // Battle area: B2 owns the container, input and DOM HUD; B1 mounts canvas + overlay inside `battle`.
  battle: 'battle', // [B2] top ~46% of the viewport
  tapArea: 'tap-area', // [B2] pointerdown = one tap per pointer; covers the canvas
  floorLabel: 'floor-label', // [B2] "Floor 37 · 444 m · Aurora Reach"
  ability: (id: AbilityId) => `ability-${id}`, // [B2] button on the canvas bottom edge, cooldown ring inside
  damageLane: 'damage-lane', // [B1] lane above the enemy; floaters never leave it or cover the HUD
  floater: 'floater', // [B1] many; data-kind = FloaterKind; damage merges into one rolling total per enemy
  floorBanner: 'floor-banner', // [B1] altitude wording after each floor clear, e.g. "+12 m · Floor 13"
  guardianPlate: 'guardian-plate', // [B1] Guardian name + tag while a Guardian is up
  // Gold bar and goal strip [B2]
  gold: 'gold',
  tapDamage: 'tap-damage',
  crewDps: 'crew-dps',
  nextGoal: 'next-goal', // always visible
  milestones: 'milestones', // chips for MILESTONE floors
  fight: 'fight-button', // visible only while farming; engine.challenge
  coach: 'coach-line', // visible only while farming (view.coach)
  // Bottom panel [B2]
  bottomPanel: 'bottom-panel',
  tab: (t: TabId | SubId) => `tab-${t}`, // a main tab, or a sub-tab whose id is not its group's (tab-summit, tab-chat ...)
  /** The sub-tab button: `sub-climb` (Upgrades) for the group's own panel, else tab-<sub>. */
  subTab: (t: SubId) => (GROUP[t] === t ? `sub-${t}` : `tab-${t}`),
  panel: (t: SubId) => `panel-${t}`,
  // Climb tab
  unitList: 'unit-list', // overflow-y auto inside panel-climb; the document itself never scrolls
  unitRow: (u: UnitId) => `unit-row-${u}`, // unlocked units + exactly one teaser row: the next locked crew, with its unlock floor
  unitLevel: (u: UnitId) => `unit-level-${u}`,
  buy: (u: UnitId) => `buy-${u}`,
  bestValue: 'best-value', // exactly one badge, inside the best unit's row
  buyMode: (m: BuyMode) => `buy-mode-${m}`, // buy-mode-1, buy-mode-10, buy-mode-max
  autoBuy: 'auto-buy', // toggle, always shown; disabled with a hint until view.autoBuyAvailable (v0.2)
  // Boons tab + pick overlay
  boonList: 'boon-list',
  boonOffer: 'boon-offer', // overlay; exactly view.boonOffer.length options
  boonOption: (i: number) => `boon-option-${i}`,
  // Summit tab
  sparks: 'sparks',
  embers: 'embers',
  reforgePreview: 'reforge-preview', // "Reforge now: +N Sparks"; always visible
  reforge: 'reforge-button',
  reforgeConfirm: 'reforge-confirm', // second tap; Reforge runs only after it
  summitNode: (id: SummitId) => `summit-${id}`, // buys the next rank
  // Menu tab
  saveExport: 'save-export', // fills save-code with engine.exportSave
  saveCode: 'save-code', // readonly textarea
  saveImportInput: 'save-import-input',
  saveImport: 'save-import', // engine.importSave; state unchanged on failure
  saveImportStatus: 'save-import-status', // "Loaded" or the error text
  rivalCode: 'rival-code',
  rivalInput: 'rival-input',
  rivalCard: 'rival-card',
  musicVolume: 'music-volume', // range 0..1
  sfxVolume: 'sfx-volume', // range 0..1
  muteToggle: 'mute-toggle',
  silentMode: 'silent-mode-toggle', // "Play sound in silent mode" (off = respect the iPhone silent switch)
  stats: 'stats',
  installHint: 'install-hint', // "Add to Home Screen first" when not standalone
  debugCopy: 'debug-copy', // "Copy debug report"
  errorLog: 'error-log', // last 20 errors
  // Overlays [B2]
  welcome: 'welcome-back',
  welcomeGold: 'welcome-gold',
  welcomeFloors: 'welcome-floors',
  welcomeDismiss: 'welcome-dismiss',
  toast: 'toast',
  perfOverlay: 'perf-overlay', // ?perf=1: p50/p95/p99 frame ms, renderer, DPR
  // ----- Added 2026-11-13 (slice classes, G4c/G4d) -----
  classPicker: 'class-picker', // [B2] overlay while view.classPending (a new game, after each Reforge)
  classOption: (c: ClassId) => `class-option-${c}`, // [B2] a card: name, one-line effect, portrait (art or tint)
  classBadge: 'class-badge', // [B2] the active class's name, in the Climber's row
  dragonCard: 'dragon-card', // [B2] Summit tab, from the egg on
  dragonStage: 'dragon-stage', // [B2] "Vesper · Hatchling · Lv 2"
  dragonPreview: 'dragon-preview', // [B2] the breath now and after the next growth, before it is bought
  dragonGrow: 'dragon-grow', // [B2] spends Embers; disabled when short or fully grown
  hatch: 'hatch-moment', // [B1] a short visual over the battle on the hatch event
  // ----- Added 2026-11-13 night (UI slice: Settings sheet, dev panel) -----
  settingsOpen: 'settings-open', // [B2] Menu: opens the Settings sheet
  settingsSheet: 'settings-sheet', // [B2] the sheet (dialog); hidden when closed
  settingsClose: 'settings-close', // [B2] "Done"
  gfx: (field: string) => `gfx-${field}`, // [B2] a row's segmented group (preset, resolution, fps, glow, lighting, particles, weather,
  //   parallax, damageNumbers, reduceMotion, reduceFlashing, colorBlind, textSize, batterySaver, showFps) or the range (shake)
  gfxOpt: (field: string, value: string | number) => `gfx-${field}-${value}`, // [B2] one option: aria-pressed; booleans are on/off
  gfxBlurb: 'gfx-blurb', // [B2] the line under the preset (PRESET_BLURB)
  gfxHz: 'gfx-120hz', // [B2] present only while the measured rAF rate is above 100 Hz
  gfxReset: 'gfx-reset', // [B2] Reset to defaults
  buildLabel: 'build-label', // [B2] Menu: version label; 7 taps toggle dev mode
  devButton: 'dev-button', // [B2] dev mode only: the floating DEV button
  devPanel: 'dev-panel', // [B2] dev mode only: the sheet it opens
  dev: (id: string) => `dev-${id}`, // [B2] dev panel controls: speed-<n>, gold, embers, floor-input, floor-go, guardian, hour, class-<id>, fps, reset, close
  // ----- Added 2026-11-13 night (save safety: cloud, two tabs, import confirm + undo, backups) -----
  cloudStatus: 'cloud-status', // [B2] Menu: "Cloud save: on as <player> · saved 12 s ago" or "Cloud save: off"
  cloudConflict: 'cloud-conflict', // [B2] sheet: newer progress in the cloud
  cloudUse: 'cloud-use', // [B2] "Use cloud"
  cloudKeep: 'cloud-keep', // [B2] "Keep this device" (overwrites the cloud: PUT force)
  importConfirm: 'import-confirm', // [B2] sheet: current vs incoming before an import or a restore replaces progress
  importReplace: 'import-replace', // [B2] "Replace my progress"
  importCancel: 'import-cancel', // [B2] "Cancel"
  tabPassive: 'tab-passive', // [B2] blocking sheet: "Skyreach is open in another tab." This tab no longer saves.
  tabPlayHere: 'tab-play-here', // [B2] "Play here" (reloads: the newest tab wins)
  notice: 'notice', // [B2] a notice with an optional action (Undo after an import; Backups after an unreadable save)
  noticeAction: 'notice-action', // [B2] its button
  backupsOpen: 'backups-open', // [B2] Menu: opens the Backups screen
  backupsSheet: 'backups-sheet', // [B2] the screen (dialog)
  backupsClose: 'backups-close', // [B2] "Done"
  backupRow: 'backup-row', // [B2] many; data-kind = cloud | undo | corrupt | slot
  backupRestore: 'backup-restore', // [B2] inside a row: goes through import-confirm; disabled when this version can't read it
  backupCopy: 'backup-copy', // [B2] inside a row: copies the code to the clipboard
  // ----- Added 2026-11-14 (v0.2 panels: compact HUD, Ranks + Chat tabs) -----
  fps: 'fps-counter', // [B2] Settings > Show FPS: one number, top-left of the HUD (?perf=1 keeps perf-overlay instead)
  openSettings: 'open-settings', // [B2] the gear, top-right of the HUD: opens the Settings sheet
  tabBadge: (t: TabId | SubId) => `tab-badge-${t}`, // [B2] a tab's count badge (Chat: unread messages); hidden at 0
  focusToggle: 'focus-toggle', // [B2] Battle Focus: the dock, panel and tabs slide away; <html data-focus="1"> while on
  hudCluster: 'hud-cluster', // [B2] top-right row of round icon buttons (gear + focus last; wave 2 adds more) and a currency chip
  // Ability info (never an "ability-" prefix: measure() and G4b.11 read every [data-testid^="ability-"] as an ability button)
  abilityCard: 'abinfo-card', // [B2] hold (touch) / hover (mouse) / tap the name: what the ability does, with the view's numbers
  abilityHint: 'abinfo-hint', // [B2] one-time "<Name> unlocked: hold to see what it does"
  codexOpen: 'abilities-open', // [B2] Menu: opens the Abilities codex
  codexSheet: 'abilities-sheet', // [B2] the codex (dialog)
  codexClose: 'abilities-close',
  codexRow: (id: AbilityId) => `codex-${id}`,
  defeat: 'defeat-card', // [B2] a Guardian won: "Upgrade <unit> (+N%)" and a second way forward; under the HUD, 7 s
  defeatUpgrade: 'defeat-upgrade',
  defeatAlt: 'defeat-alt',
  powerRush: 'power-rush', // [B2] the Reforge moment: rays and "Reforged! +N Sparks" for ~1.7 s (pointer-events none)
  tickerSlot: 'ticker-slot', // [B2] Battle Focus: the bottom strip holding the global chat ticker
  // ----- Added 2026-11-14 (v0.2 INT-UI: nav, mounts, HUD chips) -----
  allyChip: (i: number) => `ally-chip-${i}`, // Climb header: an active ally (tap: the roster's Allies screen)
  petChip: 'pet-chip',
  atlasPanelOpen: 'atlas-panel-open', // Atlas tab: opens the Sky Atlas chart
  rosterOpen: (s: string) => `roster-open-${s}`, // Hero tab: allies | pets | tree (full-screen roster)
  phaseChip: 'phase-chip', // HUD: Dawn / Day / Dusk / Night (v.sky)
  rivalChip: 'rival-chip', // HUD: the next climber to pass on the leaderboard
} as const;
