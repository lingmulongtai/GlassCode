import ExpoModulesCore
import UIKit

/// Pinned curved Liquid Glass header slab for iOS and iPadOS.
/// Outer top corners concentrically match the display or window corners via iOS 26+
/// `UICornerRadius.containerConcentric()`, while split-pane inner edges flatten flush
/// against adjacent columns and hide the touching border seam.
final class T3GlassHeaderBackdropView: ExpoView {
  private let glassContainer = UIView()
  private let glassView = UIVisualEffectView(effect: nil)
  private let gradientLayer = CAGradientLayer()
  private let rimView = UIView()

  var isDark = true {
    didSet {
      if isDark != oldValue {
        updateAppearance()
      }
    }
  }

  private var hasCustomBottomLeftRadius = false
  private var hasCustomBottomRightRadius = false

  var bottomCornerRadius: Double = 28 {
    didSet {
      if bottomCornerRadius != oldValue {
        if !hasCustomBottomLeftRadius {
          bottomLeftCornerRadius = bottomCornerRadius
        }
        if !hasCustomBottomRightRadius {
          bottomRightCornerRadius = bottomCornerRadius
        }
      }
    }
  }

  var bottomLeftCornerRadius: Double = 28 {
    didSet {
      hasCustomBottomLeftRadius = true
      if bottomLeftCornerRadius != oldValue {
        updateCorners()
      }
    }
  }

  var bottomRightCornerRadius: Double = 28 {
    didSet {
      hasCustomBottomRightRadius = true
      if bottomRightCornerRadius != oldValue {
        updateCorners()
      }
    }
  }

  var touchingLeftEdge = false {
    didSet {
      if touchingLeftEdge != oldValue {
        updateCorners()
        setNeedsLayout()
      }
    }
  }

  var touchingRightEdge = false {
    didSet {
      if touchingRightEdge != oldValue {
        updateCorners()
        setNeedsLayout()
      }
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    backgroundColor = .clear
    clipsToBounds = true

    glassContainer.isUserInteractionEnabled = false
    glassContainer.backgroundColor = .clear
    glassContainer.clipsToBounds = true
    addSubview(glassContainer)

    glassView.isUserInteractionEnabled = false
    glassContainer.addSubview(glassView)

    gradientLayer.startPoint = CGPoint(x: 0.5, y: 0.0)
    gradientLayer.endPoint = CGPoint(x: 0.5, y: 1.0)
    glassContainer.layer.addSublayer(gradientLayer)

    rimView.isUserInteractionEnabled = false
    rimView.backgroundColor = .clear
    rimView.layer.borderWidth = 0.5
    addSubview(rimView)

    updateAppearance()
    updateCorners()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    glassContainer.frame = bounds
    glassView.frame = glassContainer.bounds
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    gradientLayer.frame = glassContainer.bounds
    CATransaction.commit()
    let leftExtend: CGFloat = touchingLeftEdge ? 1 : 0
    let rightExtend: CGFloat = touchingRightEdge ? 1 : 0
    rimView.frame = CGRect(
      x: -leftExtend,
      y: 0,
      width: bounds.width + leftExtend + rightExtend,
      height: bounds.height
    )
  }

  private func updateAppearance() {
    overrideUserInterfaceStyle = isDark ? .dark : .light
    let isPad = UIDevice.current.userInterfaceIdiom == .pad
    if #available(iOS 26.0, *) {
      let effect = UIGlassEffect(style: .clear)
      effect.tintColor = isDark
        ? UIColor(red: 8.0 / 255.0, green: 12.0 / 255.0, blue: 22.0 / 255.0, alpha: 0.18)
        : UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.42)
      glassView.effect = effect
    } else {
      glassView.effect = UIBlurEffect(style: isDark ? .systemChromeMaterialDark : .systemChromeMaterialLight)
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if isDark {
      if isPad {
        // Match Android GlassTopBar vertical scrim: deep black top edge feathering smoothly into clear glass.
        gradientLayer.colors = [
          UIColor(red: 0, green: 0, blue: 0, alpha: 1.0).cgColor,
          UIColor(red: 0, green: 0, blue: 0, alpha: 0.97).cgColor,
          UIColor(red: 2.0 / 255.0, green: 4.0 / 255.0, blue: 10.0 / 255.0, alpha: 0.74).cgColor,
          UIColor(red: 6.0 / 255.0, green: 10.0 / 255.0, blue: 20.0 / 255.0, alpha: 0.14).cgColor,
        ]
        gradientLayer.locations = [0.0, 0.32, 0.70, 1.0]
      } else {
        // Solid OLED black through the Dynamic Island / notch, matching Android GlassTopBar's strong scrim.
        gradientLayer.colors = [
          UIColor(red: 0, green: 0, blue: 0, alpha: 1.0).cgColor,
          UIColor(red: 0, green: 0, blue: 0, alpha: 1.0).cgColor,
          UIColor(red: 2.0 / 255.0, green: 4.0 / 255.0, blue: 10.0 / 255.0, alpha: 0.90).cgColor,
          UIColor(red: 4.0 / 255.0, green: 8.0 / 255.0, blue: 16.0 / 255.0, alpha: 0.56).cgColor,
          UIColor(red: 6.0 / 255.0, green: 10.0 / 255.0, blue: 20.0 / 255.0, alpha: 0.18).cgColor,
        ]
        gradientLayer.locations = [0.0, 0.44, 0.68, 0.86, 1.0]
      }
      rimView.layer.borderColor = UIColor(white: 1.0, alpha: 0.08).cgColor
    } else {
      if isPad {
        gradientLayer.colors = [
          UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.94).cgColor,
          UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.86).cgColor,
          UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.58).cgColor,
          UIColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.22).cgColor,
        ]
        gradientLayer.locations = [0.0, 0.34, 0.72, 1.0]
      } else {
        gradientLayer.colors = [
          UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.96).cgColor,
          UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.90).cgColor,
          UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.68).cgColor,
          UIColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.34).cgColor,
        ]
        gradientLayer.locations = [0.0, 0.45, 0.76, 1.0]
      }
      rimView.layer.borderColor = UIColor(
        red: 17.0 / 255.0,
        green: 17.0 / 255.0,
        blue: 20.0 / 255.0,
        alpha: 0.08
      ).cgColor
    }
    CATransaction.commit()
  }

  private func updateCorners() {
    let clampedBottomLeft = max(0, bottomLeftCornerRadius)
    let clampedBottomRight = max(0, bottomRightCornerRadius)
    if #available(iOS 26.0, *) {
      let config = UICornerConfiguration.corners(
        topLeftRadius: touchingLeftEdge ? .fixed(0) : .containerConcentric(minimum: 0),
        topRightRadius: touchingRightEdge ? .fixed(0) : .containerConcentric(minimum: 0),
        bottomLeftRadius: .fixed(clampedBottomLeft),
        bottomRightRadius: .fixed(clampedBottomRight)
      )
      glassContainer.cornerConfiguration = config
      rimView.cornerConfiguration = config
    } else {
      var mask: CACornerMask = []
      if clampedBottomLeft > 0 { mask.insert(.layerMinXMaxYCorner) }
      if clampedBottomRight > 0 { mask.insert(.layerMaxXMaxYCorner) }
      let radius = CGFloat(max(clampedBottomLeft, clampedBottomRight))
      glassContainer.layer.cornerCurve = .continuous
      glassContainer.layer.cornerRadius = radius
      glassContainer.layer.maskedCorners = mask
      rimView.layer.cornerCurve = .continuous
      rimView.layer.cornerRadius = radius
      rimView.layer.maskedCorners = mask
    }
  }
}
