import Darwin

/// Epoch-millisecond clock shared with the server (see matter/voice-assistant/runtimeProtocol.ts).
enum Clock {
  private static let timebase: (numer: Double, denom: Double) = {
    var info = mach_timebase_info()
    mach_timebase_info(&info)
    return (Double(info.numer), Double(info.denom))
  }()

  static func epochMs() -> Double {
    var ts = timespec()
    clock_gettime(CLOCK_REALTIME, &ts)
    return Double(ts.tv_sec) * 1000 + Double(ts.tv_nsec) / 1e6
  }

  static func ticksToMs(_ ticks: Int64) -> Double { Double(ticks) * timebase.numer / timebase.denom / 1e6 }
  static func msToTicks(_ ms: Double) -> UInt64 { UInt64(ms * 1e6 * timebase.denom / timebase.numer) }

  /// Epoch ms of a mach_absolute_time host time (AudioTimeStamp.mHostTime, AVAudioTime.hostTime).
  /// The offset is read on every call rather than once: mach time stops while the device sleeps,
  /// so a startup offset would drift by the length of every sleep. Safe on audio threads.
  static func epochMs(hostTime: UInt64) -> Double {
    let nowTicks = mach_absolute_time()
    let now = epochMs()
    return now - ticksToMs(Int64(bitPattern: nowTicks &- hostTime))
  }

}
