import AppKit
import Foundation

/// Native actions the server resolves from speech. Each runs off the audio threads and answers
/// with one `action-result`; startedAt/finishedAt carry its duration.
final class Actions: @unchecked Sendable {
  private let writer: Writer
  private let catalog: () -> AppCatalog
  private var volumeScript: NSAppleScript?
  private static let clipboardLimit = 2_000

  init(writer: Writer, catalog: @escaping () -> AppCatalog) {
    self.writer = writer
    self.catalog = catalog
  }

  /// Compiles the volume handler once (on the main thread, where NSAppleScript must run).
  func prepare() {
    DispatchQueue.main.async { [self] in
      let script = NSAppleScript(source: "on setvolume(n)\nset volume output volume n\nend setvolume")
      var error: NSDictionary?
      if script?.compileAndReturnError(&error) == true { volumeScript = script }
    }
  }

  func run(id: String, action: [String: Any]) {
    let startedAt = Clock.epochMs()
    let kind = action["kind"] as? String ?? ""
    let target = action["target"] as? String ?? ""
    let done: @Sendable (Bool, String) -> Void = { [writer] ok, summary in
      writer.send([
        "type": "action-result", "id": id, "ok": ok, "summary": summary, "startedAt": startedAt,
        "finishedAt": Clock.epochMs(),
      ])
    }
    switch kind {
    case "open_app": DispatchQueue.main.async { self.openApp(target, done) }
    case "focus_app": DispatchQueue.main.async { self.focusApp(target, done) }
    case "open_url": DispatchQueue.main.async { self.openURL(target, done) }
    case "set_volume":
      DispatchQueue.main.async { self.setVolume((action["level"] as? NSNumber)?.doubleValue, done) }
    case "media": DispatchQueue.main.async { self.media(target, done) }
    case "clipboard_read": DispatchQueue.main.async { self.readClipboard(done) }
    default: done(false, "unknown action \(kind)")
    }
  }

  private func openApp(_ name: String, _ done: @escaping @Sendable (Bool, String) -> Void) {
    guard
      let url = catalog().url(for: name) ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: name)
    else { return done(false, "no app named \(name)") }
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = true
    NSWorkspace.shared.openApplication(at: url, configuration: configuration) { app, error in
      if let error { return done(false, "could not open \(name): \(error.localizedDescription)") }
      done(true, "opened \(app?.localizedName ?? name)")
    }
  }

  private func focusApp(_ name: String, _ done: @Sendable (Bool, String) -> Void) {
    let key = name.lowercased()
    let running = NSWorkspace.shared.runningApplications.first {
      $0.localizedName?.lowercased() == key || $0.bundleIdentifier?.lowercased() == key
        || $0.bundleURL?.deletingPathExtension().lastPathComponent.lowercased() == key
    }
    guard let running else { return done(false, "\(name) is not running") }
    done(running.activate(), "focused \(running.localizedName ?? name)")
  }

  private func openURL(_ text: String, _ done: @Sendable (Bool, String) -> Void) {
    guard let url = URL(string: text), url.scheme?.lowercased() == "https"
    else { return done(false, "refused to open \(text): only https URLs") }
    done(NSWorkspace.shared.open(url), "opened \(text)")
  }

  private func setVolume(_ level: Double?, _ done: @Sendable (Bool, String) -> Void) {
    guard let level, level.isFinite else { return done(false, "set_volume needs a level from 0 to 100") }
    guard let volumeScript else { return done(false, "the volume script did not compile") }
    let value = Int32(max(0, min(100, level.rounded())))
    let event = NSAppleEventDescriptor(
      eventClass: AEEventClass(0x6173_6372 /* 'ascr' kASAppleScriptSuite */), eventID: AEEventID(0x7073_6272 /* 'psbr' kASSubroutineEvent */),
      targetDescriptor: .currentProcess(), returnID: AEReturnID(kAutoGenerateReturnID),
      transactionID: AETransactionID(kAnyTransactionID))
    event.setDescriptor(NSAppleEventDescriptor(string: "setvolume"), forKeyword: AEKeyword(0x736E_616D /* 'snam' keyASSubroutineName */))
    let parameters = NSAppleEventDescriptor.list()
    parameters.insert(NSAppleEventDescriptor(int32: value), at: 1)
    event.setDescriptor(parameters, forKeyword: AEKeyword(keyDirectObject))
    var error: NSDictionary?
    volumeScript.executeAppleEvent(event, error: &error)
    if let error { return done(false, "set volume failed: \(error[NSAppleScript.errorMessage] ?? error)") }
    done(true, "volume \(value)")
  }

  private func media(_ key: String, _ done: @Sendable (Bool, String) -> Void) {
    // NX_KEYTYPE_PLAY / NEXT / PREVIOUS (IOKit/hidsystem/ev_keymap.h).
    let codes = ["play_pause": 16, "next": 17, "previous": 18]
    guard let code = codes[key] else { return done(false, "unknown media key \(key)") }
    // Posting needs Accessibility; checking never prompts.
    guard CGPreflightPostEventAccess() else { return done(false, "media keys need Accessibility access") }
    for down in [true, false] {
      let event = NSEvent.otherEvent(
        with: .systemDefined, location: .zero, modifierFlags: NSEvent.ModifierFlags(rawValue: down ? 0xA00 : 0xB00),
        timestamp: 0, windowNumber: 0, context: nil, subtype: 8, data1: (code << 16) | ((down ? 0xA : 0xB) << 8),
        data2: -1)
      event?.cgEvent?.post(tap: .cghidEventTap)
    }
    done(true, "media \(key)")
  }

  private func readClipboard(_ done: @Sendable (Bool, String) -> Void) {
    if #available(macOS 15.4, *), NSPasteboard.general.accessBehavior == .alwaysDeny {
      return done(false, "clipboard access is denied in System Settings")
    }
    guard let text = NSPasteboard.general.string(forType: .string) else { return done(true, "") }
    done(true, String(text.prefix(Actions.clipboardLimit)))
  }
}
