import Carbon.HIToolbox
import CoreGraphics
import Foundation

/// Right Option gestures, from a listen-only event tap or, without Input Monitoring, a 60 Hz
/// poll of the modifier state.
///
/// - Double tap (two presses under 220 ms each, the second starting within 350 ms of the first
///   release): `toggle`, at the second release.
/// - Hold past 220 ms with nothing else pressed: `ptt-down` (at the press), `ptt-up` at release.
/// - Any other key, modifier or click during a hold: `ptt-cancel`; a chord before 220 ms is ignored.
/// - While a password field has secure input, other keys are invisible, so ⌥-letter can't be told
///   from a hold: holds are ignored there, double taps still work.
final class Hotkey: @unchecked Sendable {
  enum Mechanism: String { case eventTap = "event-tap", poll, off }

  static let holdMs = 220.0
  static let doubleTapGapMs = 350.0
  static let rightOptionKeyCode: Int64 = 61
  // Device-dependent modifier bits (IOLLEvent.h): which physical key is down.
  static let rightOptionBit: UInt64 = 0x40
  static let otherInputs: [CGEventType] = [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown]
  static let otherModifierBits: UInt64 = 0x1 | 0x2 | 0x4 | 0x8 | 0x10 | 0x20 | 0x2000

  private enum State {
    case idle
    case pressed(downAt: Double, second: Bool)
    case waitingForSecond(releasedAt: Double)
    case holding
    /// A chord or a cancelled hold: ignore everything until Right Option is released.
    case blocked
  }

  private(set) var mechanism = Mechanism.off
  private let queue = DispatchQueue(label: "matter-voice.hotkey", qos: .userInteractive)
  private let emit: (String, Double) -> Void
  private var escapeSession: String?
  private var escapeWriter: Writer?
  private var escapeTimer: DispatchSourceTimer?
  private var enabled = false
  private var state = State.idle
  private var holdTimer: DispatchSourceTimer?
  private var flagsTap: CFMachPort?
  private var keyTap: CFMachPort?
  private var pollTimer: DispatchSourceTimer?
  private var polledRightDown = false
  private var polledOthers: UInt64 = 0
  private var pressAt = 0.0

  init(forcePoll: Bool, emit: @escaping (String, Double) -> Void) {
    self.emit = emit
    if CGSessionCopyCurrentDictionary() == nil {
      // No window server session (ssh, launchd daemon): nothing to listen to.
      return
    }
    // Preflight never prompts; creating a tap without Input Monitoring could.
    if !forcePoll && CGPreflightListenEventAccess() && createTaps() {
      mechanism = .eventTap
    } else {
      mechanism = .poll
    }
  }

  /// `config.hotkey`: "right-option" turns it on, "off" turns it off.
  func setEnabled(_ on: Bool) {
    queue.async { [self] in
      guard on != enabled, mechanism != .off else { return }
      enabled = on
      resetGesture()
      switch mechanism {
      case .eventTap:
        if let flagsTap { CGEvent.tapEnable(tap: flagsTap, enable: on) }
      case .poll:
        if on { startPolling() } else { stopPolling() }
      case .off:
        break
      }
    }
  }

  func watchEscape(session: String?, writer: Writer) {
    queue.async { [self] in
      escapeTimer?.cancel()
      escapeTimer = nil
      escapeSession = session
      escapeWriter = session == nil ? nil : writer
      setKeyTapEnabled(isPressedOrHolding)
      guard let session else { return }
      let canPoll = mechanism != .off && CGPreflightListenEventAccess()
      writer.send(["type": "escape-support", "sessionId": session, "supported": keyTap != nil || canPoll])
      guard keyTap == nil && canPoll else { return }
      var down = CGEventSource.keyState(.combinedSessionState, key: 53)
      let timer = DispatchSource.makeTimerSource(queue: queue)
      timer.schedule(deadline: .now(), repeating: .milliseconds(16))
      timer.setEventHandler { [weak self] in
        let next = CGEventSource.keyState(.combinedSessionState, key: 53)
        if next && !down && self?.escapeSession == session {
          writer.send(["type": "escape", "sessionId": session])
        }
        down = next
      }
      escapeTimer = timer
      timer.resume()
    }
  }

  // MARK: Gesture (on `queue`)

  private func press(at: Double, othersHeld: Bool) {
    // A button already down is a drag that Option turns into a copy.
    if othersHeld || CGEventSource.buttonState(.combinedSessionState, button: .left) {
      state = .blocked
      return
    }
    var second = false
    if case .waitingForSecond(let releasedAt) = state, at - releasedAt <= Hotkey.doubleTapGapMs { second = true }
    state = .pressed(downAt: at, second: second)
    pressAt = at
    setKeyTapEnabled(true)
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + .milliseconds(Int(Hotkey.holdMs)), leeway: .milliseconds(2))
    timer.setEventHandler { [weak self] in self?.holdElapsed() }
    holdTimer?.cancel()
    holdTimer = timer
    timer.resume()
  }

  private func holdElapsed() {
    holdTimer = nil
    guard case .pressed(let downAt, _) = state else { return }
    if IsSecureEventInputEnabled() || (mechanism == .poll && keyPressedSince(downAt)) {
      state = .blocked
      return
    }
    state = .holding
    emit("ptt-down", downAt)
  }

  private func release(at: Double) {
    holdTimer?.cancel()
    holdTimer = nil
    setKeyTapEnabled(false)
    switch state {
    case .pressed(let downAt, let second):
      if at - downAt >= Hotkey.holdMs && IsSecureEventInputEnabled() {
        state = .idle
      } else if at - downAt >= Hotkey.holdMs {
        // The hold timer lost the race with the release: it was a (very short) hold.
        emit("ptt-down", downAt)
        emit("ptt-up", at)
        state = .idle
      } else if second {
        emit("toggle", at)
        state = .idle
      } else {
        state = .waitingForSecond(releasedAt: at)
      }
    case .holding:
      emit("ptt-up", at)
      state = .idle
    case .blocked, .idle, .waitingForSecond:
      state = .idle
    }
  }

  private func otherInput(at: Double) {
    switch state {
    case .pressed:
      holdTimer?.cancel()
      holdTimer = nil
      state = .blocked
    case .holding:
      emit("ptt-cancel", at)
      state = .blocked
    case .waitingForSecond:
      state = .idle
    case .idle, .blocked:
      break
    }
  }

  private func resetGesture() {
    holdTimer?.cancel()
    holdTimer = nil
    if case .holding = state { emit("ptt-cancel", Clock.epochMs()) }
    state = .idle
    setKeyTapEnabled(false)
  }

  private var isPressedOrHolding: Bool {
    switch state {
    case .pressed, .holding: return true
    default: return false
    }
  }

  // MARK: Event tap

  private func createTaps() -> Bool {
    let refcon = Unmanaged.passUnretained(self).toOpaque()
    guard
      let flags = CGEvent.tapCreate(
        tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
        eventsOfInterest: CGEventMask(1 << CGEventType.flagsChanged.rawValue), callback: hotkeyTapCallback,
        userInfo: refcon)
    else { return false }
    // Listen for key downs and clicks only during a gesture or a global session.
    let keys = CGEvent.tapCreate(
      tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
      eventsOfInterest: Hotkey.otherInputs.reduce(0) { $0 | CGEventMask(1 << $1.rawValue) }, callback: hotkeyTapCallback,
      userInfo: refcon)
    CGEvent.tapEnable(tap: flags, enable: false)
    if let keys { CGEvent.tapEnable(tap: keys, enable: false) }
    flagsTap = flags
    keyTap = keys
    let thread = Thread {
      let loop = CFRunLoopGetCurrent()
      for tap in [flags, keys].compactMap({ $0 }) {
        CFRunLoopAddSource(loop, CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
      }
      CFRunLoopRun()
    }
    thread.name = "matter-voice.event-tap"
    thread.qualityOfService = .userInteractive
    thread.start()
    return true
  }

  private func setKeyTapEnabled(_ on: Bool) {
    if let keyTap { CGEvent.tapEnable(tap: keyTap, enable: on || escapeSession != nil) }
  }

  fileprivate func tapEvent(type: CGEventType, event: CGEvent) {
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      queue.async { [self] in
        if enabled, let flagsTap { CGEvent.tapEnable(tap: flagsTap, enable: true) }
        setKeyTapEnabled(isPressedOrHolding)
        // The release may be among the events macOS dropped; without it the mic would stay open.
        let flags = CGEventSource.flagsState(.combinedSessionState).rawValue
        if isPressedOrHolding && !Hotkey.isRightOption(flags) { release(at: Clock.epochMs()) }
      }
      return
    }
    let at = Clock.epochMs(eventTimestamp: event.timestamp)
    let flags = event.flags.rawValue
    let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
    let escape = type == .keyDown && keyCode == 53 && event.getIntegerValueField(.keyboardEventAutorepeat) == 0
    queue.async { [self] in
      if escape, let session = escapeSession {
        escapeWriter?.send(["type": "escape", "sessionId": session])
      }
      guard enabled else { return }
      if type != .flagsChanged {
        otherInput(at: at)
      } else if keyCode == Hotkey.rightOptionKeyCode {
        if Hotkey.isRightOption(flags) {
          press(at: at, othersHeld: flags & Hotkey.otherModifierBits != 0)
        } else {
          release(at: at)
        }
      } else {
        otherInput(at: at)
      }
    }
  }

  // MARK: Poll

  private func startPolling() {
    let flags = CGEventSource.flagsState(.combinedSessionState).rawValue
    polledRightDown = Hotkey.isRightOption(flags)
    polledOthers = flags & Hotkey.otherModifierBits
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: .nanoseconds(16_666_667), leeway: .milliseconds(2))
    timer.setEventHandler { [weak self] in self?.poll() }
    pollTimer = timer
    timer.resume()
  }

  private func stopPolling() {
    pollTimer?.cancel()
    pollTimer = nil
  }

  private func poll() {
    let flags = CGEventSource.flagsState(.combinedSessionState).rawValue
    let rightDown = Hotkey.isRightOption(flags)
    let others = flags & Hotkey.otherModifierBits
    let now = Clock.epochMs()
    if others != polledOthers {
      polledOthers = others
      if isPressedOrHolding { otherInput(at: now) }
    }
    if isPressedOrHolding && keyPressedSince(pressAt) { otherInput(at: now) }
    if rightDown != polledRightDown {
      polledRightDown = rightDown
      if rightDown { press(at: now, othersHeld: others != 0) } else { release(at: now) }
    }
  }

  /// Whether a key or button went down after `since` (epoch ms), without an event tap.
  private func keyPressedSince(_ since: Double) -> Bool {
    let elapsed = (Clock.epochMs() - since) / 1000
    return Hotkey.otherInputs.contains {
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) < elapsed
    }
  }

  private static func isRightOption(_ flags: UInt64) -> Bool {
    if flags & rightOptionBit != 0 { return true }
    // Some sources carry only the device-independent Option flag; then either Option counts.
    return flags & CGEventFlags.maskAlternate.rawValue != 0 && flags & 0x60 == 0
  }
}

private func hotkeyTapCallback(
  proxy: CGEventTapProxy, type: CGEventType, event: CGEvent, refcon: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
  if let refcon { Unmanaged<Hotkey>.fromOpaque(refcon).takeUnretainedValue().tapEvent(type: type, event: event) }
  return Unmanaged.passUnretained(event)
}
