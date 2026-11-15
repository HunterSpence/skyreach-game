/** The UI's number formatter: the game's short form (1.2K, 3.4aa) or, from Settings > Gameplay > Number format, scientific /
 *  engineering above 1e6 (core/gfx formatBig). The app sets the style from the Play prefs. */
import { engine } from '../core';
import { formatBig, type NumberFormat } from '../core/gfx';

let style: NumberFormat = 'short';
export const setNumberStyle = (s: NumberFormat): void => { style = s; };
export const fmt = (n: number): string => formatBig(n, style, engine.formatNumber);
