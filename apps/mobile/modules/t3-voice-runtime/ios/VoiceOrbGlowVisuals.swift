import Foundation
import simd

// Edge glow and Siri wave: the simulations of EdgeGlow.tsx / EdgeGlowOrb.tsx and SiriWaveOrb.tsx /
// SiriWave.tsx, feeding the same shaders (VoiceOrbShaders.swift).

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

// MARK: - Siri wave

/// The Siri wave in the orb slot: Lilt's wave with three times its swing, so it fills the slot's
/// height, across the view's width; thinking shows Lilt's fluid dots on a wider ring. The wave is
/// light on a dark page; on a light one it is deepened, and the white thinking dots and the grey
/// muted wave are inked so they still show.
@MainActor
final class VoiceOrbSiriWave: VoiceOrbVisual {
  private enum WaveState { case idle, listening, thinking, speaking, error }

  private static func waveState(_ state: VoiceOrbState) -> WaveState {
    switch state {
    case .listening, .hearing: .listening
    case .muted: .idle
    case .thinking: .thinking
    case .speaking: .speaking
    case .error: .error
    }
  }

  /// The tall wave already swings to the slot's height, so the voice stretches it less; speaking
  /// keeps a fuller swing between words.
  private static func stretch(_ state: WaveState, _ level: Double) -> Double {
    let voice = voiceOrbClamp01(level)
    switch state {
    case .listening: return 0.7 + 0.35 * voice
    case .speaking: return 0.85 + 0.25 * voice
    case .idle, .error: return 0.55
    case .thinking: return 1
    }
  }

  private var dots: Bool?
  private var clock = 0.0
  private var stretch = 1.0
  private var stretchSet = false
  private var layerOpacity = VoiceOrbTween(1, duration: 0.3)
  private var darkHalo = VoiceOrbSpeakingHalo(rgb: SIMD3(150, 110, 255), rest: 1.15, opacity: 0.55)
  private var lightHalo = VoiceOrbSpeakingHalo(rgb: SIMD3(150, 120, 250), rest: 1.15, opacity: 0.4)

  func advance(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) {
    let state = Self.waveState(input.state)
    let showsDots = state == .thinking
    // Each variant is its own canvas on the web, its clock starting when it mounts.
    if dots != showsDots {
      dots = showsDots
      clock = 0
    } else {
      clock += input.dt
    }
    // A still frame shows the wave mid-swing and the dots resting evenly on their ring.
    let time = input.still ? (showsDots ? 0 : 1.2) : clock
    params[0].x = showsDots ? 1 : 0
    params[0].y = Float(time)
  }

  func overlay(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) -> VoiceOrbOverlay {
    let state = Self.waveState(input.state)
    let target = Self.stretch(state, input.level)
    stretch = input.reduceMotion || !stretchSet ? target : voiceOrbApproach(stretch, target, 25, input.dt)
    stretchSet = true
    layerOpacity.set(state == .idle ? 0.6 : 1)
    layerOpacity.step(input.dt, settle: input.reduceMotion)
    let side = (input.diameter * 1.65).rounded()
    let size = SIMD2(max(1, input.viewSize.x), max(1, min(side, input.viewSize.y)))
    params[0].z = Float(stretch)
    params[0].w = Float(layerOpacity.value)
    params[1] = voiceOrbVec(size.x, size.y, size.x * 1.5, size.y * 1.5)

    let haloMoving = input.dark ? darkHalo.step(input) : lightHalo.step(input)
    let radius = input.diameter / 2
    let halo = (input.dark ? darkHalo : lightHalo).shape(halfSize: SIMD2(radius, radius))
    let stretching = abs(stretch - target) > 0.002
    return VoiceOrbOverlay(
      halo: halo,
      tone: Self.tone(input.state, dark: input.dark),
      settling: haloMoving || layerOpacity.settling || stretching)
  }

  /// The canvas's own filter on an error, then the slot's (`waveFilter`); neither transitions.
  private static func tone(_ state: VoiceOrbState, dark: Bool) -> [VoiceOrbToneOp] {
    var ops: [VoiceOrbToneOp] = state == .error ? [.sepia(1), .saturate(6), .hueRotate(-40)] : []
    if dark {
      if state == .muted { ops += [.grayscale(0.85), .opacity(0.7)] }
    } else if state == .muted {
      ops += [.grayscale(1), .brightness(0.5)]
    } else if state == .thinking {
      ops += [.brightness(0.45), .sepia(1), .hueRotate(205), .saturate(3.5)]
    } else {
      ops += [.saturate(1.35), .brightness(0.88)]
    }
    return ops
  }
}
