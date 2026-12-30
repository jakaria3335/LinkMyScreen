// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How much smaller to send the picture: whole numbers only. Letters that move by whole dots cost the encoder almost nothing.
 * At a size in between they all look new in every picture: 4 to 6 times more data, and scrolling stutters (test/smooth.mjs).
 */
export function shrink(screen: { w: number; h: number }, view: { w: number; h: number }, most: number, slow: boolean): number {
  if (!screen.w || !screen.h) return 1;
  const limit = Math.ceil(screen.w / most), fits = view.w && view.h ? Math.floor(Math.min(screen.w / view.w, screen.h / view.h)) : 1;
  return Math.min(4, Math.max(1, limit, fits, slow ? 2 : 1));
}
