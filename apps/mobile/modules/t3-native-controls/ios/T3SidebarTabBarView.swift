import ExpoModulesCore
import UIKit

private final class WorkspaceTabBar: UITabBar {
  var onContentLayout: ((CGRect) -> Void)?
  var tracksContentLayout = false {
    didSet {
      if !tracksContentLayout {
        lastReportedRow = .null
        lastReportedFrame = .null
      }
    }
  }
  private(set) var lastReportedRow = CGRect.null
  private var lastReportedFrame = CGRect.null

  override func layoutSubviews() {
    super.layoutSubviews()
    guard tracksContentLayout else { return }
    // iOS 26.6 doesn't copy item identifiers onto its tab buttons; the bar holds no other controls.
    let identified = tabButtons(in: self) { $0.accessibilityIdentifier?.hasPrefix("workspace-tab-") == true }
    let candidates = identified.isEmpty ? tabButtons(in: self) { _ in true } : identified
    // Pressing a tab adds a magnified copy of the row for the glass lens, without identifiers.
    // Sizing compose from it leaves compose enlarged until the bar lays out again.
    // The copy is many points larger; the tolerance only absorbs conversion rounding.
    let buttons = candidates.filter {
      let size = convert($0.bounds, from: $0).size
      return abs(size.width - $0.bounds.width) < 1 && abs(size.height - $0.bounds.height) < 1
    }
    let row = buttons.reduce(CGRect.null) { $0.union(convert($1.bounds, from: $1)) }
    guard !row.isNull else { return }
    if lastReportedRow.isNull || !row.equalTo(lastReportedRow) || !frame.equalTo(lastReportedFrame) {
      lastReportedRow = row
      lastReportedFrame = frame
      onContentLayout?(row)
    }
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    invalidateIntrinsicContentSize()
  }

  private func tabButtons(in view: UIView, matching match: (UIView) -> Bool) -> [UIView] {
    view.subviews.filter { !$0.isHidden }.flatMap { subview in
      if subview is UIControl, match(subview) { return [subview] }
      return tabButtons(in: subview, matching: match)
    }
  }
}

final class T3SidebarTabBarView: ExpoView, UITabBarDelegate {
  let onSelectionChange = EventDispatcher()
  let onCompose = EventDispatcher()
  private let tabBar = WorkspaceTabBar()
  private let composeButton = UIButton(type: .system)
  private lazy var tabBarTrailing = tabBar.trailingAnchor.constraint(equalTo: trailingAnchor)
  private var itemsByTab: [String: UITabBarItem] = [:]
  private let disabledPointerInteractions = NSHashTable<UIPointerInteraction>.weakObjects()
  var tabs = ["threads", "github", "usage", "settings"] {
    didSet { if tabs != oldValue { updateItems() } }
  }
  var selectedTab = "threads" { didSet { updateSelection() } }
  var tabLabels: [String: String] = [:] {
    didSet {
      itemsByTab.forEach { tab, item in
        if let label = tabLabels[tab] {
          item.accessibilityLabel = label
        }
      }
    }
  }
  var selectedColor: UIColor = .systemBlue {
    didSet {
      tabBar.tintColor = selectedColor
      updateComposeAccent()
    }
  }
  var compact = false {
    didSet {
      tabBarTrailing.constant = 0
      tabBar.setNeedsLayout()
    }
  }
  var showsCompose = false {
    didSet {
      composeButton.isHidden = !showsCompose
      tabBar.tracksContentLayout = showsCompose
      tabBarTrailing.constant = 0
      setNeedsLayout()
      tabBar.setNeedsLayout()
    }
  }
  var composeLabel = "" {
    didSet { composeButton.accessibilityLabel = composeLabel }
  }
  var appearance = "light" {
    didSet { overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    tabBar.itemPositioning = .fill
    // iPad's regular bar uses a compressed inline row even with fill positioning.
    // This floating sidebar control needs the same full-size items as a phone bar.
    if #available(iOS 17.0, *) {
      tabBar.traitOverrides.horizontalSizeClass = .compact
    }
    tabBar.delegate = self
    tabBar.translatesAutoresizingMaskIntoConstraints = false
    addSubview(tabBar)
    NSLayoutConstraint.activate([
      tabBar.leadingAnchor.constraint(equalTo: leadingAnchor),
      tabBarTrailing,
      tabBar.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    // UIKit's floating row changes with window geometry. Follow its laid-out items
    // instead of estimating their position from a second set of safe-area updates.
    tabBar.onContentLayout = { [weak self] frame in self?.layoutCompose(alongside: frame) }
    composeButton.addAction(UIAction { [weak self] _ in self?.onCompose() }, for: .touchUpInside)
    composeButton.isHidden = true
    addSubview(composeButton)
    configureCompose()
    prepareItems()
    updateItems()
  }

  private func configureCompose() {
    var configuration: UIButton.Configuration
    if #available(iOS 26.0, *) {
      configuration = .prominentGlass()
    } else {
      configuration = .filled()
    }
    configuration.cornerStyle = .capsule
    configuration.baseBackgroundColor = selectedColor
    configuration.baseForegroundColor = .white
    configuration.image = tabIcon(UIImage(systemName: "square.and.pencil"))
    composeButton.configuration = configuration
  }

  private func updateComposeAccent() {
    guard var configuration = composeButton.configuration else { return }
    configuration.baseBackgroundColor = selectedColor
    composeButton.configuration = configuration
  }

  private func githubOctocatIcon() -> UIImage {
    // 24x24 GitHub Octocat vector path rendered as a template image so UIKit tints it like SF Symbols.
    let size = CGSize(width: 24, height: 24)
    return UIGraphicsImageRenderer(size: size).image { ctx in
      let cg = ctx.cgContext
      cg.setFillColor(UIColor.black.cgColor)
      let path = UIBezierPath()
      // Outer circular silhouette with bottom notch matching the classic Octocat mark.
      path.move(to: CGPoint(x: 12.0, y: 1.5))
      path.addCurve(
        to: CGPoint(x: 1.5, y: 12.26),
        controlPoint1: CGPoint(x: 6.2, y: 1.5),
        controlPoint2: CGPoint(x: 1.5, y: 6.32)
      )
      path.addCurve(
        to: CGPoint(x: 8.68, y: 22.48),
        controlPoint1: CGPoint(x: 1.5, y: 17.02),
        controlPoint2: CGPoint(x: 4.5, y: 21.05)
      )
      path.addCurve(
        to: CGPoint(x: 9.38, y: 21.82),
        controlPoint1: CGPoint(x: 9.2, y: 22.58),
        controlPoint2: CGPoint(x: 9.38, y: 22.25)
      )
      path.addCurve(
        to: CGPoint(x: 9.36, y: 19.86),
        controlPoint1: CGPoint(x: 9.38, y: 21.48),
        controlPoint2: CGPoint(x: 9.36, y: 20.6)
      )
      path.addCurve(
        to: CGPoint(x: 5.5, y: 18.2),
        controlPoint1: CGPoint(x: 6.44, y: 20.51),
        controlPoint2: CGPoint(x: 5.82, y: 18.42)
      )
      path.addCurve(
        to: CGPoint(x: 4.28, y: 16.9),
        controlPoint1: CGPoint(x: 5.02, y: 16.96),
        controlPoint2: CGPoint(x: 4.33, y: 16.95)
      )
      path.addCurve(
        to: CGPoint(x: 5.4, y: 16.98),
        controlPoint1: CGPoint(x: 3.3, y: 16.22),
        controlPoint2: CGPoint(x: 4.36, y: 16.24)
      )
      path.addCurve(
        to: CGPoint(x: 7.12, y: 18.68),
        controlPoint1: CGPoint(x: 6.46, y: 17.06),
        controlPoint2: CGPoint(x: 7.02, y: 18.1)
      )
      path.addCurve(
        to: CGPoint(x: 9.42, y: 19.44),
        controlPoint1: CGPoint(x: 8.12, y: 20.42),
        controlPoint2: CGPoint(x: 9.74, y: 19.92)
      )
      path.addCurve(
        to: CGPoint(x: 10.18, y: 17.74),
        controlPoint1: CGPoint(x: 9.52, y: 18.7),
        controlPoint2: CGPoint(x: 9.8, y: 18.18)
      )
      path.addCurve(
        to: CGPoint(x: 5.38, y: 12.4),
        controlPoint1: CGPoint(x: 7.85, y: 17.48),
        controlPoint2: CGPoint(x: 5.38, y: 16.54)
      )
      path.addCurve(
        to: CGPoint(x: 6.46, y: 9.44),
        controlPoint1: CGPoint(x: 5.38, y: 11.2),
        controlPoint2: CGPoint(x: 5.8, y: 10.22)
      )
      path.addCurve(
        to: CGPoint(x: 6.56, y: 6.52),
        controlPoint1: CGPoint(x: 6.35, y: 9.17),
        controlPoint2: CGPoint(x: 5.99, y: 8.08)
      )
      path.addCurve(
        to: CGPoint(x: 9.45, y: 7.64),
        controlPoint1: CGPoint(x: 6.56, y: 6.52),
        controlPoint2: CGPoint(x: 7.44, y: 6.23)
      )
      path.addCurve(
        to: CGPoint(x: 12.0, y: 7.28),
        controlPoint1: CGPoint(x: 10.29, y: 7.4),
        controlPoint2: CGPoint(x: 11.15, y: 7.28)
      )
      path.addCurve(
        to: CGPoint(x: 14.55, y: 7.64),
        controlPoint1: CGPoint(x: 12.85, y: 7.28),
        controlPoint2: CGPoint(x: 13.71, y: 7.4)
      )
      path.addCurve(
        to: CGPoint(x: 17.44, y: 6.52),
        controlPoint1: CGPoint(x: 16.56, y: 6.23),
        controlPoint2: CGPoint(x: 17.44, y: 6.52)
      )
      path.addCurve(
        to: CGPoint(x: 17.54, y: 9.44),
        controlPoint1: CGPoint(x: 18.01, y: 8.08),
        controlPoint2: CGPoint(x: 17.65, y: 9.17)
      )
      path.addCurve(
        to: CGPoint(x: 18.62, y: 12.4),
        controlPoint1: CGPoint(x: 18.2, y: 10.22),
        controlPoint2: CGPoint(x: 18.62, y: 11.2)
      )
      path.addCurve(
        to: CGPoint(x: 13.8, y: 17.72),
        controlPoint1: CGPoint(x: 18.62, y: 16.56),
        controlPoint2: CGPoint(x: 16.14, y: 17.48)
      )
      path.addCurve(
        to: CGPoint(x: 14.64, y: 20.68),
        controlPoint1: CGPoint(x: 14.26, y: 18.14),
        controlPoint2: CGPoint(x: 14.64, y: 18.96)
      )
      path.addLine(to: CGPoint(x: 14.62, y: 21.82))
      path.addCurve(
        to: CGPoint(x: 15.32, y: 22.48),
        controlPoint1: CGPoint(x: 14.62, y: 22.25),
        controlPoint2: CGPoint(x: 14.8, y: 22.58)
      )
      path.addCurve(
        to: CGPoint(x: 22.5, y: 12.26),
        controlPoint1: CGPoint(x: 19.5, y: 21.05),
        controlPoint2: CGPoint(x: 22.5, y: 17.02)
      )
      path.addCurve(
        to: CGPoint(x: 12.0, y: 1.5),
        controlPoint1: CGPoint(x: 22.5, y: 6.32),
        controlPoint2: CGPoint(x: 17.8, y: 1.5)
      )
      path.close()
      path.fill()
    }.withRenderingMode(.alwaysTemplate)
  }

  private func prepareItems() {
    let iconBundle = Bundle(for: Self.self).url(forResource: "T3NativeControlIcons", withExtension: "bundle").flatMap(Bundle.init(url:))
    let pullRequestIcon = UIImage(named: "pull-request", in: iconBundle, compatibleWith: nil)?.withRenderingMode(.alwaysTemplate)
    let githubIcon = githubOctocatIcon()
    let labels = [
      "threads": "Chats", "github": "GitHub", "pullRequests": "PRs", "issues": "Issues",
      "machines": "Machines", "workflows": "Workflows", "usage": "Usage", "settings": "Settings",
    ]
    let issueIcon = UIImage(named: "issue", in: iconBundle, compatibleWith: nil)?.withRenderingMode(.alwaysTemplate)
    let symbols = [
      "threads": "text.bubble", "github": "chevron.left.forwardslash.chevron.right",
      "machines": "desktopcomputer", "workflows": "point.3.connected.trianglepath.dotted",
      "usage": "chart.bar.xaxis", "settings": "gearshape",
    ]
    for (tab, label) in labels {
      let icon =
        tab == "github"
        ? githubIcon
        : tab == "pullRequests"
          ? pullRequestIcon
          : tab == "issues"
            ? issueIcon
            : UIImage(systemName: symbols[tab] ?? "circle")
      let item = UITabBarItem(title: label, image: tabIcon(icon), tag: 0)
      item.accessibilityLabel = tabLabels[tab] ?? label
      item.accessibilityIdentifier = "workspace-tab-\(tab)"
      if tab == "threads" { item.selectedImage = tabIcon(UIImage(systemName: "text.bubble.fill")) }
      itemsByTab[tab] = item
    }
  }

  private func updateItems() {
    tabBar.items = tabs.enumerated().compactMap { index, tab in
      guard let item = itemsByTab[tab] else { return nil }
      item.tag = index
      return item
    }
    updateSelection()
  }

  private func layoutCompose(alongside frame: CGRect) {
    guard showsCompose, frame.height > 0 else { return }
    let row = convert(frame, from: tabBar)
    let size: CGFloat = 56
    let x = min(bounds.width - size - 8, row.maxX - size - 2)
    let y = row.minY - size - 16
    composeButton.frame = CGRect(x: max(8, x), y: max(0, y), width: size, height: size)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if showsCompose, !tabBar.lastReportedRow.isNull {
      layoutCompose(alongside: tabBar.lastReportedRow)
    }
  }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    if showsCompose, !composeButton.isHidden,
       composeButton.frame.insetBy(dx: -4, dy: -4).contains(point) {
      return true
    }
    return tabBar.frame.contains(point)
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if showsCompose, !composeButton.isHidden,
       let target = composeButton.hitTest(convert(point, to: composeButton), with: event) {
      return target
    }
    return tabBar.hitTest(convert(point, to: tabBar), with: event)
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    // UIKit's floating UITabBar leaves its pointer interaction's hover driver active after the bar
    // leaves the window; the next hover update builds UIPreviewTarget(container: tabBar) and aborts.
    if newWindow == nil {
      disableTabBarPointerInteractions()
    }
    super.willMove(toWindow: newWindow)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      restorePointerInteractions()
    } else {
      disableTabBarPointerInteractions()
    }
    updateSelection()
  }

  private func disableTabBarPointerInteractions() {
    for case let interaction as UIPointerInteraction in tabBar.interactions {
      disablePointerInteraction(interaction)
    }
  }

  private func disablePointerInteraction(_ interaction: UIPointerInteraction) {
    guard interaction.isEnabled else { return }
    interaction.isEnabled = false
    disabledPointerInteractions.add(interaction)
  }

  private func restorePointerInteractions() {
    // Skip interactions UIKit removed or moved while the bar was detached.
    for interaction in disabledPointerInteractions.allObjects where interaction.view === tabBar {
      interaction.isEnabled = true
    }
    disabledPointerInteractions.removeAllObjects()
  }

  // Give symbols and bitmap assets the same image box; UIKit otherwise scales symbols independently.
  private func tabIcon(_ image: UIImage?) -> UIImage? {
    guard let image, image.size.width > 0, image.size.height > 0 else { return nil }
    let canvas = CGSize(width: 24, height: 24)
    let scale = min(21 / image.size.width, 21 / image.size.height)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    return UIGraphicsImageRenderer(size: canvas).image { _ in
      image.draw(in: CGRect(x: (canvas.width - size.width) / 2, y: (canvas.height - size.height) / 2, width: size.width, height: size.height))
    }.withRenderingMode(.alwaysTemplate)
  }

  private func updateSelection() {
    guard let item = itemsByTab[selectedTab], tabBar.items?.contains(item) == true else { return }
    guard tabBar.selectedItem !== item else { return }
    tabBar.selectedItem = item
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    guard tabs.indices.contains(item.tag) else { return }
    onSelectionChange(["tab": tabs[item.tag]])
  }
}
