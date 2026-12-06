import Foundation
import simd

// The pieces every Voice Mode orb shares, ported from apps/web/src/island/voiceOrb: the styles and
// states (matter/voice-assistant/voiceOrbState.ts), the web's easing helpers, the speaking halo and
// the CSS filters each orb wears, here as colour matrices the shader applies.

/// The visuals Voice Mode can draw, by their ids in `VOICE_ORB_STYLES`; Cloud is the default.
enum VoiceOrbStyle: String, CaseIterable, Sendable {
  case cloud
  case glassMarble = "glass-marble"
  case siriGlassDrop = "siri-glass-drop"
  case liveOrb = "live-orb"
  case edgeGlow = "edge-glow"
  case siriWave = "siri-wave"

  init(id: String) { self = VoiceOrbStyle(rawValue: id) ?? .cloud }

  /// `useVoiceOrbEntrance`'s starting scale, for the styles that fade in from smaller.
  var entranceScale: Double? {
    switch self {
    case .cloud, .glassMarble: 0.75
    case .liveOrb: 0.7
    case .siriGlassDrop, .edgeGlow, .siriWave: nil
    }
  }
}

/// What an orb shows; every style draws these six.
enum VoiceOrbState: String, Sendable {
  case listening, hearing, thinking, speaking, muted, error

  init(id: String) { self = VoiceOrbState(rawValue: id) ?? .listening }
}

/// One frame's inputs to a style.
struct VoiceOrbInput {
  var state: VoiceOrbState
  /// The voice's raw level (0–1): the reply while speaking, your voice while hearing, else 0.
  var level: Double
  /// Seconds since the last frame, at most 50 ms (1/60 on the first frame after a wake).
  var dt: Double
  /// Seconds the loop has run; it stops while the loop is stopped.
  var time: Double
  /// Reduce Motion, held still, or muted: this is the one settled frame.
  var still: Bool
  /// Transitions settle at once.
  var reduceMotion: Bool
  var dark: Bool
  /// The view's size and the sphere's diameter, in points.
  var viewSize: SIMD2<Double>
  var diameter: Double
  /// Whether the view covers its window, and the display's corner radius then (Edge glow).
  var fillsScreen: Bool
  var screenCornerRadius: Double
}

/// A style's simulation and shader values.
@MainActor
protocol VoiceOrbVisual: AnyObject {
  /// Steps the simulation and writes the shader's `p` values. A still frame calls it once; frames
  /// drawn after it, while a transition plays, only call `overlay`.
  func advance(_ input: VoiceOrbInput, params: inout [SIMD4<Float>])
  /// The halo, the filters and anything else with its own transition, every frame.
  func overlay(_ input: VoiceOrbInput, params: inout [SIMD4<Float>]) -> VoiceOrbOverlay
}

struct VoiceOrbOverlay {
  var halo = VoiceOrbHalo()
  var tone: [VoiceOrbToneOp] = []
  /// A transition is still playing, so a still orb needs another frame.
  var settling = false
}

@MainActor
func makeVoiceOrbVisual(_ style: VoiceOrbStyle, state: VoiceOrbState) -> any VoiceOrbVisual {
  switch style {
  case .cloud: VoiceOrbCloud(state: state)
  case .glassMarble: VoiceOrbGlassMarble(state: state)
  case .siriGlassDrop: VoiceOrbSiriGlassDrop()
  case .liveOrb: VoiceOrbLive(state: state)
  case .edgeGlow: VoiceOrbEdgeGlow()
  case .siriWave: VoiceOrbSiriWave()
  }
}

// MARK: - Math

/// Frame-rate independent approach; `rate` is per second.
@inline(__always)
func voiceOrbApproach(_ current: Double, _ target: Double, _ rate: Double, _ dt: Double) -> Double {
  current + (target - current) * (1 - exp(-rate * dt))
}

@inline(__always)
func voiceOrbClamp01(_ value: Double) -> Double {
  value.isFinite ? min(1, max(0, value)) : 0
}

@inline(__always)
func voiceOrbMix(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }

@inline(__always)
func voiceOrbVec(_ x: Double, _ y: Double = 0, _ z: Double = 0, _ w: Double = 0) -> SIMD4<Float> {
  SIMD4(Float(x), Float(y), Float(z), Float(w))
}

/// A CSS cubic-bezier timing function.
struct VoiceOrbCurve: Sendable {
  let x1: Double, y1: Double, x2: Double, y2: Double

  static let ease = VoiceOrbCurve(x1: 0.25, y1: 0.1, x2: 0.25, y2: 1)
  static let entrance = VoiceOrbCurve(x1: 0.2, y1: 0.8, x2: 0.2, y2: 1)
  static let linear = VoiceOrbCurve(x1: 0, y1: 0, x2: 1, y2: 1)

  private func bezier(_ t: Double, _ a: Double, _ b: Double) -> Double {
    let u = 1 - t
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t
  }

  func callAsFunction(_ x: Double) -> Double {
    let x = min(1, max(0, x))
    if x <= 0 || x >= 1 { return x }
    // Newton on x(t), then bisection if it strays.
    var t = x
    for _ in 0..<8 {
      let error = bezier(t, x1, x2) - x
      if abs(error) < 1e-6 { return bezier(t, y1, y2) }
      let u = 1 - t
      let slope = 3 * u * u * x1 + 6 * u * t * (x2 - x1) + 3 * t * t * (1 - x2)
      if abs(slope) < 1e-6 { break }
      t -= error / slope
    }
    var low = 0.0, high = 1.0
    t = x
    for _ in 0..<30 {
      let value = bezier(t, x1, x2)
      if abs(value - x) < 1e-6 { break }
      if value < x { low = t } else { high = t }
      t = (low + high) / 2
    }
    return bezier(t, y1, y2)
  }
}

/// A CSS transition: retargeting starts again from the current value with the full duration.
struct VoiceOrbTween {
  private(set) var value: Double
  private(set) var target: Double
  private var from: Double
  private var elapsed: Double
  let duration: Double
  let curve: VoiceOrbCurve

  init(_ value: Double, duration: Double, curve: VoiceOrbCurve = .ease) {
    self.value = value
    target = value
    from = value
    elapsed = duration
    self.duration = duration
    self.curve = curve
  }

  var settling: Bool { elapsed < duration }

  mutating func set(_ newTarget: Double) {
    guard newTarget != target else { return }
    from = value
    target = newTarget
    elapsed = 0
  }

  mutating func step(_ dt: Double, settle: Bool) {
    if settle || elapsed >= duration {
      elapsed = duration
      value = target
      return
    }
    elapsed = min(duration, elapsed + dt)
    value = from + (target - from) * curve(elapsed / duration)
  }
}

// MARK: - Halo

/// A radial gradient behind the visual, centred on the view: its alpha runs through three stops
/// measured in radii, and the box it sits in may clip it.
struct VoiceOrbHalo {
  var radii = SIMD2<Double>(1, 1)
  var stops = SIMD3<Double>(0.55, 0.75, 1)
  var alphas = SIMD3<Double>(0.75, 0.3, 0)
  /// The clip radius in radii, 0 for none.
  var clip = 0.0
  var opacity = 0.0
  var rgb = SIMD3<Double>(1, 1, 1)
}

/// `VoiceSpeakingHalo`: the glow every orb wears while it speaks, there between words too, so a
/// quiet reply still reads apart from listening; the reply's level pushes it out.
struct VoiceOrbSpeakingHalo {
  let rgb: SIMD3<Double>
  /// Scale between words: how far past the visual the glow reaches.
  let rest: Double
  let peak: Double
  private var opacity = VoiceOrbTween(0, duration: 0.25)
  private var scale = 1.0

  init(rgb: SIMD3<Double>, rest: Double = 1.3, opacity: Double = 1) {
    self.rgb = rgb / 255
    self.rest = rest
    peak = opacity
  }

  /// Steps the CSS transitions (opacity 250 ms ease, scale 120 ms linear); true while they play.
  mutating func step(_ input: VoiceOrbInput) -> Bool {
    let speaking = input.state == .speaking
    opacity.set(speaking ? peak : 0)
    opacity.step(input.dt, settle: input.reduceMotion)
    let target = speaking ? rest + 0.16 * voiceOrbClamp01(input.level) : 1
    scale = input.reduceMotion ? target : voiceOrbApproach(scale, target, 18, input.dt)
    return opacity.settling || (opacity.value > 0.001 && abs(scale - target) > 0.002)
  }

  /// The halo filling a box with these half sizes (`closest-side`, clipped by its rounded box).
  func shape(halfSize: SIMD2<Double>) -> VoiceOrbHalo {
    VoiceOrbHalo(
      radii: halfSize * scale,
      stops: SIMD3(0.55, 0.75, 1),
      alphas: SIMD3(0.75, 0.3, 0),
      clip: 1,
      opacity: opacity.value,
      rgb: rgb)
  }
}

// MARK: - Filters

/// CSS filter functions, applied in order with CSS's clamping between them.
enum VoiceOrbToneOp {
  case hueRotate(Double)
  case saturate(Double)
  case grayscale(Double)
  case sepia(Double)
  case brightness(Double)
  case opacity(Double)

  /// The function's colour matrix (rows), or nil for an identity or opacity.
  var matrix: simd_double3x3? {
    switch self {
    case .hueRotate(let degrees):
      guard degrees != 0 else { return nil }
      let a = degrees * .pi / 180
      let c = cos(a), s = sin(a)
      return simd_double3x3(rows: [
        SIMD3(0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928),
        SIMD3(0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283),
        SIMD3(0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072),
      ])
    case .saturate(let amount):
      guard amount != 1 else { return nil }
      let s = amount
      return simd_double3x3(rows: [
        SIMD3(0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s),
        SIMD3(0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s),
        SIMD3(0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s),
      ])
    case .grayscale(let amount):
      guard amount > 0 else { return nil }
      let g = 1 - min(1, amount)
      return simd_double3x3(rows: [
        SIMD3(0.2126 + 0.7874 * g, 0.7152 - 0.7152 * g, 0.0722 - 0.0722 * g),
        SIMD3(0.2126 - 0.2126 * g, 0.7152 + 0.2848 * g, 0.0722 - 0.0722 * g),
        SIMD3(0.2126 - 0.2126 * g, 0.7152 - 0.7152 * g, 0.0722 + 0.9278 * g),
      ])
    case .sepia(let amount):
      guard amount > 0 else { return nil }
      let s = 1 - min(1, amount)
      return simd_double3x3(rows: [
        SIMD3(0.393 + 0.607 * s, 0.769 - 0.769 * s, 0.189 - 0.189 * s),
        SIMD3(0.349 - 0.349 * s, 0.686 + 0.314 * s, 0.168 - 0.168 * s),
        SIMD3(0.272 - 0.272 * s, 0.534 - 0.534 * s, 0.131 + 0.869 * s),
      ])
    case .brightness(let amount):
      guard amount != 1 else { return nil }
      return simd_double3x3(diagonal: SIMD3(repeating: amount))
    case .opacity:
      return nil
    }
  }
}

/// `voiceOrbToneFilter`: error turns the orb's own hue to red, muted greys and fades it; both
/// ease over 250 ms, as the web's `transition: filter 250ms ease`.
struct VoiceOrbToneFilter {
  let toRed: Double
  private var error = VoiceOrbTween(0, duration: 0.25)
  private var muted = VoiceOrbTween(0, duration: 0.25)

  init(toRed: Double = 128) { self.toRed = toRed }

  /// Steps toward the state's filter; true while it eases.
  mutating func step(_ input: VoiceOrbInput, error isError: Bool? = nil) -> Bool {
    error.set((isError ?? (input.state == .error)) ? 1 : 0)
    muted.set(input.state == .muted ? 1 : 0)
    error.step(input.dt, settle: input.reduceMotion)
    muted.step(input.dt, settle: input.reduceMotion)
    return error.settling || muted.settling
  }

  var ops: [VoiceOrbToneOp] {
    [
      .hueRotate(toRed * error.value),
      .saturate(1 + 0.5 * error.value),
      .grayscale(0.85 * muted.value),
      .opacity(1 - 0.3 * muted.value),
    ]
  }
}
