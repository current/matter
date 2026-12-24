import AVFoundation
import Darwin
import ExpoModulesCore
import PDFKit
import Photos
import Security
import UIKit
import UniformTypeIdentifiers
import WidgetKit

@ExpoModule("T3NativeControls")
public final class T3NativeControlsModule: Module {
  private let presentationSources = T3PresentationSources()
  private var videoPresentation: T3NativeVideoPresentation?
  private var filePresentation: T3NativeFilePresentation?
  private var imageViewer: T3NativeImageViewer?
  /// The last file preview that closed. Written on main, read synchronously from JS.
  private let filePreviewActivity = NSLock()
  private var finishedFilePreview: String?

  /// The ink for what no screen tints itself (carets, alerts, system sheets), which UIKit draws blue.
  private static func tintWindows() {
    let ink = UIColor { traits in
      traits.userInterfaceStyle == .dark
        ? UIColor(red: 237 / 255, green: 237 / 255, blue: 239 / 255, alpha: 1)
        : UIColor(red: 26 / 255, green: 26 / 255, blue: 28 / 255, alpha: 1)
    }
    UIWindow.appearance().tintColor = ink
    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
      for window in scene.windows { window.tintColor = ink }
    }
  }

  public func definition() -> ModuleDefinition {
    Events("videoPlaybackChange", "layoutMetrics")
    OnCreate {
      T3PostureCover.shared.emit = { [weak self] metrics in self?.sendEvent("layoutMetrics", metrics) }
      DispatchQueue.main.async { Self.tintWindows() }
    }
    Constants {
      if #available(iOS 26.0, *) {
        return [
          "supportsWorkspaceColumns": NSClassFromString("RNSSplitHostComponentView") != nil,
        ]
      }
      return ["supportsWorkspaceColumns": false]
    }
    View(T3SegmentedControlView.self) {
      ViewName("SegmentedControl")
      Events("onSelectionChange")
      Prop("labels") { (view: T3SegmentedControlView, value: [String]) in view.labels = value }
      Prop("selectedIndex") { (view: T3SegmentedControlView, value: Int) in view.selectedIndex = value }
      Prop("trackColor") { (view: T3SegmentedControlView, value: UIColor) in view.trackColor = value }
      Prop("selectedColor") { (view: T3SegmentedControlView, value: UIColor) in view.selectedColor = value }
      Prop("textColor") { (view: T3SegmentedControlView, value: UIColor) in view.textColor = value }
      Prop("mutedColor") { (view: T3SegmentedControlView, value: UIColor) in view.mutedColor = value }
      Prop("appearance") { (view: T3SegmentedControlView, value: String) in view.appearance = value }
    }

    View(T3SidebarTabBarView.self) {
      ViewName("SidebarTabBar")
      Events("onSelectionChange", "onCompose")
      Prop("tabs") { (view: T3SidebarTabBarView, value: [String]) in view.tabs = value }
      Prop("selectedTab") { (view: T3SidebarTabBarView, value: String) in view.selectedTab = value }
      Prop("tabLabels") { (view: T3SidebarTabBarView, value: [String: String]) in view.tabLabels = value }
      Prop("selectedColor") { (view: T3SidebarTabBarView, value: UIColor) in view.selectedColor = value }
      Prop("showsCompose") { (view: T3SidebarTabBarView, value: Bool) in view.showsCompose = value }
      Prop("composeLabel") { (view: T3SidebarTabBarView, value: String) in view.composeLabel = value }
      Prop("compact") { (view: T3SidebarTabBarView, value: Bool) in view.compact = value }
      Prop("appearance") { (view: T3SidebarTabBarView, value: String) in view.appearance = value }
    }

    View(T3LayoutMetricsView.self) {
      ViewName("LayoutMetrics")
      Events("onMetricsChange", "onPostureBarrier")
      Prop("posture") { (view: T3LayoutMetricsView, value: Bool) in view.drivesPosture = value }
    }

    View(T3SidebarTransitionView.self) {
      ViewName("SidebarTransition")
    }

    AsyncFunction("prepareSidebarTransition") {
      MainActor.assumeIsolated {
        T3SidebarTransitionSnapshot.shared.capture()
      }
    }.runOnQueue(.main)

    View(T3ScrollEdgeBleedView.self) {
      ViewName("ScrollEdgeBleed")
    }

    View(T3TopEdgeBlurView.self) {
      ViewName("TopEdgeBlur")
      Prop("appearance") { (view: T3TopEdgeBlurView, value: String) in view.appearance = value }
      Prop("groundColor") { (view: T3TopEdgeBlurView, value: UIColor) in view.groundColor = value }
      Prop("deep") { (view: T3TopEdgeBlurView, value: Bool) in view.deep = value }
    }

    View(T3MessageMenuView.self) {
      ViewName("MessageMenu")
      Events("onSelect")
      Prop("items") { (view: T3MessageMenuView, value: [[String: Any]]) in view.items = value }
      Prop("reactLabel") { (view: T3MessageMenuView, value: String) in view.reactLabel = value }
      Prop("corners") { (view: T3MessageMenuView, value: [Double]) in view.corners = value.map { CGFloat($0) } }
      Prop("platter") { (view: T3MessageMenuView, value: UIColor?) in view.platter = value }
    }

    View(T3BotBarView.self) {
      ViewName("BotBar")
      Events("onBarEvent")
      Prop("rows") { (view: T3BotBarView, value: [[String: Any]]) in view.model.rows = BotBarRow.list(value) }
      Prop("recents") { (view: T3BotBarView, value: [[String: Any]]) in view.model.recents = BotBarRow.list(value) }
      Prop("results") { (view: T3BotBarView, value: [[String: Any]]) in view.model.results = BotBarRow.list(value) }
      Prop("bots") { (view: T3BotBarView, value: [[String: Any]]) in view.model.bots = BotBarRow.list(value) }
      Prop("actions") { (view: T3BotBarView, value: [[String: Any]]) in view.model.actions = BotBarRow.list(value) }
      Prop("selectedBot") { (view: T3BotBarView, value: String) in view.model.selectedBot = value }
      Prop("avatar") { (view: T3BotBarView, value: [String: Any]?) in view.model.avatar = BotBarFace(value) }
      Prop("sectionSymbol") { (view: T3BotBarView, value: String) in view.model.sectionSymbol = value }
      Prop("primarySymbol") { (view: T3BotBarView, value: String) in view.model.primarySymbol = value }
      Prop("labels") { (view: T3BotBarView, value: [String: String]) in view.model.labels = value }
      Prop("column") { (view: T3BotBarView, value: Double) in view.model.column = CGFloat(value) }
      Prop("columnCenter") { (view: T3BotBarView, value: Double) in view.model.columnCenter = CGFloat(value) }
      Prop("mark") { (view: T3BotBarView, value: String?) in
        view.model.mark = value.map(BotBarSVG.path)
      }
      Prop("pinned") { (view: T3BotBarView, value: Bool) in view.model.pinned = value }
      Prop("customGlassRim") { (view: T3BotBarView, value: Bool) in view.model.customGlassRim = value }
      Prop("closeToken") { (view: T3BotBarView, value: Int) in view.closeToken = value }
      Prop("appearance") { (view: T3BotBarView, value: String) in view.appearance = value }
    }

    let alternateIcons = [
      "dark-quartz": "MatterDarkQuartz",
      "light": "MatterLight",
      "light-ink": "MatterLightInk",
    ]
    AsyncFunction("getMatterAppIcon") { () -> String? in
      let app = UIApplication.shared
      guard app.supportsAlternateIcons else { return nil }
      return alternateIcons.first { $0.value == app.alternateIconName }?.key ?? "dark"
    }.runOnQueue(.main)

    AsyncFunction("setMatterAppIcon") { (variant: String, promise: Promise) in
      let app = UIApplication.shared
      guard app.supportsAlternateIcons else {
        promise.reject("ERR_ICON_UNAVAILABLE", "Alternate icons are unavailable.")
        return
      }
      let name = alternateIcons[variant]
      guard variant == "dark" || name != nil else {
        promise.reject("ERR_ICON_UNKNOWN", "Unknown app icon.")
        return
      }
      guard app.alternateIconName != name else {
        promise.resolve(nil)
        return
      }
      app.setAlternateIconName(name) { error in
        if let error { promise.reject(error) } else { promise.resolve(nil) }
      }
    }.runOnQueue(.main)

    AsyncFunction("setPostureCover") { (enabled: Bool, light: UIColor, dark: UIColor) in
      T3PostureCover.shared.enabled = enabled
      T3PostureCover.shared.lightColor = light
      T3PostureCover.shared.darkColor = dark
    }.runOnQueue(.main)

    AsyncFunction("liftPostureCover") { (generation: Int, barrier: Int) in
      T3PostureCover.shared.lift(generation: generation, barrier: barrier)
    }.runOnQueue(.main)

    AsyncFunction("setPostureCoverPage") { (page: String) in
      T3PostureCover.shared.page = page
    }.runOnQueue(.main)

    AsyncFunction("setPostureCoverKeepable") { (keepable: Bool) in
      T3PostureCover.shared.keepable = keepable
    }.runOnQueue(.main)

    AsyncFunction("isRootPageMissing") { T3RootPage.isMissing() }.runOnQueue(.main)

    AsyncFunction("generateDpopKey") { T3DpopKeys.generate() }

    AsyncFunction("dpopKeyMatches") { (privateKey: Data, publicKey: Data) in
      try T3DpopKeys.matches(privateKey: privateKey, publicKey: publicKey)
    }

    AsyncFunction("signDpop") { (privateKey: Data, signingInput: Data) in
      try T3DpopKeys.sign(privateKey: privateKey, signingInput: signingInput)
    }

    AsyncFunction("compressText") { (text: String) in
      try (Data(text.utf8) as NSData).compressed(using: .lzfse) as Data
    }

    AsyncFunction("decompressText") { (data: Data) in
      String(bytes: try (data as NSData).decompressed(using: .lzfse) as Data, encoding: .utf8)
    }

    AsyncFunction("presentVideo") { (url: URL, title: String, sourceIdentifier: String, identifier: String, promise: Promise) in
      try self.presentVideo(
        url: url,
        title: title,
        sourceIdentifier: sourceIdentifier,
        identifier: identifier,
        promise: promise
      )
    }.runOnQueue(.main)

    AsyncFunction("presentFile") { (url: URL, title: String, sourceIdentifier: String, identifier: String, promise: Promise) in
      try self.presentFile(url: url, title: title, sourceIdentifier: sourceIdentifier,
                           identifier: identifier, promise: promise)
    }.runOnQueue(.main)

    AsyncFunction("readPdfPageText") { (uri: String, page: Double) -> [String: Any] in
      guard let page = Int(exactly: page), page > 0,
        let cache = self.appContext?.config.cacheDirectory,
        let data = Self.previewPDFData(uri: uri, cache: cache),
        let document = PDFDocument(data: data),
        !document.isEncrypted, !document.isLocked, document.allowsCopying,
        page <= document.pageCount, let pdfPage = document.page(at: page - 1)
      else { throw URLError(.cannotDecodeContentData) }
      let text = pdfPage.string ?? ""
      guard text.utf16.count <= 12_000 else { throw URLError(.dataLengthExceedsMaximum) }
      return ["pageCount": document.pageCount, "text": text]
    }.runOnQueue(DispatchQueue(label: "T3NativeControls.pdfPageText", qos: .userInitiated))

    // A nil URL is still resolving in JS and arrives later through updateFile.
    AsyncFunction("presentFiles") { (urls: [URL?], titles: [String], selectedIndex: Int, sourceIdentifiers: [String], identifier: String, promise: Promise) in
      guard !urls.isEmpty, urls.count == titles.count, urls.count == sourceIdentifiers.count,
        urls.indices.contains(selectedIndex)
      else {
        throw URLError(.badURL)
      }
      // A viewer still animating closed must not block the next one, as Quick Look's error alert did.
      self.imageViewer?.finishImmediately()
      guard self.filePresentation == nil, self.videoPresentation == nil,
        let presenter = self.appContext?.utilities?.currentViewController()
      else { throw URLError(.cannotLoadFromNetwork) }
      let viewer = T3NativeImageViewer(
        identifier: identifier, sources: self.presentationSources, sourceIdentifiers: sourceIdentifiers,
        onFinish: { [weak self] in self?.setFinishedFilePreview(identifier) },
        completion: { [weak self] error in
          if self?.imageViewer?.identifier == identifier { self?.imageViewer = nil }
          if let error { promise.reject(error) } else { promise.resolve(nil) }
        }
      )
      self.imageViewer = viewer
      viewer.present(urls: urls, titles: titles, selectedIndex: selectedIndex, from: presenter)
    }.runOnQueue(.main)

    // A tap can reach JS before the old viewer's close does; this tells it whether that viewer is gone.
    // A presentation main has not started yet reads as still open.
    Function("isFilePreviewFinished") { (identifier: String) -> Bool in
      self.filePreviewActivity.withLock { self.finishedFilePreview == identifier }
    }

    // A nil URL marks the item as one that could not be resolved.
    AsyncFunction("updateFile") { (identifier: String, index: Int, url: URL?) in
      if self.imageViewer?.identifier == identifier { self.imageViewer?.update(index: index, url: url) }
    }.runOnQueue(.main)

    OnDestroy {
      let presentation = self.videoPresentation
      let file = self.filePresentation
      let images = self.imageViewer
      DispatchQueue.main.async {
        presentation?.dismiss()
        file?.dismiss()
        images?.dismiss()
      }
    }

    View(T3PresentationSourceView.self) {
      ViewName("PresentationSource")
      Prop("identifier") { (view: T3PresentationSourceView, identifier: String) in
        view.sources = self.presentationSources
        view.identifier = identifier
      }
    }

    View(T3FrostedCutoutView.self) {
      ViewName("FrostedCutout")
      Prop("cutoutTop") { (view: T3FrostedCutoutView, value: Double) in view.cutoutTop = CGFloat(value) }
      Prop("cutoutWidth") { (view: T3FrostedCutoutView, value: Double) in view.cutoutWidth = CGFloat(value) }
      Prop("cutoutHeight") { (view: T3FrostedCutoutView, value: Double) in view.cutoutHeight = CGFloat(value) }
      Prop("cutoutRadius") { (view: T3FrostedCutoutView, value: Double) in view.cutoutRadius = CGFloat(value) }
      Prop("appearance") { (view: T3FrostedCutoutView, value: String) in view.appearance = value }
    }

    View(T3ContextSheetSizeView.self) {
      ViewName("ContextSheetSize")
      Prop("contentHeight") { (view: T3ContextSheetSizeView, height: Double) in
        view.contentHeight = CGFloat(height)
      }
    }

    AsyncFunction("shareFileFromSource") { (url: URL, title: String, identifier: String, promise: Promise) in
      try self.shareFile(url: url, title: title, sourceIdentifier: identifier, promise: promise)
    }.runOnQueue(.main)

    // Photos names the asset itself, so iOS ignores the Android display name.
    AsyncFunction("saveToMediaLibrary") { (url: URL, mimeType: String, name: String, promise: Promise) in
      Self.saveToMediaLibrary(url: url, mimeType: mimeType, name: name, promise: promise)
    }

    AsyncFunction("hasInstalledWidget") { (kind: String, promise: Promise) in
      WidgetCenter.shared.getCurrentConfigurations { result in
        switch result {
        case .success(let infos):
          promise.resolve(infos.contains { $0.kind == kind || $0.kind.hasSuffix(".\(kind)") })
        case .failure:
          promise.resolve(true)
        }
      }
    }
  }

  // UIKit presenters are main-actor isolated rather than run on the JS thread
  // the macro would otherwise pick.
  @JS
  @MainActor
  func dismissVideo(identifier: String) async {
    dismissVideoPresentation(identifier: identifier)
  }

  // expo-video activates the session for inline playback but never deactivates
  // it. Any other category or mode means another feature (recording) owns it.
  @JS
  @MainActor
  func releaseVideoAudioSession() async {
    // The fullscreen presentation releases the session in its own teardown.
    guard videoPresentation == nil else { return }
    let session = AVAudioSession.sharedInstance()
    guard session.category == .playback, session.mode == .moviePlayback else { return }
    try? session.setActive(false, options: [.notifyOthersOnDeactivation])
  }

  @JS
  @MainActor
  func dismissFile(identifier: String) async {
    dismissFilePresentation(identifier: identifier)
  }

  // Rotates the interface without Simulator menu UI scripting, which CI
  // runners cannot perform (osascript is denied Accessibility access there).
  @JS
  @MainActor
  func applyShowcaseOrientation(orientation: String) async {
    let mask: UIInterfaceOrientationMask = orientation == "landscape" ? .landscapeRight : .portrait
    for case let windowScene as UIWindowScene in UIApplication.shared.connectedScenes {
      windowScene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { error in
        NSLog("T3NativeControls applyShowcaseOrientation(\(orientation)) failed: \(error)")
      }
      for window in windowScene.windows {
        window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
      }
    }
  }

  // Geometry requests can fail before foreground activation; callers retry until bounds match.
  // Use screen bounds because iPadOS floating-window orientation can differ from the captured framebuffer.
  @JS
  @MainActor
  func getInterfaceOrientation() async -> String {
    guard
      let windowScene = UIApplication.shared.connectedScenes
        .compactMap({ $0 as? UIWindowScene })
        .first
    else {
      return "unknown"
    }
    let bounds = windowScene.screen.coordinateSpace.bounds
    return bounds.width > bounds.height ? "landscape" : "portrait"
  }

  @JS
  @MainActor
  func isProtectedDataAvailable() async -> Bool {
    UIApplication.shared.isProtectedDataAvailable
  }

  private func launchArgument(_ flag: String) -> String? {
    let arguments = ProcessInfo.processInfo.arguments
    guard
      let flagIndex = arguments.firstIndex(of: flag),
      arguments.indices.contains(flagIndex + 1)
    else {
      return nil
    }
    return arguments[flagIndex + 1]
  }

  @JS
  func getShowcasePairingUrl() -> String? {
    launchArgument("--showcasePairingUrl")
  }

  @JS
  func getShowcaseScene() -> String? {
    let scenePath = NSHomeDirectory() + "/Library/Caches/T3ShowcaseScene"
    if let storedScene = try? String(contentsOfFile: scenePath, encoding: .utf8)
      .trimmingCharacters(in: .whitespacesAndNewlines), !storedScene.isEmpty {
      return storedScene
    }
    return launchArgument("--showcaseScene")
  }

  // The palette is fixed for the whole capture, so it only ever arrives as a
  // launch argument — unlike the scene, which the runner rewrites in place.
  @JS
  func getShowcaseTheme() -> String? {
    launchArgument("--showcaseTheme")
  }

  @JS
  func getShowcaseOrientation() -> String? {
    launchArgument("--showcaseOrientation")
  }

  @JS
  func prepareShowcaseCapture() {
    for itemClass in [kSecClassGenericPassword, kSecClassInternetPassword] {
      SecItemDelete([kSecClass as String: itemClass] as CFDictionary)
    }
  }

  @JS(.concurrent)
  func markShowcaseReady(scene: String) async {
    let readyPath = NSHomeDirectory() + "/Library/Caches/T3ShowcaseReadyScene"
    try? scene.write(toFile: readyPath, atomically: true, encoding: .utf8)
  }

  private func presentVideo(url: URL, title: String, sourceIdentifier: String, identifier: String, promise: Promise) throws {
    let isPlayableURL = url.isFileURL
      ? FileManager.default.isReadableFile(atPath: url.path)
      : (["https", "http"].contains(url.scheme?.lowercased() ?? "") && url.host != nil)
    guard videoPresentation == nil, filePresentation == nil, imageViewer == nil,
      let presenter = appContext?.utilities?.currentViewController(),
      isPlayableURL
    else {
      throw NSError(
        domain: "T3NativeVideo",
        code: 2,
        userInfo: [NSLocalizedDescriptionKey: "The video preview is no longer available."]
      )
    }
    let presentation = T3NativeVideoPresentation(
      identifier: identifier, url: url, title: title,
      onPlaybackChange: { [weak self] isPlaying in
        self?.sendEvent("videoPlaybackChange", ["identifier": identifier, "isPlaying": isPlaying])
      },
      completion: { [weak self] error in
        self?.videoPresentation = nil
        if let error { promise.reject(error) } else { promise.resolve(nil) }
      }
    )
    videoPresentation = presentation
    presentation.present(from: presenter, sources: presentationSources, sourceIdentifier: sourceIdentifier)
  }

  private func dismissVideoPresentation(identifier: String) {
    if videoPresentation?.identifier == identifier { videoPresentation?.dismiss() }
  }

  private func makeFilePresentation(sourceIdentifier: String, identifier: String,
                                    promise: Promise) throws -> T3NativeFilePresentation {
    guard filePresentation == nil, videoPresentation == nil, imageViewer == nil,
      appContext?.utilities?.currentViewController() != nil
    else { throw URLError(.cannotLoadFromNetwork) }
    let file = T3NativeFilePresentation(
      identifier: identifier, sources: presentationSources, sourceIdentifier: sourceIdentifier,
      onFinish: { [weak self] in self?.setFinishedFilePreview(identifier) },
      completion: { [weak self] error in
        self?.filePresentation = nil
        if let error { promise.reject(error) } else { promise.resolve(nil) }
      }
    )
    filePresentation = file
    return file
  }

  private func setFinishedFilePreview(_ identifier: String) {
    filePreviewActivity.withLock { finishedFilePreview = identifier }
  }

  private func presentFile(url: URL, title: String, sourceIdentifier: String,
                           identifier: String, promise: Promise) throws {
    let file = try makeFilePresentation(sourceIdentifier: sourceIdentifier, identifier: identifier, promise: promise)
    guard let presenter = appContext?.utilities?.currentViewController() else { file.dismiss(); return }
    file.present(url: url, title: title, from: presenter)
  }

  private static func previewPDFData(uri: String, cache: URL) -> Data? {
    guard uri.hasPrefix("file:///"), let url = URL(string: uri, encodingInvalidCharacters: false),
      url.isFileURL, url.query == nil, url.fragment == nil
    else { return nil }

    // Match downloadAttachmentForPreview's exact cache layout before touching the filesystem.
    let root = "t3-attachment-downloads"
    let folder = url.deletingLastPathComponent().lastPathComponent
    let name = url.lastPathComponent
    guard url.path(percentEncoded: false) == "\(cache.path)/\(root)/\(folder)/\(name)",
      folder.range(of: #"\A[0-9]+-[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\z"#,
                   options: .regularExpression) != nil,
      !name.isEmpty, name != ".", name != "..",
      name.rangeOfCharacter(from: CharacterSet(charactersIn: "/\\\0")) == nil
    else { return nil }

    // Pin each component without following links, then check and read the same descriptor.
    let directoryFlags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
    let cacheFD = open(cache.path, directoryFlags)
    guard cacheFD >= 0 else { return nil }
    defer { close(cacheFD) }
    let rootFD = openat(cacheFD, root, directoryFlags)
    guard rootFD >= 0 else { return nil }
    defer { close(rootFD) }
    let folderFD = openat(rootFD, folder, directoryFlags)
    guard folderFD >= 0 else { return nil }
    defer { close(folderFD) }
    let fd = openat(folderFD, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
    guard fd >= 0 else { return nil }
    defer { close(fd) }
    var info = stat()
    guard fstat(fd, &info) == 0, info.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG),
      info.st_nlink == 1,
      info.st_size > 0, info.st_size <= 8 * 1024 * 1024,
      let data = try? FileHandle(fileDescriptor: fd, closeOnDealloc: false)
        .read(upToCount: Int(info.st_size) + 1), data.count == Int(info.st_size)
    else { return nil }
    return data
  }

  private func dismissFilePresentation(identifier: String) {
    if filePresentation?.identifier == identifier { filePresentation?.dismiss() }
    if imageViewer?.identifier == identifier { imageViewer?.dismiss() }
  }

  private static func saveToMediaLibrary(url: URL, mimeType: String, name: String, promise: Promise) {
    let isVideo = mimeType.hasPrefix("video/")
    PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
      guard status == .authorized || status == .limited else {
        promise.reject(NSError(
          domain: "T3NativePhotos",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Allow Matter to add photos in Settings."]
        ))
        return
      }
      PHPhotoLibrary.shared().performChanges({
        let options = PHAssetResourceCreationOptions()
        options.uniformTypeIdentifier = UTType(mimeType: mimeType)?.identifier
        options.originalFilename = name
        PHAssetCreationRequest.forAsset().addResource(
          with: isVideo ? .video : .photo, fileURL: url, options: options)
      }, completionHandler: { saved, error in
        if saved {
          promise.resolve(nil)
        } else {
          promise.reject(error ?? NSError(
            domain: "T3NativePhotos",
            code: 2,
            userInfo: [NSLocalizedDescriptionKey: isVideo ? "Photos could not save this video." : "Photos could not save this image."]
          ))
        }
      })
    }
  }

  private func shareFile(url: URL, title: String, sourceIdentifier: String, promise: Promise) throws {
    guard let presenter = appContext?.utilities?.currentViewController() else {
      throw NSError(
        domain: "T3NativePresentation",
        code: 2,
        userInfo: [NSLocalizedDescriptionKey: "The presenting screen is no longer open."]
      )
    }
    try presentFileShare(
      url: url,
      title: title,
      source: presentationSources.view(for: sourceIdentifier),
      presenter: presenter,
      promise: promise
    )
  }
}

/// Captures the pre-transition window frame on the main thread strictly before React/Fabric
/// mutates transcript layout, eliminating mid-commit scroll/layout jumps inside the staged frame.
@MainActor
private final class T3SidebarTransitionSnapshot {
  static let shared = T3SidebarTransitionSnapshot()

  private struct Entry {
    let view: UIView
    let host: ObjectIdentifier
    let size: CGSize
    let capturedAt: CFTimeInterval
  }

  private var entry: Entry?
  private var cleanup: DispatchWorkItem?

  func capture() {
    guard let host = Self.activeHostView(),
      host.bounds.width > 0, host.bounds.height > 0,
      let snapshot = host.snapshotView(afterScreenUpdates: false)
    else { return }
    snapshot.isUserInteractionEnabled = false
    snapshot.accessibilityElementsHidden = true
    entry = Entry(
      view: snapshot,
      host: ObjectIdentifier(host),
      size: host.bounds.size,
      capturedAt: CACurrentMediaTime()
    )
    cleanup?.cancel()
    let work = DispatchWorkItem { [weak self] in
      self?.entry = nil
      self?.cleanup = nil
    }
    cleanup = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.75, execute: work)
  }

  func consume(for host: UIView) -> UIView? {
    defer {
      entry = nil
      cleanup?.cancel()
      cleanup = nil
    }
    guard let entry,
      entry.host == ObjectIdentifier(host),
      entry.size == host.bounds.size,
      CACurrentMediaTime() - entry.capturedAt < 0.75
    else { return nil }
    return entry.view
  }

  private static func activeHostView() -> UIView? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let active =
      scenes.first(where: { $0.activationState == .foregroundActive })
      ?? scenes.first(where: { $0.activationState == .foregroundInactive })
      ?? scenes.first
    let window = active?.windows.first(where: \.isKeyWindow) ?? active?.windows.first
    return window?.rootViewController?.view
  }
}

/// A single mount's previous frame, taken before UIKit presents the sidebar's new layout.
/// The edge's animated style hides it in the first moving frame.
private final class T3SidebarTransitionView: ExpoView {
  private var previous: UIView?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    previous?.removeFromSuperview()
    previous = nil
    guard let host = window?.rootViewController?.view else { return }
    let frame =
      T3SidebarTransitionSnapshot.shared.consume(for: host)
      ?? host.snapshotView(afterScreenUpdates: false)
    guard let frame else { return }
    frame.isUserInteractionEnabled = false
    frame.accessibilityElementsHidden = true
    frame.frame = convert(host.bounds, from: host)
    addSubview(frame)
    previous = frame
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let host = window?.rootViewController?.view else { return }
    previous?.frame = convert(host.bounds, from: host)
  }
}
