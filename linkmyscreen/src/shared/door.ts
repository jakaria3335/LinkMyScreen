// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
/** The tunnel's door on this computer, written as an address WebRTC can try. The lowest priority: a direct way always wins. */
export const doorCandidate = (d: { ip: string; port: number }): RTCIceCandidateInit => ({ candidate: `candidate:9 1 udp 1 ${d.ip} ${d.port} typ host generation 0`, sdpMid: '0', sdpMLineIndex: 0 });
