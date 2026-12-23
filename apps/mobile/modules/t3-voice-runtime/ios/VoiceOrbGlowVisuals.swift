import Foundation
import simd

// Edge glow and Wave: the simulations of EdgeGlow.tsx / EdgeGlowOrb.tsx and `createMotion` in
// matter/island/voiceWave.ts, feeding the same shaders (VoiceOrbShaders.swift).

// MARK: - Edge glow

/// Edge glow (Lilt's @lilt/visuals edge-glow): a multicolour glow round the inside of a rounded
/// edge, thickening with the voice, its colours deepened on a light page. Filling the screen it
/// runs round the display's own corners; in an orb's slot it glows inside a circle the sphere's
/// size, as EdgeGlowOrb does.
@MainActor
final class VoiceOrbEdgeGlow: VoiceOrbVisual {
  private enum GlowState: Int, CaseIterable { case listening, thinking, speaking, error }

  private static func glowState(_ state: VoiceOrbState) -> GlowState {
    switch state {
    case .thinking: .thinking
    case .speaking: .speaking
    case .error: .error
    case .listening, .hearing, .muted: .listening
    }
  }

  /// Lilt's default accent, #bc82f3, turned to its five stops: purple, pink, blue, coral, amber.
  private static let stops: [SIMD3<Double>] = [0.0, 41, -40, 82, 120].enumerated().map { index, offset in
    hsl(271 + offset, 0.82, index % 2 == 1 ? 0.72 : 0.66)
  }

  private static func hsl(_ hue: Double, _ saturation: Double, _ lightness: Double) -> SIMD3<Double> {
    let h = (hue.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360) / 60
    let c = (1 - abs(2 * lightness - 1)) * saturation
    let x = c * (1 - abs(h.truncatingRemainder(dividingBy: 2) - 1))
    let m = lightness - c / 2
    let rgb: SIMD3<Double> =
      h < 1 ? SIMD3(c, x, 0)
      : h < 2 ? SIMD3(x, c, 0)
      : h < 3 ? SIMD3(0, c, x)
      : h < 4 ? SIMD3(0, x, c)
      : h < 5 ? SIMD3(x, 0, c)
      : SIMD3(c, 0, x)
    return rgb + m
  }

  private var a = 0.0
  private var b = 140 * Double.pi / 180
  private var speed = 0.0
  private var band = 0.0
  private var opacity = 0.0
  private var level = 0.0
  private var age = 0.0
  private var weights = [Double](repeating: 0, count: GlowState.allCases.count)
  private var gray = VoiceOrbTween(0, duration: 0.25)

  /// The glowing box: the view on a full screen, else the sphere's circle.
  private func box(_ input: VoiceOrbInput) -> (size: SIMD2<Double>, radius: Double) {
    if input.fillsScreen { return (input.viewSize, input.screenCornerRadius) }
    return (SIMD2(repeating: input.diameter), input.diameter / 2)
  }

  func advance(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) {
    let dt = input.dt
    let still = input.still
    let state = Self.glowState(input.state)
    let muted = input.state == .muted
    let light = !input.dark
    let voiceLevel = muted ? 0 : input.level
    let (size, radius) = box(input)
    let motion = still ? 0.2 : 1
    age += dt
    level = still ? voiceOrbClamp01(voiceLevel) : voiceOrbApproach(level, voiceOrbClamp01(voiceLevel), 12, dt)
    for key in GlowState.allCases {
      let goal: Double = key == state ? 1 : 0
      weights[key.rawValue] = still ? goal : voiceOrbApproach(weights[key.rawValue], goal, 4, dt)
    }
    let wListening = weights[GlowState.listening.rawValue]
    let wThinking = weights[GlowState.thinking.rawValue]
    let wSpeaking = weights[GlowState.speaking.rawValue]
    let wError = weights[GlowState.error.rawValue]
    let lv = still ? level * 0.5 : level
    let targetSpeed = wListening * (35 + lv * 80) + wThinking * 28 + wSpeaking * (60 + lv * 130) + wError * 10
    speed = voiceOrbApproach(speed, targetSpeed, 3, dt)
    let turn = speed * .pi / 180 * motion * dt
    a = (a + turn).truncatingRemainder(dividingBy: .pi * 2)
    b = (b - turn * 0.7 + .pi * 2).truncatingRemainder(dividingBy: .pi * 2)
    let speakPulse = still ? 0 : 0.5 + 0.5 * sin(age * 9)
    let unit = max(6, min(30, min(size.x, size.y) * 0.055))
    // Speaking keeps a wide band between words, so a quiet reply still reads apart from
    // listening; thinking draws in to a narrow band under a bright rim, its soft glow dimmed.
    let bandFactor =
      wListening * (0.45 + lv * 1.1) + wThinking * 0.55
      + wSpeaking * (1.25 + lv * (0.6 + 0.5 * speakPulse)) + wError * 0.9
    // A light page takes a stronger glow, or the quiet states fade into it; a dark one needs a
    // floor, or the quiet states sink into it.
    let targetOpacity =
      light
      ? min(1, 1.4 * (wListening * (0.6 + lv * 0.4) + wThinking * 0.85 + wSpeaking * (0.8 + lv * 0.2) + wError * 0.9))
      : wListening * (0.85 + lv * 0.15) + wThinking + wSpeaking + wError
    let rim = muted && !light ? 1 : 0.6 + 0.4 * min(1, lv + wThinking + wSpeaking * 0.5)
    band = still ? bandFactor * unit : voiceOrbApproach(band, bandFactor * unit, 10, dt)
    opacity = still ? targetOpacity : voiceOrbApproach(opacity, targetOpacity, 8, dt)

    params[0] = voiceOrbVec(size.x, size.y, radius, band)
    params[1] = voiceOrbVec(unit * 1.6, unit * 0.7, a, b)
    params[2] = voiceOrbVec(rim, 1 - 0.6 * wThinking, wError, opacity)
    params[3] = voiceOrbVec(light ? 1 : 0, 0, 0)
    for (index, stop) in Self.stops.enumerated() {
      params[4 + index] = voiceOrbVec(stop.x, stop.y, stop.z)
    }
  }

  func overlay(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) -> VoiceOrbOverlay {
    // Muted is a plain grey ring at full strength, or it fades into the page.
    gray.set(input.state == .muted ? (input.dark ? 1 : 0.85) : 0)
    gray.step(input.dt, settle: input.reduceMotion)
    return VoiceOrbOverlay(tone: [.grayscale(gray.value)], settling: gray.settling)
  }
}

// MARK: - Wave

/// Matter's voice wave in the orb slot: as tall as the slot and wider, so it spills a little past
/// its sides. Its motion is `createMotion`'s, step for step.
@MainActor
final class VoiceOrbWave: VoiceOrbVisual {
  /// The shader's order; the orb has no connecting state of its own.
  private enum WaveState: Int, CaseIterable { case idle, connecting, listening, thinking, speaking, error }

  private static func waveState(_ state: VoiceOrbState) -> WaveState {
    switch state {
    case .listening, .hearing: .listening
    case .muted: .idle
    case .thinking: .thinking
    case .speaking: .speaking
    case .error: .error
    }
  }

  private static let nodes = 8
  private static let trailSeconds = 0.6

  private var trail = [Double](repeating: 0, count: nodes)
  private var weights = [Double](repeating: 0, count: WaveState.allCases.count)
  private var speeds = [Double](repeating: 0, count: WaveState.allCases.count)
  private var heard: [(at: Double, level: Double)] = []
  private var clock = 0.0
  private var breath = 0.0
  private var since = 0.0
  private var travel = 0.0
  private var now = 0.0
  private var held = 0.0
  private var past = 0.0
  private var peak = 0.0
  private var trough = 0.0
  private var shown: WaveState?

  func advance(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) {
    let state = Self.waveState(input.state)
    let dt = input.dt
    let voiced = state == .listening || state == .speaking
    let level = voiceOrbClamp01(input.level)
    func follow(_ from: Double, _ to: Double, _ up: Double, _ down: Double) -> Double {
      voiceOrbApproach(from, to, to > from ? up : down, dt)
    }
    // Meters arrive smoothed, so a syllable is read against how loud the voice has lately been.
    peak = follow(peak, level, 60, 0.8)
    trough = min(follow(trough, level, 1.2, 30), 0.8 * peak)
    let beat = peak > 0 ? voiceOrbClamp01((level - trough) / (peak - trough)) : 0
    // Room noise stays silent, and quiet speech is lifted.
    let goal =
      voiced
      ? voiceOrbClamp01((level - 0.02) / 0.06) * (0.14 + 0.86 * pow(level, 0.72)) * (0.35 + 0.65 * beat)
      : 0
    let settle = input.still || shown == nil
    let rest = state == .idle || state == .error
    // At rest the thinking swell stands off the middle, where no voice would put it.
    since = rest || input.still ? 1.2 : shown == state ? since + dt : 0
    shown = state
    if input.still {
      travel = 0.4
      past = state == .speaking ? 0.45 : 0
      now = past
      held = past
      heard = []
      trail = [Double](repeating: past, count: Self.nodes)
    } else {
      clock += dt
      if !rest { breath += dt }
      now = follow(now, goal, 42, 11)
      held = follow(held, goal, 14, 3.2)
      past = follow(past, now, 45, 45)
      // The louder the voice, the faster it carries; the shader's cycles meet again at 2.
      if !rest { travel = (travel + dt * (0.75 + 0.9 * now)).truncatingRemainder(dividingBy: 2) }
      heard.insert((at: clock, level: past), at: 0)
      while heard.count > 2 && heard[heard.count - 2].at < clock - Self.trailSeconds { heard.removeLast() }
      var i = 0
      for node in 0..<Self.nodes {
        let at = clock - Double(node) / Double(Self.nodes - 1) * Self.trailSeconds
        while i < heard.count - 1 && heard[i + 1].at > at { i += 1 }
        let newer = heard[i]
        let older = i + 1 < heard.count ? heard[i + 1] : newer
        let part = newer.at > older.at ? (newer.at - at) / (newer.at - older.at) : 0
        trail[node] = voiceOrbMix(newer.level, older.level, voiceOrbClamp01(part))
      }
    }
    for key in WaveState.allCases {
      let index = key.rawValue
      let target: Double = key == state ? 1 : 0
      // A critically damped spring, solved exactly so a slow frame can't overshoot.
      let decay = exp(-16 * dt)
      let off = weights[index] - target
      let push = speeds[index] + 16 * off
      weights[index] = settle ? target : target + (off + push * dt) * decay
      speeds[index] = settle ? 0 : (speeds[index] - 16 * push * dt) * decay
    }

    params[1] = voiceOrbVec(weights[0], weights[1], weights[2], weights[3])
    params[2] = voiceOrbVec(weights[4], weights[5], now, held)
    for row in 0..<2 {
      params[4 + row] = voiceOrbVec(
        trail[row * 4], trail[row * 4 + 1], trail[row * 4 + 2], trail[row * 4 + 3])
    }
  }

  func overlay(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) -> VoiceOrbOverlay {
    let width = max(4, min((input.diameter * 1.65).rounded(), input.viewSize.x))
    let height = max(4, min(input.diameter, input.viewSize.y))
    params[0] = voiceOrbVec(width, height, breath, since)
    params[3] = voiceOrbVec(input.dark ? 1 : 0, travel)
    return VoiceOrbOverlay()
  }
}
