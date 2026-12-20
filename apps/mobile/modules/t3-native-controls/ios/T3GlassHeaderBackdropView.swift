import ExpoModulesCore
import UIKit

/// Pinned curved Liquid Glass header slab for iOS.
/// Top-left and top-right corners automatically match the physical iPhone display corner radius
/// (or modal sheet corners) via iOS 26+ `UICornerRadius.containerConcentric()`, while bottom corners
/// follow the user's Appearance header corner radius preference.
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

  var bottomCornerRadius: Double = 28 {
    didSet {
      if bottomCornerRadius != oldValue {
        updateCorners()
      }
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    backgroundColor = .clear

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
    rimView.layer.borderWidth = 1.0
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
    rimView.frame = bounds
  }

  private func updateAppearance() {
    overrideUserInterfaceStyle = isDark ? .dark : .light
    if #available(iOS 26.0, *) {
      let effect = UIGlassEffect(style: .clear)
      effect.tintColor = isDark
        ? UIColor(red: 8.0 / 255.0, green: 12.0 / 255.0, blue: 22.0 / 255.0, alpha: 0.14)
        : UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.42)
      glassView.effect = effect
    } else {
      glassView.effect = UIBlurEffect(style: isDark ? .systemChromeMaterialDark : .systemChromeMaterialLight)
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if isDark {
      // Solid OLED black from top through the Dynamic Island / notch, feathering smoothly into glass.
      gradientLayer.colors = [
        UIColor(red: 0, green: 0, blue: 0, alpha: 1.0).cgColor,
        UIColor(red: 0, green: 0, blue: 0, alpha: 1.0).cgColor,
        UIColor(red: 3.0 / 255.0, green: 6.0 / 255.0, blue: 14.0 / 255.0, alpha: 0.82).cgColor,
        UIColor(red: 8.0 / 255.0, green: 12.0 / 255.0, blue: 24.0 / 255.0, alpha: 0.44).cgColor,
        UIColor(red: 12.0 / 255.0, green: 18.0 / 255.0, blue: 32.0 / 255.0, alpha: 0.18).cgColor,
      ]
      gradientLayer.locations = [0.0, 0.48, 0.68, 0.86, 1.0]
      rimView.layer.borderColor = UIColor(white: 1.0, alpha: 0.16).cgColor
    } else {
      gradientLayer.colors = [
        UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.96).cgColor,
        UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.90).cgColor,
        UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 1.0, alpha: 0.68).cgColor,
        UIColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.34).cgColor,
      ]
      gradientLayer.locations = [0.0, 0.45, 0.76, 1.0]
      rimView.layer.borderColor = UIColor(
        red: 17.0 / 255.0,
        green: 17.0 / 255.0,
        blue: 20.0 / 255.0,
        alpha: 0.12
      ).cgColor
    }
    CATransaction.commit()
  }

  private func updateCorners() {
    let clampedBottom = max(0, bottomCornerRadius)
    if #available(iOS 26.0, *) {
      let config = UICornerConfiguration.uniformEdges(
        topRadius: .containerConcentric(minimum: 0),
        bottomRadius: .fixed(clampedBottom)
      )
      glassContainer.cornerConfiguration = config
      rimView.cornerConfiguration = config
    } else {
      let mask: CACornerMask = [.layerMinXMaxYCorner, .layerMaxXMaxYCorner]
      glassContainer.layer.cornerCurve = .continuous
      glassContainer.layer.cornerRadius = CGFloat(clampedBottom)
      glassContainer.layer.maskedCorners = mask
      rimView.layer.cornerCurve = .continuous
      rimView.layer.cornerRadius = CGFloat(clampedBottom)
      rimView.layer.maskedCorners = mask
    }
  }
}
