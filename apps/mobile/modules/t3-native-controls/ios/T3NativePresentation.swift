import ExpoModulesCore
import UIKit

final class T3PresentationSources {
  private class Entry {
    weak var view: UIView?
    init(_ view: UIView) { self.view = view }
  }

  /// The same file embedded twice registers twice; removing one copy keeps the other.
  private var entries: [String: [Entry]] = [:]

  func register(_ view: UIView, identifier: String) {
    var list = (entries[identifier] ?? []).filter { $0.view != nil && $0.view !== view }
    list.append(Entry(view))
    entries[identifier] = list
  }

  func remove(_ view: UIView, identifier: String) {
    let list = (entries[identifier] ?? []).filter { $0.view != nil && $0.view !== view }
    entries[identifier] = list.isEmpty ? nil : list
  }

  func view(for identifier: String) -> UIView? {
    let attached = (entries[identifier] ?? []).compactMap(\.view).filter { $0.window != nil }
    // Prefer an on-screen copy, the latest first; use the child bounds, not the wrapper's stretched ones.
    let source = attached.last(where: { view in
      guard let window = view.window else { return false }
      return window.bounds.intersects(view.convert(view.bounds, to: window))
    }) ?? attached.last
    guard let child = source?.subviews.first, child.window != nil else { return nil }
    return child
  }
}

final class T3PresentationSourceView: ExpoView {
  weak var sources: T3PresentationSources?
  var identifier = "" {
    didSet {
      sources?.remove(self, identifier: oldValue)
      if !identifier.isEmpty { sources?.register(self, identifier: identifier) }
    }
  }

  deinit {
    sources?.remove(self, identifier: identifier)
  }
}

final class T3ContextSheetSizeView: ExpoView {
  var contentHeight: CGFloat = 0 {
    didSet { updateSheet() }
  }
  private weak var configuredSheet: UISheetPresentationController?
  private var appliedHeight: CGFloat = 0

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // The modal's presentation controller is attached after the content view.
    DispatchQueue.main.async { [weak self] in self?.updateSheet() }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updateSheet()
  }

  private func updateSheet() {
    guard window != nil, contentHeight > 0 else { return }
    var responder: UIResponder? = self
    while let current = responder {
      if let controller = current as? UIViewController,
         controller.presentingViewController != nil,
         let sheet = controller.sheetPresentationController {
        guard configuredSheet !== sheet || abs(appliedHeight - contentHeight) > 1 else { return }
        configuredSheet = sheet
        appliedHeight = contentHeight
        let height = contentHeight
        let identifier = UISheetPresentationController.Detent.Identifier("t3-context-content")
        sheet.animateChanges {
          sheet.detents = [.custom(identifier: identifier) { context in
            min(height, context.maximumDetentValue * 0.92)
          }]
          sheet.selectedDetentIdentifier = identifier
          sheet.prefersGrabberVisible = true
          sheet.prefersScrollingExpandsWhenScrolledToEdge = false
        }
        return
      }
      responder = current.next
    }
  }
}

func presentFileShare(
  url: URL,
  title: String,
  source: UIView?,
  presenter: UIViewController,
  promise: Promise
) throws {
  try presentFilesShare(
    urls: [url],
    title: title,
    source: source,
    presenter: presenter,
    promise: promise,
    resolveCompleted: false
  )
}

func presentFilesShare(
  urls: [URL],
  title: String,
  source: UIView?,
  presenter: UIViewController,
  promise: Promise,
  resolveCompleted: Bool = false
) throws {
  guard !urls.isEmpty,
    urls.allSatisfy({ $0.isFileURL && FileManager.default.isReadableFile(atPath: $0.path) })
  else {
    throw NSError(
      domain: "T3NativePresentation",
      code: 1,
      userInfo: [NSLocalizedDescriptionKey: "The file is no longer available."]
    )
  }

  guard presenter.presentedViewController == nil,
    !presenter.isBeingDismissed,
    !presenter.isBeingPresented
  else {
    throw NSError(
      domain: "T3NativePresentation",
      code: 3,
      userInfo: [NSLocalizedDescriptionKey: "Another sheet is already open."]
    )
  }

  let attachedSource = source?.window != nil ? source : nil
  guard let origin = attachedSource ?? presenter.view, origin.window != nil else {
    throw NSError(
      domain: "T3NativePresentation",
      code: 2,
      userInfo: [NSLocalizedDescriptionKey: "The presenting screen is no longer open."]
    )
  }

  let activity = UIActivityViewController(activityItems: urls, applicationActivities: nil)
  activity.title = title
  activity.overrideUserInterfaceStyle = attachedSource?.traitCollection.userInterfaceStyle
    ?? presenter.traitCollection.userInterfaceStyle
  var settled = false
  activity.completionWithItemsHandler = { activityType, completed, _, _ in
    guard !settled else { return }
    // On iOS 13+, cancelling an action extension calls completionWithItemsHandler with
    // completed == false and a non-nil activityType while the share sheet stays open.
    // Wait until the share completes or the sheet itself is dismissed (activityType == nil).
    guard completed || activityType == nil else { return }
    settled = true
    if resolveCompleted {
      promise.resolve(completed)
    } else {
      promise.resolve(nil)
    }
  }
  if presenter.traitCollection.userInterfaceIdiom == .pad {
    activity.popoverPresentationController?.sourceView = origin
    activity.popoverPresentationController?.sourceRect = attachedSource?.bounds
      ?? CGRect(x: origin.bounds.midX, y: origin.bounds.midY, width: 1, height: 1)
  } else {
    // Let UIKit adapt the remote share scene to the phone, not an anchored popover.
    activity.modalPresentationStyle = .automatic
  }
  presenter.present(activity, animated: true)
}
