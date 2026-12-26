package expo.modules.t3mobilehost

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.WindowManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.Locale

class T3MobileHostModule : Module() {

  companion object {
    private val BLOCKED_URL_SCHEMES: Set<String> = setOf(
      "intent",
      "file",
      "content",
      "package",
      "javascript",
      "data",
      "android-app",
      "vbscript",
      "blob",
      "about",
      "tel",
      "sms",
      "smsto",
      "mms",
      "mmsto",
    )
  }

  private val server = T3MobileHostServer(
    object : T3MobileHostServer.Listener {
      override fun onHttpRequest(event: Map<String, Any?>) {
        runCatching { sendEvent("onHttpRequest", event) }
      }

      override fun onWsOpen(event: Map<String, Any?>) {
        runCatching { sendEvent("onWsOpen", event) }
      }

      override fun onWsMessage(event: Map<String, Any?>) {
        runCatching { sendEvent("onWsMessage", event) }
      }

      override fun onWsClose(event: Map<String, Any?>) {
        runCatching { sendEvent("onWsClose", event) }
      }

      override fun onStatusChanged(status: MobileHostServerStatusData) {
        val ctx = appContext.reactContext
        if (ctx != null) {
          if (status.running) {
            if (T3MobileHostForegroundService.isActiveOrPending) {
              T3MobileHostForegroundService.updateStatus(ctx, status.port, status.connectedClients)
            }
          } else {
            T3MobileHostForegroundService.stop(ctx)
          }
        }
        runCatching { sendEvent("onServerStatusChanged", statusWithFgs(status)) }
      }
    },
  )

  private fun statusWithFgs(status: MobileHostServerStatusData): Map<String, Any?> =
    status.toMap() + ("foregroundServiceActive" to T3MobileHostForegroundService.isActiveOrPending)

  override fun definition() = ModuleDefinition {
    Name("T3MobileHost")

    Events(
      "onHttpRequest",
      "onWsOpen",
      "onWsMessage",
      "onWsClose",
      "onServerStatusChanged",
    )

    OnCreate {
      T3MobileHostForegroundService.onStopRequested = {
        stopServerInternal()
      }
    }

    OnDestroy {
      T3MobileHostForegroundService.onStopRequested = null
      stopServerInternal()
    }

    AsyncFunction("startServer") { port: Int?, useForegroundService: Boolean? ->
      val targetPort = port ?: T3MobileHostServer.DEFAULT_PORT
      val enableFgs = useForegroundService ?: true
      val status = server.start(targetPort)
      appContext.reactContext?.let { ctx ->
        if (status.running && enableFgs) {
          T3MobileHostForegroundService.start(ctx, status.port, status.connectedClients)
        } else {
          T3MobileHostForegroundService.stop(ctx)
        }
      }
      statusWithFgs(status)
    }

    AsyncFunction("setForegroundServiceActive") { active: Boolean ->
      val ctx = appContext.reactContext
        ?: return@AsyncFunction T3MobileHostForegroundService.isActiveOrPending
      if (!active) {
        T3MobileHostForegroundService.stop(ctx)
        return@AsyncFunction T3MobileHostForegroundService.isActiveOrPending
      }
      val status = server.getStatus()
      if (!status.running) {
        T3MobileHostForegroundService.stop(ctx)
        return@AsyncFunction T3MobileHostForegroundService.isActiveOrPending
      }
      T3MobileHostForegroundService.start(ctx, status.port, status.connectedClients)
      T3MobileHostForegroundService.isActiveOrPending
    }

    AsyncFunction("openHostNotificationSettings") { ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      T3MobileHostForegroundService.openNotificationChannelSettings(ctx)
    }

    AsyncFunction("stopServer") { ->
      statusWithFgs(stopServerInternal())
    }

    AsyncFunction("getServerStatus") { ->
      statusWithFgs(server.getStatus())
    }

    AsyncFunction("respondHttp") {
      requestId: String,
      status: Int,
      headers: Map<String, String>?,
      body: String?,
      isBase64: Boolean?,
      ->
      val bytes = when {
        body.isNullOrEmpty() -> ByteArray(0)
        isBase64 == true -> HttpWsCodec.decodeBase64(body)
        else -> body.toByteArray(Charsets.UTF_8)
      }
      server.respondHttp(requestId, status, headers ?: emptyMap(), bytes)
    }

    AsyncFunction("sendWsMessage") { clientId: String, data: String, isBinary: Boolean? ->
      server.sendWsMessage(clientId, data, isBinary == true)
    }

    AsyncFunction("closeWsClient") { clientId: String, code: Int?, reason: String? ->
      server.closeWsClient(clientId, code ?: 1000, reason.orEmpty())
    }

    AsyncFunction("getNetworkInfo") { ->
      collectNetworkInfo()
    }

    AsyncFunction("isAccessibilityEnabled") { ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      T3PhoneAccessibilityService.isServiceEnabledInSettings(ctx)
    }

    AsyncFunction("openAccessibilitySettings") { ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      runCatching {
        ctx.startActivity(
          Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        true
      }.getOrDefault(false)
    }

    AsyncFunction("getScreenTree") { maxNodes: Int?, maxDepth: Int? ->
      val service = T3PhoneAccessibilityService.activeInstance
      if (service == null) {
        mapOf(
          "ok" to false,
          "packageName" to null,
          "screenWidth" to 0,
          "screenHeight" to 0,
          "nodeCount" to 0,
          "nodes" to emptyList<Map<String, Any?>>(),
          "truncated" to false,
          "error" to "Accessibility service is not enabled.",
        )
      } else {
        service.getScreenTree(
          maxNodes = maxNodes ?: AccessibilityTreeFormatter.DEFAULT_MAX_NODES,
          maxDepth = maxDepth ?: AccessibilityTreeFormatter.DEFAULT_MAX_DEPTH,
        )
      }
    }

    AsyncFunction("takeScreenshot") { maxWidth: Int?, quality: Int?, promise: Promise ->
      val service = T3PhoneAccessibilityService.activeInstance
      if (service == null) {
        promise.resolve(
          mapOf("ok" to false, "error" to "Accessibility service is not enabled."),
        )
        return@AsyncFunction
      }
      service.takeScreenshot(
        maxWidth = maxWidth ?: 720,
        quality = quality ?: 70,
      ) { result ->
        promise.resolve(result)
      }
    }

    AsyncFunction("performTap") { x: Double, y: Double, promise: Promise ->
      val service = T3PhoneAccessibilityService.activeInstance
      if (service == null) {
        promise.resolve(mapOf("ok" to false, "error" to "Accessibility service is not enabled."))
        return@AsyncFunction
      }
      service.performTap(x.toFloat(), y.toFloat()) { result ->
        promise.resolve(result)
      }
    }

    AsyncFunction("performLongPress") { x: Double, y: Double, durationMs: Int?, promise: Promise ->
      val service = T3PhoneAccessibilityService.activeInstance
      if (service == null) {
        promise.resolve(mapOf("ok" to false, "error" to "Accessibility service is not enabled."))
        return@AsyncFunction
      }
      service.performLongPress(
        x = x.toFloat(),
        y = y.toFloat(),
        durationMs = (durationMs ?: 800).toLong(),
      ) { result ->
        promise.resolve(result)
      }
    }

    AsyncFunction("performSwipe") {
      x1: Double,
      y1: Double,
      x2: Double,
      y2: Double,
      durationMs: Int?,
      promise: Promise,
      ->
      val service = T3PhoneAccessibilityService.activeInstance
      if (service == null) {
        promise.resolve(mapOf("ok" to false, "error" to "Accessibility service is not enabled."))
        return@AsyncFunction
      }
      service.performSwipe(
        x1 = x1.toFloat(),
        y1 = y1.toFloat(),
        x2 = x2.toFloat(),
        y2 = y2.toFloat(),
        durationMs = (durationMs ?: 300).toLong(),
      ) { result ->
        promise.resolve(result)
      }
    }

    AsyncFunction("clickNode") { nodeId: String?, text: String?, resourceId: String?, promise: Promise ->
      val service = T3PhoneAccessibilityService.activeInstance
      if (service == null) {
        promise.resolve(mapOf("ok" to false, "error" to "Accessibility service is not enabled."))
        return@AsyncFunction
      }
      service.clickNode(nodeId = nodeId, text = text, resourceId = resourceId) { result ->
        promise.resolve(result)
      }
    }

    AsyncFunction("setText") { text: String, nodeId: String?, clearFirst: Boolean?, promise: Promise ->
      val service = T3PhoneAccessibilityService.activeInstance
      if (service == null) {
        promise.resolve(mapOf("ok" to false, "error" to "Accessibility service is not enabled."))
        return@AsyncFunction
      }
      service.setText(
        text = text,
        nodeId = nodeId,
        clearFirst = clearFirst ?: true,
      ) { result ->
        promise.resolve(result)
      }
    }

    AsyncFunction("performGlobalAction") { action: String ->
      val service = T3PhoneAccessibilityService.activeInstance
      if (service == null) {
        mapOf("ok" to false, "error" to "Accessibility service is not enabled.")
      } else {
        service.performNamedGlobalAction(action)
      }
    }

    AsyncFunction("listApps") { includeSystem: Boolean?, query: String? ->
      val ctx = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      listLaunchableApps(ctx, includeSystem = includeSystem ?: true, query = query)
    }

    AsyncFunction("launchApp") { packageNameOrQuery: String ->
      val ctx = appContext.reactContext
        ?: return@AsyncFunction mapOf("ok" to false, "error" to "App context unavailable.")
      val trimmed = packageNameOrQuery.trim()
      if (trimmed.isEmpty()) {
        return@AsyncFunction mapOf("ok" to false, "error" to "Package name or app name is required.")
      }
      val pm = ctx.packageManager
      var resolvedPackage = trimmed
      var launchIntent = runCatching {
        pm.getLaunchIntentForPackage(trimmed)
      }.getOrNull()

      if (launchIntent == null) {
        val matchedPackage = resolveLaunchablePackageByQuery(ctx, trimmed)
        if (matchedPackage != null) {
          resolvedPackage = matchedPackage
          launchIntent = runCatching {
            pm.getLaunchIntentForPackage(matchedPackage)
          }.getOrNull()
        }
      }

      if (launchIntent == null) {
        return@AsyncFunction mapOf(
          "ok" to false,
          "error" to "App is not installed or has no launch activity: $trimmed",
        )
      }
      runCatching {
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(launchIntent)
        val msg = "Launched $resolvedPackage."
        mapOf("ok" to true, "message" to msg, "detail" to msg, "packageName" to resolvedPackage)
      }.getOrElse { err ->
        mapOf("ok" to false, "error" to (err.message ?: "Failed to launch $resolvedPackage."))
      }
    }

    AsyncFunction("openUrl") { url: String ->
      val ctx = appContext.reactContext
        ?: return@AsyncFunction mapOf("ok" to false, "error" to "App context unavailable.")
      val trimmed = url.trim()
      val parsed = runCatching { Uri.parse(trimmed) }.getOrNull()
      val scheme = parsed?.scheme?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() }
      if (parsed == null || scheme == null) {
        return@AsyncFunction mapOf("ok" to false, "error" to "Invalid URL: $url")
      }
      if (scheme in BLOCKED_URL_SCHEMES) {
        return@AsyncFunction mapOf("ok" to false, "error" to "Blocked unsafe URL scheme: $scheme")
      }
      if ((scheme == "http" || scheme == "https") && parsed.host.isNullOrBlank()) {
        return@AsyncFunction mapOf("ok" to false, "error" to "Invalid URL: $url")
      }
      runCatching {
        val intent = Intent(Intent.ACTION_VIEW, parsed)
          .addCategory(Intent.CATEGORY_BROWSABLE)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
        mapOf("ok" to true, "message" to "Opened URL.", "detail" to "Opened URL.")
      }.getOrElse { err ->
        mapOf("ok" to false, "error" to (err.message ?: "Failed to open URL."))
      }
    }

    AsyncFunction("getDeviceState") { ->
      val ctx = appContext.reactContext
      readDeviceState(ctx)
    }
  }

  private fun stopServerInternal(): MobileHostServerStatusData {
    val status = server.stop()
    appContext.reactContext?.let { ctx ->
      T3MobileHostForegroundService.stop(ctx)
    }
    return status
  }

  private fun collectNetworkInfo(): Map<String, Any?> {
    val addresses = ArrayList<Map<String, String>>()
    val lanAddresses = ArrayList<String>()
    val tailscaleAddresses = ArrayList<String>()
    var lanIp: String? = null
    var lanPriority = Int.MAX_VALUE
    var tailscaleIp: String? = null
    var tailscalePriority = Int.MAX_VALUE

    val interfaces = runCatching { NetworkInterface.getNetworkInterfaces() }.getOrNull()
    if (interfaces != null) {
      while (interfaces.hasMoreElements()) {
        val iface = interfaces.nextElement() ?: continue
        val up = runCatching { iface.isUp && !iface.isLoopback }.getOrDefault(false)
        if (!up) continue
        val ifaceName = iface.name.orEmpty()
        val lowerIface = ifaceName.lowercase(Locale.ROOT)
        val inetAddresses = runCatching { iface.inetAddresses }.getOrNull() ?: continue
        while (inetAddresses.hasMoreElements()) {
          val addr = inetAddresses.nextElement() ?: continue
          if (addr !is Inet4Address) continue
          val ip = addr.hostAddress ?: continue
          val kind = HttpWsCodec.classifyIpv4Address(ip, ifaceName) ?: continue
          addresses.add(
            mapOf(
              "address" to ip,
              "interfaceName" to ifaceName,
              "kind" to kind,
            ),
          )
          if (kind == "lan") {
            if (!lanAddresses.contains(ip)) lanAddresses.add(ip)
            val priority = when {
              lowerIface.startsWith("wlan") || lowerIface.startsWith("wifi") -> 0
              lowerIface.startsWith("eth") || lowerIface.startsWith("en") -> 1
              else -> 2
            }
            if (priority < lanPriority) {
              lanPriority = priority
              lanIp = ip
            }
          } else if (kind == "tailscale") {
            if (!tailscaleAddresses.contains(ip)) tailscaleAddresses.add(ip)
            val priority = when {
              lowerIface.contains("tailscale") -> 0
              lowerIface.startsWith("tun") || lowerIface.startsWith("utun") -> 1
              else -> 2
            }
            if (priority < tailscalePriority) {
              tailscalePriority = priority
              tailscaleIp = ip
            }
          }
        }
      }
    }

    return mapOf(
      "lanIp" to lanIp,
      "tailscaleIp" to tailscaleIp,
      "lanAddresses" to lanAddresses,
      "tailscaleAddresses" to tailscaleAddresses,
      "port" to server.getStatus().port,
      "addresses" to addresses,
    )
  }

  private fun listLaunchableApps(
    context: Context,
    includeSystem: Boolean,
    query: String?,
  ): List<Map<String, Any?>> {
    val pm = context.packageManager
    val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val resolved = runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0L))
      } else {
        @Suppress("DEPRECATION")
        pm.queryIntentActivities(intent, 0)
      }
    }.getOrDefault(emptyList())

    val needle = query?.trim()?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() }
    val seenPackages = HashSet<String>()
    val apps = ArrayList<Map<String, Any?>>()

    for (info in resolved) {
      val activityInfo = info.activityInfo ?: continue
      val packageName = activityInfo.packageName ?: continue
      if (!seenPackages.add(packageName)) continue

      val appInfo = activityInfo.applicationInfo
      val isSystemApp = appInfo != null &&
        (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
        (appInfo.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
      if (!includeSystem && isSystemApp) continue

      val label = runCatching { info.loadLabel(pm)?.toString()?.trim() }
        .getOrNull()
        ?.takeIf { it.isNotEmpty() }
        ?: packageName

      if (needle != null) {
        val matchesLabel = label.lowercase(Locale.ROOT).contains(needle)
        val matchesPkg = packageName.lowercase(Locale.ROOT).contains(needle)
        if (!matchesLabel && !matchesPkg) continue
      }

      apps.add(
        mapOf(
          "packageName" to packageName,
          "label" to label,
          "isSystemApp" to isSystemApp,
          "isSystem" to isSystemApp,
        ),
      )
    }

    apps.sortBy { (it["label"] as? String).orEmpty().lowercase(Locale.ROOT) }
    return apps
  }

  private fun resolveLaunchablePackageByQuery(context: Context, query: String): String? {
    val pm = context.packageManager
    val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val resolved = runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0L))
      } else {
        @Suppress("DEPRECATION")
        pm.queryIntentActivities(intent, 0)
      }
    }.getOrDefault(emptyList())

    val needle = query.lowercase(Locale.ROOT)
    val seenPackages = HashSet<String>()
    var exactPackageMatch: String? = null
    var bestLabelSubstringPkg: String? = null
    var bestLabelSubstringLen = Int.MAX_VALUE
    var bestPkgSubstringPkg: String? = null
    var bestPkgSubstringLen = Int.MAX_VALUE

    for (info in resolved) {
      val packageName = info.activityInfo?.packageName ?: continue
      if (!seenPackages.add(packageName)) continue
      val label = runCatching { info.loadLabel(pm)?.toString()?.trim() }
        .getOrNull()
        ?.takeIf { it.isNotEmpty() }
        ?: packageName

      if (label.equals(query, ignoreCase = true)) {
        return packageName
      }
      if (exactPackageMatch == null && packageName.equals(query, ignoreCase = true)) {
        exactPackageMatch = packageName
      }
      val lowerLabel = label.lowercase(Locale.ROOT)
      if (lowerLabel.contains(needle) && label.length < bestLabelSubstringLen) {
        bestLabelSubstringLen = label.length
        bestLabelSubstringPkg = packageName
      }
      val lowerPkg = packageName.lowercase(Locale.ROOT)
      if (lowerPkg.contains(needle) && packageName.length < bestPkgSubstringLen) {
        bestPkgSubstringLen = packageName.length
        bestPkgSubstringPkg = packageName
      }
    }

    return exactPackageMatch ?: bestLabelSubstringPkg ?: bestPkgSubstringPkg
  }

  private fun readDeviceState(context: Context?): Map<String, Any?> {
    val networkInfo = collectNetworkInfo()
    val lanIp = networkInfo["lanIp"] as? String
    val tailscaleIp = networkInfo["tailscaleIp"] as? String

    if (context == null) {
      return mapOf(
        "ok" to true,
        "platform" to "android",
        "model" to Build.MODEL.orEmpty(),
        "manufacturer" to Build.MANUFACTURER.orEmpty(),
        "osVersion" to Build.VERSION.RELEASE.orEmpty(),
        "apiLevel" to Build.VERSION.SDK_INT,
        "batteryLevel" to null,
        "isCharging" to false,
        "screenOn" to true,
        "isLocked" to false,
        "screenWidth" to 0,
        "screenHeight" to 0,
        "density" to 1.0,
        "accessibilityEnabled" to false,
        "foregroundPackage" to T3PhoneAccessibilityService.activeInstance?.currentForegroundPackage(),
        "lanIp" to lanIp,
        "tailscaleIp" to tailscaleIp,
      )
    }

    val batteryIntent = runCatching {
      context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    }.getOrNull()

    val batteryManager = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    val directCapacity = runCatching {
      batteryManager?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
    }.getOrNull()

    val batteryLevel: Int? = when {
      directCapacity != null && directCapacity in 0..100 -> directCapacity
      batteryIntent != null -> {
        val level = batteryIntent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = batteryIntent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        if (level >= 0 && scale > 0) ((level * 100) / scale).coerceIn(0, 100) else null
      }
      else -> null
    }

    val batteryStatus = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
    val plugged = batteryIntent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
    val isCharging =
      batteryStatus == BatteryManager.BATTERY_STATUS_CHARGING ||
        batteryStatus == BatteryManager.BATTERY_STATUS_FULL ||
        plugged != 0

    val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val screenOn = runCatching { powerManager?.isInteractive }.getOrNull() ?: true

    val keyguardManager = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    val isLocked = runCatching { keyguardManager?.isKeyguardLocked }.getOrNull() ?: false

    val (screenWidth, screenHeight, density) = readDisplayMetrics(context)

    return mapOf(
      "ok" to true,
      "platform" to "android",
      "model" to Build.MODEL.orEmpty(),
      "manufacturer" to Build.MANUFACTURER.orEmpty(),
      "osVersion" to Build.VERSION.RELEASE.orEmpty(),
      "apiLevel" to Build.VERSION.SDK_INT,
      "batteryLevel" to batteryLevel,
      "isCharging" to isCharging,
      "screenOn" to screenOn,
      "isLocked" to isLocked,
      "screenWidth" to screenWidth,
      "screenHeight" to screenHeight,
      "density" to density.toDouble(),
      "accessibilityEnabled" to T3PhoneAccessibilityService.isServiceEnabledInSettings(context),
      "foregroundPackage" to T3PhoneAccessibilityService.activeInstance?.currentForegroundPackage(),
      "lanIp" to lanIp,
      "tailscaleIp" to tailscaleIp,
    )
  }

  private fun readDisplayMetrics(context: Context): Triple<Int, Int, Float> {
    val density = context.resources.displayMetrics.density
    val wm = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
    if (wm != null) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val bounds = runCatching { wm.currentWindowMetrics.bounds }.getOrNull()
        if (bounds != null && bounds.width() > 0 && bounds.height() > 0) {
          return Triple(bounds.width(), bounds.height(), density)
        }
      } else {
        val dm = DisplayMetrics()
        @Suppress("DEPRECATION")
        runCatching { wm.defaultDisplay?.getRealMetrics(dm) }
        if (dm.widthPixels > 0 && dm.heightPixels > 0) {
          return Triple(dm.widthPixels, dm.heightPixels, dm.density)
        }
      }
    }
    val fallback = context.resources.displayMetrics
    return Triple(fallback.widthPixels, fallback.heightPixels, fallback.density)
  }
}
