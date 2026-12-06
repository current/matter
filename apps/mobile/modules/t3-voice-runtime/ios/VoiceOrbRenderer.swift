import Foundation
import Metal
import MetalKit
import QuartzCore
import simd

/// One compiled pipeline per style, shared by every orb view. Shaders compile off the main thread
/// the first time a style shows; the view draws nothing until its pipeline is ready.
@MainActor
final class VoiceOrbPipelines {
  static let shared = VoiceOrbPipelines()
  nonisolated static let pixelFormat = MTLPixelFormat.bgra8Unorm

  let device: (any MTLDevice)? = MTLCreateSystemDefaultDevice()
  private(set) lazy var queue: (any MTLCommandQueue)? = device?.makeCommandQueue()
  private var states: [VoiceOrbStyle: any MTLRenderPipelineState] = [:]
  private var waiting: [VoiceOrbStyle: [@MainActor () -> Void]] = [:]
  private var failed: Set<VoiceOrbStyle> = []

  /// The style's pipeline, or nil while it compiles (`ready` runs once it can draw).
  func pipeline(for style: VoiceOrbStyle, ready: @escaping @MainActor () -> Void) -> (any MTLRenderPipelineState)? {
    if let state = states[style] { return state }
    guard let device, !failed.contains(style) else { return nil }
    if waiting[style] != nil {
      waiting[style]?.append(ready)
      return nil
    }
    waiting[style] = [ready]
    let source = VoiceOrbShaders.source(for: style)
    Task.detached(priority: .userInitiated) {
      let state = Self.compile(source, on: device, style: style)
      await self.finish(style, state)
    }
    return nil
  }

  private func finish(_ style: VoiceOrbStyle, _ state: (any MTLRenderPipelineState)?) {
    if let state { states[style] = state } else { failed.insert(style) }
    let callbacks = waiting.removeValue(forKey: style) ?? []
    for callback in callbacks { callback() }
  }

  private nonisolated static func compile(
    _ source: String, on device: any MTLDevice, style: VoiceOrbStyle
  ) -> (any MTLRenderPipelineState)? {
    do {
      let library = try device.makeLibrary(source: source, options: MTLCompileOptions())
      let descriptor = MTLRenderPipelineDescriptor()
      descriptor.label = "VoiceOrb \(style.rawValue)"
      descriptor.vertexFunction = library.makeFunction(name: "orb_vertex")
      descriptor.fragmentFunction = library.makeFunction(name: "orb_fragment")
      descriptor.colorAttachments[0].pixelFormat = pixelFormat
      return try device.makeRenderPipelineState(descriptor: descriptor)
    } catch {
      NSLog("[VoiceOrb] %@ shader failed: %@", style.rawValue, String(describing: error))
      return nil
    }
  }
}

/// Steps one style and draws it: the style's visual, its halo and filters, and the entrance.
@MainActor
final class VoiceOrbRenderer {
  /// Index of each `OrbFrame` field, in float4s.
  private enum Slot {
    static let view = 0
    static let entrance = 1
    static let haloShape = 2
    static let haloStops = 3
    static let haloAlpha = 4
    static let haloColor = 5
    static let tone = 6
    static let toneRows = 7
    static let toneMatrices = 6
    static let params = 25
    static let paramCount = 16
    static let count = 41
  }

  private(set) var style: VoiceOrbStyle
  private var visual: any VoiceOrbVisual
  private var params = [SIMD4<Float>](repeating: .zero, count: Slot.paramCount)
  private var frame = [SIMD4<Float>](repeating: .zero, count: Slot.count)
  private var entrance = VoiceOrbTween(1, duration: 0.32, curve: .entrance)
  private var entranceFrom = 1.0

  init(style: VoiceOrbStyle, state: VoiceOrbState, reduceMotion: Bool) {
    self.style = style
    visual = makeVoiceOrbVisual(style, state: state)
    startEntrance(reduceMotion: reduceMotion)
  }

  /// A new style starts fresh, as a new component mounts on the web.
  func setStyle(_ newStyle: VoiceOrbStyle, state: VoiceOrbState, reduceMotion: Bool) {
    guard newStyle != style else { return }
    style = newStyle
    visual = makeVoiceOrbVisual(newStyle, state: state)
    params = [SIMD4<Float>](repeating: .zero, count: Slot.paramCount)
    startEntrance(reduceMotion: reduceMotion)
  }

  /// `useVoiceOrbEntrance`: fades in from a smaller scale; nothing under Reduce Motion.
  private func startEntrance(reduceMotion: Bool) {
    guard let from = style.entranceScale, !reduceMotion else {
      entranceFrom = 1
      entrance = VoiceOrbTween(1, duration: 0.32, curve: .entrance)
      return
    }
    entranceFrom = from
    entrance = VoiceOrbTween(0, duration: 0.32, curve: .entrance)
    entrance.set(1)
  }

  /// Steps the style (`advance` only when `step`) and encodes one frame into `view`'s drawable.
  /// Returns whether a transition is still playing.
  func draw(
    in view: MTKView, pipeline: any MTLRenderPipelineState, queue: any MTLCommandQueue,
    input: VoiceOrbInput, step: Bool
  ) -> Bool {
    let bounds = view.bounds.size
    let pixelsPerPoint = bounds.width > 0 ? Double(view.drawableSize.width / bounds.width) : 1
    let settling = update(input, step: step, pixelsPerPoint: pixelsPerPoint)
    guard let pass = view.currentRenderPassDescriptor,
      let drawable = view.currentDrawable,
      let buffer = queue.makeCommandBuffer()
    else { return settling }
    // The triangle covers every pixel, so nothing needs clearing first.
    pass.colorAttachments[0].loadAction = .dontCare
    guard let encoder = buffer.makeRenderCommandEncoder(descriptor: pass) else { return settling }
    encode(into: encoder, pipeline: pipeline)
    encoder.endEncoding()
    buffer.present(drawable)
    buffer.commit()
    return settling
  }

  /// Steps the style and its transitions and packs the frame; true while a transition plays.
  func update(_ input: VoiceOrbInput, step: Bool, pixelsPerPoint: Double) -> Bool {
    if step { visual.advance(input, params: &params) }
    let overlay = visual.overlay(input, params: &params)
    entrance.step(input.dt, settle: input.reduceMotion)
    pack(input: input, overlay: overlay, pixelsPerPoint: pixelsPerPoint)
    return overlay.settling || entrance.settling
  }

  /// Draws the packed frame: one triangle over the whole target.
  func encode(into encoder: any MTLRenderCommandEncoder, pipeline: any MTLRenderPipelineState) {
    encoder.setRenderPipelineState(pipeline)
    frame.withUnsafeBytes { bytes in
      if let base = bytes.baseAddress {
        encoder.setFragmentBytes(base, length: bytes.count, index: 0)
      }
    }
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
  }

  private func pack(input: VoiceOrbInput, overlay: VoiceOrbOverlay, pixelsPerPoint: Double) {
    let e = entrance.value
    frame[Slot.view] = voiceOrbVec(input.viewSize.x, input.viewSize.y, pixelsPerPoint, input.diameter)
    frame[Slot.entrance] = voiceOrbVec(entranceFrom + (1 - entranceFrom) * e, e)
    let halo = overlay.halo
    frame[Slot.haloShape] = voiceOrbVec(halo.radii.x, halo.radii.y, halo.clip, halo.opacity)
    frame[Slot.haloStops] = voiceOrbVec(halo.stops.x, halo.stops.y, halo.stops.z)
    frame[Slot.haloAlpha] = voiceOrbVec(halo.alphas.x, halo.alphas.y, halo.alphas.z)
    frame[Slot.haloColor] = voiceOrbVec(halo.rgb.x, halo.rgb.y, halo.rgb.z)

    var opacity = 1.0
    var count = 0
    for op in overlay.tone {
      if case .opacity(let amount) = op {
        opacity *= min(1, max(0, amount))
        continue
      }
      guard let matrix = op.matrix, count < Slot.toneMatrices else { continue }
      // simd matrices are column-major: the shader wants rows.
      let rows = matrix.transpose
      for row in 0..<3 {
        let r = rows[row]
        frame[Slot.toneRows + count * 3 + row] = voiceOrbVec(r.x, r.y, r.z)
      }
      count += 1
    }
    frame[Slot.tone] = voiceOrbVec(Double(count), opacity)
    for index in 0..<Slot.paramCount {
      frame[Slot.params + index] = params[index]
    }
  }
}
