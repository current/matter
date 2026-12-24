import UIKit

/// Whether the root stack (react-native-screens' `Stack.Host`) shows no page although its navigation
/// controller is on screen. UIKit can drop a push or a pop made while the device folds or turns, and
/// nothing tries it again, which leaves the stack's empty ground on screen.
enum T3RootPage {
  static func isMissing() -> Bool {
    guard let stackClass = NSClassFromString("RNSStackNavigationController") else { return false }
    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes
    where scene.activationState == .foregroundActive {
      for window in scene.windows {
        guard let root = window.rootViewController, let stack = outermost(stackClass, under: root)
        else { continue }
        return !shows(stack.topViewController?.viewIfLoaded, in: window)
      }
    }
    return false
  }

  /// A stack whose own view is off screen can't be judged: a full-screen page covers it, or a new
  /// one took its place, which UIKit leaves among its parent's children.
  private static func outermost(
    _ stackClass: AnyClass, under root: UIViewController
  ) -> UINavigationController? {
    var level = [root]
    while !level.isEmpty {
      let shown = level.filter { $0.viewIfLoaded?.window != nil }
      if let stack = shown.first(where: { $0.isKind(of: stackClass) }) {
        return stack as? UINavigationController
      }
      level = shown.flatMap(\.children)
    }
    return nil
  }

  private static func shows(_ page: UIView?, in window: UIWindow) -> Bool {
    guard let page, page.window === window, !page.bounds.isEmpty,
      page.convert(page.bounds, to: window).intersects(window.bounds)
    else { return false }
    var view: UIView? = page
    while let current = view {
      if current.isHidden || current.alpha < 0.01 { return false }
      view = current.superview
    }
    return true
  }
}
