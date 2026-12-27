// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Moves the mouse and presses keys. Reads one simple command per line from the app:
//   m x y | d b x y | u b x y | w dx dy | k code 0/1 | r
// Started with --dry it only prints what it would do.
import CoreGraphics
import Foundation

let dry = CommandLine.arguments.contains("--dry")
let source = CGEventSource(stateID: .hidSystemState)
var flags: CGEventFlags = []
var keys = Set<CGKeyCode>()
var buttons = Set<Int>()
var position = CGPoint.zero
var clicks: Int64 = 1
var lastDown = (time: 0.0, button: -1, at: CGPoint.zero)

func flag(_ code: CGKeyCode) -> CGEventFlags? {
  switch code {
  case 54, 55: return .maskCommand
  case 56, 60: return .maskShift
  case 58, 61: return .maskAlternate
  case 59, 62: return .maskControl
  default: return nil
  }
}

func post(_ event: CGEvent?, _ text: String) {
  if dry { print(text); fflush(stdout); return }
  event?.post(tap: .cghidEventTap)
}

func mouse(_ type: CGEventType, _ button: Int, _ label: String) {
  let b: CGMouseButton = button == 2 ? .right : button == 1 ? .center : .left
  let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: position, mouseButton: b)
  e?.flags = flags
  if type != .mouseMoved { e?.setIntegerValueField(.mouseEventClickState, value: clicks) }
  post(e, "\(label) \(button) \(Int(position.x)) \(Int(position.y)) clicks=\(clicks) flags=\(flags.rawValue)")
}

func move() {
  if buttons.contains(0) { mouse(.leftMouseDragged, 0, "drag") }
  else if buttons.contains(2) { mouse(.rightMouseDragged, 2, "drag") }
  else if buttons.contains(1) { mouse(.otherMouseDragged, 1, "drag") }
  else { mouse(.mouseMoved, 0, "move") }
}

func down(_ b: Int) {
  let now = ProcessInfo.processInfo.systemUptime
  let near = abs(position.x - lastDown.at.x) < 5 && abs(position.y - lastDown.at.y) < 5
  clicks = (b == lastDown.button && near && now - lastDown.time < 0.5) ? clicks + 1 : 1
  lastDown = (now, b, position)
  buttons.insert(b)
  mouse(b == 0 ? .leftMouseDown : b == 2 ? .rightMouseDown : .otherMouseDown, b, "down")
}

func up(_ b: Int) {
  guard buttons.remove(b) != nil else { return }
  mouse(b == 0 ? .leftMouseUp : b == 2 ? .rightMouseUp : .otherMouseUp, b, "up")
}

func key(_ code: CGKeyCode, _ isDown: Bool) {
  if isDown { keys.insert(code) } else if keys.remove(code) == nil { return }
  flags = keys.compactMap(flag).reduce(into: CGEventFlags()) { $0.insert($1) }
  let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: isDown)
  var f = flags
  if (123...126).contains(code) { f.insert(.maskNumericPad); f.insert(.maskSecondaryFn) }
  e?.flags = f
  post(e, "key \(code) \(isDown ? "down" : "up") flags=\(f.rawValue)")
}

func release() {
  for b in buttons { up(b) }
  for k in keys.sorted(by: { (flag($0) == nil ? 0 : 1) < (flag($1) == nil ? 0 : 1) }) { key(k, false) }
}

while let line = readLine() {
  let p = line.split(separator: " ")
  let n = p.dropFirst().compactMap { Double($0) }
  guard let c = p.first, n.count == p.count - 1, n.allSatisfy({ $0.isFinite && abs($0) < 100_000 }) else { continue }
  switch (c, n.count) {
  case ("m", 2): position = CGPoint(x: n[0], y: n[1]); move()
  case ("d", 3) where (0...2).contains(n[0]): position = CGPoint(x: n[1], y: n[2]); down(Int(n[0]))
  case ("u", 3) where (0...2).contains(n[0]): position = CGPoint(x: n[1], y: n[2]); up(Int(n[0]))
  case ("w", 2):
    let e = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: Int32(-n[1]), wheel2: Int32(-n[0]), wheel3: 0)
    e?.flags = flags
    post(e, "scroll \(Int(n[0])) \(Int(n[1]))")
  case ("k", 2) where (0...127).contains(n[0]): key(CGKeyCode(n[0]), n[1] == 1)
  case ("r", 0): release()
  default: break
  }
}
release()
