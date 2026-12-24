import ExpoModulesCore
import UIKit

/// A message whose context menu lifts the message itself, as drawn: its first subview, at its own
/// corners, or, taller than `wholeLimit` of the window, the part under the finger, cut between two
/// lines. One view with one interaction, since a chat holds dozens and lays them all out again each
/// time its column changes width; a SwiftUI host per message cost several frames of it.
final class T3MessageMenuView: ExpoView, UIContextMenuInteractionDelegate {
  let onSelect = EventDispatcher()
  var items: [[String: Any]] = []
  var reactLabel = ""
  /// Top left, top right, bottom right, bottom left.
  var corners: [CGFloat] = [0, 0, 0, 0]
  /// Room around a message with no fill of its own, on a platter of this colour.
  var platter: UIColor?

  private static let platterInset: CGFloat = 12
  private static let cutCorner: CGFloat = 16
  /// Past this share of the window a message no longer lifts whole, or UIKit squashes it.
  private static let wholeLimit: CGFloat = 0.6
  private static let cutHeight: CGFloat = 0.35
  private var lifted: CGRect?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = false
    addInteraction(UIContextMenuInteraction(delegate: self))
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard !items.isEmpty, let message = subviews.first, message.frame.contains(location) else { return nil }
    lifted = liftedRect(of: message, at: location)
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in self?.menu() }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? { preview() }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
    dismissalPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? { preview() }

  /// The touch that opened the menu is not a press on what it holds: React Native would otherwise
  /// press it as the finger lifts.
  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, willDisplayMenuFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    var current: UIView? = self
    while let view = current {
      for recognizer in view.gestureRecognizers ?? []
      where NSStringFromClass(type(of: recognizer)) == "RCTSurfaceTouchHandler" {
        recognizer.isEnabled = false
        recognizer.isEnabled = true
      }
      current = view.superview
    }
  }

  private func menu() -> UIMenu {
    var reactions: [UIMenuElement] = []
    var actions: [UIMenuElement] = []
    for item in items {
      guard let id = item["id"] as? String else { continue }
      let action = UIAction(
        title: item["title"] as? String ?? "",
        image: (item["symbol"] as? String).flatMap { UIImage(systemName: $0) },
        attributes: item["disabled"] as? Bool == true ? .disabled : []
      ) { [weak self] _ in self?.onSelect(["id": id]) }
      if item["reaction"] as? Bool == true { reactions.append(action) } else { actions.append(action) }
    }
    if !reactions.isEmpty {
      actions.insert(
        UIMenu(title: reactLabel, image: UIImage(systemName: "face.smiling"), children: reactions), at: 0)
    }
    return UIMenu(children: actions)
  }

  private func preview() -> UITargetedPreview? {
    guard window != nil, let message = subviews.first else { return nil }
    let whole = message.frame
    var rect = lifted ?? whole
    var radii = corners
    if rect.minY > whole.minY { radii[0] = Self.cutCorner; radii[1] = Self.cutCorner }
    if rect.maxY < whole.maxY { radii[2] = Self.cutCorner; radii[3] = Self.cutCorner }
    let parameters = UIPreviewParameters()
    if let platter {
      parameters.backgroundColor = platter
      // A cut edge gets no margin, which would show half of the line beyond it.
      let pad = Self.platterInset
      let above = rect.minY > whole.minY ? 0 : pad
      let below = rect.maxY < whole.maxY ? 0 : pad
      rect = CGRect(
        x: rect.minX - pad, y: rect.minY - above,
        width: rect.width + 2 * pad, height: rect.height + above + below)
      radii = radii.map { max($0, Self.cutCorner) }
    } else {
      parameters.backgroundColor = .clear
    }
    parameters.visiblePath = Self.path(rect, radii)
    return UITargetedPreview(view: self, parameters: parameters)
  }

  private func liftedRect(of message: UIView, at location: CGPoint) -> CGRect {
    let whole = message.frame
    guard let window, whole.height > window.bounds.height * Self.wholeLimit else { return whole }
    var page = window.bounds.inset(by: window.safeAreaInsets)
    if let controller = sequence(first: self as UIResponder, next: \.next)
      .first(where: { $0 is UIViewController }) as? UIViewController, let view = controller.viewIfLoaded {
      page = page.intersection(view.convert(view.bounds.inset(by: view.safeAreaInsets), to: window))
    }
    let shown = convert(page, from: window)
    let height = window.bounds.height * Self.cutHeight
    var top = max(whole.minY, shown.minY)
    if location.y > top + height { top = location.y - height / 2 }
    top = max(whole.minY, min(top, whole.maxY - height))
    var bottom = min(whole.maxY, top + height)
    if top > whole.minY { top = lineGap(in: message, from: top, to: top + height / 4) ?? top }
    if bottom < whole.maxY { bottom = lineGap(in: message, from: bottom - height / 4, to: bottom) ?? bottom }
    return CGRect(x: whole.minX, y: top, width: whole.width, height: bottom - top)
  }

  /// The middle of the widest run of rows that repeat the one above, so a cut falls between two
  /// lines even beside a quote's bar or a table's border.
  private func lineGap(in message: UIView, from: CGFloat, to: CGFloat) -> CGFloat? {
    let width = Int(message.bounds.width), height = Int(to - from), gutter = 10
    guard width > gutter * 3, height > 0 else { return nil }
    var pixels = [UInt32](repeating: 0, count: width * height)
    let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
      guard let context = CGContext(
        data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      else { return false }
      context.translateBy(x: 0, y: CGFloat(height))
      context.scaleBy(x: 1, y: -1)
      context.translateBy(x: 0, y: -(from - message.frame.minY))
      message.layer.render(in: context)
      return true
    }
    guard drawn else { return nil }
    var best = 0..<0, start: Int?
    for y in 0...height {
      let clear = y > 0 && y < height && {
        let row = y * width
        return (gutter..<(width - gutter)).allSatisfy { pixels[row + $0] == pixels[row - width + $0] }
      }()
      if clear {
        start = start ?? y
      } else if let from = start {
        if y - from > best.count { best = from..<y }
        start = nil
      }
    }
    return best.isEmpty ? nil : from + CGFloat(best.lowerBound + best.upperBound) / 2
  }

  private static func path(_ rect: CGRect, _ radii: [CGFloat]) -> UIBezierPath {
    let points = [
      CGPoint(x: rect.minX, y: rect.minY), CGPoint(x: rect.maxX, y: rect.minY),
      CGPoint(x: rect.maxX, y: rect.maxY), CGPoint(x: rect.minX, y: rect.maxY),
    ]
    let limit = min(rect.width, rect.height) / 2
    let path = CGMutablePath()
    path.move(to: CGPoint(x: rect.minX, y: rect.midY))
    for index in 0..<4 {
      path.addArc(
        tangent1End: points[index], tangent2End: points[(index + 1) % 4],
        radius: min(limit, index < radii.count ? radii[index] : 0))
    }
    path.closeSubpath()
    return UIBezierPath(cgPath: path)
  }
}
