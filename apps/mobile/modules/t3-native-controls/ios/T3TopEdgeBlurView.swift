import ExpoModulesCore
import UIKit

/// Progressive top scroll-edge blur matching iOS 26/27 `UIScrollEdgeEffect.Style.soft`.
///
/// Stacks three masked `UIVisualEffectView` bands driven to stepped blur fractions via
/// `UIViewPropertyAnimator` (public UIKit only, zero private `CAFilter` APIs) beneath a smooth
/// ground-matched `CAGradientLayer` veil. Because each band blurs the already-softened backdrop
/// below it, the blur radius ramps smoothly from crisp to ~10pt Gaussian without double-vision
/// ghosting, while matching the chat ground in Light Mode and OLED Dark Mode.
///
/// Bleeds seamlessly under the iPhone Duo's vertical bar when flush against it (matching
/// `T3ScrollEdgeBleedView`), never into an adjacent sidebar, and falls back to a solid-to-clear
/// ground gradient when Reduce Transparency is enabled.
final class T3TopEdgeBlurView: ExpoView {
  private struct BandSpec {
    let rampReach: CGFloat
    let rampSolid: CGFloat
    let lightIntensity: CGFloat
    let darkIntensity: CGFloat
  }

  @MainActor
  private final class BlurBand {
    let spec: BandSpec
    let effectView = UIVisualEffectView(effect: nil)
    let maskImageView = UIImageView()
    private var animator: UIViewPropertyAnimator?
    private var armedStyle: UIBlurEffect.Style?
    private var armedIntensity: CGFloat?
    var lastFrameSize: CGSize = .zero
    var lastSolidStop: CGFloat = -1

    init(spec: BandSpec) {
      self.spec = spec
      effectView.isUserInteractionEnabled = false
      effectView.accessibilityElementsHidden = true
      effectView.isAccessibilityElement = false
      maskImageView.contentMode = .scaleToFill
      maskImageView.isUserInteractionEnabled = false
    }

    func armIfNeeded(style: UIBlurEffect.Style, intensity: CGFloat) {
      let clamped = min(max(intensity, 0), 1)
      if animator != nil, armedStyle == style, armedIntensity == clamped { return }
      teardown()
      guard clamped > 0 else { return }
      let next = UIViewPropertyAnimator(duration: 1, curve: .linear) { [weak effectView] in
        effectView?.effect = UIBlurEffect(style: style)
      }
      next.pausesOnCompletion = true
      next.startAnimation()
      next.pauseAnimation()
      next.fractionComplete = clamped
      animator = next
      armedStyle = style
      armedIntensity = clamped
    }

    func teardown() {
      if let animator {
        animator.stopAnimation(true)
        self.animator = nil
      }
      armedStyle = nil
      armedIntensity = nil
      effectView.effect = nil
    }
  }

  private enum Side { case left, right }

  /// Height of the progressive falloff zone (44pt pill + ~36pt feathering tail), matching Grok Bot.
  private static let maxRampHeight: CGFloat = 80
  private static let maskSamples = 256
  private static let bandSpecs: [BandSpec] = [
    BandSpec(rampReach: 1.00, rampSolid: 0.50, lightIntensity: 0.14, darkIntensity: 0.12),
    BandSpec(rampReach: 0.72, rampSolid: 0.24, lightIntensity: 0.30, darkIntensity: 0.26),
    BandSpec(rampReach: 0.44, rampSolid: 0.04, lightIntensity: 0.56, darkIntensity: 0.48),
  ]

  var appearance: String = "dark" {
    didSet {
      guard appearance != oldValue else { return }
      updateVisuals(rearm: true)
    }
  }

  var groundColor: UIColor = .black {
    didSet {
      updateVeil()
    }
  }

  private let bands: [BlurBand] = bandSpecs.map { BlurBand(spec: $0) }
  private let veilLayer = CAGradientLayer()
  private var observers: [NSObjectProtocol] = []
  private weak var observedWindow: UIWindow?
  private var windowTraitRegistration: (any UITraitChangeRegistration)?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    isAccessibilityElement = false
    clipsToBounds = false
    backgroundColor = .clear

    for band in bands {
      addSubview(band.effectView)
    }
    veilLayer.startPoint = CGPoint(x: 0.5, y: 0)
    veilLayer.endPoint = CGPoint(x: 0.5, y: 1)
    layer.addSublayer(veilLayer)

    let center = NotificationCenter.default
    observers.append(
      center.addObserver(
        forName: UIAccessibility.reduceTransparencyStatusDidChangeNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated { self?.updateVisuals(rearm: true) }
      }
    )
    observers.append(
      center.addObserver(
        forName: UIApplication.didEnterBackgroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated { self?.teardownAnimators() }
      }
    )
    observers.append(
      center.addObserver(
        forName: UIApplication.willEnterForegroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated { self?.updateVisuals(rearm: true) }
      }
    )
    observers.append(
      center.addObserver(
        forName: UIApplication.didBecomeActiveNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated { self?.updateVisuals(rearm: false) }
      }
    )

    #if canImport(UIKit, _version: 9127.0.85)
    if #available(iOS 27.1, *) {
      registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge) { (view: T3TopEdgeBlurView, _: UITraitCollection) in
        view.setNeedsLayout()
      }
    }
    #endif
  }

  deinit {
    MainActor.assumeIsolated {
      teardownAnimators()
      for observer in observers {
        NotificationCenter.default.removeObserver(observer)
      }
      observers.removeAll()
      if let observedWindow, let windowTraitRegistration {
        observedWindow.unregisterForTraitChanges(windowTraitRegistration)
      }
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    observeWindowTraits()
    if window == nil {
      teardownAnimators()
    } else {
      setNeedsLayout()
      updateVisuals(rearm: true)
    }
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let totalHeight = bounds.height
    let totalWidth = bounds.width
    guard totalHeight > 0, totalWidth > 0 else { return }

    let bleed = verticalBarBleed()
    let fullRect = CGRect(
      x: -bleed.left,
      y: 0,
      width: totalWidth + bleed.left + bleed.right,
      height: totalHeight
    )
    let ramp = min(totalHeight, Self.maxRampHeight)
    let plateau = max(0, totalHeight - ramp)

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }

    for band in bands {
      let bandHeight = min(totalHeight, plateau + ramp * band.spec.rampReach)
      let bandFrame = CGRect(
        x: fullRect.minX,
        y: 0,
        width: fullRect.width,
        height: bandHeight
      )
      band.effectView.frame = bandFrame

      let solidHeight = plateau + ramp * band.spec.rampSolid
      let solidStop = bandHeight > 0 ? min(max(solidHeight / bandHeight, 0), 0.98) : 0
      let needsMaskImage = abs(solidStop - band.lastSolidStop) > 0.004 || band.maskImageView.image == nil
      if needsMaskImage {
        band.maskImageView.image = Self.makeAlphaMaskImage(solidStop: solidStop)
        band.lastSolidStop = solidStop
      }
      if needsMaskImage || bandFrame.size != band.lastFrameSize {
        band.maskImageView.frame = CGRect(origin: .zero, size: bandFrame.size)
        band.effectView.mask = band.maskImageView
        band.lastFrameSize = bandFrame.size
      }
    }

    veilLayer.frame = fullRect
    updateVeil()
    updateVisuals(rearm: false)
  }

  private func updateVisuals(rearm: Bool) {
    let reduceTransparency = UIAccessibility.isReduceTransparencyEnabled
    let isDark = appearance != "light"
    let style: UIBlurEffect.Style = isDark
      ? .systemUltraThinMaterialDark
      : .systemUltraThinMaterialLight
    let canAnimate = window != nil && UIApplication.shared.applicationState != .background

    for band in bands {
      band.effectView.isHidden = reduceTransparency
      if reduceTransparency || !canAnimate {
        band.teardown()
      } else {
        if rearm { band.teardown() }
        let intensity = isDark ? band.spec.darkIntensity : band.spec.lightIntensity
        band.armIfNeeded(style: style, intensity: intensity)
      }
    }
    updateVeil()
  }

  private func teardownAnimators() {
    for band in bands {
      band.teardown()
    }
  }

  private func updateVeil() {
    let totalHeight = bounds.height
    guard totalHeight > 0 else { return }

    let ramp = min(totalHeight, Self.maxRampHeight)
    let plateau = max(0, totalHeight - ramp)
    let pFrac = plateau / totalHeight
    let rFrac = ramp / totalHeight

    let reduceTransparency = UIAccessibility.isReduceTransparencyEnabled
    let isDark = appearance != "light"
    var stops: [(CGFloat, CGFloat)] = []
    if reduceTransparency {
      stops.append((0, 0.98))
      if pFrac > 0.001 { stops.append((pFrac, 0.96)) }
      stops.append((pFrac + 0.25 * rFrac, 0.86))
      stops.append((pFrac + 0.50 * rFrac, 0.58))
      stops.append((pFrac + 0.75 * rFrac, 0.22))
      stops.append((1, 0))
    } else {
      // Combined with the three ultra-thin material bands (~38% cumulative tint at y=0),
      // light mode peaks at ~53% total veil (matching Grok Bot's ~47-52%) while dark mode
      // suppresses the dark material's grey lift over pure OLED #000000.
      let peak: CGFloat = isDark ? 0.68 : 0.24
      stops.append((0, peak))
      if pFrac > 0.001 { stops.append((pFrac, 0.96 * peak)) }
      stops.append((pFrac + 0.20 * rFrac, 0.78 * peak))
      stops.append((pFrac + 0.40 * rFrac, 0.52 * peak))
      stops.append((pFrac + 0.60 * rFrac, 0.27 * peak))
      stops.append((pFrac + 0.80 * rFrac, 0.09 * peak))
      stops.append((1, 0))
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    veilLayer.colors = stops.map { groundColor.withAlphaComponent($0.1).cgColor }
    veilLayer.locations = stops.map { NSNumber(value: Double($0.0)) }
  }

  private func observeWindowTraits() {
    guard observedWindow !== window else { return }
    if let observedWindow, let windowTraitRegistration {
      observedWindow.unregisterForTraitChanges(windowTraitRegistration)
    }
    observedWindow = window
    windowTraitRegistration = nil
    #if canImport(UIKit, _version: 9127.0.85)
    if #available(iOS 27.1, *), let window {
      windowTraitRegistration = window.registerForTraitChanges(
        UITraitCollection.systemTraitsAffectingVerticalBarEdge
      ) { [weak self] (_: UIWindow, _: UITraitCollection) in
        self?.setNeedsLayout()
      }
    }
    #endif
  }

  /// Bleed horizontally into the Duo's vertical bar only when flush against its safe area, never
  /// across an adjacent sidebar column.
  private func verticalBarBleed() -> UIEdgeInsets {
    guard let side = verticalBarSide() else { return .zero }
    var ancestor = superview
    while let view = ancestor {
      let inset = side == .left ? view.safeAreaInsets.left : view.safeAreaInsets.right
      if inset > 0 {
        let frame = convert(bounds, to: view)
        let flush = side == .left
          ? abs(frame.minX - (view.bounds.minX + inset)) < 0.5
          : abs(view.bounds.maxX - inset - frame.maxX) < 0.5
        guard flush else { return .zero }
        return side == .left
          ? UIEdgeInsets(top: 0, left: inset, bottom: 0, right: 0)
          : UIEdgeInsets(top: 0, left: 0, bottom: 0, right: inset)
      }
      ancestor = view.superview
    }
    return .zero
  }

  private func verticalBarSide() -> Side? {
    #if canImport(UIKit, _version: 9127.0.85)
    if #available(iOS 27.1, *) {
      let traits = window?.rootViewController?.traitCollection ?? traitCollection
      let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
      switch traits.verticalBarEdge {
      case .leading: return rtl ? .right : .left
      case .trailing: return rtl ? .left : .right
      default: return nil
      }
    }
    #endif
    return nil
  }

  /// Builds a 1x256 vertical alpha mask (solid 1.0 down to `solidStop`, then raised-cosine to 0).
  private static func makeAlphaMaskImage(solidStop: CGFloat) -> UIImage? {
    let height = maskSamples
    var pixels = [UInt8](repeating: 0, count: height * 4)
    let denom = max(0.0001, 1 - solidStop)
    for row in 0..<height {
      let t = CGFloat(row) / CGFloat(height - 1)
      let alpha: CGFloat
      if row == height - 1 {
        alpha = 0
      } else if t <= solidStop {
        alpha = 1
      } else {
        let u = min(max((t - solidStop) / denom, 0), 1)
        alpha = CGFloat(0.5 * (1 + cos(Double.pi * Double(u))))
      }
      let value = UInt8(min(max(Int((alpha * 255).rounded()), 0), 255))
      let offset = row * 4
      pixels[offset] = value
      pixels[offset + 1] = value
      pixels[offset + 2] = value
      pixels[offset + 3] = value
    }

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue
    guard let provider = CGDataProvider(data: Data(pixels) as CFData),
      let cgImage = CGImage(
        width: 1,
        height: height,
        bitsPerComponent: 8,
        bitsPerPixel: 32,
        bytesPerRow: 4,
        space: colorSpace,
        bitmapInfo: CGBitmapInfo(rawValue: bitmapInfo),
        provider: provider,
        decode: nil,
        shouldInterpolate: true,
        intent: .defaultIntent
      )
    else { return nil }
    return UIImage(cgImage: cgImage, scale: 1, orientation: .up)
  }
}
