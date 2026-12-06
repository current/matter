import Foundation
import simd

// Cloud, Glass marble and Live Orb: the simulations of CloudOrb.tsx, GlassMarbleOrb.tsx and
// LiveOrb.tsx, step for step, feeding the same shaders (VoiceOrbShaders.swift).

// MARK: - Cloud

/// Cloud: "a soft blue cloud of light", the orb of Lilt (its @lilt/orb cloud theme). Waiting
/// rests, hearing you swells with your voice, thinking shrinks to a slow, turning breath, and
/// speaking wears a halo that stays between words.
@MainActor
final class VoiceOrbCloud: VoiceOrbVisual {
  private struct Pose {
    var scale = 1.0, swell = 0.0
    var speed = 0.24, speedRange = 0.0
    var activity = 0.1, activityRange = 0.0
    var halo = 0.0, haloRange = 0.0
    var think = 0.0
  }

  private static func pose(_ state: VoiceOrbState) -> Pose {
    switch state {
    case .listening: Pose(speed: 0.5, activity: 0.22)
    case .hearing: Pose(swell: 0.2, speed: 0.72, speedRange: 0.9, activity: 0.3, activityRange: 0.4)
    case .thinking: Pose(scale: 0.68, speed: 0.28, activity: 0.12, think: 1)
    case .speaking:
      Pose(swell: 0.1, speed: 1.4, speedRange: 1.4, activity: 0.66, activityRange: 0.34, halo: 0.9, haloRange: 0.1)
    case .muted: Pose(scale: 0.9, speed: 0.2, activity: 0.1)
    case .error: Pose(speed: 0.2, activity: 0.1)
    }
  }

  /// What a still frame shows for a level that would otherwise move it.
  private static let stillLevel = 0.45
  /// Thinking: one breath every 2.4 s, a turn every 11 s, and the middle twisted ahead.
  private static let breathRate = Double.pi * 2 / 2.4
  private static let breathDepth = 0.045
  private static let turnRate = Double.pi * 2 / 11
  private static let twistAmount = 1.5
  /// The halo's scale between words, and how far the reply's level pushes it out.
  private static let haloRest = 1.3
  private static let haloSwell = 0.18

  private var volume = 0.0
  private var scale: Double
  private var speed: Double
  private var activity: Double
  private var halo = 0.0
  private var think: Double
  private var twist: Double
  private var turn = 0.0
  private var breath = 0.0
  private var flow = 0.0
  private var tone = VoiceOrbToneFilter(toRed: 128)

  init(state: VoiceOrbState) {
    let start = Self.pose(state)
    scale = start.scale
    speed = start.speed
    activity = start.activity
    think = start.think
    twist = start.think * Self.twistAmount
  }

  func advance(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) {
    let p = Self.pose(input.state)
    let dt = input.dt
    let heard = input.state == .hearing || input.state == .speaking ? voiceOrbClamp01(input.level) : 0
    volume = input.still
      ? Self.stillLevel * (heard > 0 ? 1 : 0)
      : voiceOrbApproach(volume, heard, heard > volume ? 11 : 6, dt)
    let breathing = p.think * Self.breathDepth * sin(breath)
    let targetScale = p.scale + p.swell * volume + breathing
    let targetSpeed = p.speed + p.speedRange * volume
    let targetActivity = p.activity + p.activityRange * volume
    let targetHalo = p.halo + p.haloRange * volume
    if input.still {
      scale = targetScale
      speed = targetSpeed
      activity = targetActivity
      halo = targetHalo
      think = p.think
      twist = p.think * Self.twistAmount
      turn = p.think * 0.6
    } else {
      // The voice moves the sphere at once; a change of state eases over about 300 ms.
      scale = voiceOrbApproach(scale, targetScale, p.swell > 0 ? 14 : 7, dt)
      speed = voiceOrbApproach(speed, targetSpeed, 5, dt)
      activity = voiceOrbApproach(activity, targetActivity, 6, dt)
      halo = voiceOrbApproach(halo, targetHalo, 12, dt)
      think = voiceOrbApproach(think, p.think, 5, dt)
      twist = voiceOrbApproach(twist, p.think * Self.twistAmount, 2.5, dt)
      breath = (breath + Self.breathRate * dt).truncatingRemainder(dividingBy: .pi * 2)
      turn = (turn + Self.turnRate * think * dt).truncatingRemainder(dividingBy: .pi * 2)
      flow += dt * speed
    }
    params[0] = voiceOrbVec(flow, activity, turn, twist)
    // The web's canvas is the sphere's size at up to 2x; its grain follows those pixels.
    params[1] = voiceOrbVec(think, input.diameter * scale, input.diameter * 2)
  }

  func overlay(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) -> VoiceOrbOverlay {
    let settling = tone.step(input)
    // `radial-gradient(circle, …)` sizes to the box's farthest corner, √2 half sides; the box's
    // rounding clips it at one.
    let radius = input.diameter / 2 * scale * (Self.haloRest + Self.haloSwell * volume)
    let halo = VoiceOrbHalo(
      radii: SIMD2(radius, radius),
      stops: SIMD3(0.5, 0.6, 0.71) * 2.0.squareRoot(),
      alphas: SIMD3(0.7, 0.28, 0),
      clip: 1,
      opacity: halo,
      rgb: SIMD3(140, 156, 255) / 255)
    return VoiceOrbOverlay(halo: halo, tone: tone.ops, settling: settling)
  }
}

// MARK: - Glass marble

/// Glass marble (Lilt's @lilt/visuals glass-marble, accent fixed at the reference violet). Still
/// when quiet; it swirls and swells a little with the voice and shrinks while thinking; speaking
/// wears a violet halo.
@MainActor
final class VoiceOrbGlassMarble: VoiceOrbVisual {
  /// The share of the canvas the glass spans at rest.
  private static let glassShare = 0.5173
  /// One loop of the interior at speed 1, measured from the reference (3.25 s).
  private static let turnRate = Double.pi * 2 / 3.25
  private static let stillSpeed = 0.05
  private static let voiceSpeed = 1.9
  private static let voiceGrow = 0.055
  private static let voiceSparkleSpeed = 4.5
  private static let glowRGB = SIMD3<Double>(131, 74, 237) / 255
  private static let errorRGB = SIMD3<Double>(0.93, 0.26, 0.36)

  private struct Params {
    var speed: Double, milk: Double, bright: Double, glow: Double, magenta: Double
    var blue: Double, spark: Double, scale: Double, react: Double

    func approached(_ target: Params, _ rate: Double, _ dt: Double) -> Params {
      Params(
        speed: voiceOrbApproach(speed, target.speed, rate, dt),
        milk: voiceOrbApproach(milk, target.milk, rate, dt),
        bright: voiceOrbApproach(bright, target.bright, rate, dt),
        glow: voiceOrbApproach(glow, target.glow, rate, dt),
        magenta: voiceOrbApproach(magenta, target.magenta, rate, dt),
        blue: voiceOrbApproach(blue, target.blue, rate, dt),
        spark: voiceOrbApproach(spark, target.spark, rate, dt),
        scale: voiceOrbApproach(scale, target.scale, rate, dt),
        react: voiceOrbApproach(react, target.react, rate, dt))
    }
  }

  private enum MarbleState { case idle, listening, thinking, speaking }

  /// Waiting and hearing are Lilt's listening; muted and error rest as its idle, tinted by filter.
  private static func marbleState(_ state: VoiceOrbState) -> MarbleState {
    switch state {
    case .listening, .hearing: .listening
    case .thinking: .thinking
    case .speaking: .speaking
    case .muted, .error: .idle
    }
  }

  private static func target(_ state: MarbleState) -> Params {
    switch state {
    case .idle:
      Params(speed: stillSpeed, milk: 1, bright: 1, glow: 1, magenta: 1, blue: 1, spark: 1, scale: 1, react: 0)
    case .listening:
      Params(speed: stillSpeed, milk: 1, bright: 1, glow: 1, magenta: 1, blue: 1.05, spark: 1, scale: 1, react: 1)
    case .thinking:
      Params(speed: 1.9, milk: 1.05, bright: 1, glow: 0.95, magenta: 0.85, blue: 1.2, spark: 0.9, scale: 0.6, react: 0)
    case .speaking:
      Params(speed: stillSpeed, milk: 1.03, bright: 1.01, glow: 1.03, magenta: 1.1, blue: 0.95, spark: 1.05, scale: 1, react: 1)
    }
  }

  private var p: Params
  private var level = 0.0
  private var slow = 0.0
  private var swell = 0.0
  private var phase = 0.0
  private var drift = 0.0
  private var driftSpeed = stillSpeed
  private var twinkle = 0.0
  private var halo = VoiceOrbSpeakingHalo(rgb: SIMD3(150, 92, 240))
  private var tone = VoiceOrbToneFilter(toRed: 85)

  init(state: VoiceOrbState) {
    p = Self.target(Self.marbleState(state))
  }

  func advance(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) {
    let dt = input.dt
    let still = input.still
    let motion = still ? 0.3 : 1
    let gain = still ? 0.4 : 1
    let lv = voiceOrbClamp01(input.level)
    level = voiceOrbApproach(level, lv, 4, dt)
    slow = voiceOrbApproach(slow, lv, 0.5, dt)
    swell = voiceOrbApproach(swell, lv, lv > swell ? 12 : 5, dt)
    let t = Self.target(Self.marbleState(input.state))
    let voice = level * t.react * gain
    var target = t
    target.speed = t.speed + voice * Self.voiceSpeed
    target.milk = t.milk + voice * 0.08
    target.bright = t.bright + voice * 0.03
    target.spark = t.spark + voice * 0.2
    target.glow = t.glow + slow * t.react * gain * 0.1
    if still {
      p = target
    } else {
      let scaleBefore = p.scale
      p = p.approached(target, 4, dt)
      p.scale = voiceOrbApproach(scaleBefore, target.scale, 10, dt)
    }
    driftSpeed = voiceOrbApproach(driftSpeed, t.speed + pow(voice, 0.65) * Self.voiceSparkleSpeed, 5, dt)
    phase = (phase + Self.turnRate * p.speed * dt * motion).truncatingRemainder(dividingBy: .pi * 2)
    drift = (drift + Self.turnRate * driftSpeed * dt * motion).truncatingRemainder(dividingBy: .pi * 80)
    twinkle = (twinkle + 3.1 * min(1, 0.12 + driftSpeed) * dt * motion).truncatingRemainder(dividingBy: .pi * 2)

    let canvas = (input.diameter / Self.glassShare).rounded()
    params[0] = voiceOrbVec(canvas, canvas * 2, p.scale + swell * t.react * gain * Self.voiceGrow, phase)
    params[1] = voiceOrbVec(p.milk, p.bright, p.glow, p.magenta)
    params[2] = voiceOrbVec(p.blue, p.spark, twinkle, drift)
    params[3] = voiceOrbVec(0, 0, 0, 0)
    params[4] = voiceOrbVec(Self.glowRGB.x, Self.glowRGB.y, Self.glowRGB.z)
    params[5] = voiceOrbVec(Self.errorRGB.x, Self.errorRGB.y, Self.errorRGB.z)
  }

  func overlay(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) -> VoiceOrbOverlay {
    let haloMoving = halo.step(input)
    let toneMoving = tone.step(input)
    let radius = input.diameter / 2
    return VoiceOrbOverlay(
      halo: halo.shape(halfSize: SIMD2(radius, radius)),
      tone: tone.ops,
      settling: haloMoving || toneMoving)
  }
}

// MARK: - Live Orb

/// Live Orb: a marbled violet, teal and rose sphere with two capsule eyes. While thinking the
/// marble calms toward violet and the eyes, now white, look up; speaking or held still, the eyes
/// look ahead.
@MainActor
final class VoiceOrbLive: VoiceOrbVisual {
  /// Gaze limits in radians.
  private static let wanderYaw = 0.6
  private static let wanderPitch = 0.42
  private static let thinkingLook = SIMD2<Double>(-0.28, 0.5)

  private var flow = 0.0
  private var level = 0.0
  private var scale = 1.0
  private var think: Double
  private var look = SIMD2<Double>(0.25, -0.2)
  private var lookTarget = SIMD2<Double>(0.25, -0.2)
  private var nextGlance = 1.5
  private var nextBlink = 2.5
  private var blinkAge = 1.0
  private var halo = VoiceOrbSpeakingHalo(rgb: SIMD3(146, 132, 255))
  private var tone = VoiceOrbToneFilter(toRed: 113)

  init(state: VoiceOrbState) {
    think = state == .thinking ? 1 : 0
  }

  func advance(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) {
    let dt = input.dt
    let time = input.time
    let still = input.still
    let state = input.state
    let thinking = state == .thinking
    let voiced = state == .listening || state == .hearing || state == .speaking
    level = voiceOrbApproach(level, voiced ? voiceOrbClamp01(input.level) : 0, 14, dt)
    think = still ? (thinking ? 1 : 0) : voiceOrbApproach(think, thinking ? 1 : 0, 5, dt)
    let speed = state == .speaking ? 0.75 : voiced ? 0.45 : thinking ? 0.2 : 0.12
    if !still { flow += dt * (speed + level * 1.1) }

    if time > nextGlance {
      // Glances land at seeded points so every orb doesn't look the same way.
      let seed = sin(nextGlance * 12.9898) * 43758.5453
      let a = seed - floor(seed)
      let b = (seed * 7.13).truncatingRemainder(dividingBy: 1)
      lookTarget = SIMD2((a * 2 - 1) * Self.wanderYaw, (abs(b) * 2 - 1) * Self.wanderPitch)
      nextGlance = time + 1.6 + a * 2.6
    }
    let goal = thinking ? Self.thinkingLook : state == .speaking || still ? .zero : lookTarget
    let rate = still ? 1000.0 : 7
    look.x = voiceOrbApproach(look.x, goal.x, rate, dt)
    look.y = voiceOrbApproach(look.y, goal.y, rate, dt)

    blinkAge += dt
    if !still && time > nextBlink {
      blinkAge = 0
      nextBlink = time + 2.8 + (nextBlink * 3.7).truncatingRemainder(dividingBy: 3)
    }
    let open = still ? 1 : min(1, abs(blinkAge - 0.08) / 0.08)

    let swell = voiced ? 0.98 + 0.19 * level : 1
    scale = still ? swell : voiceOrbApproach(scale, swell, 16, dt)
    let canvas = (input.diameter * 1.18).rounded()
    let fit = scale / 1.18

    params[0] = voiceOrbVec(flow, look.x, look.y, max(open, 0.12))
    params[1] = voiceOrbVec(think, canvas * fit / 2, canvas * 2)
  }

  func overlay(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) -> VoiceOrbOverlay {
    let haloMoving = halo.step(input)
    let toneMoving = tone.step(input)
    let radius = input.diameter / 2
    return VoiceOrbOverlay(
      halo: halo.shape(halfSize: SIMD2(radius, radius)),
      tone: tone.ops,
      settling: haloMoving || toneMoving)
  }
}
