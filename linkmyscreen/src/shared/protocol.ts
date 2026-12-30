// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
export type ErrorCode = 'wrong-id' | 'wrong-password' | 'locked' | 'busy' | 'declined' | 'timeout' | 'ended' | 'protocol' | 'offline' | 'need-password' | 'not-trusted' | 'crashed' | 'no-picture' | 'no-route' | 'no-start';

export type InputEvent =
  | { k: 'm'; x: number; y: number }
  | { k: 'd' | 'u'; b: 0 | 1 | 2; x: number; y: number }
  | { k: 'w'; dx: number; dy: number }
  | { k: 'key'; c: string; down: boolean }
  | { k: 'release' };

export type Quality = 'auto' | 'sharp' | 'fast';

/** Messages sent by the viewer over the encrypted data channel. */
export type ViewerMessage = InputEvent | { k: 'screen'; i: number } | { k: 'quality'; q: Quality } | { k: 'view'; w: number; h: number };
/** Sent by the sharing computer when something on its side needs the viewer's attention. */
export interface Notice { k: 'notice'; t: string }
import type { Line } from './line';
/** Every 2 seconds from the sharing computer: its upload speed estimate, lost data, and what limits the picture. */
export interface Net { k: 'net'; up: number; loss: number; fps: number; limit: 'none' | 'cpu' | 'bandwidth' | 'other'; /** This side's own internet. */ line?: Line }

export interface SessionInfo { k: 'info'; host: string; os: 'mac' | 'win'; remote: boolean; control: boolean; files: boolean; screens: number; current: number }

// File transfer, on its own data channel. Binary messages are pieces of the current file.
export const CHUNK = 64 * 1024;
/** Most bytes allowed on the way before the receiver has confirmed some of them. */
export const WINDOW = 4 * 1024 * 1024;
export interface FileItem { name: string; dir: boolean; size: number }
export type FileRequest =
  | { k: 'list'; path: string[] }
  | { k: 'put'; id: number; path: string[]; name: string; size: number }
  | { k: 'get'; id: number; path: string[]; name: string }
  | { k: 'ack'; id: number; n: number }
  | { k: 'cancel'; id: number };
export type FileEvent =
  | { k: 'list'; folder: string; path: string[]; items: FileItem[]; more: boolean }
  | { k: 'ready'; id: number }
  | { k: 'ack'; id: number; n: number }
  | { k: 'saved'; id: number; name: string }
  | { k: 'file'; id: number; name: string; size: number }
  | { k: 'error'; id: number; message: string };
