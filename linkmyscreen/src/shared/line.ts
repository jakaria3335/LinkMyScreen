// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Whose internet is slow? Each computer times its own short trip to the nearest server, so one side's number says nothing about
// the other side. The delay between the two computers also holds the distance, which nobody can fix.
import type { Net } from './protocol';

/** ms: the usual trip. jump: how much longer the slowest one took. lost: how many of the last tries failed. */
export interface Line { ms: number; jump: number; lost: number; of: number }
export class LineMeter {
  private tries: (number | null)[] = [];
  /** One trip in milliseconds, or null when it failed. */
  add(ms: number | null) { this.tries.push(ms); if (this.tries.length > 8) this.tries.shift(); }
  read(): Line | undefined {
    if (this.tries.length < 2) return undefined;
    const ok = this.tries.filter((t): t is number => t !== null).sort((a, b) => a - b), ms = ok[Math.floor((ok.length - 1) / 2)] ?? 0;
    return { ms: Math.round(ms), jump: Math.round((ok.at(-1) ?? 0) - ms), lost: this.tries.length - ok.length, of: this.tries.length };
  }
}
export function cleanLine(v: any): Line | undefined {
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.min(x, 60_000) : null), r = { ms: n(v?.ms), jump: n(v?.jump), lost: n(v?.lost), of: n(v?.of) };
  return Object.values(r).includes(null) ? undefined : (r as Line);
}
export type Level = 'good' | 'ok' | 'bad' | '';
export interface Light { level: Level; short: string; why: string }

function side(l: Line | undefined, whose: 'Your' | 'Their'): Light {
  if (!l) return { level: '', short: 'Checking...', why: `Measuring ${whose.toLowerCase()} internet.` };
  const trip = `${l.ms} ms to the nearest server`;
  if (l.lost >= 2) return { level: 'bad', short: 'Internet drops', why: `${whose} internet stopped answering ${l.lost} of the last ${l.of} times. Move closer to the Wi-Fi router, or use a cable.` };
  if (l.ms > 400) return { level: 'bad', short: 'Slow internet', why: `${whose} internet is slow: ${trip}. Another device may be using it.` };
  if (l.ms > 180) return { level: 'ok', short: 'Internet is a bit slow', why: `${whose} internet is a bit slow: ${trip}.` };
  if (l.jump > 300) return { level: 'ok', short: 'Internet is uneven', why: `${whose} internet is fast (${trip}), but sometimes waits ${l.jump} ms longer. Weak Wi-Fi or a big download can cause that.` };
  return { level: 'good', short: 'Good', why: `${whose} internet is good: ${trip}.` };
}
/** One light for each side. old: the other computer's app cannot measure its own side yet. */
export function lights(mine: Line | undefined, net: Net | null, old: boolean): { you: Light; them: Light; between: string } {
  const you = side(mine, 'Your'); let them = side(net?.line, 'Their'), between = '';
  if (old) them = { level: '', short: 'Update their app', why: 'LinkMyScreen on their computer is too old to measure its internet. Update it to 0.8.0 or newer.' };
  if (net?.limit === 'cpu' && them.level !== 'bad') them = { level: 'ok', short: 'Computer is busy', why: 'Their computer is too busy to send the picture faster. Closing heavy apps there helps.' };
  if ((net?.loss ?? 0) > 0.03) between = `${Math.round(net!.loss * 100)}% lost on the way`;
  else if (net?.limit === 'bandwidth') between = 'the way between you is slow';
  // Slow in between, one side looks fine and the other does not: the reason is already shown on that side.
  if (between && (you.level === 'ok' || you.level === 'bad' || them.level === 'ok' || them.level === 'bad')) between = '';
  return { you, them, between };
}
