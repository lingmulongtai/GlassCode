package expo.modules.t3liquidglass

import android.content.ComponentName
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.lang.ref.WeakReference

class T3LiquidGlassModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())

  @Volatile
  private var pendingPagerPosition: Float = -1f

  private val applyPagerPositionRunnable = Runnable {
    T3GlassRuntimeState.updateLivePagerPosition(pendingPagerPosition)
  }

  private fun launchApkInstall(filePathOrUri: String): String {
    val activity = appContext.currentActivity
    val context = activity ?: appContext.reactContext ?: error("The app is not active.")
    GlassCodeApkDownloadService.cancelReadyNotification(context)
    GlassCodeApkInstallReceiver.foregroundActivityRef = activity?.let(::WeakReference)
    return GlassCodeApkUpdater.installApk(context, filePathOrUri)
  }

  override fun definition() = ModuleDefinition {
    Name("T3LiquidGlass")

    Events("onApkDownloadProgress", "onApkInstallStatus")

    OnCreate {
      GlassCodeApkInstallReceiver.onInstallStatus = { status, message ->
        sendEvent(
          "onApkInstallStatus",
          mapOf(
            "status" to status,
            "message" to message,
          ),
        )
      }
    }

    OnDestroy {
      GlassCodeApkInstallReceiver.onInstallStatus = null
    }

    Function("getCapabilities") {
      val context = appContext.currentActivity ?: appContext.reactContext
      val systemAnimationScale = context?.let(::readSystemAnimatorDurationScale) ?: 1f
      mapOf(
        "apiLevel" to Build.VERSION.SDK_INT,
        "supportsRefraction" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU),
        "supportsBlur" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S),
        "deviceModel" to "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
        "systemAnimationScale" to systemAnimationScale.toDouble(),
      )
    }

    Function("getSystemAnimationScale") {
      val context = appContext.currentActivity ?: appContext.reactContext
      (context?.let(::readSystemAnimatorDurationScale) ?: 1f).toDouble()
    }

    AsyncFunction("trimMemoryCaches") {
      T3GlassBackdropRegistry.trimMemoryCaches()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setGlassStyle") { styleJson: String ->
      T3GlassRuntimeState.updateStyle(GlassStyle.fromJson(styleJson))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setGlassClarity") { clarity: Float ->
      T3GlassRuntimeState.updateClarity(clarity)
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

    Function("pulseBackdropTransition") { durationMs: Double ->
      T3GlassBackdropRegistry.pulseTransitionFrames(durationMs.toLong())
    }

    Function("updateAsciiBackdropFrame") { base64Jpeg: String ->
      T3GlassWallpaperView.pushLiveFrameBase64(base64Jpeg)
    }

    Function("clearAsciiBackdropFrame") {
      T3GlassWallpaperView.clearLiveFrame()
    }

    AsyncFunction("triggerSegmentTick") {
      GlobalGlassHaptics.gate.performOnView(appContext.currentActivity?.window?.decorView)
    }.runOnQueue(Queues.MAIN)

    Function("canRequestPackageInstalls") {
      val context = appContext.reactContext ?: return@Function false
      GlassCodeApkUpdater.canRequestPackageInstalls(context)
    }

    Function("supportsAppIconSwitching") {
      val context = appContext.reactContext ?: return@Function false
      val pm = context.packageManager
      val light = ComponentName(context.packageName, "${context.packageName}.MainActivityLight")
      val dark = ComponentName(context.packageName, "${context.packageName}.MainActivityDark")
      runCatching {
        pm.getActivityInfo(light, PackageManager.MATCH_DISABLED_COMPONENTS)
        pm.getActivityInfo(dark, PackageManager.MATCH_DISABLED_COMPONENTS)
        true
      }.getOrDefault(false)
    }

    Function("getAppIcon") {
      val context = appContext.reactContext ?: return@Function "light"
      val darkComponent = ComponentName(context.packageName, "${context.packageName}.MainActivityDark")
      val state = runCatching {
        context.packageManager.getComponentEnabledSetting(darkComponent)
      }.getOrDefault(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT)
      if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) "dark" else "light"
    }

    AsyncFunction("setAppIcon") { mode: String ->
      val context = appContext.reactContext ?: return@AsyncFunction "light"
      val pm = context.packageManager
      val lightComponent = ComponentName(context.packageName, "${context.packageName}.MainActivityLight")
      val darkComponent = ComponentName(context.packageName, "${context.packageName}.MainActivityDark")
      val hasAliases = runCatching {
        pm.getActivityInfo(lightComponent, PackageManager.MATCH_DISABLED_COMPONENTS)
        pm.getActivityInfo(darkComponent, PackageManager.MATCH_DISABLED_COMPONENTS)
        true
      }.getOrDefault(false)
      if (!hasAliases) return@AsyncFunction "light"
      val targetDark = mode == "dark"
      val toEnable = if (targetDark) darkComponent else lightComponent
      val toDisable = if (targetDark) lightComponent else darkComponent
      // Enable the new launcher alias before disabling the previous one so a launcher entry always exists.
      pm.setComponentEnabledSetting(
        toEnable,
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
        PackageManager.DONT_KILL_APP,
      )
      pm.setComponentEnabledSetting(
        toDisable,
        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
        PackageManager.DONT_KILL_APP,
      )
      if (targetDark) "dark" else "light"
    }.runOnQueue(Queues.MAIN)

    Function("prepareApkDownload") {
      versionName: String?,
      channelName: String?,
      progressTitleTemplate: String?,
      ->
      val context = appContext.reactContext ?: return@Function false
      GlassCodeApkDownloadService.prepareDownload(
        context = context,
        version = versionName,
        channelName = channelName,
        progressTitleTemplate = progressTitleTemplate,
      )
      true
    }

    Function("cancelPreparedApkDownload") {
      val context = appContext.reactContext
      if (context != null) {
        GlassCodeApkDownloadService.cancelPreparedDownload(context)
      }
      Unit
    }

    AsyncFunction("downloadApk").Coroutine {
      url: String,
      fileName: String,
      expectedSize: Double,
      expectedSha256: String?,
      notificationOptions: Map<String, String>?,
      ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: error("The app is not active.")
        val sessionId = GlassCodeApkDownloadService.startDownload(
          context = context,
          version = notificationOptions?.get("version"),
          channelName = notificationOptions?.get("channelName"),
          progressTitleTemplate = notificationOptions?.get("progressTitleTemplate"),
        )
        val result = try {
          GlassCodeApkUpdater.downloadApk(
            context = context,
            url = url,
            fileName = fileName,
            expectedSize = expectedSize.toLong().coerceAtLeast(0L),
            expectedSha256 = expectedSha256,
          ) { bytesWritten, totalBytes, progress ->
            GlassCodeApkDownloadService.updateProgress(
              context = context,
              sessionId = sessionId,
              progress = progress,
              totalBytes = totalBytes,
            )
            sendEvent(
              "onApkDownloadProgress",
              mapOf(
                "bytesWritten" to bytesWritten.toDouble(),
                "totalBytes" to totalBytes.toDouble(),
                "progress" to progress,
              ),
            )
          }
        } catch (error: Throwable) {
          GlassCodeApkDownloadService.failDownload(context, sessionId)
          throw error
        }
        val inBackground = !GlassCodeApkDownloadService.isAppInForeground()
        GlassCodeApkDownloadService.finishDownload(
          context = context,
          sessionId = sessionId,
          showReadyNotification = inBackground,
          readyTitle = notificationOptions?.get("readyTitle"),
          readyBody = notificationOptions?.get("readyBody"),
        )
        mapOf(
          "filePath" to result.filePath,
          "fileUri" to result.fileUri,
          "sha256" to result.sha256,
          "bytes" to result.bytes.toDouble(),
          "cached" to result.cached,
        )
      }
    }

    AsyncFunction("installApk") { filePathOrUri: String ->
      launchApkInstall(filePathOrUri)
    }

    AsyncFunction("openApkInstaller") { fileUri: String ->
      launchApkInstall(fileUri)
    }

    View(T3GlassWallpaperView::class) {
      Name("T3GlassWallpaperView")
      Prop("dark") { view: T3GlassWallpaperView, value: Boolean -> view.dark = value }
      Prop("wallpaperEnabled") { view: T3GlassWallpaperView, value: Boolean -> view.wallpaperEnabled = value }
      Prop("imageUri") { view: T3GlassWallpaperView, value: String? -> view.imageUri = value }
      Prop("liveFrameMode") { view: T3GlassWallpaperView, value: Boolean -> view.liveFrameMode = value }
    }

    View(T3GlassBackdropScopeView::class) {
      Name("T3GlassBackdropScopeView")
      Prop("active") { view: T3GlassBackdropScopeView, value: Boolean -> view.active = value }
      Prop("veilColor") { view: T3GlassBackdropScopeView, value: Int -> view.veilColor = value }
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
      Prop("dark") { view: T3GlassSurfaceView, value: Boolean? -> view.dark = value }
      Prop("glassMaterial") { view: T3GlassSurfaceView, value: String? ->
        view.glassMaterial = value ?: "regular"
      }
      Prop("sampleSiblingScopes") { view: T3GlassSurfaceView, value: Boolean -> view.sampleSiblingScopes = value }
      Prop("headerScrim") { view: T3GlassSurfaceView, value: Boolean -> view.headerScrim = value }
      Prop("allowAsymmetricCorners") { view: T3GlassSurfaceView, value: Boolean ->
        view.allowAsymmetricCorners = value
      }
      Prop("openEdges") { view: T3GlassSurfaceView, value: Map<String, Any?>? ->
        view.openLeftEdge = value?.get("left") as? Boolean ?: false
        view.openRightEdge = value?.get("right") as? Boolean ?: false
      }
      Prop("followStyleBorderRadius") { view: T3GlassSurfaceView, value: Boolean ->
        view.followStyleBorderRadius = value
      }
      Prop("overflow") { view: T3GlassSurfaceView, value: String? ->
        view.clipChildrenToRoundedBounds = value != "visible"
      }
      Prop("pointerEvents") { view: T3GlassSurfaceView, value: String? ->
        view.pointerEventsMode = value ?: "auto"
      }
      Prop("cornerRadius") { view: T3GlassSurfaceView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.cornerRadiusDp = value
        }
      }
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
      OnViewDestroys { view: T3GlassSwitchView -> view.disposeHostedComposition() }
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
      OnViewDestroys { view: T3GlassSliderView -> view.disposeHostedComposition() }
    }

    View(T3GlassSegmentedControlView::class) {
      Name("T3GlassSegmentedControlView")
      Prop("labels") { view: T3GlassSegmentedControlView, value: List<String> -> view.labels = value }
      Prop("icons") { view: T3GlassSegmentedControlView, value: List<String>? -> view.icons = value.orEmpty() }
      Prop("selectedIndex") { view: T3GlassSegmentedControlView, value: Int -> view.selectedIndex = value }
      Prop("dark") { view: T3GlassSegmentedControlView, value: Boolean -> view.dark = value }
      Prop("nested") { view: T3GlassSegmentedControlView, value: Boolean -> view.nested = value }
      Prop("accentColor") { view: T3GlassSegmentedControlView, value: Int? -> view.accentColor = value ?: 0 }
      Events("onSegmentSelect")
      OnViewDestroys { view: T3GlassSegmentedControlView -> view.disposeHostedComposition() }
    }

    View(T3GlassVerticalSegmentedControlView::class) {
      Name("T3GlassVerticalSegmentedControlView")
      Prop("items") { view: T3GlassVerticalSegmentedControlView, value: List<Map<String, Any?>>? ->
        view.items = parseGlassVerticalSegmentItems(value)
      }
      Prop("selectedIndex") { view: T3GlassVerticalSegmentedControlView, value: Int -> view.selectedIndex = value }
      Prop("dark") { view: T3GlassVerticalSegmentedControlView, value: Boolean -> view.dark = value }
      Prop("accentColor") { view: T3GlassVerticalSegmentedControlView, value: Int? -> view.accentColor = value ?: 0 }
      Prop("rowHeightDp") { view: T3GlassVerticalSegmentedControlView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.rowHeightDp = value
        }
      }
      Events("onSegmentSelect")
      OnViewDestroys { view: T3GlassVerticalSegmentedControlView -> view.disposeHostedComposition() }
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
      OnViewDestroys { view: T3GlassButtonView -> view.disposeHostedComposition() }
    }

    View(T3GlassFabView::class) {
      Name("T3GlassFabView")
      Prop("label") { view: T3GlassFabView, value: String -> view.label = value }
      Prop("expanded") { view: T3GlassFabView, value: Boolean -> view.expanded = value }
      Prop("dark") { view: T3GlassFabView, value: Boolean -> view.dark = value }
      Prop("accentColor") { view: T3GlassFabView, value: Int -> view.accentColor = value }
      Prop("contentColor") { view: T3GlassFabView, value: Int -> view.contentColor = value }
      Events("onPress")
      OnViewDestroys { view: T3GlassFabView -> view.disposeHostedComposition() }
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
      Prop("visible") { view: T3GlassNavigationBarView, value: Boolean -> view.barVisible = value }
      Events("onTabSelected", "onNewThread", "onOverlayChange")
      OnViewDestroys { view: T3GlassNavigationBarView -> view.disposeHostedComposition() }
    }
  }
}
