import UIKit

/// Covers the window while a foldable changes posture (folding, unfolding, turning), so the shell's
/// re-layout under it never shows. It rises in the layout pass that gives the window its new
/// shape, before that frame draws, and the shell lifts it once its new layout has drawn.
final class T3PostureCover {
  static let shared = T3PostureCover()

  /// Only the Matter shell lifts the cover, so only it turns the cover on.
  var enabled = false
  var lightColor = UIColor(red: 244 / 255, green: 244 / 255, blue: 244 / 255, alpha: 1)
  var darkColor = UIColor.black
  /// Bumped by every metrics update, so a lift answers the newest one or none.
  private(set) var metricsGeneration = 0
  private weak var view: UIView?
  private var isSnapshot = false
  private var lifting = false
  private var cap: DispatchWorkItem?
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

  func noteMetrics() -> Int {
    metricsGeneration += 1
    return metricsGeneration
  }

  /// `resized`: the window changed size (a fold to the other display, a turn), so the last frame no
  /// longer fits it and the cover is the page's ground. Otherwise (half-open and back) it is the
  /// last frame itself, also when the cover was already fading out over the new layout.
  func raise(in window: UIWindow, resized: Bool) {
    guard enabled else { return }
    settling = true
    scheduleSettle()
    scheduleCap()
    // The root view turns with the device; UIKit doesn't draw the window's other views as it turns.
    let host = window.rootViewController?.view ?? window
    if let view, view.superview === host, !(resized && isSnapshot), !(lifting && !resized) {
      view.layer.removeAllAnimations()
      view.alpha = 1
      view.isUserInteractionEnabled = true
      lifting = false
      host.bringSubviewToFront(view)
      return
    }
    let snapshot = resized ? nil : host.snapshotView(afterScreenUpdates: false)
    view?.removeFromSuperview()
    let cover = snapshot ?? UIView()
    cover.frame = host.bounds
    cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    let light = lightColor
    let dark = darkColor
    cover.backgroundColor = UIColor { $0.userInterfaceStyle == .dark ? dark : light }
    cover.accessibilityElementsHidden = true
    host.addSubview(cover)
    view = cover
    isSnapshot = snapshot != nil
    lifting = false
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
