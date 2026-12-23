import AVFoundation
import CoreAudio
import Foundation

enum SystemInfo {
  /// Never requests access: a prompt must not appear from the helper.
  static func micPermission() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return "granted"
    case .notDetermined: return "undetermined"
    default: return "denied"
    }
  }

  /// 0 when the Mac has none.
  static func defaultDevice(input: Bool) -> AudioDeviceID {
    var device = AudioDeviceID(0)
    _ = read(
      AudioObjectID(kAudioObjectSystemObject), defaultDeviceSelector(input: input),
      kAudioObjectPropertyScopeGlobal, &device)
    return device
  }

  /// Calls back on `queue` for the life of the process.
  static func onDefaultDeviceChange(queue: DispatchQueue, _ changed: @escaping () -> Void) {
    for input in [true, false] {
      var address = AudioObjectPropertyAddress(
        mSelector: defaultDeviceSelector(input: input), mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
      AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &address, queue) { _, _ in
        changed()
      }
    }
  }

  private static func defaultDeviceSelector(input: Bool) -> AudioObjectPropertySelector {
    input ? kAudioHardwarePropertyDefaultInputDevice : kAudioHardwarePropertyDefaultOutputDevice
  }

  /// Default device latency to the speaker (or from the mic): device latency + safety offset +
  /// IO buffer + stream latency, in ms. Reads properties only; no IO starts.
  static func defaultDeviceLatencyMs(input: Bool) -> Double {
    let device = defaultDevice(input: input)
    guard device != 0 else { return 0 }
    let scope = input ? kAudioObjectPropertyScopeInput : kAudioObjectPropertyScopeOutput
    var rate = Float64(0)
    guard read(device, kAudioDevicePropertyNominalSampleRate, kAudioObjectPropertyScopeGlobal, &rate), rate > 0
    else { return 0 }
    var latency = UInt32(0)
    var safety = UInt32(0)
    var bufferFrames = UInt32(0)
    _ = read(device, kAudioDevicePropertyLatency, scope, &latency)
    _ = read(device, kAudioDevicePropertySafetyOffset, scope, &safety)
    _ = read(device, kAudioDevicePropertyBufferFrameSize, scope, &bufferFrames)
    var streamLatency = UInt32(0)
    var streamsSize = UInt32(0)
    var address = AudioObjectPropertyAddress(
      mSelector: kAudioDevicePropertyStreams, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    if AudioObjectGetPropertyDataSize(device, &address, 0, nil, &streamsSize) == noErr,
      streamsSize >= UInt32(MemoryLayout<AudioStreamID>.size)
    {
      var stream = AudioStreamID(0)
      var size = UInt32(MemoryLayout<AudioStreamID>.size)
      if AudioObjectGetPropertyData(device, &address, 0, nil, &size, &stream) == noErr {
        _ = read(stream, kAudioStreamPropertyLatency, kAudioObjectPropertyScopeGlobal, &streamLatency)
      }
    }
    let frames = Double(latency) + Double(safety) + Double(bufferFrames) + Double(streamLatency)
    return (frames / rate * 1000 * 100).rounded() / 100
  }

  private static func read<T: BitwiseCopyable>(
    _ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope,
    _ value: inout T
  ) -> Bool {
    var address = AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    var size = UInt32(MemoryLayout<T>.size)
    return withUnsafeMutableBytes(of: &value) {
      AudioObjectGetPropertyData(object, &address, 0, nil, &size, $0.baseAddress!) == noErr
    }
  }
}

/// Installed apps by display name, from directory listings only (nothing is launched).
struct AppCatalog {
  static let folders: [String] = [
    "/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities",
    NSHomeDirectory() + "/Applications",
  ]

  let names: [String]
  /// Lowercased display names and bundle file names → bundle URL.
  private let urls: [String: URL]

  static func scan() -> AppCatalog {
    var bundles: [String] = []
    let fileManager = FileManager.default
    for folder in folders {
      guard let items = try? fileManager.contentsOfDirectory(atPath: folder) else { continue }
      for item in items where item.hasSuffix(".app") && !item.hasPrefix(".") {
        bundles.append(folder + "/" + item)
      }
    }
    // displayName reads each bundle's localized name (FindMy.app is "Find My"); spread it over cores.
    var displayNames = [String](repeating: "", count: bundles.count)
    displayNames.withUnsafeMutableBufferPointer { out in
      let slots = out
      DispatchQueue.concurrentPerform(iterations: bundles.count) { index in
        slots[index] = FileManager().displayName(atPath: bundles[index])
      }
    }
    var names: [String] = []
    var seen = Set<String>()
    var urls: [String: URL] = [:]
    for (path, displayName) in zip(bundles, displayNames) {
      let url = URL(fileURLWithPath: path)
      let fileName = url.deletingPathExtension().lastPathComponent
      let name = displayName.hasSuffix(".app") ? String(displayName.dropLast(4)) : displayName
      if seen.insert(name.lowercased()).inserted { names.append(name) }
      for key in [name.lowercased(), fileName.lowercased()] where urls[key] == nil { urls[key] = url }
    }
    return AppCatalog(names: names.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }, urls: urls)
  }

  func url(for name: String) -> URL? {
    let key = name.lowercased()
    return urls[key] ?? urls[key.hasSuffix(".app") ? String(key.dropLast(4)) : key]
  }
}
