import UIKit

/// Covers the window while a foldable changes posture (folding, unfolding, turning), so the shell's
/// re-layout under it never shows. It rises in the layout pass that gives the window its new
/// shape, before that frame draws, and the shell lifts it once its new layout has drawn.
final class T3PostureCover {
  static let shared = T3PostureCover()

  /// Only the Matter shell lifts the cover, so only it turns the cover on.
  var enabled = false {
    didSet { if !enabled { frames = [:] } }
  }
  var lightColor = UIColor(red: 244 / 255, green: 244 / 255, blue: 244 / 255, alpha: 1)
  var darkColor = UIColor.black
  /// Bumped by every metrics update, so a lift answers the newest one or none.
  private(set) var metricsGeneration = 0
  private weak var view: UIView?
  /// The frame the cover holds; without one it shows the page's ground.
  private weak var held: UIView?
  private var lifting = false
  private var cap: DispatchWorkItem?
  /// The last frame each posture drew, taken as the window left it: what the window shows when it
  /// comes back to that posture until the shell has laid it out again. A few at most: each holds
  /// a screenful of pixels.
  private var frames: [String: (view: UIView, style: UIUserInterfaceStyle)] = [:]
  private var recent: [String] = []
  /// The app's root observer, which publishes the settled metrics.
  weak var observer: T3LayoutMetricsView?
  /// Sends metrics to JS as a module event: view events wait for the main run loop to idle, which
  /// on a fold is the better part of a second after UIKit has finished.
  var emit: (([String: Any]) -> Void)?
  /// From a posture change until UIKit's metrics have kept still a moment. The hinge can go on
  /// moving for as long as the hand does; the layout is final once the metrics stop.
  private(set) var settling = false
  private var settle: DispatchWorkItem?

  var isUp: Bool { view?.superview != nil }

  private init() {
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
    ) { [weak self] _ in
      self?.frames = [:]
      self?.recent = []
    }
  }

  func noteMetrics() -> Int {
    metricsGeneration += 1
    return metricsGeneration
  }

  /// The window takes posture `next` (from `last`, `lastSize`). The cover holds `next`'s own last
  /// frame when it has one, else the last frame itself while the window keeps its size (half-open
  /// and back), else a last frame of the new size, else the last frame frosted to fill the window.
  func raise(in window: UIWindow, from last: String, size lastSize: CGSize, to next: String) {
    guard enabled else { return }
    settling = true
    scheduleSettle()
    scheduleCap()
    // The root view turns with the device; UIKit doesn't draw the window's other views as it turns.
    let host = window.rootViewController?.view ?? window
    let resized = lastSize != window.bounds.size
    let style = window.traitCollection.userInterfaceStyle
    // Until a cover rises, the screen still shows the last posture's own frame.
    if view?.superview == nil, let frame = lastFrame(of: host, size: lastSize) {
      frame.frame = CGRect(origin: .zero, size: lastSize)
      remember(frame, style: style, for: last)
    }
    let own = frames[next].flatMap { $0.style == style ? $0.view : nil }
    // UIKit can turn a window through its other side before settling (the bar's edge flips), so a
    // window of another size takes any last frame of its size before a frosted one.
    let size = window.bounds.size
    let sized = recent.reversed().lazy.compactMap { [frames] key in
      frames[key].flatMap { $0.style == style && $0.view.bounds.size == size ? $0.view : nil }
    }.first
    if let cover = view, cover.superview === host, !(lifting && !resized && own == nil) {
      cover.layer.removeAllAnimations()
      cover.alpha = 1
      cover.isUserInteractionEnabled = true
      lifting = false
      if own != nil || resized { hold(own ?? sized ?? frosted(host, from: lastSize), in: cover) }
      host.bringSubviewToFront(cover)
      return
    }
    // A cover fading out over a layout of the same size holds what the screen shows by now.
    let blend = view?.superview === host ? host.snapshotView(afterScreenUpdates: false) : nil
    let content = own ?? blend ?? (resized ? sized ?? frosted(host, from: lastSize) : frames[last]?.view)
    view?.removeFromSuperview()
    let cover = UIView(frame: host.bounds)
    cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    let light = lightColor
    let dark = darkColor
    cover.backgroundColor = UIColor { $0.userInterfaceStyle == .dark ? dark : light }
    cover.accessibilityElementsHidden = true
    host.addSubview(cover)
    view = cover
    lifting = false
    hold(content, in: cover)
  }

  /// What the screen shows, filling a window of another size under a blur, as iPadOS covers an app
  /// it resizes: the page keeps its colours, and no layout shows at the wrong size.
  private func frosted(_ host: UIView, from size: CGSize) -> UIView? {
    guard let frame = lastFrame(of: host, size: size) else { return nil }
    let bounds = host.bounds
    let frost = UIView(frame: bounds)
    frost.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    frost.clipsToBounds = true
    frame.bounds = CGRect(origin: .zero, size: size)
    frame.center = CGPoint(x: bounds.midX, y: bounds.midY)
    let scale = max(bounds.width / size.width, bounds.height / size.height)
    frame.transform = CGAffineTransform(scaleX: scale, y: scale)
    frost.addSubview(frame)
    let blur = UIVisualEffectView(effect: UIBlurEffect(style: .regular))
    blur.frame = frost.bounds
    blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    frost.addSubview(blur)
    return frost
  }

  /// What the screen shows, as the window's last size laid it out. A turn gives the host its new
  /// bounds before the screen shows them, and a plain snapshot crops the last frame to those.
  private func lastFrame(of host: UIView, size: CGSize) -> UIView? {
    host.resizableSnapshotView(
      from: CGRect(origin: .zero, size: size), afterScreenUpdates: false, withCapInsets: .zero)
  }

  private func remember(_ frame: UIView, style: UIUserInterfaceStyle, for posture: String) {
    frames[posture] = (frame, style)
    recent.removeAll { $0 == posture }
    recent.append(posture)
    while recent.count > 3 { frames[recent.removeFirst()] = nil }
  }

  private func hold(_ frame: UIView?, in cover: UIView) {
    if let held, held !== frame, held.superview === cover { held.removeFromSuperview() }
    held = frame
    if let frame { cover.addSubview(frame) }
  }

  /// UIKit is still folding or turning while its metrics move.
  func noteActivity() {
    if settling { scheduleSettle() }
  }

  private func scheduleSettle() {
    settle?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.settling = false
      self.observer?.republish()
    }
    settle = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2, execute: work)
  }

  /// Lifts the cover once the posture has settled, if `generation` is still the newest metrics,
  /// after the frame being committed now has reached the screen.
  func lift(generation: Int) {
    guard generation == metricsGeneration, !settling, let cover = view else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self, generation == self.metricsGeneration, !self.settling, self.view === cover
      else { return }
      self.fade(cover)
    }
  }

  private func fade(_ cover: UIView) {
    cap?.cancel()
    cap = nil
    lifting = true
    cover.isUserInteractionEnabled = false
    UIView.animate(
      withDuration: 0.25, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState],
      animations: { cover.alpha = 0 },
      completion: { [weak self] _ in
        guard cover.alpha == 0 else { return }
        cover.removeFromSuperview()
        if self?.view === cover { self?.view = nil }
      })
  }

  /// A shell that never answers (a crash, a stalled render) still gets its window back.
  private func scheduleCap() {
    cap?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self, let cover = self.view else { return }
      self.fade(cover)
    }
    cap = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: work)
  }
}
