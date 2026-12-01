package expo.modules.t3liquidglass

import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues
import java.io.File
import java.net.URI

class T3LiquidGlassModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())

  @Volatile
  private var pendingPagerPosition: Float = -1f

  private val applyPagerPositionRunnable = Runnable {
    T3GlassRuntimeState.updateLivePagerPosition(pendingPagerPosition)
  }

  override fun definition() = ModuleDefinition {
    Name("T3LiquidGlass")

    Function("getCapabilities") {
      mapOf(
        "apiLevel" to Build.VERSION.SDK_INT,
        "supportsRefraction" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU),
        "supportsBlur" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S),
        "deviceModel" to "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
      )
    }

    AsyncFunction("setGlassStyle") { styleJson: String ->
      T3GlassRuntimeState.updateStyle(GlassStyle.fromJson(styleJson))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setAnimationSpeed") { speed: Float ->
      T3GlassRuntimeState.updateAnimationSpeed(speed)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setHapticsEnabled") { enabled: Boolean ->
      T3GlassRuntimeState.updateHapticsEnabled(enabled)
    }.runOnQueue(Queues.MAIN)

    Function("setPagerPosition") { position: Float ->
      pendingPagerPosition = position
      if (Looper.myLooper() == Looper.getMainLooper()) {
        T3GlassRuntimeState.updateLivePagerPosition(position)
      } else {
        mainHandler.removeCallbacks(applyPagerPositionRunnable)
        mainHandler.post(applyPagerPositionRunnable)
      }
    }

    AsyncFunction("triggerSegmentTick") {
      GlobalGlassHaptics.gate.performOnView(appContext.currentActivity?.window?.decorView)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("openApkInstaller") { fileUri: String ->
      val activity = appContext.currentActivity ?: error("The app is not active.")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
        val permIntent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          android.net.Uri.parse("package:${activity.packageName}"),
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.startActivity(permIntent)
        return@AsyncFunction "needs-permission"
      }
      val file = File(URI(fileUri)).canonicalFile
      require(file.isFile && file.name.endsWith(".apk", ignoreCase = true)) {
        "Downloaded APK file is missing."
      }
      val contentUri = FileProvider.getUriForFile(
        activity,
        "${activity.packageName}.FileSystemFileProvider",
        file,
      )
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      activity.startActivity(intent)
      "launched"
    }.runOnQueue(Queues.MAIN)

    View(T3GlassWallpaperView::class) {
      Name("T3GlassWallpaperView")
      Prop("dark") { view: T3GlassWallpaperView, value: Boolean -> view.dark = value }
      Prop("wallpaperEnabled") { view: T3GlassWallpaperView, value: Boolean -> view.wallpaperEnabled = value }
      Prop("imageUri") { view: T3GlassWallpaperView, value: String? -> view.imageUri = value }
    }

    View(T3GlassBackdropScopeView::class) {
      Name("T3GlassBackdropScopeView")
      Prop("active") { view: T3GlassBackdropScopeView, value: Boolean -> view.active = value }
    }

    View(T3GlassSurfaceView::class) {
      Name("T3GlassSurfaceView")
      Prop("tuningGroup") { view: T3GlassSurfaceView, value: String? ->
        view.tuningGroup = GlassSurfaceGroup.fromKey(value)
      }
      Prop("backdropChannel") { view: T3GlassSurfaceView, value: String? ->
        view.backdropChannel = GlassBackdropChannel.fromKey(value)
      }
      Prop("nested") { view: T3GlassSurfaceView, value: Boolean -> view.nested = value }
      Prop("headerScrim") { view: T3GlassSurfaceView, value: Boolean -> view.headerScrim = value }
      Prop("allowAsymmetricCorners") { view: T3GlassSurfaceView, value: Boolean ->
        view.allowAsymmetricCorners = value
      }
      Prop("cornerRadius") { view: T3GlassSurfaceView, value: Float -> view.cornerRadiusDp = value }
      Prop("topLeftRadius") { view: T3GlassSurfaceView, value: Float? -> view.topLeftRadiusDp = value }
      Prop("topRightRadius") { view: T3GlassSurfaceView, value: Float? -> view.topRightRadiusDp = value }
      Prop("bottomRightRadius") { view: T3GlassSurfaceView, value: Float? -> view.bottomRightRadiusDp = value }
      Prop("bottomLeftRadius") { view: T3GlassSurfaceView, value: Float? -> view.bottomLeftRadiusDp = value }
      Prop("tintColor") { view: T3GlassSurfaceView, value: Int -> view.tintColor = value }
      Prop("fallbackColor") { view: T3GlassSurfaceView, value: Int -> view.fallbackColor = value }
      Prop("rimColor") { view: T3GlassSurfaceView, value: Int -> view.rimColor = value }
      Prop("blurRadius") { view: T3GlassSurfaceView, value: Float -> view.blurRadiusDp = value }
      Prop("refraction") { view: T3GlassSurfaceView, value: Float -> view.refraction = value }
      Prop("dispersion") { view: T3GlassSurfaceView, value: Float -> view.dispersion = value }
      Prop("bendReachScale") { view: T3GlassSurfaceView, value: Float -> view.bendReachScale = value }
      Prop("shaderRimShine") { view: T3GlassSurfaceView, value: Float -> view.shaderRimShine = value }
      Prop("saturation") { view: T3GlassSurfaceView, value: Float -> view.saturation = value }
    }

    View(T3GlassSwitchView::class) {
      Name("T3GlassSwitchView")
      Prop("value") { view: T3GlassSwitchView, value: Boolean -> view.checked = value }
      Prop("enabled") { view: T3GlassSwitchView, value: Boolean -> view.controlEnabled = value }
      Prop("dark") { view: T3GlassSwitchView, value: Boolean -> view.dark = value }
      Events("onValueChange")
    }

    View(T3GlassSliderView::class) {
      Name("T3GlassSliderView")
      Prop("value") { view: T3GlassSliderView, value: Float -> view.value = value }
      Prop("minValue") { view: T3GlassSliderView, value: Float -> view.minValue = value }
      Prop("maxValue") { view: T3GlassSliderView, value: Float -> view.maxValue = value }
      Prop("steps") { view: T3GlassSliderView, value: Int -> view.steps = value }
      Prop("enabled") { view: T3GlassSliderView, value: Boolean -> view.controlEnabled = value }
      Prop("dark") { view: T3GlassSliderView, value: Boolean -> view.dark = value }
      Events("onValueChange", "onValueChangeFinished")
    }

    View(T3GlassSegmentedControlView::class) {
      Name("T3GlassSegmentedControlView")
      Prop("labels") { view: T3GlassSegmentedControlView, value: List<String> -> view.labels = value }
      Prop("selectedIndex") { view: T3GlassSegmentedControlView, value: Int -> view.selectedIndex = value }
      Prop("dark") { view: T3GlassSegmentedControlView, value: Boolean -> view.dark = value }
      Prop("nested") { view: T3GlassSegmentedControlView, value: Boolean -> view.nested = value }
      Events("onSelect")
    }

    View(T3GlassButtonView::class) {
      Name("T3GlassButtonView")
      Prop("label") { view: T3GlassButtonView, value: String -> view.label = value }
      Prop("tone") { view: T3GlassButtonView, value: String -> view.tone = value }
      Prop("enabled") { view: T3GlassButtonView, value: Boolean -> view.controlEnabled = value }
      Prop("loading") { view: T3GlassButtonView, value: Boolean -> view.loading = value }
      Prop("dark") { view: T3GlassButtonView, value: Boolean -> view.dark = value }
      Prop("fullWidth") { view: T3GlassButtonView, value: Boolean -> view.fullWidth = value }
      Prop("containerColor") { view: T3GlassButtonView, value: Int -> view.containerColor = value }
      Prop("contentColor") { view: T3GlassButtonView, value: Int -> view.contentColor = value }
      Events("onPress")
    }

    View(T3GlassFabView::class) {
      Name("T3GlassFabView")
      Prop("label") { view: T3GlassFabView, value: String -> view.label = value }
      Prop("expanded") { view: T3GlassFabView, value: Boolean -> view.expanded = value }
      Prop("dark") { view: T3GlassFabView, value: Boolean -> view.dark = value }
      Prop("accentColor") { view: T3GlassFabView, value: Int -> view.accentColor = value }
      Prop("contentColor") { view: T3GlassFabView, value: Int -> view.contentColor = value }
      Events("onPress")
    }

    View(T3GlassNavigationBarView::class) {
      Name("T3GlassNavigationBarView")
      Prop("rail") { view: T3GlassNavigationBarView, value: Boolean -> view.rail = value }
      Prop("tabs") { view: T3GlassNavigationBarView, value: List<String> -> view.tabs = value }
      Prop("tabTitles") { view: T3GlassNavigationBarView, value: Map<String, String> -> view.tabTitles = value }
      Prop("expandedTabTitles") { view: T3GlassNavigationBarView, value: Map<String, String> ->
        view.expandedTabTitles = value
      }
      Prop("newThreadTitle") { view: T3GlassNavigationBarView, value: String -> view.newThreadTitle = value }
      Prop("selectedTab") { view: T3GlassNavigationBarView, value: String -> view.selectedTab = value }
      Prop("dark") { view: T3GlassNavigationBarView, value: Boolean -> view.dark = value }
      Prop("textScale") { view: T3GlassNavigationBarView, value: Float -> view.textScale = value }
      Prop("newEnabled") { view: T3GlassNavigationBarView, value: Boolean -> view.newEnabled = value }
      Prop("safeAreaTop") { view: T3GlassNavigationBarView, value: Float -> view.safeAreaTop = value }
      Prop("safeAreaBottom") { view: T3GlassNavigationBarView, value: Float -> view.safeAreaBottom = value }
      Prop("headerHeight") { view: T3GlassNavigationBarView, value: Float -> view.headerHeight = value }
      Prop("pagerPosition") { view: T3GlassNavigationBarView, value: Float -> view.pagerPosition = value }
      Prop("useLivePager") { view: T3GlassNavigationBarView, value: Boolean -> view.useLivePager = value }
      Prop("actionColor") { view: T3GlassNavigationBarView, value: Int -> view.actionColor = value }
      Prop("actionContentColor") { view: T3GlassNavigationBarView, value: Int -> view.actionContentColor = value }
      Events("onTabSelected", "onNewThread", "onOverlayChange")
    }
  }
}
