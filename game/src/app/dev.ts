/** Dev-mode plumbing that is not game state: the persistent switch, leaving dev mode, and the Guardian-floor arithmetic. */
import { DEV_PARAMS } from '../core/api';
import { GUARDIAN_EVERY } from '../core/balance';
import { DEV_FLAG_KEY, devMode } from './platform';

/** The first Guardian floor above `floor` (a Guardian floor itself skips to the next one). */
export const nextGuardianFloor = (floor: number): number => (Math.floor(floor / GUARDIAN_EVERY) + 1) * GUARDIAN_EVERY;

const setFlag = (on: boolean): void => {
  try { if (on) localStorage.setItem(DEV_FLAG_KEY, '1'); else localStorage.removeItem(DEV_FLAG_KEY); } catch { /* blocked storage: the URL params still work */ }
};

/** Turn dev mode on or off without a URL (Menu: tap the build label 7 times). The page reloads into the other save slot;
 *  the pagehide save writes the slot we are leaving, so neither slot is ever mixed with the other. */
export function toggleDevMode(): void {
  const url = new URL(location.href);
  if (!devMode) {
    setFlag(true);
    location.reload();
    return;
  }
  setFlag(false);
  for (const k of Object.values(DEV_PARAMS)) url.searchParams.delete(k); // dev, speed, floor, gold, embers
  location.assign(url.toString()); // the same URL minus the dev params; identical means a plain reload
}
