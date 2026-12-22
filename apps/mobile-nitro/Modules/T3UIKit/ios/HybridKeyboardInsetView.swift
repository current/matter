internal import NitroModules
internal import NitroUIRenderer
internal import UIKit
internal import QuartzCore

final class HybridKeyboardInsetView: HybridKeyboardInsetViewSpec {
  typealias AllowedChildrenType = any View

  let view = KeyboardInsetHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  func setChatController(controller: (any Callback<(ChatMetrics), ChatPosition>)?) throws {
    view.controller = controller
  }

  func measureChat(count: Double, user: Double, answer: Double, card: Double, anchor: Double) throws {
    view.rows = (Int(count), Int(user), Int(answer), Int(card), Int(anchor))
    view.setNeedsLayout()
  }

  var contentRise: Double = 0 {
    didSet { view.contentRise = CGFloat(contentRise) }
  }
}

/// Follows `keyboardLayoutGuide` through a hidden tracker view. UIKit lays the tracker out inside the
/// keyboard's own animation block, and frame by frame during interactive dismissal, so whatever
/// `layoutSubviews` changes moves with the keyboard.
final class KeyboardInsetHostView: UIView {
  private let tracker = UIView()
  private var appliedInset: CGFloat = 0
  private var appliedIndicatorInset: CGFloat = 0
  private weak var insetScrollView: UIScrollView?
  private weak var observedComposer: UIView?
  private var composerBoundsObservation: NSKeyValueObservation?
  private var composerPositionObservation: NSKeyValueObservation?
  private let scrollToEnd = KeyboardInsetHostView.makeScrollToEndButton()
  private var offsetObservation: NSKeyValueObservation?
  /// The list painted with an ancestor's color so a theme change can repaint it.
  private weak var edgeFilledScrollView: UIScrollView?

  override var backgroundColor: UIColor? {
    didSet {
      if let scrollView = edgeFilledScrollView, scrollView === insetScrollView {
        updateListBackground(scrollView)
      }
    }
  }

  var controller: (any Callback<(ChatMetrics), ChatPosition>)? {
    didSet { observeList() }
  }
  var rows = (count: 0, user: -1, answer: -1, card: -1, anchor: -1)
  private var sizeObservation: NSKeyValueObservation?
  private var boundsObservation: NSKeyValueObservation?
  private var room: CGFloat = 0
  private var applying = false
  private var reader = false
  private var keyScrolling = false
  private var lastMeasuredOffset: CGFloat = 0
  private weak var lineView: UITextView?
  private var lineCharacter = 0
  private var lineTop: CGFloat = 0
  private var displayLink: CADisplayLink?

  var contentRise: CGFloat = 0 {
    didSet { if contentRise != oldValue { setNeedsLayout() } }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    tracker.isHidden = true
    tracker.isUserInteractionEnabled = false
    tracker.translatesAutoresizingMaskIntoConstraints = false
    addSubview(tracker)
    scrollToEnd.isHidden = true
    scrollToEnd.addAction(
      UIAction { [weak self] _ in self?.measure("latest") }, for: .primaryActionTriggered)
    addSubview(scrollToEnd)
    NotificationCenter.default.addObserver(
      self, selector: #selector(accessibilityScrolled),
      name: UIAccessibility.elementFocusedNotification, object: nil)
    keyboardLayoutGuide.usesBottomSafeArea = false
    NSLayoutConstraint.activate([
      tracker.leadingAnchor.constraint(equalTo: leadingAnchor),
      tracker.widthAnchor.constraint(equalToConstant: 1),
      tracker.topAnchor.constraint(equalTo: keyboardLayoutGuide.topAnchor),
      tracker.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    #if canImport(UIKit, _version: 9127.0.85)
    if #available(iOS 27.1, *) {
      // Folding the Duo moves its rail in or out; the composer follows the new bar line.
      registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge) {
        (view: KeyboardInsetHostView, _: UITraitCollection) in view.setNeedsLayout()
      }
    }
    #endif
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  private var lastSafeAreaLeft: CGFloat = -1
  private var lastSafeAreaRight: CGFloat = -1
  private var lastBottomSafeArea: CGFloat = -1

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    // On iOS 27 (Duo), navigation bar minimization animates top safe area every scroll frame;
    // react only to bottom/left/right changes (composer, sidebar, and Duo rail).
    guard
      safeAreaInsets.bottom != lastBottomSafeArea
        || safeAreaInsets.left != lastSafeAreaLeft
        || safeAreaInsets.right != lastSafeAreaRight
    else { return }
    lastSafeAreaLeft = safeAreaInsets.left
    lastSafeAreaRight = safeAreaInsets.right
    lastBottomSafeArea = safeAreaInsets.bottom
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    lastSafeAreaLeft = safeAreaInsets.left
    lastSafeAreaRight = safeAreaInsets.right
    lastBottomSafeArea = safeAreaInsets.bottom
    // The children already sit above the home indicator, so only the keyboard beyond it counts.
    let overlap = max(0, tracker.frame.height - safeAreaInsets.bottom)
    let children = subviews.filter { $0 !== tracker && $0 !== scrollToEnd }
    let composer = children.last
    let targetTransform = CGAffineTransform(
      translationX: 0, y: railDrop(of: composer, overlap: overlap) - overlap)
    if let composer, composer.transform != targetTransform {
      composer.transform = targetTransform
    }
    // The composer's frame includes its transform, so this follows the keyboard and a growing draft.
    let rise = max(0, bounds.height - (composer?.frame.minY ?? bounds.height)) * contentRise
    let contentTransform = CGAffineTransform(translationX: 0, y: -rise)
    for child in children.dropLast() where child.transform != contentTransform {
      child.transform = contentTransform
    }
    let composerChanged = composer !== observedComposer
    observeComposer(composer)
    if composerChanged {
      disableNestedScrollInsets(in: composer)
    }
    let side = KeyboardInsetHostView.scrollToEndSize
    let composerTop = composer?.frame.minY ?? bounds.maxY - safeAreaInsets.bottom
    let safeLeft = safeAreaInsets.left
    let safeWidth = max(0, bounds.width - safeLeft - safeAreaInsets.right)
    let width = min(safeWidth, max(side, scrollToEnd.intrinsicContentSize.width))
    let scrollToEndFrame = CGRect(
      x: safeLeft + (safeWidth - width) / 2, y: composerTop - side - 10, width: width, height: side)
    if scrollToEnd.frame != scrollToEndFrame {
      scrollToEnd.frame = scrollToEndFrame
    }
    if subviews.last !== scrollToEnd {
      bringSubviewToFront(scrollToEnd)
    }
    // Measure exact coverage from the composer's actual top edge (including its bottom margin,
    // any Duo railDrop, and keyboard overlap) above the scroll view's automatic bottom safe area.
    let totalInset: CGFloat
    if let composer,
      composer.bounds.height > 0,
      composer.bounds.height < bounds.height * 0.9,
      composer.center.y + composer.bounds.height / 2 > bounds.height * 0.5
    {
      totalInset = max(overlap, bounds.height - composer.frame.minY - safeAreaInsets.bottom)
    } else {
      totalInset = overlap
    }
    // The list keeps its newest row above the composer, however tall the draft grows, while its
    // scroll indicator runs down behind the floating composer and only clears the keyboard. The
    // composer's own text view is a scroll view too, so only the other children are searched.
    applyInset(totalInset, indicator: overlap, searching: children.dropLast())
    measure("layout")
  }

  /// How far to lower the composer so it ends level with the iPhone Duo's rail tab platter, where
  /// UIKit floats a bottom bar, like apps/mobile's useDuoBottomBarInset. Zero with the keyboard up
  /// or without the rail.
  private func railDrop(of composer: UIView?, overlap: CGFloat) -> CGFloat {
    guard let composer, overlap == 0, let rail = BottomChrome.railLine(in: self) else { return 0 }
    // The composer's resting gap to the bottom edge, from its untransformed frame.
    let gap = bounds.height - (composer.center.y + composer.bounds.height / 2)
    return max(0, gap - rail)
  }

  /// A growing draft or safe-area change resizes/moves the composer without laying this view out.
  private func observeComposer(_ composer: UIView?) {
    guard composer !== observedComposer else { return }
    observedComposer = composer
    composerBoundsObservation = composer?.layer.observe(\.bounds, options: [.old, .new]) { [weak self] _, change in
      guard change.oldValue?.height != change.newValue?.height else { return }
      self?.setNeedsLayout()
    }
    composerPositionObservation = composer?.layer.observe(\.position, options: [.old, .new]) { [weak self] _, change in
      guard change.oldValue?.y != change.newValue?.y else { return }
      self?.setNeedsLayout()
    }
  }

  /// Floating scroll views inside the composer (attachment strip, command menu, usage limits) must
  /// not pick up screen safe-area insets from UIKit.
  private func disableNestedScrollInsets(in view: UIView?) {
    guard let view else { return }
    for subview in view.subviews {
      if let scrollView = subview as? UIScrollView, !(scrollView is UITextView) {
        if scrollView.contentInsetAdjustmentBehavior != .never {
          scrollView.contentInsetAdjustmentBehavior = .never
        }
      }
      disableNestedScrollInsets(in: subview)
    }
  }

  private func observeList() {
    offsetObservation = nil
    sizeObservation = nil
    boundsObservation = nil
    stopFrames()
    guard controller != nil, let list = insetScrollView else { return }
    updateListBackground(list)
    offsetObservation = list.observe(\.contentOffset) { [weak self] list, _ in
      guard let self, !self.applying else { return }
      if self.keyScrolling || list.isDragging || (self.reader && list.isDecelerating) {
        self.measure("scroll")
      } else {
        self.setNeedsLayout()
      }
    }
    sizeObservation = list.observe(\.contentSize) { [weak self] _, _ in self?.setNeedsLayout() }
    boundsObservation = list.observe(\.bounds, options: [.old, .new]) { [weak self] _, change in
      if change.oldValue?.size != change.newValue?.size { self?.setNeedsLayout() }
    }
  }

  override func accessibilityScroll(_ direction: UIAccessibilityScrollDirection) -> Bool {
    guard controller != nil, let list = insetScrollView, direction == .up || direction == .down
    else { return super.accessibilityScroll(direction) }
    measure("input")
    let handled = list.accessibilityScroll(direction)
    if handled { measure("scroll") }
    return handled
  }

  @objc private func accessibilityScrolled() {
    guard controller != nil, let list = insetScrollView, let focused = UIAccessibility.focusedElement(
      using: nil) as? UIView, focused.isDescendant(of: list) else { return }
    if list.contentOffset.y != lastMeasuredOffset { measure("scroll") }
  }

  override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    super.pressesEnded(presses, with: event)
    keyScrolling = false
  }

  override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    keyScrolling = false
    super.pressesCancelled(presses, with: event)
  }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    if controller != nil, insetScrollView?.isFirstResponder == true {
      for press in presses {
        switch press.key?.keyCode {
        case .keyboardEnd:
          measure("latest")
          return
        case .keyboardHome, .keyboardUpArrow, .keyboardPageUp, .keyboardPageDown, .keyboardDownArrow:
          keyScrolling = true
          reader = true
          measure("input")
        default: break
        }
      }
    }
    super.pressesBegan(presses, with: event)
  }

  private func stopFrames() {
    displayLink?.invalidate()
    displayLink = nil
  }

  @objc private func tick() { measure("layout") }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      stopFrames()
    } else {
      setNeedsLayout()
    }
  }

  private func containsSelection(_ view: UIView) -> Bool {
    if let text = view as? UITextView { return text.selectedRange.length > 0 }
    return view.subviews.contains(where: containsSelection)
  }

  private func lineShift(in cell: UICollectionViewCell?) -> CGFloat {
    guard let cell, let text = lineView, text.isDescendant(of: cell),
      let position = text.position(from: text.beginningOfDocument, offset: lineCharacter)
    else { return 0 }
    return text.convert(text.caretRect(for: position), to: cell).minY - lineTop
  }

  private func rememberLine(in view: UIView, cell: UICollectionViewCell, y: CGFloat) {
    guard lineView == nil, !view.isHidden, view.convert(view.bounds, to: cell).maxY > y else { return }
    if let text = view as? UITextView {
      let point = text.convert(CGPoint(x: 0, y: y), from: cell)
      guard let position = text.closestPosition(to: CGPoint(x: text.bounds.minX, y: max(point.y, 0)))
      else { return }
      lineView = text
      lineCharacter = text.offset(from: text.beginningOfDocument, to: position)
      lineTop = text.convert(text.caretRect(for: position), to: cell).minY
    } else {
      for child in view.subviews where lineView == nil {
        rememberLine(in: child, cell: cell, y: y)
      }
    }
  }

  private func measure(_ event: String) {
    guard !applying, let controller, let list = insetScrollView as? UICollectionView else { return }
    guard rows.count > 0, list.numberOfSections > 0,
      list.numberOfItems(inSection: 0) == rows.count else {
      stopFrames()
      if rows.count == 0 { scrollToEnd.isHidden = true }
      return
    }
    applying = true
    defer { applying = false }
    if event == "layout" { list.layoutIfNeeded() }
    let inset = list.adjustedContentInset
    let viewport = list.bounds.height - inset.top - inset.bottom + room
    guard viewport > 0, list.contentSize.height > 0 else {
      stopFrames()
      return
    }
    func box(_ index: Int) -> CGRect? {
      guard index >= 0, index < rows.count else { return nil }
      return list.layoutAttributesForItem(at: IndexPath(item: index, section: 0))?.frame
    }
    let top = list.contentOffset.y + inset.top
    let user = box(rows.user)
    let card = box(rows.card)
    let visible = list.indexPathsForVisibleItems.filter { (box($0.item)?.maxY ?? 0) > top }
      .map(\.item).min() ?? -1
    let selected = event == "layout" && list.visibleCells.contains(where: containsSelection)
    let anchorCell = rows.anchor >= 0 ? list.cellForItem(at: IndexPath(item: rows.anchor, section: 0)) : nil
    let metrics = ChatMetrics(
      event: event, viewport: viewport, top: max(0, top), end: list.contentSize.height,
      endKnown: true, selected: selected, lineDelta: lineShift(in: anchorCell),
      userTop: user?.minY ?? -1, userHeight: user?.height ?? 0,
      answerTop: box(rows.answer)?.minY ?? -1, cardTop: card?.minY ?? -1,
      cardHeight: card?.height ?? 0, visibleIndex: Double(visible),
      visibleTop: box(visible)?.minY ?? 0, anchorTop: box(rows.anchor)?.minY ?? -1,
      reducedMotion: UIAccessibility.isReduceMotionEnabled)
    guard let result = try? controller.callSync(metrics) else {
      stopFrames()
      return
    }
    if result.seekIndex >= 0 {
      let index = IndexPath(item: Int(result.seekIndex), section: 0)
      list.scrollToItem(at: index, at: .bottom, animated: false)
      setNeedsLayout()
      return
    }
    rows.anchor = visible
    lineView = nil
    if visible >= 0, let cell = list.cellForItem(at: IndexPath(item: visible, section: 0)) {
      rememberLine(in: cell, cell: cell, y: top - cell.frame.minY)
    }
    if result.room != room {
      list.contentInset.bottom += result.room - room
      room = result.room
    }
    if event == "latest" || result.animating { reader = false }
    if !selected || event == "latest", event != "input", event != "scroll", !(reader && (list.isDragging || list.isDecelerating)),
      abs(list.contentOffset.y + inset.top - result.top) > 0.25 {
      list.setContentOffset(CGPoint(x: list.contentOffset.x, y: result.top - inset.top), animated: false)
    }
    lastMeasuredOffset = list.contentOffset.y
    if !result.animating {
      stopFrames()
    } else if displayLink == nil && window != nil {
      let link = CADisplayLink(target: self, selector: #selector(tick))
      displayLink = link
      link.add(to: .main, forMode: .common)
    }
    if (scrollToEnd.configuration?.title ?? "") != result.label {
      scrollToEnd.configuration?.title = result.label
      scrollToEnd.accessibilityLabel = result.label
      setNeedsLayout()
    }
    scrollToEnd.isHidden = result.label.isEmpty
  }

  /// UIKit's scroll-edge material samples the scroll view's own surface; over a clear list it falls
  /// back to a hard band.
  private func updateListBackground(_ scrollView: UIScrollView) {
    if edgeFilledScrollView === scrollView || scrollView.backgroundColor == nil
      || scrollView.backgroundColor == .clear
    {
      var ancestor = scrollView.superview
      while let view = ancestor, view.backgroundColor == nil || view.backgroundColor == .clear {
        ancestor = view.superview
      }
      scrollView.backgroundColor = ancestor?.backgroundColor ?? .systemBackground
      edgeFilledScrollView = scrollView
    }
  }

  private func applyInset(
    _ total: CGFloat, indicator: CGFloat, searching children: ArraySlice<UIView>
  ) {
    if insetScrollView == nil || insetScrollView?.isDescendant(of: self) != true {
      insetScrollView?.panGestureRecognizer.removeTarget(self, action: #selector(listPanned(_:)))
      insetScrollView = nil
      offsetObservation = nil
      if let scrollView = children.lazy.compactMap({ self.firstScrollView(in: $0) }).first {
        insetScrollView = scrollView
        scrollView.keyboardDismissMode = .interactive
        if controller != nil { scrollView.panGestureRecognizer.allowedScrollTypesMask = .all }
        scrollView.panGestureRecognizer.addTarget(self, action: #selector(listPanned(_:)))
        appliedInset = 0
        appliedIndicatorInset = 0
        room = 0
        observeList()
      }
    }
    guard let scrollView = insetScrollView else { return }
    let delta = total - appliedInset
    let indicatorDelta = indicator - appliedIndicatorInset
    guard delta != 0 || indicatorDelta != 0 else { return }
    appliedInset = total
    appliedIndicatorInset = indicator
    scrollView.contentInset.bottom += delta
    scrollView.verticalScrollIndicatorInsets.bottom += indicatorDelta
    if controller != nil { return }
    let minY = -scrollView.adjustedContentInset.top
    let maxY = max(
      minY,
      scrollView.contentSize.height + scrollView.adjustedContentInset.bottom - scrollView.bounds.height)
    if scrollView.contentOffset.y > maxY {
      // Non-chat lists (forms, issue detail) let UIKit scroll focused inputs into view; only clamp
      // if shrinking the inset leaves the offset past the new end.
      scrollView.contentOffset.y = maxY
    }
  }

  // Interactive dismissal starts only once the finger reaches the keyboard, below the floating
  // composer, so a drag toward older messages in a chat dismisses it outright, like apps/mobile.
  private static let keyboardDismissDragDistance: CGFloat = 16
  private var dismissesKeyboardOnDrag = false

  @objc private func listPanned(_ pan: UIPanGestureRecognizer) {
    switch pan.state {
    case .began:
      let velocity = pan.velocity(in: self)
      guard abs(velocity.y) >= abs(velocity.x) else { return }
      reader = true
      measure("input")
      dismissesKeyboardOnDrag =
        controller != nil && tracker.frame.height - safeAreaInsets.bottom > 0
    case .changed:
      guard dismissesKeyboardOnDrag,
        pan.translation(in: self).y > KeyboardInsetHostView.keyboardDismissDragDistance
      else { return }
      dismissesKeyboardOnDrag = false
      window?.endEditing(true)
    default:
      dismissesKeyboardOnDrag = false
    }
  }

  private static let scrollToEndSize: CGFloat = 40
  private static func makeScrollToEndButton() -> UIButton {
    var configuration: UIButton.Configuration
    if #available(iOS 26.0, *) {
      configuration = .glass()
    } else {
      configuration = .filled()
      configuration.baseBackgroundColor = .secondarySystemBackground
    }
    configuration.image = UIImage(
      systemName: "chevron.down",
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold))
    configuration.imagePadding = 6
    configuration.baseForegroundColor = .label
    configuration.cornerStyle = .capsule
    let button = UIButton(configuration: configuration)
    return button
  }

  private func firstScrollView(in view: UIView) -> UIScrollView? {
    if let scrollView = view as? UIScrollView { return scrollView }
    // A nested host (a ScrollPage under a screen's composer) already insets its own list.
    if view is KeyboardInsetHostView { return nil }
    for subview in view.subviews {
      if let found = firstScrollView(in: subview) { return found }
    }
    return nil
  }
}
