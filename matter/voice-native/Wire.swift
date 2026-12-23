import Darwin
import Foundation
import os
import Synchronization

enum FrameKind {
  static let json: UInt8 = 1
  static let mic: UInt8 = 2
  static let playback: UInt8 = 3
}

/// Writes helper frames to stdout from its own real-time thread, so no caller (capture, hotkey,
/// control) ever blocks on the pipe, and a loaded Mac does not hold mic frames back the way a
/// GCD queue's worker does. When main stops reading, level events are dropped first, then mic
/// frames; control messages are always kept.
final class Writer: @unchecked Sendable {
  private let pending = OSAllocatedUnfairLock(initialState: [(frame: Data, queuedAt: Double)]())
  private let wake = WakeSignal()
  private let pendingBytes = Atomic<Int>(0)
  private let droppedMicFrames = Atomic<Int>(0)
  private let traceRequested = Atomic<Int>(0)
  private static let levelDropBytes = 64 * 1024
  private static let micDropBytes = 4 * 1024 * 1024
  private static let trace = ProcessInfo.processInfo.environment["MATTER_VOICE_TRACE"] != nil

  init() {
    let thread = Thread { [self] in run() }
    thread.name = "matter-voice.stdout"
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  /// JSON control message. `droppable` marks level events.
  func send(_ message: [String: Any], droppable: Bool = false) {
    if droppable && pendingBytes.load(ordering: .relaxed) > Writer.levelDropBytes { return }
    guard
      let json = try? JSONSerialization.data(withJSONObject: message, options: [.withoutEscapingSlashes])
    else { return }
    var frame = Data(capacity: json.count + 5)
    var length = UInt32(json.count + 1).littleEndian
    withUnsafeBytes(of: &length) { frame.append(contentsOf: $0) }
    frame.append(FrameKind.json)
    frame.append(json)
    enqueue(frame)
  }

  /// Ends the session: main shows the message to the user. Anything it can ride through is a `log`.
  func sendError(_ message: String) { send(["type": "error", "message": message]) }

  func log(_ message: String) {
    FileHandle.standardError.write("matter-voice: \(message)\n".data(using: .utf8)!)
  }

  /// Kind-2 mic frame: f64 capturedAt, then 16 kHz mono Int16 PCM.
  func sendMic(_ samples: UnsafePointer<Int16>, count: Int, capturedAt: Double) {
    if pendingBytes.load(ordering: .relaxed) > Writer.micDropBytes {
      let dropped = droppedMicFrames.add(1, ordering: .relaxed).newValue
      if dropped == 1 || dropped % 250 == 0 { log("stdout is backed up; dropped \(dropped) mic frames") }
      return
    }
    let payload = 8 + count * 2
    var frame = Data(count: payload + 5)
    frame.withUnsafeMutableBytes { raw in
      raw.storeBytes(of: UInt32(payload + 1).littleEndian, toByteOffset: 0, as: UInt32.self)
      raw.storeBytes(of: FrameKind.mic, toByteOffset: 4, as: UInt8.self)
      raw.storeBytes(of: capturedAt.bitPattern.littleEndian, toByteOffset: 5, as: UInt64.self)
      for i in 0..<count {
        raw.storeBytes(of: samples[i].littleEndian, toByteOffset: 13 + i * 2, as: Int16.self)
      }
    }
    enqueue(frame)
  }

  /// Blocks (up to 2 s) until everything queued so far is written. Used on the way out.
  func flush() {
    for _ in 0..<2000 where pendingBytes.load(ordering: .acquiring) > 0 { usleep(1000) }
  }

  /// Trace only: the writer prints how long frames waited before write() returned.
  func reportTrace() {
    guard Writer.trace else { return }
    traceRequested.store(1, ordering: .relaxed)
    wake.signal()
  }

  private func enqueue(_ frame: Data) {
    pendingBytes.add(frame.count, ordering: .relaxed)
    let queuedAt = Writer.trace ? Clock.epochMs() : 0
    pending.withLock { $0.append((frame, queuedAt)) }
    wake.signal()
  }

  private func run() {
    // Aperiodic: wakes per frame and spends microseconds in write().
    makeCurrentThreadRealtime(periodMs: 0, computationMs: 1, constraintMs: 5)
    var batch: [(frame: Data, queuedAt: Double)]
    var waits: [Double] = []
    while true {
      wake.wait()
      batch = pending.withLock { queued in
        defer { queued.removeAll(keepingCapacity: true) }
        return queued
      }
      for item in batch {
        let size = item.frame.count
        item.frame.withUnsafeBytes { raw in
          var offset = 0
          while offset < size {
            let n = Darwin.write(1, raw.baseAddress! + offset, size - offset)
            if n < 0 {
              if errno == EINTR { continue }
              // Main has gone away; nothing left to talk to.
              exit(0)
            }
            offset += n
          }
        }
        if Writer.trace { waits.append(Clock.epochMs() - item.queuedAt) }
        pendingBytes.subtract(size, ordering: .releasing)
      }
      batch.removeAll(keepingCapacity: true)
      if traceRequested.exchange(0, ordering: .relaxed) == 1 && !waits.isEmpty {
        let sorted = waits.sorted()
        waits.removeAll()
        let pick = { (p: Double) in String(format: "%.3f", sorted[min(sorted.count - 1, Int(p * Double(sorted.count)))]) }
        FileHandle.standardError.write(
          "matter-voice: stdout wait P50 \(pick(0.5)) P95 \(pick(0.95)) P99 \(pick(0.99)) max \(pick(1)) ms\n"
            .data(using: .utf8)!)
      }
    }
  }
}

/// Reads helper frames from stdin on its own thread (blocked in read() while idle).
final class FrameReader {
  private let onFrame: (UInt8, Data) -> Void
  private let onClose: () -> Void

  init(onFrame: @escaping (UInt8, Data) -> Void, onClose: @escaping () -> Void) {
    self.onFrame = onFrame
    self.onClose = onClose
  }

  func start() {
    let thread = Thread { [self] in run() }
    thread.name = "matter-voice.stdin"
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  private func run() {
    var buffer = Data()
    var consumed = 0
    let chunk = UnsafeMutableRawPointer.allocate(byteCount: 65536, alignment: 8)
    defer { chunk.deallocate() }
    while true {
      let n = read(0, chunk, 65536)
      if n < 0 && errno == EINTR { continue }
      if n <= 0 { break }
      buffer.append(chunk.assumingMemoryBound(to: UInt8.self), count: n)
      while buffer.count - consumed >= 4 {
        let start = buffer.startIndex + consumed
        let length = buffer.withUnsafeBytes { raw in
          Int(UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: consumed, as: UInt32.self)))
        }
        if length < 1 || length > 4 * 1024 * 1024 {
          FileHandle.standardError.write("matter-voice: bad frame length \(length)\n".data(using: .utf8)!)
          onClose()
          return
        }
        if buffer.count - consumed - 4 < length { break }
        let kind = buffer[start + 4]
        onFrame(kind, buffer.subdata(in: (start + 5)..<(start + 4 + length)))
        consumed += 4 + length
      }
      if consumed > 0 && consumed == buffer.count {
        buffer.removeAll(keepingCapacity: true)
        consumed = 0
      } else if consumed > 1 << 20 {
        buffer.removeSubrange(buffer.startIndex..<(buffer.startIndex + consumed))
        consumed = 0
      }
    }
    onClose()
  }
}

/// 16-bit PCM WAV files: inject sources and offline render output.
enum Wav {
  struct Clip {
    let sampleRate: Int
    let samples: [Int16]
  }

  enum Failure: Error, CustomStringConvertible {
    case unreadable(String), notWav, unsupported(String)
    var description: String {
      switch self {
      case .unreadable(let path): return "cannot read \(path)"
      case .notWav: return "not a RIFF/WAVE file"
      case .unsupported(let what): return "unsupported WAV: \(what)"
      }
    }
  }

  /// Walks the RIFF chunks; accepts PCM mono 16-bit at `sampleRate`.
  static func read(path: String, sampleRate: Int) throws -> Clip {
    guard let data = FileManager.default.contents(atPath: path) else { throw Failure.unreadable(path) }
    return try data.withUnsafeBytes { raw -> Clip in
      func u32(_ at: Int) -> Int { Int(UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: at, as: UInt32.self))) }
      func u16(_ at: Int) -> Int { Int(UInt16(littleEndian: raw.loadUnaligned(fromByteOffset: at, as: UInt16.self))) }
      func tag(_ at: Int) -> String { String(decoding: raw[at..<(at + 4)], as: UTF8.self) }
      guard raw.count >= 12, tag(0) == "RIFF", tag(8) == "WAVE" else { throw Failure.notWav }
      var offset = 12
      var format: (code: Int, channels: Int, rate: Int, bits: Int)?
      while offset + 8 <= raw.count {
        let id = tag(offset)
        let size = u32(offset + 4)
        let body = offset + 8
        if id == "fmt " && size >= 16 && body + 16 <= raw.count {
          format = (u16(body), u16(body + 2), u32(body + 4), u16(body + 14))
        } else if id == "data" {
          guard let format else { throw Failure.unsupported("data before fmt") }
          guard format.code == 1 || format.code == 0xFFFE, format.channels == 1, format.bits == 16,
            format.rate == sampleRate
          else {
            throw Failure.unsupported(
              "\(format.rate) Hz, \(format.channels) ch, \(format.bits)-bit (want \(sampleRate) Hz mono 16-bit)")
          }
          let bytes = min(size, raw.count - body)
          var samples = [Int16](repeating: 0, count: bytes / 2)
          for i in 0..<samples.count {
            samples[i] = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: body + i * 2, as: Int16.self))
          }
          return Clip(sampleRate: sampleRate, samples: samples)
        }
        offset = body + size + (size & 1)
      }
      throw Failure.unsupported("no data chunk")
    }
  }

  static func write(path: String, sampleRate: Int, samples: [Float]) throws {
    var data = Data(capacity: 44 + samples.count * 2)
    func u32(_ v: Int) { var le = UInt32(v).littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }
    func u16(_ v: Int) { var le = UInt16(v).littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }
    data.append(contentsOf: Array("RIFF".utf8)); u32(36 + samples.count * 2)
    data.append(contentsOf: Array("WAVEfmt ".utf8)); u32(16); u16(1); u16(1)
    u32(sampleRate); u32(sampleRate * 2); u16(2); u16(16)
    data.append(contentsOf: Array("data".utf8)); u32(samples.count * 2)
    for sample in samples {
      var le = Int16(max(-32768, min(32767, (sample * 32767).rounded()))).littleEndian
      withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
    }
    try data.write(to: URL(fileURLWithPath: path))
  }
}
