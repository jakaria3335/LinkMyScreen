// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
/** Stops password guessing: after 5 wrong tries, everything is blocked for a while and the password changes. */
export class Limiter {
  private fails = 0;
  private rounds = 0;
  private until = 0;
  constructor(private onLock: () => void, private now: () => number = Date.now) {}
  locked() { return this.now() < this.until; }
  fail() {
    if (++this.fails < 5) return;
    this.fails = 0;
    this.until = this.now() + Math.min(60_000 * 2 ** this.rounds++, 3_600_000);
    this.onLock();
  }
  success() { this.fails = 0; this.rounds = 0; }
}
