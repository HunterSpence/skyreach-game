/** The Skyreach core (slice A). `engine` implements the frozen contract in api.ts. */
import type { SkyEngine } from './api';
import { dailySeed, exportSave, formatNumber, importSave, readRivalCode, rivalCode } from './codec';
import * as E from './engine';
import { sheet } from './statsheet'; // STATS (order 87)

export const engine: SkyEngine = {
  newGame: E.newGame,
  tick: E.tick,
  elapse: E.elapse,
  tap: E.tap,
  buy: E.buy,
  useAbility: E.useAbility,
  pickBoon: E.pickBoon,
  challenge: E.challenge,
  failGuardian: E.failGuardian,
  buySummit: E.buySummit,
  canReforge: E.canReforge,
  reforge: E.reforge,
  sparksFor: E.sparksFor,
  offlineEarnings: E.offlineEarnings,
  view: E.view,
  exportSave,
  importSave,
  rivalCode,
  readRivalCode,
  formatNumber,
  rng: E.rng,
  grant: E.grant,
  setFloor: E.setFloor,
  pickClass: E.pickClass,
  growDragon: E.growDragon,
  pickAtlas: E.pickAtlas,
  guard: E.guard,
  elapseSome: E.elapseSome,
  dailySeed,
  focus: E.focus,
  setAllies: E.setAllies,
  setPet: E.setPet,
  renamePet: E.renamePet, // PETS (order 106)
  rosterAct: E.rosterAct,
  gearAct: E.gearAct,
  setSky: E.setSky,
  pick: E.pick,
  setClearHold: E.setClearHold,
  startNextFloor: E.startNextFloor, // BREAK (order 109)
  setCamp: E.setCamp, // BREAK (order 127)
  goldCost: E.goldCost,
  atlasReroll: E.atlasReroll,
  // STATS (order 87)
  allocAttr: E.allocAttr,
  resetAttrs: E.resetAttrs,
  sheet,
};

export { TICK, OFFLINE_MIN_SECONDS } from './balance';
