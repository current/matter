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

  private static let bandSpecs: [BandSpec] = [
    BandSpec(rampReach: 1.00, lightIntensity: 0.14, darkIntensity: 0.12),
    BandSpec(rampReach: 0.80, lightIntensity: 0.30, darkIntensity: 0.26),
    BandSpec(rampReach: 0.60, lightIntensity: 0.56, darkIntensity: 0.48),
  ]

  /// Light blurs that each cover their words whole and stop short, so no sharp copy shows through
  /// and the radius steps up toward the top. Values fitted to the reference recording's stills.
  private static let deepBandSpecs: [BandSpec] = [
    BandSpec(rampReach: 0.92, lightIntensity: 0.013, darkIntensity: 0.013),
    BandSpec(rampReach: 0.74, lightIntensity: 0.022, darkIntensity: 0.022),
    BandSpec(rampReach: 0.62, lightIntensity: 0.035, darkIntensity: 0.035),
    BandSpec(rampReach: 0.48, lightIntensity: 0.050, darkIntensity: 0.050),
    BandSpec(rampReach: 0.32, lightIntensity: 0.060, darkIntensity: 0.060),
  ]
  /// Each deep band's soft foot, as a share of the whole edge.
  private static let deepRamp: CGFloat = 0.12
  /// Between the page and a reply's fill, so the veil greys the words and leaves both grounds.
  private static let deepLightVeil = UIColor(white: 0.957, alpha: 1)

  var appearance: String = "dark" {
    didSet {
      guard appearance != oldValue else { return }
      updateVisuals(rearm: true)
    }
  }

  /// Blurs the words without a sharp copy under them and leaves the ground its colour: the flat
  /// Duo's bot chat.
  var deep: Bool = false {
    didSet {
      guard deep != oldValue else { return }
      makeBands()
    }
  }

  var groundColor: UIColor = .black {
    didSet {
      updateVeil()
    }
  }

  private var bands: [BlurBand] = []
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

    makeBands()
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

  private func makeBands() {
    for band in bands {
      band.teardown()
      band.effectView.removeFromSuperview()
    }
    bands = (deep ? Self.deepBandSpecs : Self.bandSpecs).map { BlurBand(spec: $0) }
    for (index, band) in bands.enumerated() {
      band.maskImageView.image = deep
        ? Self.stepMask(ramp: Self.deepRamp / band.spec.rampReach)
        : Self.alphaMask
      insertSubview(band.effectView, at: index)
    }
    setNeedsLayout()
    updateVisuals(rearm: true)
  }

  private static func stepMask(ramp: CGFloat) -> UIImage {
    let size = CGSize(width: 1, height: 256)
    return UIGraphicsImageRenderer(size: size).image { context in
      for row in 0..<256 {
        let t = min(max((1 - CGFloat(row) / 255) / ramp, 0), 1)
        UIColor.black.withAlphaComponent(t * t * (3 - 2 * t)).setFill()
        context.fill(CGRect(x: 0, y: row, width: 1, height: 1))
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

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }

    for band in bands {
      let bandFrame = CGRect(
        x: fullRect.minX,
        y: 0,
        width: fullRect.width,
        height: totalHeight * band.spec.rampReach
      )
      band.effectView.frame = bandFrame

      if bandFrame.size != band.lastFrameSize {
        band.maskImageView.frame = CGRect(origin: .zero, size: bandFrame.size)
        band.effectView.mask = band.maskImageView
        band.lastFrameSize = bandFrame.size
      }
    }

    veilLayer.frame = fullRect
    updateVisuals(rearm: false)
  }

  private func updateVisuals(rearm: Bool) {
    let reduceTransparency = UIAccessibility.isReduceTransparencyEnabled
    let isDark = appearance != "light"
    // The plain styles tint far less than the materials for the same blur.
    let style: UIBlurEffect.Style = deep
      ? (isDark ? .dark : .light)
      : (isDark ? .systemUltraThinMaterialDark : .systemUltraThinMaterialLight)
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
    let alphas: [CGFloat]
    let isLight = appearance == "light"
    let reduceTransparency = UIAccessibility.isReduceTransparencyEnabled
    if reduceTransparency {
      alphas = [0.98, 0.78, 0.40, 0.12, 0]
    } else if deep {
      alphas = [0.72, 0.66, 0.50, 0.08, 0]
    } else {
      // Dark material lifts OLED black, so it needs a stronger ground tint.
      let peak: CGFloat = isLight ? 0.18 : 0.68
      alphas = [peak, 0.74 * peak, 0.37 * peak, 0.11 * peak, 0]
    }
    let color = deep && isLight && !reduceTransparency ? Self.deepLightVeil : groundColor

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    veilLayer.colors = alphas.map { color.withAlphaComponent($0).cgColor }
    veilLayer.locations = [0, 0.25, 0.52, 0.78, 1]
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

  // Each band starts feathering at the top and stretches the same cosine mask to its own reach.
  private static let alphaMask: UIImage? = {
    let height = 256
    var pixels = [UInt8](repeating: 0, count: height * 4)
    for row in 0..<height {
      let t = Double(row) / Double(height - 1)
      let alpha = 0.5 * (1 + cos(.pi * t))
      let value = UInt8((alpha * 255).rounded())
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
  }()
}
