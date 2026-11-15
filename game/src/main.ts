import './style.css';
import { startApp } from './app/app';
import { blockBrowserZoom } from './app/no-zoom';

document.documentElement.dataset.boot = '1'; // FAULT-SEAM:boot-error
import { mountBattle } from './battle';
blockBrowserZoom(); // order 93: no double-tap / pinch page zoom on iPhone

const q = new URLSearchParams(location.search);
// Hunter 99 failsafe: index.html's boot cover never outlives a failed boot (app.ts removes it as soon as the start screen is up).
const dropBootCover = (): void => document.getElementById('boot-cover')?.remove();
window.setTimeout(dropBootCover, 6000);
if (q.get('gearui') === '1' || q.get('roster') === '1') dropBootCover();
const app = document.getElementById('app') as HTMLElement;
// Screen harnesses on the app's own build (their e2e specs run here, with the shipped CSS): lazy chunks, loaded only on these flags.
if (q.get('gearui') === '1') void import('./ui/gear/harness').then((m) => { app.remove(); void m.mountGearHarness(); }); // its own #app-less page (the game's #app grid would apply)
else if (q.get('roster') === '1') void import('./ui/roster/harness').then((m) => { app.removeAttribute('id'); app.id = 'lab'; m.mountRosterHarness(app); });
// D6 swapped at integration (plan §9.2): the static battle import replaces the optional glob.
else startApp(app, mountBattle); // the start screen (order 82) is mounted by app.ts
