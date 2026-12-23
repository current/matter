import UIKit

/// Covers the window while a foldable changes posture (folding, unfolding, turning), so the shell's
/// re-layout under it never shows. It rises in the layout pass that gives the window its new
/// shape, before that frame draws, and the shell lifts it once its new layout has drawn.
final class T3PostureCover {
  static let shared = T3PostureCover()

  /// Only the Matter shell lifts the cover, so only it turns the cover on.
  var enabled = false {
    didSet {
      if !enabled { frames = [:] }
      if enabled && !oldValue { loadKept() }
    }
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
  private var frames: [String: (view: UIView, style: UIUserInterfaceStyle, page: String)] = [:]
  private var recent: [String] = []
  /// What the shell shows (set from JS), so a frame is held only over the page it showed.
  var page = "" {
    didSet { if page != oldValue { scheduleKeep() } }
  }
  /// Whether the shell shows its page as a launch does (the sidebar open, the drawer shut): only
  /// such a frame is kept for the next launch.
  var keepable = true {
    didSet { if keepable != oldValue { scheduleKeep() } }
  }
  /// A page laid out over the keyboard isn't kept either: a launch shows it without one. Its frame
  /// in screen coordinates, null while hidden.
  private var keyboard = CGRect.null {
    didSet { if keyboard != oldValue { scheduleKeep() } }
  }
  /// The posture the window is in.
  var posture: String?
  /// Frames from earlier launches, by posture and page, kept on disk once the window rested there:
  /// a posture's first change after a launch holds one rather than a frosted frame.
  private var kept: [String: Kept] = [:]
  private var keep: DispatchWorkItem?
  /// The main thread's work since `loadSince`, read off its run loop. Display links wake it every
  /// frame even at rest, so how long it slept says nothing; how long it worked does.
  private var loadSince: CFTimeInterval = 0
  private var wokeAt: CFTimeInterval = 0
  private var busy: CFTimeInterval = 0
  private lazy var wakes: CFRunLoopObserver? = {
    let activities: CFRunLoopActivity = [.beforeWaiting, .afterWaiting]
    return CFRunLoopObserverCreateWithHandler(nil, activities.rawValue, true, 0) {
      [weak self] _, activity in
      guard let self else { return }
      let now = CACurrentMediaTime()
      if activity == .afterWaiting {
        self.wokeAt = now
      } else {
        self.busy += now - max(self.wokeAt, self.loadSince)
      }
    }
  }()
  /// The app's root observer, which publishes the settled metrics.
  weak var observer: T3LayoutMetricsView?
  /// Sends metrics to JS as a module event: view events wait for the main run loop to idle, which
  /// on a fold is the better part of a second after UIKit has finished.
  var emit: (([String: Any]) -> Void)?
  /// From a posture change until UIKit's metrics have kept still a moment. The hinge can go on
  /// moving for as long as the hand does; the layout is final once the metrics stop.
  private(set) var settling = false
  private var settle: DispatchWorkItem?
  /// New metrics reported by any layout observer. Each goes to JS as a view event, which Fabric
  /// hands over only once the main run loop idles, so it can land after the shell asked to lift.
  private var layouts = 0
  /// The newest barrier sent to JS behind those view events, and the layouts reported before it.
  private var barrier = 0
  private var barrierLayouts = -1

  var isUp: Bool { view?.superview != nil }

  /// UIKit's own snapshot, read as the app starts, before the Markdown views replace it with one
  /// that flushes Core Animation first. A cover rises inside a layout pass, and a commit there frees
  /// layers the pass still holds.
  private static let snapshot = #selector(
    UIView.resizableSnapshotView(from:afterScreenUpdates:withCapInsets:))
  private let takeSnapshot = unsafeBitCast(
    class_getMethodImplementation(UIView.self, snapshot),
    to: (@convention(c) (UIView, Selector, CGRect, Bool, UIEdgeInsets) -> UIView?).self)

  private init() {
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
    ) { [weak self] _ in
      self?.frames = [:]
      self?.recent = []
    }
    // The page as the app was last used, not only as it first drew.
    NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in self?.keepFrame() }
    // UIKit can announce a keyboard it never shows (a fold sends one), so its frame decides.
    for name in [
      UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidHideNotification,
    ] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) {
        [weak self] note in
        let frame = name == UIResponder.keyboardDidHideNotification
          ? CGRect.null
          : (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
        self?.keyboard = frame ?? .null
      }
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
    barrierLayouts = -1
    scheduleSettle()
    scheduleCap()
    // The root view turns with the device; UIKit doesn't draw the window's other views as it turns.
    let host = window.rootViewController?.view ?? window
    let resized = lastSize != window.bounds.size
    // Half-open and back changes only the crease, and fades between frames. A turn that keeps the
    // window's size (the bar's edge flips) cuts: UIKit turns the window over the new frame.
    let crease = Self.withoutCrease(last) == Self.withoutCrease(next)
    let style = window.traitCollection.userInterfaceStyle
    // Until a cover rises, the screen still shows the last posture's own frame.
    keep?.cancel()
    measure(false)
    posture = next
    if view?.superview == nil, let frame = lastFrame(of: host, size: lastSize) {
      frame.frame = CGRect(origin: .zero, size: lastSize)
      remember(frame, style: style, for: last)
    }
    let size = window.bounds.size
    let drawn = recent.reversed().filter { [frames, page] key in
      frames[key].map { $0.style == style && $0.page == page && $0.view.bounds.size == size } == true
    }
    // UIKit can show a window of another size with its bar on the other edge, then turn it through
    // that side (folding closed while held sideways): a frame this launch drew at that size and
    // crease comes before one kept for the edge UIKit reports first.
    let creased = next.hasSuffix(" division")
    let turning = resized ? drawn.first(where: { $0.hasSuffix(" division") == creased }) : nil
    let own =
      frames[next].flatMap { $0.style == style && $0.page == page ? $0.view : nil }
      ?? turning.flatMap { frames[$0]?.view }
      ?? keptFrame(next, in: window)
    // Any last frame of its size comes before a frosted one.
    let sized = drawn.first.flatMap { frames[$0]?.view }
    if let cover = view, cover.superview === host, !(lifting && !resized && own == nil) {
      cover.layer.removeAllAnimations()
      cover.alpha = 1
      cover.isUserInteractionEnabled = true
      lifting = false
      if own != nil || resized {
        hold(own ?? sized ?? frosted(host, from: lastSize), in: cover, fading: crease)
      }
      host.bringSubviewToFront(cover)
      return
    }
    // A cover fading out over a layout of the same size holds what the screen shows by now.
    let blend = view?.superview === host ? lastFrame(of: host, size: host.bounds.size) : nil
    // Half-open and back fades from what the screen shows to the new posture's own frame, as the
    // cover fades in the new layout on the way in.
    let fades = own != nil && crease
    let content =
      fades
      ? blend ?? frames[last]?.view
      : own ?? blend ?? (resized ? sized ?? frosted(host, from: lastSize) : frames[last]?.view)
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
    if fades { hold(own, in: cover, fading: true) }
  }

  private static func withoutCrease(_ posture: String) -> String {
    posture.replacingOccurrences(of: " division", with: "")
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
    let overlay: UIView
    if UIAccessibility.isReduceTransparencyEnabled {
      let light = lightColor
      let dark = darkColor
      let tint = UIView(frame: frost.bounds)
      tint.backgroundColor = UIColor { $0.userInterfaceStyle == .dark ? dark : light }
      overlay = tint
    } else {
      let blur = UIVisualEffectView(effect: UIBlurEffect(style: .regular))
      blur.frame = frost.bounds
      overlay = blur
    }
    overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    frost.addSubview(overlay)
    return frost
  }

  /// What the screen shows, as the window's last size laid it out. A turn gives the host its new
  /// bounds before the screen shows them, and a plain snapshot crops the last frame to those.
  private func lastFrame(of host: UIView, size: CGSize) -> UIView? {
    takeSnapshot(host, Self.snapshot, CGRect(origin: .zero, size: size), false, .zero)
  }

  private func remember(_ frame: UIView, style: UIUserInterfaceStyle, for posture: String) {
    frames[posture] = (frame, style, page)
    recent.removeAll { $0 == posture }
    recent.append(posture)
    while recent.count > 3 { frames[recent.removeFirst()] = nil }
  }

  private func hold(_ frame: UIView?, in cover: UIView, fading: Bool = false) {
    let under = held
    held = frame
    guard let frame else {
      if let under, under.superview === cover { under.removeFromSuperview() }
      return
    }
    guard fading, let under, under !== frame, under.superview === cover else {
      if let under, under !== frame, under.superview === cover { under.removeFromSuperview() }
      cover.addSubview(frame)
      return
    }
    frame.alpha = 0
    cover.addSubview(frame)
    UIView.animate(
      withDuration: 0.25, delay: 0, options: [.curveEaseInOut],
      animations: { frame.alpha = 1 },
      completion: { [weak self] _ in
        if under.superview === cover, self?.held !== under { under.removeFromSuperview() }
      })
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

  func noteLayout() {
    layouts += 1
  }

  /// Lifts the cover once the posture has settled, if `generation` is still the newest metrics,
  /// after the frame being committed now has reached the screen, and only once JS has rendered
  /// every view event sent before it asked: answering `barrier` with nothing laid out anew since.
  /// Otherwise it sends a barrier behind those events, and JS asks again once it has rendered them.
  func lift(generation: Int, barrier token: Int) {
    guard generation == metricsGeneration, !settling, let cover = view else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self, generation == self.metricsGeneration, !self.settling, self.view === cover
      else { return }
      // The commits JS made before asking are mounted; their layout reports now, ahead of a barrier.
      cover.window?.layoutIfNeeded()
      guard generation == self.metricsGeneration else { return }
      if token == self.barrier, self.layouts == self.barrierLayouts {
        self.fade(cover)
        return
      }
      self.barrier += 1
      self.barrierLayouts = self.layouts
      self.observer?.sendBarrier(self.barrier, generation: generation)
    }
  }

  private func fade(_ cover: UIView) {
    cap?.cancel()
    cap = nil
    lifting = true
    cover.isUserInteractionEnabled = false
    UIView.animate(
      withDuration: 0.25, delay: 0, options: [.curveEaseOut, .beginFromCurrentState],
      animations: { cover.alpha = 0 },
      completion: { [weak self] _ in
        guard cover.alpha == 0 else { return }
        cover.removeFromSuperview()
        guard let self, self.view === cover else { return }
        self.view = nil
        self.observer?.republish()
        self.scheduleKeep()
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

  // MARK: Frames kept across launches

  private struct Kept: Codable {
    let file: String
    let dark: Bool
    let category: String
    let width: Double
    let height: Double
    let build: String
    let at: Double

    func fits(_ window: UIWindow, _ size: CGSize) -> Bool {
      let traits = window.traitCollection
      return dark == (traits.userInterfaceStyle == .dark)
        && category == traits.preferredContentSizeCategory.rawValue
        && width == Double(size.width) && height == Double(size.height)
    }

    /// Kept lately as the window shows it: a page that changed since holds well enough as it was.
    func fresh(_ window: UIWindow) -> Bool {
      fits(window, window.bounds.size) && Date().timeIntervalSince1970 - at < 600
    }
  }

  private static let directory = FileManager.default.urls(
    for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("T3PostureCover")
  private static let index = directory.appendingPathComponent("index.json")
  /// A frame is kept only for the build that drew it: build numbers can repeat, the binary's date can't.
  private static let build: String = {
    let info = Bundle.main.infoDictionary
    let built = Bundle.main.executableURL.flatMap {
      try? FileManager.default.attributesOfItem(atPath: $0.path)[.modificationDate] as? Date
    }
    return [
      info?["CFBundleShortVersionString"] as? String ?? "",
      info?["CFBundleVersion"] as? String ?? "",
      built.map { String($0.timeIntervalSince1970) } ?? "",
    ].joined(separator: " ")
  }()
  private static let disk = DispatchQueue(label: "T3PostureCover.disk", qos: .utility)

  private func loadKept() {
    guard let data = try? Data(contentsOf: Self.index),
      let index = try? JSONDecoder().decode([String: Kept].self, from: data)
    else { return }
    kept = index.filter { $0.value.build == Self.build }
  }

  private static func key(_ posture: String, _ page: String) -> String { "\(posture)|\(page)" }

  /// The frame an earlier launch kept for `posture` and this page, if it showed it as the window does.
  private func keptFrame(_ posture: String, in window: UIWindow) -> UIView? {
    let size = window.bounds.size
    guard let entry = kept[Self.key(posture, page)], entry.fits(window, size),
      let image = UIImage(contentsOfFile: Self.directory.appendingPathComponent(entry.file).path)
    else { return nil }
    let frame = UIImageView(image: image.preparingForDisplay() ?? image)
    frame.frame = CGRect(origin: .zero, size: size)
    return frame
  }

  /// Keeps the window's frame once it has rested a while in a posture or on a page.
  private func scheduleKeep() {
    keep?.cancel()
    measure(false)
    guard enabled else { return }
    after(4) { [weak self] in self?.probe(tries: 10) }
  }

  /// Taking the frame costs the main thread a few frames' time, so it waits for a moment the main
  /// thread has been all but idle: nothing moves then (a slide, a scroll, a streamed reply).
  private func probe(tries: Int) {
    guard tries > 0, let (window, key) = keepTarget(), kept[key]?.fresh(window) != true else {
      return measure(false)
    }
    measure(true)
    after(0.4) { [weak self] in
      guard let self else { return }
      let now = CACurrentMediaTime()
      let load = (self.busy + now - max(self.wokeAt, self.loadSince)) / max(now - self.loadSince, 0.001)
      guard load < 0.025 else { return self.probe(tries: tries - 1) }
      self.measure(false)
      self.keepFrame()
    }
  }

  private func after(_ delay: TimeInterval, _ body: @escaping () -> Void) {
    let work = DispatchWorkItem(block: body)
    keep = work
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
  }

  private func measure(_ on: Bool) {
    guard let wakes else { return }
    let loop = CFRunLoopGetMain()
    if !on {
      CFRunLoopRemoveObserver(loop, wakes, .commonModes)
      return
    }
    loadSince = CACurrentMediaTime()
    wokeAt = loadSince
    busy = 0
    if !CFRunLoopContainsObserver(loop, wakes, .commonModes) {
      CFRunLoopAddObserver(loop, wakes, .commonModes)
    }
  }

  /// The window and its key, while what it shows can be kept.
  private func keepTarget() -> (UIWindow, String)? {
    guard enabled, keepable, view == nil, !settling, let posture,
      let window = observer?.window,
      UIApplication.shared.applicationState != .background, !keyboardShows(in: window)
    else { return nil }
    return (window, Self.key(posture, page))
  }

  private func keyboardShows(in window: UIWindow) -> Bool {
    !keyboard.isNull
      && !window.convert(keyboard, from: window.screen.coordinateSpace).intersection(window.bounds)
        .isEmpty
  }

  private func keepFrame() {
    guard let (window, key) = keepTarget() else { return }
    let host = window.rootViewController?.view ?? window
    let bounds = host.bounds
    guard bounds.size == window.bounds.size else { return }
    // Held under the cover for a moment, a frame at 2x reads as sharp, with under half the pixels
    // to store and to decode when a fold holds it.
    let format = UIGraphicsImageRendererFormat.preferred()
    format.scale = min(window.screen.scale, 2)
    format.opaque = true
    format.preferredRange = .standard
    let image = UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
      _ = host.drawHierarchy(in: bounds, afterScreenUpdates: false)
    }
    let traits = window.traitCollection
    kept[key] = Kept(
      file: "\(UUID().uuidString).jpg", dark: traits.userInterfaceStyle == .dark,
      category: traits.preferredContentSizeCategory.rawValue, width: Double(bounds.width),
      height: Double(bounds.height), build: Self.build, at: Date().timeIntervalSince1970)
    // Room for the page a launch shows in each of the Duo's eight or so postures, and a few more.
    while kept.count > 12, let oldest = kept.min(by: { $0.value.at < $1.value.at })?.key {
      kept[oldest] = nil
    }
    let index = kept
    let file = kept[key]?.file ?? ""
    Self.disk.async {
      let files = FileManager.default
      try? files.createDirectory(at: Self.directory, withIntermediateDirectories: true)
      guard let data = image.jpegData(compressionQuality: 0.85),
        (try? data.write(to: Self.directory.appendingPathComponent(file))) != nil,
        let json = try? JSONEncoder().encode(index),
        (try? json.write(to: Self.index, options: .atomic)) != nil
      else { return }
      // The index names every file still in use.
      let used = Set(index.values.map(\.file)).union(["index.json"])
      for name in (try? files.contentsOfDirectory(atPath: Self.directory.path)) ?? []
      where !used.contains(name) {
        try? files.removeItem(at: Self.directory.appendingPathComponent(name))
      }
    }
  }
}
