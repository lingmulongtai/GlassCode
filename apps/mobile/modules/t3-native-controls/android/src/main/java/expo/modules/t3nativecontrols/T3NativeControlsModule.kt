package expo.modules.t3nativecontrols

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.provider.MediaStore
import android.text.format.DateFormat
import androidx.annotation.RequiresApi
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.URI
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class T3NativeControlsModule : Module() {
  private var filePreviewPromise: Promise? = null
  private val fileDownloadManager = T3FileDownloadManager()
  private val tailscaleVpnMonitor = TailscaleVpnMonitor()
  private val deviceMonitor = T3DeviceMonitor()
  private var idleFrameSignals: IdleFrameSignals? = null

  @Suppress("TooGenericExceptionCaught") // Clear the pending promise before rethrowing.
  override fun definition() = ModuleDefinition {
    Name("T3NativeControls")

    Events(
      "onFileDownloadProgress",
      "onFileTransferNotificationAction",
      "onTailscaleVpnStateChange",
    )

    OnCreate {
      T3BackgroundTransferService.onCancelNativeDownload = { downloadId ->
        fileDownloadManager.cancel(downloadId)
      }
      T3BackgroundTransferService.onCancelAllNativeDownloads = {
        fileDownloadManager.cancelAll()
      }
      T3BackgroundTransferService.onNotificationAction = { payload ->
        sendEvent("onFileTransferNotificationAction", payload)
      }
      appContext.reactContext?.let { ctx ->
        T3DeviceMonitorHistory.ensureRecording(ctx, deviceMonitor)
      }
    }

    OnStartObserving("onTailscaleVpnStateChange") {
      appContext.reactContext?.let { ctx ->
        tailscaleVpnMonitor.startObserving(ctx) { status ->
          runCatching { sendEvent("onTailscaleVpnStateChange", status.toMap()) }
        }
      }
    }

    OnStopObserving("onTailscaleVpnStateChange") {
      tailscaleVpnMonitor.stopObserving()
    }

    OnDestroy {
      T3BackgroundTransferService.onCancelNativeDownload = null
      T3BackgroundTransferService.onCancelAllNativeDownloads = null
      T3BackgroundTransferService.onNotificationAction = null
      fileDownloadManager.cancelAll()
      tailscaleVpnMonitor.stopObserving()
    }

    // React Native sets this once, at launch, from the system theme rather than the app's.
    AsyncFunction("setNavigationBarStyle") { light: Boolean ->
      // Below Android 10, React Native paints the navigation bar color itself.
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return@AsyncFunction
      val window = appContext.currentActivity?.window ?: return@AsyncFunction
      val controller = WindowCompat.getInsetsController(window, window.decorView)
      controller.isAppearanceLightNavigationBars = light
    }.runOnQueue(Queues.MAIN)

    Function("is24HourFormat") {
      val context = appContext.reactContext ?: error("The app is not active.")
      DateFormat.is24HourFormat(context)
    }

    Function("isPowerSaveMode") {
      val context = appContext.reactContext ?: return@Function false
      val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
      powerManager?.isPowerSaveMode == true
    }

    // Synchronous, so it runs on the JS thread it watches.
    Function("enableIdleFrames") {
      val context = appContext.reactContext as? ReactContext
      if (idleFrameSignals == null && context != null) {
        idleFrameSignals = IdleFrameSignals.attach(context)
      }
    }

    OnDestroy { idleFrameSignals?.detach() }
    AsyncFunction("consumeLaunchIntent", ::consumeLaunchIntent).runOnQueue(Queues.MAIN)

    AsyncFunction("generateDpopKey") { T3DpopKeys.generate() }

    AsyncFunction("dpopKeyMatches", T3DpopKeys::matches)

    AsyncFunction("signDpop") { key: ByteArray, input: ByteArray -> T3DpopKeys.sign(key, input) }

    AsyncFunction("compressText", ::compressText)

    AsyncFunction("decompressText", ::decompressText)

    AsyncFunction("openFile") { uri: String, mimeType: String, promise: Promise ->
      check(filePreviewPromise == null) { "A document viewer is already open." }
      val activity = appContext.currentActivity ?: error("The app is not active.")
      val file = File(URI(uri)).canonicalFile
      require(file.isFile) { "The file is no longer available." }
      val contentUri = FileProvider.getUriForFile(
        activity,
        "${activity.packageName}.FileSystemFileProvider",
        file
      )
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, mimeType)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      filePreviewPromise = promise
      try {
        activity.startActivityForResult(intent, 7343)
      } catch (error: Exception) {
        filePreviewPromise = null
        throw error
      }
    }.runOnQueue(Queues.MAIN)

    // Off the shared module queue: copying a long video must not hold up other native calls.
    AsyncFunction("saveToMediaLibrary").Coroutine { uri: String, mimeType: String, name: String ->
      val context = appContext.reactContext ?: error("The app is not active.")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        withContext(Dispatchers.IO) { saveToMediaLibrary(context, Uri.parse(uri), mimeType, name) }
      } else {
        error("Saving to the gallery needs Android 10 or later.")
      }
    }

    AsyncFunction("saveImageToLibrary").Coroutine { uri: String, mimeType: String, name: String ->
      val context = appContext.reactContext ?: error("The app is not active.")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        withContext(Dispatchers.IO) { saveToMediaLibrary(context, Uri.parse(uri), mimeType, name) }
      } else {
        error("Saving images needs Android 10 or later.")
      }
    }

    Function("beginBackgroundTransfer") {
      transferId: String,
      fileName: String,
      channelName: String,
      title: String,
      cancelLabel: String,
      ->
      val context = appContext.reactContext ?: return@Function false
      T3BackgroundTransferService.beginTransfer(
        context = context,
        transferId = transferId,
        fileName = fileName,
        channelName = channelName,
        title = title,
        cancelLabel = cancelLabel,
      )
    }

    Function("updateBackgroundTransfer") {
      transferId: String,
      bytesWritten: Double,
      totalBytes: Double,
      ->
      val context = appContext.reactContext ?: return@Function
      T3BackgroundTransferService.updateProgress(
        context = context,
        transferId = transferId,
        bytesWritten = bytesWritten.toLong().coerceAtLeast(0L),
        totalBytes = if (totalBytes > 0.0) totalBytes.toLong() else -1L,
      )
    }

    Function("finishBackgroundTransfer") {
      transferId: String,
      status: String,
      title: String?,
      body: String?,
      ->
      val context = appContext.reactContext ?: return@Function
      T3BackgroundTransferService.finishTransfer(
        context = context,
        transferId = transferId,
        status = status,
        title = title,
        body = body,
      )
    }

    AsyncFunction("downloadFileWithProgress").Coroutine {
      url: String,
      destinationUri: String,
      downloadId: String,
      ->
      withContext(Dispatchers.IO) {
        fileDownloadManager.downloadFile(
          url = url,
          destinationUri = destinationUri,
          downloadId = downloadId,
        ) { bytesWritten, totalBytes, done ->
          if (T3BackgroundTransferService.hasActiveTransfer(downloadId)) {
            appContext.reactContext?.let { context ->
              T3BackgroundTransferService.updateProgress(
                context = context,
                transferId = downloadId,
                bytesWritten = bytesWritten,
                totalBytes = totalBytes,
              )
            }
          }
          sendEvent(
            "onFileDownloadProgress",
            mapOf(
              "downloadId" to downloadId,
              "bytesWritten" to bytesWritten.toDouble(),
              "totalBytes" to totalBytes.toDouble(),
              "done" to done,
            ),
          )
        }
      }
    }

    Function("cancelFileDownload") { downloadId: String ->
      fileDownloadManager.cancel(downloadId)
    }

    AsyncFunction("isAppInstalled") { packageName: String ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      val trimmed = packageName.trim()
      if (trimmed.isEmpty()) return@AsyncFunction false
      runCatching {
        context.packageManager.getLaunchIntentForPackage(trimmed) != null
      }.getOrDefault(false)
    }

    AsyncFunction("openExternalApp") { packageName: String, fallbackUrl: String? ->
      val context = appContext.currentActivity ?: appContext.reactContext
        ?: return@AsyncFunction "unavailable"
      val trimmedPackage = packageName.trim()
      if (trimmedPackage.isNotEmpty()) {
        val launchIntent = runCatching {
          context.packageManager.getLaunchIntentForPackage(trimmedPackage)
        }.getOrNull()
        if (launchIntent != null) {
          launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          val launched = runCatching {
            context.startActivity(launchIntent)
            true
          }.getOrDefault(false)
          if (launched) return@AsyncFunction "app"
        }
      }
      val trimmedFallback = fallbackUrl?.trim()
      if (!trimmedFallback.isNullOrEmpty()) {
        val fallbackIntent = Intent(Intent.ACTION_VIEW, Uri.parse(trimmedFallback)).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val launched = runCatching {
          context.startActivity(fallbackIntent)
          true
        }.getOrDefault(false)
        if (launched) return@AsyncFunction "fallback"
      }
      "unavailable"
    }

    AsyncFunction("getDeviceSystemSample").Coroutine { ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: error("The app is not active.")
        deviceMonitor.readSample(context)
      }
    }

    AsyncFunction("getDeviceHistory").Coroutine { ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: error("The app is not active.")
        T3DeviceMonitorHistory.readHistory(context)
      }
    }

    AsyncFunction("ensureDeviceHistoryRecording").Coroutine { ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: error("The app is not active.")
        T3DeviceMonitorHistory.ensureRecording(context, deviceMonitor)
      }
    }

    AsyncFunction("trimDeviceMemory").Coroutine { ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: error("The app is not active.")
        deviceMonitor.performNativeMemoryTrim(context)
      }
    }

    AsyncFunction("openSystemMemorySettings") {
      (appContext.currentActivity ?: appContext.reactContext)
        ?.let(deviceMonitor::openSystemMemorySettings) ?: false
    }

    AsyncFunction("getTailscaleVpnStatus") {
      (appContext.reactContext?.let(tailscaleVpnMonitor::readStatus) ?: TailscaleVpnStatus.EMPTY)
        .toMap()
    }

    AsyncFunction("requestTailscaleConnect") {
      appContext.reactContext?.let(tailscaleVpnMonitor::requestTailscaleConnect) ?: false
    }

    AsyncFunction("openAndroidVpnSettings") {
      (appContext.currentActivity ?: appContext.reactContext)
        ?.let(tailscaleVpnMonitor::openVpnSettings) ?: false
    }

    AsyncFunction("saveFileToDownloads").Coroutine {
      uri: String,
      mimeType: String,
      name: String,
      ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: error("The app is not active.")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          T3AndroidDownloads.saveFileToDownloads(context, uri, mimeType, name)
        } else {
          error("Saving directly to Downloads needs Android 10 or later.")
        }
      }
    }

    AsyncFunction("extractPptxPackage").Coroutine {
      localUri: String,
      outputDirUri: String,
      maxSlides: Int,
      maxImageDim: Int,
      ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: error("The app is not active.")
        T3PptxExtractor.extractPptxPackageAndroid(
          context = context,
          localUri = localUri,
          outputDirUri = outputDirUri,
          maxSlides = maxSlides,
          maxImageDim = maxImageDim,
        )
      }
    }

    AsyncFunction("extractPptxMediaEntry").Coroutine {
      localUri: String,
      entryPath: String,
      destFileUri: String,
      ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: error("The app is not active.")
        T3PptxExtractor.extractPptxMediaEntryAndroid(
          context = context,
          localUri = localUri,
          entryPath = entryPath,
          destFileUri = destFileUri,
        )
      }
    }

    OnActivityResult { _, (requestCode) ->
      if (requestCode == 7343) {
        filePreviewPromise?.resolve(null)
        filePreviewPromise = null
      }
    }

    Function("getShowcasePairingUrl") {
      appContext.currentActivity?.intent?.getStringExtra("showcasePairingUrl")
    }

    Function("getShowcaseScene") {
      val storedScene = appContext.reactContext
        ?.filesDir
        ?.resolve("t3-showcase-scene")
        ?.takeIf { it.isFile }
        ?.readText()
        ?.trim()
        ?.takeIf { it.isNotEmpty() }
      storedScene ?: appContext.currentActivity?.intent?.getStringExtra("showcaseScene")
    }

    // The palette is fixed for the whole capture, so it only ever arrives as a
    // launch extra — unlike the scene, which the runner rewrites in place.
    Function("getShowcaseTheme") {
      appContext.currentActivity?.intent?.getStringExtra("showcaseTheme")
    }

    Function("prepareShowcaseCapture") {
      // Android app data is cleared by the host runner before launch.
    }

    Function("markShowcaseReady") { scene: String ->
      appContext.reactContext
        ?.filesDir
        ?.resolve("t3-showcase-ready")
        ?.writeText(scene)
    }
  }

  private fun compressText(text: String): ByteArray {
    val data = ByteArrayOutputStream()
    GZIPOutputStream(data).use { it.write(text.toByteArray()) }
    return data.toByteArray()
  }

  private fun decompressText(data: ByteArray): String =
    GZIPInputStream(data.inputStream()).bufferedReader().use { it.readText() }

  // Clears a consumed cold-start navigation intent so an in-process JS reload
  // (such as an expo-updates background restart) or activity recreation cannot reopen the same thread.
  private fun consumeLaunchIntent(kind: String): Boolean {
    val activity = appContext.currentActivity
    val currentIntent = activity?.intent ?: return false
    val consumable = isConsumableLaunchIntent(
      currentIntent.action,
      currentIntent.dataString,
      kind,
      currentIntent.extras?.containsKey("google.message_id") == true
    )
    if (consumable) {
      activity.intent = Intent(Intent.ACTION_MAIN)
        .addCategory(Intent.CATEGORY_LAUNCHER)
        .putExtra(EXTRA_LAUNCH_INTENT_CONSUMED, true)
    }
    return consumable
  }
}

private const val EXTRA_LAUNCH_INTENT_CONSUMED = "com.t3tools.t3code.LAUNCH_INTENT_CONSUMED"

internal fun isConsumableLaunchIntent(
  action: String?,
  dataString: String?,
  kind: String,
  hasNotification: Boolean
): Boolean = when (kind) {
  "url" -> {
    val host = dataString?.let { Uri.parse(it).host }
    dataString != null &&
      host != "expo-development-client" &&
      host != "expo-sharing" &&
      (action == Intent.ACTION_VIEW || action == "android.nfc.action.NDEF_DISCOVERED")
  }
  "shortcut" -> action == "expo.modules.quickactions.SHORTCUT"
  "notification" -> {
    val host = dataString?.let { Uri.parse(it).host }
    hasNotification &&
      host !in setOf("expo-development-client", "expo-sharing") &&
      action !in setOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)
  }
  else -> false
}

// Android 10+ lets apps add their own media without a storage permission.
@RequiresApi(Build.VERSION_CODES.Q)
private fun saveToMediaLibrary(context: Context, source: Uri, mimeType: String, name: String) {
  val video = mimeType.startsWith("video/")
  val kind = if (video) "video" else "image"
  val resolver = context.contentResolver
  val values = ContentValues().apply {
    put(MediaStore.MediaColumns.DISPLAY_NAME, name)
    put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
    put(
      MediaStore.MediaColumns.RELATIVE_PATH,
      "${if (video) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES}/trine"
    )
    put(MediaStore.MediaColumns.IS_PENDING, 1)
  }
  val collection = if (video) {
    MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
  } else {
    MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
  }
  val target =
    resolver.insert(collection, values)
      ?: error("Could not create the $kind in the gallery.")
  runCatching {
    val input = resolver.openInputStream(source) ?: error("The $kind is no longer available.")
    input.use { from ->
      val output = resolver.openOutputStream(target) ?: error("Could not write the $kind.")
      output.use { from.copyTo(it) }
    }
    resolver.update(
      target,
      ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) },
      null,
      null
    )
  }.onFailure { resolver.delete(target, null, null) }.getOrThrow()
}
