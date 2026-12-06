import Foundation
import simd

/*
 * Siri Glass drop: SiriGlass (https://github.com/haplollc/SiriGlass), Copyright (c) 2026 Haplo
 * LLC, MIT licence, by way of Lilt and Matter's siriGlassDropEngine.ts / SiriGlassDropOrb.tsx.
 * The drop blooms from a point, breathes and swells with the voice, and gathers its light into
 * one swirling lens while thinking. A light page gets clear glass with a pale liquid, since dark
 * ink would read as a black blob; muted uses that pale glass on dark pages too.
 */

/// The drop's motion, in design points around its centre (siriGlassDropEngine.ts).
@MainActor
final class VoiceOrbDropEngine {
  enum Mode { case idle, listening, thinking }

  struct Frame {
    var island = SIMD4<Double>(0, 0, 0, 0)
    var drop = SIMD4<Double>(0, 0, 1, 1)
    var form = SIMD4<Double>(3, 0, 0, 0)
    var amps = SIMD4<Double>(0, 0, 0, 0)
    var phases = SIMD4<Double>(0, 0, 0, 0)
    var light = SIMD4<Double>(0, 0, 0, 0)
    var extra = SIMD4<Double>(0, 0, 1, 0)
  }

  /// Bead size as it hangs under the island in the original (170 x 126 pt).
  static let halfWidth = 85.0
  static let halfHeight = 63.0
  nonisolated private static let thinkTime = 0.35
  private static let restSpeed = SIMD4<Double>(1.6, -2.3, 2.9, 1.0)
  private static let voiceSpeed = SIMD4<Double>(4.6, -5.6, 6.8, 2.6)

  private struct Ramp {
    var from = 0.0, to = 0.0, at = 0.0

    func value(_ t: Double) -> Double {
      voiceOrbMix(from, to, easeInOut(clamp01((t - at) / VoiceOrbDropEngine.thinkTime)))
    }

    mutating func finish() { from = to }

    mutating func set(_ target: Double, _ t: Double) {
      guard target != to else { return }
      from = value(t)
      to = target
      at = t
    }
  }

  /// Loudness and three bands: the voice drive's smoothed levels.
  private struct Levels {
    var loudness = 0.0, low = 0.0, mid = 0.0, high = 0.0
  }

  private var mode: Mode = .idle
  private var summonedAt: Double?
  private var think = Ramp()
  private var dark = Ramp()
  private var swirl = 0.0
  private var lastClock: Double?
  private var levels = Levels()
  private var phases = SIMD4<Double>(0.6, 2.1, 4.0, 0)
  private var slow = 0.0

  nonisolated private static func clamp01(_ x: Double) -> Double { min(max(x, 0), 1) }
  nonisolated private static func unit(_ x: Double) -> Double { x.isFinite ? min(max(x, 0), 1) : 0 }
  nonisolated private static func easeInOut(_ t: Double) -> Double { t * t * (3 - 2 * t) }

  /// A damped spring from 0 to 1, started `delay` seconds in.
  private static func spring(_ time: Double, _ delay: Double, _ frequency: Double, _ damping: Double) -> Double {
    let t = time - delay
    if !(t > 0) { return 0 }
    let w0 = 2 * Double.pi * frequency
    let wd = w0 * (1 - damping * damping).squareRoot()
    let decay = exp(-damping * w0 * t)
    return 1 - decay * (cos(wd * t) + (damping * w0) / wd * sin(wd * t))
  }

  /// Lilt sends only a loudness; this spreads it the way speech does and tilts it toward the
  /// high strand on a fast rise (a consonant's attack).
  private func bands(_ level: Double, _ dt: Double) -> Levels {
    if dt > 0 { slow += (level - slow) * (1 - exp(-dt / 0.25)) }
    let attack = Self.clamp01((level - slow) / max(level, 0.08))
    return Levels(
      loudness: Self.unit(level),
      low: Self.unit(level * (1 - 0.35 * attack)),
      mid: Self.unit(level * 0.8),
      high: Self.unit(level * (0.55 + 0.6 * attack)))
  }

  /// Smoothed levels (quick to rise, slower to fall) and strand phases that run faster when loud.
  private func drive(_ raw: Levels, _ dt: Double, _ motion: Double) {
    if !(dt > 0) { return }
    func follow(_ value: Double, _ target: Double, _ rise: Double, _ fall: Double) -> Double {
      value + (target - value) * (1 - exp(-dt / (target > value ? rise : fall)))
    }
    levels = Levels(
      loudness: follow(levels.loudness, raw.loudness, 0.035, 0.16),
      low: follow(levels.low, raw.low, 0.05, 0.22),
      mid: follow(levels.mid, raw.mid, 0.04, 0.18),
      high: follow(levels.high, raw.high, 0.03, 0.14))
    phases += (Self.restSpeed + Self.voiceSpeed * levels.loudness) * dt * motion
  }

  /// One frame at `clock` seconds, the drop centred at `centre` and shown `scale` times its size.
  func frame(
    clock: Double, requested: Mode, level: Double, centre: SIMD2<Double>, scale: Double,
    backdrop: Double, dark isDark: Bool, motion: Double, settle: Bool
  ) -> Frame {
    let dt = lastClock.map { min(max(clock - $0, 0), 0.1) } ?? 0
    lastClock = clock
    if requested != mode {
      if mode == .idle { summonedAt = clock }
      mode = requested
      think.set(requested == .thinking ? 1 : 0, clock)
    }
    dark.set(isDark ? 1 : 0, clock)
    if settle {
      // Out long enough for every spring to rest.
      summonedAt = min(summonedAt ?? clock, clock - 3)
      think.finish()
      dark.finish()
    }
    let raw = mode == .listening ? bands(level, dt) : Levels()
    drive(raw, dt, motion)
    swirl += think.value(clock) * dt * motion
    return render(clock, centre, scale, backdrop, motion)
  }

  private func render(
    _ clock: Double, _ centre: SIMD2<Double>, _ scale: Double, _ backdrop: Double, _ motion: Double
  ) -> Frame {
    var f = Frame()
    f.form.w = (clock * motion).truncatingRemainder(dividingBy: 1000)
    guard let summonedAt, clock >= summonedAt else { return f }
    let since = clock - summonedAt
    let level = levels.loudness

    let drip = Self.spring(since, 0.0, 2.3, 0.78)
    let lengthen = Self.spring(since, 0.03, 2.0, 0.62)
    let kFill = Self.spring(since, 0.09, 1.7, 0.6)
    let thinking = think.value(clock)
    let concentrate = 1 - 0.07 * thinking
    let breath = 1 + (motion < 1 ? 0 : 0.006 * sin(clock * 2 * .pi * 0.38))
    let settledHalfW = Self.halfWidth * (1 + 0.034 * level) * breath * concentrate
    let settledHalfH = Self.halfHeight * (1 + 0.028 * level) * breath * concentrate
    let halfW = voiceOrbMix(16, settledHalfW, kFill)
    let halfH = voiceOrbMix(13, settledHalfH, lengthen)
    let grown = Self.clamp01(kFill)
    let presence = Self.clamp01((drip + lengthen) * 2.5)

    f.island = SIMD4(centre.x - 1 / scale, centre.y - 1 / scale, 2 / scale, 2 / scale)
    f.drop = SIMD4(centre.x, centre.y, max(halfW, 1), max(halfH, 1))
    f.form = SIMD4(voiceOrbMix(2.0, 2.4, grown), presence, 1, (clock * motion).truncatingRemainder(dividingBy: 1000))
    f.extra = SIMD4(grown, 0, scale, backdrop)

    var ignite = Self.easeInOut(Self.clamp01((since - 0.16) / 0.42))
    ignite *= 1 - dark.value(clock)
    let a1 = voiceOrbMix(2.8 + 11.0 * levels.low, 7.5, thinking)
    let a2 = voiceOrbMix(1.7 + 7.0 * levels.mid, 3.0, thinking)
    let a3 = voiceOrbMix(1.1 + 5.0 * levels.high, 1.8, thinking)
    f.amps = SIMD4(a1 * ignite, a2 * ignite, a3 * ignite, level * (1 - thinking))
    let turned = phases + Self.restSpeed * 1.6 * swirl
    f.phases = SIMD4(
      turned.x.truncatingRemainder(dividingBy: 2 * .pi),
      turned.y.truncatingRemainder(dividingBy: 2 * .pi),
      turned.z.truncatingRemainder(dividingBy: 2 * .pi),
      turned.w.truncatingRemainder(dividingBy: 2 * .pi))
    f.light = SIMD4(ignite, thinking, 0.07 * halfH, dark.value(clock))
    return f
  }
}

/// SiriGlassDropOrb: the drop in the orb slot, a tenth wider than the slot and about three
/// quarters as tall. Speaking lets the answer glow; muted is listening with nothing heard.
@MainActor
final class VoiceOrbSiriGlassDrop: VoiceOrbVisual {
  /// Room around the drop for its swell.
  private static let canvasShare = 1.3
  /// The drop's width over the slot's.
  private static let dropWidth = 1.1
  /// The drop's height over its width (126 / 170 pt).
  private static let dropAspect = 126.0 / 170.0

  private let engine = VoiceOrbDropEngine()
  private var darkHalo = VoiceOrbSpeakingHalo(rgb: SIMD3(150, 160, 255), rest: 1.24)
  private var lightHalo = VoiceOrbSpeakingHalo(rgb: SIMD3(120, 130, 235), rest: 1.24)
  private var tone = VoiceOrbToneFilter(toRed: 128)

  /// 1 draws the pale glass of a light page (or a muted orb), 0 the dark ink.
  private static func backdrop(_ input: VoiceOrbInput) -> Double {
    input.dark && input.state != .muted ? 0 : 1
  }

  func advance(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) {
    let width = input.diameter * Self.dropWidth
    let canvas = (width * Self.canvasShare).rounded()
    let heard = input.state == .muted || input.state == .error ? 0 : input.level
    let f = engine.frame(
      clock: input.time,
      requested: input.state == .thinking ? .thinking : .listening,
      level: heard,
      centre: SIMD2(repeating: canvas / 2),
      scale: width / (VoiceOrbDropEngine.halfWidth * 2),
      backdrop: Self.backdrop(input),
      dark: input.state == .error,
      // A still frame shows the drop already out and settled.
      motion: input.still ? 0.35 : 1,
      settle: input.still)
    // The web draws at 2x; the shader's antialiasing is measured in those pixels.
    params[0] = voiceOrbVec(canvas, 2)
    for (index, value) in [f.island, f.drop, f.form, f.amps, f.phases, f.light, f.extra].enumerated() {
      params[1 + index] = SIMD4<Float>(value)
    }
  }

  func overlay(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) -> VoiceOrbOverlay {
    let backdrop = Self.backdrop(input)
    // A dark drop says an error with its own red ink; the pale one is turned red by filter.
    let toneMoving = tone.step(input, error: input.state == .error && backdrop == 1)
    let haloMoving = backdrop == 1 ? lightHalo.step(input) : darkHalo.step(input)
    let width = input.diameter * Self.dropWidth
    let half = SIMD2(width / 2, width * Self.dropAspect / 2)
    let halo = (backdrop == 1 ? lightHalo : darkHalo).shape(halfSize: half)
    return VoiceOrbOverlay(halo: halo, tone: tone.ops, settling: toneMoving || haloMoving)
  }
}
