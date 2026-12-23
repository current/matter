import ExpoModulesCore
import SwiftUI
import UIKit

// Bot Mode's floating bar and the menu it opens into. One SwiftUI tree, because the reference's
// motion is one piece of glass changing shape: the capsule grows into the menu's panel, the search
// disc stretches into the field, and Liquid Glass answers the touch itself. JS sends data in and
// gets events back.

// MARK: - Data

struct BotBarFace: Equatable {
  let path: Path
  let color: Color
  let eyes: Color

  init?(_ raw: Any?) {
    guard let raw = raw as? [String: Any],
      let d = raw["path"] as? String,
      let color = raw["color"] as? String,
      let eyes = raw["eyes"] as? String
    else { return nil }
    path = BotBarSVG.path(d)
    self.color = Color(BotBarSVG.color(color))
    self.eyes = Color(BotBarSVG.color(eyes))
  }
}

struct BotBarRow: Identifiable, Equatable {
  let id: String
  let title: String
  let subtitle: String?
  let symbol: String
  let count: String?
  let selected: Bool
  let emphasized: Bool
  let face: BotBarFace?
  /// A project's tile colour (a UIKit system colour name or hex): the symbol is drawn white on it.
  let tint: Color?

  init?(_ raw: [String: Any]) {
    guard let id = raw["id"] as? String, let title = raw["title"] as? String else { return nil }
    self.id = id
    self.title = title
    subtitle = raw["subtitle"] as? String
    symbol = raw["symbol"] as? String ?? ""
    count = raw["count"] as? String
    selected = raw["selected"] as? Bool ?? false
    emphasized = raw["emphasized"] as? Bool ?? false
    face = BotBarFace(raw["face"])
    tint = (raw["tint"] as? String).map { Color(BotBarSVG.color($0)) }
  }

  static func list(_ raw: [[String: Any]]) -> [BotBarRow] { raw.compactMap(BotBarRow.init) }
}

enum BotBarSVG {
  /// The project tiles' colours, by the UIKit names JS shares with the rest of the app.
  static let systemColors: [String: UIColor] = [
    "systemRed": .systemRed, "systemOrange": .systemOrange, "systemYellow": .systemYellow,
    "systemGreen": .systemGreen, "systemMint": .systemMint, "systemTeal": .systemTeal,
    "systemCyan": .systemCyan, "systemBlue": .systemBlue, "systemIndigo": .systemIndigo,
    "systemPurple": .systemPurple, "systemPink": .systemPink, "systemBrown": .systemBrown,
    "systemGray": .systemGray,
  ]

  /// The mascots' bodies and the Matter mark use absolute M, L, H, V, C, S, Q and Z only.
  static func path(_ d: String) -> Path {
    var path = Path()
    let scanner = Scanner(string: d)
    scanner.charactersToBeSkipped = CharacterSet(charactersIn: " ,\n\t")
    let commands = CharacterSet(charactersIn: "MLHVCSQZ")
    var command: Character = "M"
    var lastControl: CGPoint?
    func number() -> CGFloat? { scanner.scanDouble().map { CGFloat($0) } }
    func point() -> CGPoint? {
      guard let x = number(), let y = number() else { return nil }
      return CGPoint(x: x, y: y)
    }
    while !scanner.isAtEnd {
      let start = scanner.currentIndex
      defer { if scanner.currentIndex == start { scanner.currentIndex = d.endIndex } }
      if let next = scanner.scanCharacters(from: commands)?.last { command = next }
      switch command {
      case "M":
        lastControl = nil
        guard let to = point() else { return path }
        path.move(to: to)
        command = "L"
      case "L":
        lastControl = nil
        guard let to = point() else { return path }
        path.addLine(to: to)
      case "H":
        lastControl = nil
        guard let x = number() else { return path }
        path.addLine(to: CGPoint(x: x, y: path.currentPoint?.y ?? 0))
      case "V":
        lastControl = nil
        guard let y = number() else { return path }
        path.addLine(to: CGPoint(x: path.currentPoint?.x ?? 0, y: y))
      case "C":
        guard let c1 = point(), let c2 = point(), let to = point() else { return path }
        path.addCurve(to: to, control1: c1, control2: c2)
        lastControl = c2
      case "S":
        guard let c2 = point(), let to = point() else { return path }
        let current = path.currentPoint ?? to
        let c1 = lastControl.map { CGPoint(x: 2 * current.x - $0.x, y: 2 * current.y - $0.y) } ?? current
        path.addCurve(to: to, control1: c1, control2: c2)
        lastControl = c2
      case "Q":
        lastControl = nil
        guard let c = point(), let to = point() else { return path }
        path.addQuadCurve(to: to, control: c)
      default:
        path.closeSubpath()
      }
    }
    return path
  }

  static func color(_ hex: String) -> UIColor {
    if let system = systemColors[hex] { return system }
    var text = hex.trimmingCharacters(in: .whitespaces)
    if text.hasPrefix("#") { text.removeFirst() }
    guard text.count == 6, let value = UInt32(text, radix: 16) else { return .gray }
    return UIColor(
      red: CGFloat((value >> 16) & 0xFF) / 255,
      green: CGFloat((value >> 8) & 0xFF) / 255,
      blue: CGFloat(value & 0xFF) / 255,
      alpha: 1)
  }
}

// MARK: - Motion

/// Fitted to the reference at 60 fps: the open covers most of its distance in 200 ms and settles
/// by about 630 ms; the close plays the morph back in about 400 ms with no overshoot.
enum BotBarMotion {
  static let open = Animation.spring(duration: 0.6, bounce: 0.1)
  static let close = Animation.spring(duration: 0.4, bounce: 0)
  /// Rows land with the panel's shape, top to bottom, so it never shows empty.
  static let rowsStagger = 0.01
  static let rowIn = Animation.easeOut(duration: 0.16)
  static let rowOut = Animation.easeOut(duration: 0.1)
  static let blurIn = 0.5
  static let blurOut = 0.4
  /// When each spring has all but settled: glass only changes how it answers touch at rest.
  static let openSettles = 0.65
  static let closeSettles = 0.45
}

// MARK: - Model

@MainActor
final class BotBarModel: ObservableObject {
  @Published var open = false
  /// Whether the glass answers touch. Liquid Glass whose configuration changes mid-morph is
  /// rebuilt at its final shape, which held the panel and then cut it, so this changes at rest.
  @Published var glassLive = true
  private var settle: DispatchWorkItem?
  /// The rows follow the panel: in after it arrives, out before it leaves.
  @Published var rowsShown = false
  /// Reduce Motion: the bar dips out, changes shape unseen, and comes back.
  @Published var dip = 1.0
  @Published var focusSearch = false
  /// The panel's rows and field exist only while the menu is open, so a field it closed on never
  /// takes the keyboard back and VoiceOver never finds them behind the shut bar.
  @Published var panelLive = false
  @Published var query = ""
  @Published var rows: [BotBarRow] = []
  @Published var recents: [BotBarRow] = []
  @Published var results: [BotBarRow] = []
  @Published var bots: [BotBarRow] = []
  @Published var actions: [BotBarRow] = []
  @Published var selectedBot = ""
  @Published var avatar: BotBarFace?
  @Published var sectionSymbol = "crew"
  /// The capsule's middle button: Ask a bot (its glyph) or New Chat with the Agent (a pencil).
  @Published var primarySymbol = "bot"
  @Published var labels: [String: String] = [:]
  @Published var keyboard: CGFloat = 0
  @Published var topInset: CGFloat = 0
  @Published var bottomInset: CGFloat = 0
  /// Wide postures (the Duo as a book, an iPad): the menu stays open as the sidebar, the bar docked
  /// at its foot.
  @Published var pinned = false {
    didSet {
      guard pinned != oldValue else { return }
      if pinned {
        open = false
        rowsShown = true
      } else {
        rowsShown = open
        query = ""
      }
    }
  }
  @Published var column: CGFloat = 440
  /// The column's centre, when it isn't the view's (the Duo's left page as a book); 0 centres it.
  @Published var columnCenter: CGFloat = 0
  /// Whether to draw Matter's custom Sleeve rim over iOS 26 Liquid Glass.
  @Published var customGlassRim = true
  /// The Agent's mark, drawn on the avatar disc when no bot is chosen (SVG path, even-odd).
  @Published var mark: Path?
  var emit: (_ type: String, _ id: String) -> Void = { _, _ in }

  func label(_ key: String) -> String { labels[key] ?? "" }

  var searching: Bool { !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  func setOpen(_ next: Bool, search: Bool = false, notify: Bool = true, haptic: Bool = true) {
    guard next != open else {
      if next && search { focusSearch = true }
      return
    }
    if notify && haptic {
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }
    let reduced = UIAccessibility.isReduceMotionEnabled
    if next {
      settle?.cancel()
      panelLive = true
      if reduced {
        dipThrough { self.open = true; self.rowsShown = true; self.glassLive = false }
      } else {
        withAnimation(BotBarMotion.open) { open = true }
        // A frame after the rows mount, so they fade in with the morph rather than appear whole.
        DispatchQueue.main.async { [weak self] in
          guard let self, self.open else { return }
          self.rowsShown = true
        }
        settleGlass(after: BotBarMotion.openSettles)
      }
      // Once the field is in the hierarchy.
      if search { DispatchQueue.main.async { [weak self] in self?.focusSearch = true } }
    } else {
      // Through UIKit, so the keyboard slides away with the morph: SwiftUI's own focus change
      // dismissed it in one frame and held the panel while it did.
      if focusSearch {
        UIApplication.shared.sendAction(
          #selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
      }
      if reduced {
        dipThrough {
          self.open = false
          self.rowsShown = false
          self.query = ""
          self.glassLive = true
          self.panelLive = false
        }
      } else {
        rowsShown = false
        withAnimation(BotBarMotion.close) { open = false }
        settleGlass(after: BotBarMotion.closeSettles)
      }
    }
    if notify { emit("open", next ? "1" : "0") }
  }

  private func settleGlass(after delay: Double) {
    settle?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.glassLive = !self.open
      if !self.open {
        self.query = ""
        self.focusSearch = false
        self.panelLive = false
      }
    }
    settle = work
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
  }

  private func dipThrough(_ change: @escaping () -> Void) {
    withAnimation(.easeOut(duration: 0.12)) { dip = 0 }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in
      var still = Transaction()
      still.disablesAnimations = true
      withTransaction(still, change)
      withAnimation(.easeOut(duration: 0.16)) { self?.dip = 1 }
    }
  }
}

// MARK: - Geometry

/// Measured on the reference at 2.09 px/pt.
struct BotBarMetrics {
  static let height: CGFloat = 60
  static let side: CGFloat = 21
  static let bottom: CGFloat = 21
  static let gap: CGFloat = 6
  static let panelSide: CGFloat = 21
  static let panelMax: CGFloat = 640
  static let radius: CGFloat = 30

  let size: CGSize
  let column: CGFloat
  let keyboard: CGFloat
  let topInset: CGFloat
  let natural: CGFloat
  let open: Bool
  var center: CGFloat = 0

  private var x0: CGFloat {
    let mid = center > 0 ? center : size.width / 2
    return min(max(0, mid - column / 2), max(0, size.width - column))
  }
  private var barTop: CGFloat { size.height - Self.bottom - Self.height }
  /// The field rides the keyboard once it is up.
  private var fieldTop: CGFloat {
    size.height - max(Self.bottom, keyboard + Self.gap) - Self.height
  }
  var panelWidth: CGFloat { column - 2 * Self.panelSide }
  var panelHeight: CGFloat {
    max(Self.height, min(natural, Self.panelMax, fieldTop - Self.gap - topInset - 12))
  }

  var avatar: CGRect {
    CGRect(x: x0 + Self.side, y: barTop, width: Self.height, height: Self.height)
  }
  var capsule: CGRect {
    if open {
      return CGRect(
        x: x0 + Self.panelSide, y: fieldTop - Self.gap - panelHeight, width: panelWidth,
        height: panelHeight)
    }
    let left = x0 + Self.side + Self.height + Self.gap
    return CGRect(
      x: left, y: barTop, width: x0 + column - Self.side - Self.height - Self.gap - left,
      height: Self.height)
  }
  var search: CGRect {
    if open {
      return CGRect(x: x0 + Self.panelSide, y: fieldTop, width: panelWidth, height: Self.height)
    }
    return CGRect(
      x: x0 + column - Self.side - Self.height, y: barTop, width: Self.height, height: Self.height)
  }
  /// The strip that takes touches while the menu is shut.
  var bar: CGRect {
    CGRect(x: x0 + Self.side, y: barTop, width: column - 2 * Self.side, height: Self.height)
  }
}

private extension View {
  func placed(_ rect: CGRect) -> some View {
    frame(width: rect.width, height: rect.height).position(x: rect.midX, y: rect.midY)
  }

  /// The composer card's material (`GlassMaterial.tsx`): regular Liquid Glass, or the chrome
  /// material before iOS 26, optionally lit by Matter's Sleeve rim along its top and foot.
  @ViewBuilder
  func botBarGlass(interactive: Bool, radius: CGFloat, customRim: Bool) -> some View {
    let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
    if #available(iOS 26.0, *) {
      if customRim {
        overlay(BotBarRim(radius: radius))
          .glassEffect(Glass.regular.interactive(interactive), in: shape)
      } else {
        glassEffect(Glass.regular.interactive(interactive), in: shape)
      }
    } else {
      overlay(BotBarRim(radius: radius)).background(.ultraThinMaterial, in: shape)
    }
  }
}

/// `GlassMaterial`'s edge: in light a white band ~3.5pt deep along the top and ~4.5pt along the
/// foot over a 0.5pt rim; in dark a faint lit rim.
struct BotBarRim: View {
  let radius: CGFloat
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
    let dark = scheme == .dark
    ZStack {
      VStack(spacing: 0) {
        LinearGradient(
          colors: [.white.opacity(dark ? 0.1 : 1), .white.opacity(0)], startPoint: .top,
          endPoint: .bottom
        )
        .frame(height: dark ? 2.5 : 6.5)
        Spacer(minLength: 0)
        LinearGradient(
          colors: [.white.opacity(0), .white.opacity(dark ? 0.04 : 1)], startPoint: .top,
          endPoint: .bottom
        )
        .frame(height: dark ? 3 : 7.5)
      }
      .clipShape(shape)
      shape.strokeBorder(dark ? Color.white.opacity(0.12) : Color.black.opacity(0.2), lineWidth: 0.5)
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

// MARK: - Glyphs

/// The reference's board glyph: one rounded square cut into four uneven tiles.
struct BotBarGridGlyph: View {
  var body: some View {
    Canvas { context, size in
      let side = min(size.width, size.height)
      let gap = side * 0.1
      let split = side * 0.5
      let top = side * 0.45
      let bottom = side * 0.6
      let half = gap / 2
      context.clip(
        to: Path(
          roundedRect: CGRect(x: 0, y: 0, width: side, height: side), cornerRadius: side * 0.27,
          style: .continuous))
      let tiles = [
        CGRect(x: 0, y: 0, width: top - half, height: split - half),
        CGRect(x: top + half, y: 0, width: side - top - half, height: split - half),
        CGRect(x: 0, y: split + half, width: bottom - half, height: side - split - half),
        CGRect(x: bottom + half, y: split + half, width: side - bottom - half, height: side - split - half),
      ]
      for tile in tiles {
        context.fill(Path(roundedRect: tile, cornerRadius: side * 0.05), with: .foreground)
      }
    }
    .aspectRatio(1, contentMode: .fit)
  }
}

/// The reference's bot glyph: a soft diamond with two eyes cut through it.
struct BotBarBotGlyph: View {
  var body: some View {
    Canvas { context, size in
      let side = min(size.width, size.height)
      let center = CGPoint(x: size.width / 2, y: size.height / 2)
      let body = side * 0.74
      var diamond = Path(
        roundedRect: CGRect(x: -body / 2, y: -body / 2, width: body, height: body),
        cornerRadius: body * 0.34, style: .continuous)
      diamond = diamond.applying(
        CGAffineTransform(translationX: center.x, y: center.y).rotated(by: .pi / 4))
      context.fill(diamond, with: .foreground)
      context.blendMode = .destinationOut
      let eye = CGSize(width: side * 0.1, height: side * 0.2)
      for x in [-side * 0.11, side * 0.11] {
        let rect = CGRect(
          x: center.x + x - eye.width / 2, y: center.y - eye.height / 2, width: eye.width,
          height: eye.height)
        context.fill(Path(roundedRect: rect, cornerRadius: eye.width / 2), with: .color(.black))
      }
    }
    .compositingGroup()
    .aspectRatio(1, contentMode: .fit)
  }
}

struct BotBarFaceView: View {
  let face: BotBarFace

  var body: some View {
    Canvas { context, size in
      // The mascots are drawn in a 259-unit box that starts at -15.
      let scale = min(size.width, size.height) / 259
      let transform = CGAffineTransform(scaleX: scale, y: scale).translatedBy(x: 15, y: 15)
      context.fill(face.path.applying(transform), with: .color(face.color))
      let center = 114.2705
      for cx in [center - 22.5, center + 22.5] {
        let eye = CGRect(x: cx - 7.5, y: center - 8 - 26, width: 15, height: 52)
        context.fill(
          Path(roundedRect: eye, cornerRadius: 7.5).applying(transform), with: .color(face.eyes))
      }
    }
    .aspectRatio(1, contentMode: .fit)
  }
}

struct BotBarSymbol: View {
  let name: String
  var size: CGFloat = 19
  var weight: Font.Weight = .semibold

  var body: some View {
    switch name {
    case "crew": BotBarGridGlyph().frame(width: size, height: size)
    case "bot": BotBarBotGlyph().frame(width: size * 1.26, height: size * 1.26)
    default: Image(systemName: name).font(.system(size: size * 0.9, weight: weight))
    }
  }
}

/// The Agent's mark: Matter's cube, its speech cutout punched through.
struct BotBarMarkView: View {
  let path: Path

  var body: some View {
    Canvas { context, size in
      let bounds = path.boundingRect
      guard bounds.width > 0, bounds.height > 0 else { return }
      let scale = min(size.width / bounds.width, size.height / bounds.height)
      let dx = (size.width - bounds.width * scale) / 2 - bounds.minX * scale
      let dy = (size.height - bounds.height * scale) / 2 - bounds.minY * scale
      let transform = CGAffineTransform(translationX: dx, y: dy).scaledBy(x: scale, y: scale)
      context.fill(path.applying(transform), with: .foreground, style: FillStyle(eoFill: true))
    }
  }
}

/// A face on its own tile, as the reference's thumbnails sit beside a recent board.
struct BotBarFaceTile: View {
  let face: BotBarFace?
  let symbol: String
  var tint: Color? = nil
  let side: CGFloat
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    ZStack {
      if let face {
        RoundedRectangle(cornerRadius: side * 0.27, style: .continuous)
          .fill(face.color.opacity(scheme == .dark ? 0.3 : 0.22))
        BotBarFaceView(face: face).padding(side * 0.12)
      } else if let tint {
        // A project's tile, as Settings draws its own: a white symbol on the project's colour.
        RoundedRectangle(cornerRadius: side * 0.27, style: .continuous).fill(tint)
        Image(systemName: symbol.isEmpty ? "folder.fill" : symbol)
          .font(.system(size: side * 0.5, weight: .semibold))
          .foregroundStyle(.white)
      } else {
        RoundedRectangle(cornerRadius: side * 0.27, style: .continuous)
          .fill(Color.primary.opacity(0.14))
        Image(systemName: symbol.isEmpty ? "bubble.left.fill" : symbol)
          .font(.system(size: side * 0.48, weight: .semibold))
      }
    }
    .frame(width: side, height: side)
  }
}

// MARK: - Backdrop

/// The page behind the menu blurs and dims as one animated effect, so the blur grows instead of
/// cross-fading.
struct BotBarBackdrop: UIViewRepresentable {
  let open: Bool
  let dark: Bool

  func makeUIView(context: Context) -> UIVisualEffectView {
    let view = UIVisualEffectView(effect: nil)
    view.isUserInteractionEnabled = false
    return view
  }

  func updateUIView(_ view: UIVisualEffectView, context: Context) {
    let reducedMotion = UIAccessibility.isReduceMotionEnabled
    let reducedTransparency = UIAccessibility.isReduceTransparencyEnabled
    let coordinator = context.coordinator
    guard
      coordinator.open != open || coordinator.dark != dark
        || coordinator.reducedMotion != reducedMotion
        || coordinator.reducedTransparency != reducedTransparency
    else { return }
    let firstUpdate = !coordinator.initialized
    coordinator.initialized = true
    coordinator.open = open
    coordinator.dark = dark
    coordinator.reducedMotion = reducedMotion
    coordinator.reducedTransparency = reducedTransparency
    coordinator.animator?.stopAnimation(true)

    if firstUpdate && !open {
      view.effect = nil
      view.backgroundColor = .clear
      view.alpha = 1
      return
    }

    if reducedTransparency {
      let wasClear = view.backgroundColor == nil || view.backgroundColor == .clear
      view.effect = nil
      if !open && wasClear {
        view.backgroundColor = .clear
        view.alpha = 1
        return
      }
      view.backgroundColor = UIColor.black.withAlphaComponent(dark ? 0.55 : 0.32)
      if open && wasClear { view.alpha = 0 }
      if firstUpdate {
        view.alpha = open ? 1 : 0
        return
      }
      let duration = reducedMotion ? 0.2 : (open ? 0.25 : 0.2)
      let animator = UIViewPropertyAnimator(duration: duration, curve: .easeOut) {
        view.alpha = open ? 1 : 0
      }
      animator.addCompletion { position in
        if position == .end && !open { view.backgroundColor = .clear }
      }
      coordinator.animator = animator
      animator.startAnimation()
      return
    }

    view.backgroundColor = .clear
    let blur = UIBlurEffect(style: dark ? .systemThinMaterialDark : .systemThinMaterialLight)

    if reducedMotion {
      if open {
        if view.effect == nil { view.alpha = 0 }
        view.effect = blur
        let animator = UIViewPropertyAnimator(duration: 0.2, curve: .easeOut) {
          view.alpha = 1
        }
        coordinator.animator = animator
        animator.startAnimation()
      } else if view.effect != nil {
        let animator = UIViewPropertyAnimator(duration: 0.2, curve: .easeOut) {
          view.alpha = 0
        }
        animator.addCompletion { position in
          if position == .end {
            view.effect = nil
            view.alpha = 1
          }
        }
        coordinator.animator = animator
        animator.startAnimation()
      } else {
        view.alpha = 1
      }
      return
    }

    view.alpha = 1
    if !open && view.effect == nil { return }
    let target: UIVisualEffect? = open ? blur : nil
    let animator = UIViewPropertyAnimator(
      duration: open ? BotBarMotion.blurIn : BotBarMotion.blurOut, curve: .easeOut
    ) {
      view.effect = target
    }
    coordinator.animator = animator
    animator.startAnimation()
  }

  func makeCoordinator() -> Coordinator { Coordinator() }

  final class Coordinator {
    var initialized = false
    var open = false
    var dark = true
    var reducedMotion = false
    var reducedTransparency = false
    var animator: UIViewPropertyAnimator?
  }
}

// MARK: - Views

private struct RowPress: ButtonStyle {
  let ink: Color
  let inset: CGFloat

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .background(
        RoundedRectangle(cornerRadius: 22, style: .continuous)
          .fill(ink.opacity(configuration.isPressed ? 0.12 : 0))
          .padding(.horizontal, inset))
  }
}

struct BotBarRoot: View {
  @ObservedObject var model: BotBarModel
  @Environment(\.colorScheme) private var scheme
  @FocusState private var searchFocused: Bool
  @ScaledMetric(relativeTo: .body) private var rowHeight: CGFloat = 48

  private var dark: Bool { scheme == .dark }
  private var ink: Color { dark ? .white : Color(white: 0.08) }
  private var quiet: Color { ink.opacity(dark ? 0.62 : 0.6) }
  private var faint: Color { ink.opacity(dark ? 0.6 : 0.5) }
  /// The pills' inset from the panel's sides; pinned, the search field's and the foot's edge.
  private var pill: CGFloat { model.pinned ? 12 : 9.5 }
  /// UIKit's iOS 26 sidebar ground, as Files and Messages draw it: the grouped pages beside it share
  /// secondarySystemBackground's grey in light, so the column would not read as its own.
  private var sidebarGround: Color {
    dark ? Color(red: 24 / 255, green: 29 / 255, blue: 32 / 255)
      : Color(red: 234 / 255, green: 239 / 255, blue: 242 / 255)
  }

  /// The menu's own height: its rows, the header and the recents, as the reference stacks them.
  private var natural: CGFloat {
    if model.searching {
      return BotBarMetrics.panelMax
    }
    let header: CGFloat = model.recents.isEmpty ? 0 : 50
    return 9.5 + CGFloat(model.rows.count + model.recents.count) * rowHeight + header + 12
  }

  var body: some View {
    Group {
      if model.pinned { pinnedBody } else { floatingBody }
    }
    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    .onChange(of: model.focusSearch) { _, focus in searchFocused = focus }
    .onChange(of: searchFocused) { _, focus in model.focusSearch = focus }
    .onChange(of: model.query) { _, query in model.emit("query", query) }
  }

  private var floatingBody: some View {
    GeometryReader { geometry in
      let metrics = BotBarMetrics(
        size: geometry.size, column: min(model.column, geometry.size.width),
        keyboard: model.keyboard, topInset: model.topInset, natural: natural, open: model.open,
        center: model.columnCenter)
      ZStack(alignment: .topLeading) {
        backdrop
        softEdge
        pieces(metrics)
          .opacity(model.dip)
      }
    }
    .ignoresSafeArea()
  }

  // MARK: Pinned

  /// The open menu as a sidebar column: search on top, the sections and recent chats under it,
  /// and the bar's disc and primary capsule docked at its foot, as they float on a phone.
  private var pinnedBody: some View {
    VStack(spacing: 0) {
      pinnedSearch
        .padding(.horizontal, 12)
        .padding(.top, model.topInset + 8)
        .padding(.bottom, 6)
      ZStack(alignment: .bottom) {
        ScrollView {
          menuRows
            .padding(.top, 4)
            .padding(.bottom, footSpace + 12)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        // As the floating panel's foot: the rows soften under the dock's glass, never cut off.
        .mask {
          GeometryReader { geo in
            // The dock's glass starts 8pt into its space; rows fade out across its top edge.
            let height = max(geo.size.height, footSpace + 32)
            let glassTop = height - footSpace + 8
            LinearGradient(
              stops: [
                .init(color: .black, location: 0),
                .init(color: .black, location: (glassTop - 32) / height),
                .init(color: .clear, location: min(1, (glassTop + 20) / height)),
              ], startPoint: .top, endPoint: .bottom)
          }
        }
        pinnedFoot
          .padding(.horizontal, 12)
          .padding(.top, 8)
          .padding(.bottom, max(12, model.bottomInset))
      }
    }
    .background(sidebarGround)
    .ignoresSafeArea()
  }

  private var footSpace: CGFloat { BotBarMetrics.height + 8 + max(12, model.bottomInset) }

  private var pinnedSearch: some View {
    HStack(spacing: 8) {
      Image(systemName: "magnifyingglass")
        .font(.system(size: 17, weight: .semibold))
        .foregroundStyle(quiet)
        .frame(width: 23.5)
        .accessibilityHidden(true)
      TextField(
        "", text: $model.query,
        prompt: Text(model.label("placeholder")).foregroundStyle(quiet)
      )
      .focused($searchFocused)
      .font(.body)
      .foregroundStyle(ink)
      .tint(ink)
      .submitLabel(.search)
      .autocorrectionDisabled()
      .textInputAutocapitalization(.never)
      .onSubmit { model.emit("submit", "") }
      .accessibilityLabel(model.label("search"))
      if !model.query.isEmpty {
        Button {
          model.query = ""
        } label: {
          Image(systemName: "xmark.circle.fill")
            .font(.system(size: 17))
            .foregroundStyle(faint)
            .frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(model.label("clear"))
      }
    }
    .padding(.leading, 10)
    .padding(.trailing, model.query.isEmpty ? 14 : 0)
    .frame(minHeight: 44)
    .background(ink.opacity(dark ? 0.1 : 0.06), in: Capsule())
  }

  private var pinnedFoot: some View {
    HStack(spacing: BotBarMetrics.gap) {
      avatar
      Button {
        model.emit("ask", "")
      } label: {
        HStack(spacing: 9.5) {
          BotBarSymbol(name: model.primarySymbol, size: 19)
          Text(model.label("ask"))
            .font(.body.weight(.medium))
            .lineLimit(1)
        }
        .foregroundStyle(ink)
        .padding(.horizontal, 20)
        .frame(maxWidth: .infinity, minHeight: BotBarMetrics.height)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .botBarGlass(interactive: true, radius: BotBarMetrics.radius, customRim: model.customGlassRim)
    }
  }

  private var backdrop: some View {
    ZStack {
      BotBarBackdrop(open: model.open, dark: dark)
      Color.black.opacity(model.open ? (dark ? 0.3 : 0.14) : 0)
    }
    .contentShape(Rectangle())
    .onTapGesture { model.setOpen(false) }
    .allowsHitTesting(model.open)
    .accessibilityHidden(true)
    .overlay {
      if model.open {
        Color.clear
          .accessibilityElement()
          .accessibilityLabel(model.label("close"))
          .accessibilityAddTraits(.isButton)
          .accessibilityAction { model.setOpen(false) }
      }
    }
  }

  /// What scrolls under the closed bar blurs and fades out, as it does under a system tab bar.
  private var softEdge: some View {
    ZStack {
      Rectangle().fill(.ultraThinMaterial)
      // Dark material lifts a black page to grey; this keeps the edge as dark as the page.
      Color.black.opacity(dark ? 0.62 : 0)
    }
    .mask(
      LinearGradient(
        stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.55)],
        startPoint: .top, endPoint: .bottom))
    .frame(height: BotBarMetrics.height + BotBarMetrics.bottom + 40)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
    .opacity(model.open ? 0 : 1)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }

  @ViewBuilder
  private func pieces(_ metrics: BotBarMetrics) -> some View {
    let content = ZStack(alignment: .topLeading) {
      avatar.placed(metrics.avatar)
      searchPiece(metrics).placed(metrics.search)
      capsulePiece(metrics).placed(metrics.capsule)
    }
    if #available(iOS 26.0, *) {
      GlassEffectContainer(spacing: 0) { content }
    } else {
      content
    }
  }

  // MARK: Avatar

  private var avatar: some View {
    Menu {
      if !model.bots.isEmpty {
        Picker(
          model.label("bots"),
          selection: Binding(
            get: { model.selectedBot }, set: { model.emit("bot", $0) })
        ) {
          ForEach(model.bots) { bot in Text(bot.title).tag(bot.id) }
        }
        .pickerStyle(.inline)
      }
      Section {
        ForEach(model.actions) { action in
          Button {
            model.emit("action", action.id)
          } label: {
            Label(action.title, systemImage: action.symbol)
          }
        }
      }
    } label: {
      ZStack {
        if let face = model.avatar {
          Circle().fill(face.color.opacity(dark ? 0.3 : 0.24)).padding(7)
          BotBarFaceView(face: face).padding(15)
        } else if let mark = model.mark {
          BotBarMarkView(path: mark)
            .foregroundStyle(ink)
            .frame(width: 24, height: 24)
        } else {
          Image(systemName: "person.crop.circle.fill")
            .font(.system(size: 30))
            .foregroundStyle(ink.opacity(0.8))
        }
      }
      .frame(width: BotBarMetrics.height, height: BotBarMetrics.height)
      .contentShape(Circle())
      .botBarGlass(interactive: true, radius: BotBarMetrics.radius, customRim: model.customGlassRim)
      // The UIKit button hosting the label reads its name from here, not from the menu.
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(model.label("avatar"))
      // The menu's label is hosted in a UIKit button, which drops effects set outside it.
      .scaleEffect(model.open ? 0.6 : 1)
      .blur(radius: model.open ? 6 : 0)
      .opacity(model.open ? 0 : 1)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(model.label("avatar"))
    .accessibilityShowsLargeContentViewer {
      Image(systemName: "person.crop.circle")
      Text(model.label("avatar"))
    }
    // The disc shrinks away as the menu opens and is back as the capsule lands.
    .opacity(model.open ? 0 : 1)
    .allowsHitTesting(!model.open)
    .accessibilityHidden(model.open)
  }

  // MARK: Capsule and panel

  private func capsulePiece(_ metrics: BotBarMetrics) -> some View {
    ZStack(alignment: .top) {
      // The menu's surface: a light veil over the glass, so rows stay legible on any page while
      // the blurred page still shows through, as the reference's panel does.
      (dark ? Color.white.opacity(0.07) : Color.white.opacity(0.26))
        .opacity(model.customGlassRim && model.open ? 1 : 0)
      if model.panelLive {
        menu(metrics)
          .frame(width: metrics.panelWidth, height: metrics.panelHeight, alignment: .top)
          .allowsHitTesting(model.open)
          .accessibilityHidden(!model.open)
      }
      barGlyphs
        .frame(width: metrics.capsule.width, height: BotBarMetrics.height)
        .opacity(model.open ? 0 : 1)
        .allowsHitTesting(!model.open)
        .accessibilityHidden(model.open)
    }
    .frame(width: metrics.capsule.width, height: metrics.capsule.height, alignment: .top)
    .clipShape(RoundedRectangle(cornerRadius: BotBarMetrics.radius, style: .continuous))
    // One configuration through the morph: glass whose tint or interactivity changes mid-morph is
    // rebuilt at its final shape.
    .botBarGlass(
      interactive: model.glassLive, radius: BotBarMetrics.radius, customRim: model.customGlassRim)
  }

  /// Three equal targets across the capsule; their glyphs ride its top edge as it grows.
  private var barGlyphs: some View {
    HStack(spacing: 0) {
      Button {
        model.emit("section", "")
      } label: {
        BotBarSymbol(name: model.sectionSymbol, size: 19)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .contentShape(Rectangle())
      }
      .accessibilityLabel(model.label("section"))
      Button {
        model.emit("ask", "")
      } label: {
        // The primary action, as heavy as the filled section glyph beside it.
        BotBarSymbol(name: model.primarySymbol, size: 19, weight: .bold)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .contentShape(Rectangle())
      }
      .accessibilityLabel(model.label("ask"))
      Button {
        model.setOpen(true)
      } label: {
        Image(systemName: "chevron.up.chevron.down")
          .font(.system(size: 17, weight: .semibold))
          .foregroundStyle(quiet)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .contentShape(Rectangle())
      }
      .accessibilityLabel(model.label("menu"))
    }
    .buttonStyle(.plain)
    .foregroundStyle(ink)
  }

  private func menu(_ metrics: BotBarMetrics) -> some View {
    ScrollView {
      menuRows
        // The selected row's pill sits as far from the panel's top as from its sides.
        .padding(.top, 9.5)
        .padding(.bottom, 12)
    }
    .scrollIndicators(.hidden)
    .scrollDismissesKeyboard(.interactively)
    .mask(
      // The reference's soft foot: the last rows fade under the panel's edge.
      LinearGradient(
        stops: [
          .init(color: .black, location: 0),
          .init(color: .black, location: 1 - 24 / max(24, metrics.panelHeight)),
          .init(color: .clear, location: 1),
        ], startPoint: .top, endPoint: .bottom))
  }

  private var menuRows: some View {
    VStack(alignment: .leading, spacing: 0) {
      if model.searching {
        if model.results.isEmpty {
          Text(model.label("empty"))
            .font(.body)
            .foregroundStyle(quiet)
            .frame(maxWidth: .infinity, minHeight: rowHeight * 2)
        }
        ForEach(Array(model.results.enumerated()), id: \.element.id) { index, row in
          item(row, index: index, type: "result", tile: true)
        }
      } else {
        ForEach(Array(model.rows.enumerated()), id: \.element.id) { index, row in
          item(row, index: index, type: "select", tile: false)
        }
        if !model.recents.isEmpty {
          Text(model.label("recents"))
            .font(.subheadline)
            .foregroundStyle(faint)
            // On the icons' edge: the glyphs' own side bearing makes up the rest.
            .padding(.leading, 20.5)
            .padding(.top, 22.5)
            .padding(.bottom, 7.5)
            .accessibilityAddTraits(.isHeader)
            .modifier(RowReveal(shown: model.rowsShown, index: model.rows.count))
          ForEach(Array(model.recents.enumerated()), id: \.element.id) { index, row in
            item(row, index: model.rows.count + 1 + index, type: "recent", tile: true)
          }
        }
      }
    }
  }

  private func item(_ row: BotBarRow, index: Int, type: String, tile: Bool) -> some View {
    let bright = row.selected || row.emphasized
    return Button {
      UISelectionFeedbackGenerator().selectionChanged()
      model.setOpen(false, haptic: false)
      model.emit(type, row.id)
    } label: {
      HStack(spacing: 9.5) {
        Group {
          if tile {
            BotBarFaceTile(face: row.face, symbol: row.symbol, tint: row.tint, side: 23.5)
          } else {
            BotBarSymbol(name: row.symbol, size: 19)
          }
        }
        .frame(width: 23.5)
        Text(row.title)
          .font(.body.weight(row.selected ? .medium : .regular))
          .foregroundStyle(ink)
          .lineLimit(1)
        Spacer(minLength: 8)
        if let trailing = row.count ?? row.subtitle {
          Text(trailing)
            .font(row.count == nil ? .subheadline : .body)
            .foregroundStyle(row.count == nil ? faint : ink.opacity(dark ? 0.78 : 0.62))
            .lineLimit(1)
            // A chat's time stays whole and its title gives way; a search result's project is the reverse.
            .layoutPriority(type == "recent" ? 1 : -1)
        }
      }
      .foregroundStyle(bright ? ink : quiet)
      .padding(.leading, 22)
      .padding(.trailing, 23)
      .frame(minHeight: rowHeight)
      .contentShape(Rectangle())
      .background(
        RoundedRectangle(cornerRadius: 22, style: .continuous)
          .fill(ink.opacity(row.selected ? (dark ? 0.16 : 0.08) : 0))
          .padding(.horizontal, pill))
    }
    .buttonStyle(RowPress(ink: ink, inset: pill))
    .accessibilityAddTraits(row.selected ? .isSelected : [])
    .modifier(RowReveal(shown: model.rowsShown, index: index))
  }

  // MARK: Search

  private func searchPiece(_ metrics: BotBarMetrics) -> some View {
    ZStack(alignment: .leading) {
      if model.panelLive { searchField(metrics) }

      Image(systemName: "magnifyingglass")
        .font(.system(size: 19, weight: .semibold))
        .foregroundStyle(model.open || !dark ? ink : .white)
        .frame(width: BotBarMetrics.height, height: BotBarMetrics.height)
        // Open, the glyph sits on the rows' icon column.
        .offset(x: model.open ? 3.75 : 0)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
    .frame(width: metrics.search.width, height: BotBarMetrics.height, alignment: .leading)
    .background(
      // Shut, the disc is the same glass as the avatar and the capsule; the field's veil fades in
      // with the morph's own spring over glass that keeps one configuration.
      (dark ? Color.black.opacity(0.22) : Color.white.opacity(0.3))
        .opacity(model.customGlassRim && model.open ? 1 : 0)
    )
    .contentShape(Rectangle())
    .clipShape(RoundedRectangle(cornerRadius: BotBarMetrics.radius, style: .continuous))
    .botBarGlass(
      interactive: model.glassLive, radius: BotBarMetrics.radius, customRim: model.customGlassRim)
    .onTapGesture { model.setOpen(true, search: true) }
    .accessibilityElement(children: model.open ? .contain : .ignore)
    .accessibilityLabel(model.open ? "" : model.label("search"))
    .accessibilityAddTraits(model.open ? [] : .isButton)
    .accessibilityAction { model.setOpen(true, search: true) }
  }

  private func searchField(_ metrics: BotBarMetrics) -> some View {
    HStack(spacing: 8) {
      TextField(
        "", text: $model.query,
        prompt: Text(model.label("placeholder")).foregroundStyle(quiet)
      )
      .focused($searchFocused)
      .font(.body)
      .foregroundStyle(ink)
      .tint(ink)
      .submitLabel(.search)
      .autocorrectionDisabled()
      .textInputAutocapitalization(.never)
      .onSubmit { model.emit("submit", "") }
      .accessibilityLabel(model.label("search"))
      if !model.query.isEmpty {
        Button {
          model.query = ""
        } label: {
          Image(systemName: "xmark.circle.fill")
            .font(.system(size: 18))
            .foregroundStyle(faint)
            .frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(model.label("clear"))
      }
    }
    .padding(.leading, 55)
    .padding(.trailing, model.query.isEmpty ? 20 : 6)
    .frame(width: metrics.panelWidth, height: BotBarMetrics.height)
    .modifier(RowReveal(shown: model.rowsShown, index: 2))
    .allowsHitTesting(model.open)
    .accessibilityHidden(!model.open)
  }
}

/// A row fades in with a small rise as the panel takes shape, just after the rows above it, and
/// fades out as it shrinks back.
private struct RowReveal: ViewModifier {
  let shown: Bool
  let index: Int

  func body(content: Content) -> some View {
    let reduced = UIAccessibility.isReduceMotionEnabled
    content
      .opacity(shown ? 1 : 0)
      .offset(y: shown || reduced ? 0 : 6)
      .animation(
        reduced
          ? nil
          : shown
            ? BotBarMotion.rowIn.delay(BotBarMotion.rowsStagger * Double(min(index, 12)))
            : BotBarMotion.rowOut,
        value: shown)
  }
}

// MARK: - Host

final class T3BotBarView: ExpoView {
  let onBarEvent = EventDispatcher()
  let model = BotBarModel()
  private lazy var host = UIHostingController(rootView: BotBarRoot(model: model))
  /// JS closes the menu by sending a new token (a page left, a route pushed over it).
  var closeToken = 0 {
    didSet { if closeToken != oldValue { model.setOpen(false, notify: false) } }
  }
  /// Follows the app theme, which can differ from the system appearance.
  var appearance = "" {
    didSet {
      overrideUserInterfaceStyle =
        appearance == "dark" ? .dark : appearance == "light" ? .light : .unspecified
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .clear
    model.emit = { [weak self] type, id in self?.onBarEvent(["type": type, "id": id]) }
    host.view.backgroundColor = .clear
    host.safeAreaRegions = []
    addSubview(host.view)
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(keyboardChanged(_:)),
      name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    center.addObserver(
      self, selector: #selector(keyboardChanged(_:)),
      name: UIResponder.keyboardWillHideNotification, object: nil)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    host.view.frame = bounds
    if model.topInset != safeAreaInsets.top { model.topInset = safeAreaInsets.top }
    if model.bottomInset != safeAreaInsets.bottom { model.bottomInset = safeAreaInsets.bottom }
    DispatchQueue.main.async { [weak self] in self?.nameMenuButton() }
  }

  /// The avatar's menu is a UIKit button SwiftUI hosts under the labelled node; it takes no name
  /// of its own, so accessibility audits list it as an unlabelled button.
  private func nameMenuButton() {
    var pending: [UIView] = [host.view]
    while let view = pending.popLast() {
      if let button = view as? UIButton {
        if button.accessibilityLabel != model.label("avatar") {
          button.accessibilityLabel = model.label("avatar")
        }
        return
      }
      pending.append(contentsOf: view.subviews)
    }
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // A child of the screen's controller, so the avatar's menu presents from it.
    if window == nil {
      host.willMove(toParent: nil)
      host.removeFromParent()
    } else if host.parent == nil, let parent = nearestController() {
      parent.addChild(host)
      host.didMove(toParent: parent)
    }
  }

  private func nearestController() -> UIViewController? {
    var responder = next
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }

  /// Shut, only the bar takes touches: the page under the rest of this view scrolls as usual.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if !model.open && !model.pinned {
      let metrics = BotBarMetrics(
        size: bounds.size, column: min(model.column, bounds.width), keyboard: 0, topInset: 0,
        natural: 0, open: false, center: model.columnCenter)
      guard metrics.bar.insetBy(dx: -6, dy: -6).contains(point) else { return nil }
    }
    return super.hitTest(point, with: event)
  }

  override var accessibilityViewIsModal: Bool {
    get { model.open && !model.pinned }
    set {}
  }

  override func accessibilityPerformEscape() -> Bool {
    guard model.open else { return false }
    model.setOpen(false)
    return true
  }

  @objc private func keyboardChanged(_ note: Notification) {
    guard window != nil, !model.pinned else { return }
    let hiding = note.name == UIResponder.keyboardWillHideNotification
    let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero
    let overlap = hiding ? 0 : max(0, bounds.maxY - convert(end, from: nil).minY)
    let duration =
      (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
    // Applied after UIKit's keyboard animation block: a change made inside it held the morph,
    // then cut it. Shut, the bar doesn't depend on the keyboard, so nothing animates.
    DispatchQueue.main.async { [model] in
      guard overlap != model.keyboard else { return }
      if !model.open || UIAccessibility.isReduceMotionEnabled || duration == 0 {
        model.keyboard = overlap
      } else {
        // The keyboard's own curve is a critically damped spring of about this response.
        withAnimation(.spring(response: 0.42, dampingFraction: 1)) { model.keyboard = overlap }
      }
    }
  }
}

