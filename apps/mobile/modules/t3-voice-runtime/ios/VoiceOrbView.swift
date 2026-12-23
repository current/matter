import ExpoModulesCore
import MetalKit
import QuartzCore
import UIKit

/// Voice Mode's orb in the picked style, drawn with Metal. The sphere sits in the middle at
/// `sphereDiameter`; its halo, swell and glow draw in the margin around it, and the view is
/// transparent elsewhere. It follows the live levels on `VoiceLevelBus` on its own frame clock,
/// runs only while it can be seen, and under Reduce Motion, held still or muted draws one
/// settled frame and stops.
final class VoiceOrbView: ExpoView, MTKViewDelegate {
  private let metalView: MTKView
  private let renderer: VoiceOrbRenderer
  private var style = VoiceOrbStyle.cloud
  private var state = VoiceOrbState.listening
  private var holdStill = false
  private var sphereDiameter = 84.0
  private var reduceMotion = UIAccessibility.isReduceMotionEnabled
  private var inBackground = UIApplication.shared.applicationState == .background
  private var screenCornerRadius = 0.0
  private var previousFrame: CFTimeInterval = 0
  private var clock = 0.0
  /// A still frame steps the style once; frames after it only play its transitions.
  private var needsStep = true

  required init(appContext: AppContext? = nil) {
    metalView = MTKView(frame: .zero, device: VoiceOrbPipelines.shared.device)
    renderer = VoiceOrbRenderer(style: .cloud, state: .listening, reduceMotion: UIAccessibility.isReduceMotionEnabled)
    super.init(appContext: appContext)
    backgroundColor = .clear
    isUserInteractionEnabled = false

    metalView.delegate = self
    metalView.colorPixelFormat = VoiceOrbPipelines.pixelFormat
    metalView.framebufferOnly = true
    metalView.isOpaque = false
    metalView.layer.isOpaque = false
    metalView.backgroundColor = .clear
    metalView.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
    // Every style is tuned at 60 fps; ProMotion's 120 would double the work for nothing seen.
    metalView.preferredFramesPerSecond = 60
    metalView.enableSetNeedsDisplay = false
    metalView.isPaused = true
    metalView.autoResizeDrawable = true
    metalView.isUserInteractionEnabled = false
    // The web draws in sRGB; tagging the layer keeps the colours on P3 screens.
    (metalView.layer as? CAMetalLayer)?.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
    addSubview(metalView)

    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(reduceMotionChanged),
      name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
    center.addObserver(
      self, selector: #selector(enteredBackground),
      name: UIApplication.didEnterBackgroundNotification, object: nil)
    center.addObserver(
      self, selector: #selector(enteringForeground),
      name: UIApplication.willEnterForegroundNotification, object: nil)
    registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: VoiceOrbView, _: UITraitCollection) in
      view.wake()
    }
  }

  // MARK: Props

  func setOrbStyle(_ value: String) {
    let next = VoiceOrbStyle(id: value)
    guard next != style else { return }
    style = next
    // The wave steps by time and is drawn at 30 on every platform.
    metalView.preferredFramesPerSecond = next == .wave ? 30 : 60
    renderer.setStyle(next, state: state, reduceMotion: reduceMotion)
    wake()
  }

  func setOrbState(_ value: String) {
    let next = VoiceOrbState(id: value)
    guard next != state else { return }
    state = next
    wake()
  }

  func setStill(_ value: Bool) {
    guard value != holdStill else { return }
    holdStill = value
    wake()
  }

  func setSphereDiameter(_ value: Double) {
    let next = value.isFinite ? max(1, value) : 84
    guard next != sphereDiameter else { return }
    sphereDiameter = next
    wake()
  }

  // MARK: Visibility

  override var isHidden: Bool {
    didSet { if isHidden != oldValue { wake() } }
  }

  override var alpha: CGFloat {
    didSet { if (alpha > 0.01) != (oldValue > 0.01) { wake() } }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if let window {
      let screen = window.windowScene?.screen ?? window.screen
      metalView.contentScaleFactor = screen.scale
      screenCornerRadius = Self.displayCornerRadius(of: screen)
    }
    wake()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard metalView.frame != bounds else { return }
    metalView.frame = bounds
    wake()
  }

  @objc private func reduceMotionChanged() {
    reduceMotion = UIAccessibility.isReduceMotionEnabled
    wake()
  }

  @objc private func enteredBackground() {
    inBackground = true
    wake()
  }

  @objc private func enteringForeground() {
    inBackground = false
    wake()
  }

  private var canDraw: Bool {
    window != nil && !isHidden && alpha > 0.01 && !inBackground && bounds.width >= 1 && bounds.height >= 1
  }

  /// Something changed: draw again (one frame when still), or stop while the orb can't be seen.
  private func wake() {
    needsStep = true
    previousFrame = 0
    metalView.isPaused = !canDraw
  }

  // MARK: Drawing

  private var fillsScreen: Bool {
    guard let window else { return false }
    let frame = convert(bounds, to: window)
    let screen = window.bounds
    return abs(frame.minX - screen.minX) < 1 && abs(frame.minY - screen.minY) < 1
      && abs(frame.width - screen.width) < 1 && abs(frame.height - screen.height) < 1
  }

  /// The screen's own corner radius, which Edge glow follows when the orb fills it.
  private static func displayCornerRadius(of screen: UIScreen) -> Double {
    let key = "_displayCornerRadius"
    guard screen.responds(to: NSSelectorFromString(key)),
      let radius = screen.value(forKey: key) as? CGFloat
    else { return 0 }
    return Double(radius)
  }

  private var level: Double {
    switch state {
    case .speaking: Double(VoiceLevelBus.shared.output.load())
    case .hearing: Double(VoiceLevelBus.shared.input.load())
    default: 0
    }
  }

  func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {
    wake()
  }

  func draw(in view: MTKView) {
    let pipelines = VoiceOrbPipelines.shared
    guard canDraw, let queue = pipelines.queue else {
      view.isPaused = true
      return
    }
    guard let pipeline = pipelines.pipeline(for: style, ready: { [weak self] in self?.wake() }) else {
      view.isPaused = true
      return
    }
    let now = CACurrentMediaTime()
    let dt = previousFrame == 0 ? 1.0 / 60 : min(now - previousFrame, 0.05)
    previousFrame = now
    clock += dt
    let still = reduceMotion || holdStill || state == .muted
    let input = VoiceOrbInput(
      state: state,
      level: level,
      dt: dt,
      time: clock,
      still: still,
      reduceMotion: reduceMotion,
      dark: traitCollection.userInterfaceStyle == .dark,
      viewSize: SIMD2(Double(bounds.width), Double(bounds.height)),
      diameter: sphereDiameter,
      fillsScreen: fillsScreen,
      screenCornerRadius: screenCornerRadius)
    let settling = renderer.draw(in: view, pipeline: pipeline, queue: queue, input: input, step: !still || needsStep)
    needsStep = false
    if still && !settling { view.isPaused = true }
  }
}
