package expo.modules.t3tamable

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.util.Base64
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.ArrayDeque
import java.util.UUID

class T3TamaBleModule : Module() {

  private data class PendingBleWrite(
    val isOta: Boolean,
    val payload: ByteArray,
    val promise: Promise?,
  )

  companion object {
    val SERVICE_UUID: UUID = UUID.fromString("7a6d0001-3c0d-4e5a-9b1f-54616d613301")
    val RX_CHAR_UUID: UUID = UUID.fromString("7a6d0002-3c0d-4e5a-9b1f-54616d613301")
    val TX_CHAR_UUID: UUID = UUID.fromString("7a6d0003-3c0d-4e5a-9b1f-54616d613301")
    val AUDIO_CHAR_UUID: UUID = UUID.fromString("7a6d0004-3c0d-4e5a-9b1f-54616d613301")
    val OTA_CHAR_UUID: UUID = UUID.fromString("7a6d0005-3c0d-4e5a-9b1f-54616d613301")
    val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

    private const val MAX_RX_LINE_BYTES = 12288
    private const val MAX_WRITE_QUEUE = 128
    private const val WRITE_WATCHDOG_MS = 1200L
    private const val DEFAULT_MTU = 23
    private const val TARGET_MTU = 517
    private const val MAX_CHUNK_BYTES = 244
    private const val MAX_OTA_CHUNK_BYTES = 512
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val lock = Any()

  private var scanner: BluetoothLeScanner? = null
  private var scanning = false
  private var scanCallback: ScanCallback? = null

  private var gatt: BluetoothGatt? = null
  private var rxChar: BluetoothGattCharacteristic? = null
  private var txChar: BluetoothGattCharacteristic? = null
  private var audioChar: BluetoothGattCharacteristic? = null
  private var otaChar: BluetoothGattCharacteristic? = null
  private val pendingNotifyChars: ArrayDeque<BluetoothGattCharacteristic> = ArrayDeque()

  private var connectionState: String = "disconnected" // disconnected | connecting | connected | reconnecting
  private var targetAddress: String? = null
  private var targetName: String? = null
  private var autoReconnect: Boolean = false
  private var keepAliveService: Boolean = false
  private var userDisconnected: Boolean = false
  private var negotiatedMtu: Int = DEFAULT_MTU
  private var lastError: String? = null
  private var reconnectAttempt: Int = 0

  private val writeQueue: ArrayDeque<PendingBleWrite> = ArrayDeque()
  private var inFlightWrite: PendingBleWrite? = null
  private val txAccum = StringBuilder()

  private fun failAllPendingWritesLocked() {
    val active = inFlightWrite
    inFlightWrite = null
    active?.promise?.let { runCatching { it.resolve(false) } }
    while (writeQueue.isNotEmpty()) {
      writeQueue.pollFirst()?.promise?.let { runCatching { it.resolve(false) } }
    }
  }

  private val writeWatchdog = Runnable {
    synchronized(lock) {
      val stalled = inFlightWrite
      if (stalled != null) {
        inFlightWrite = null
        stalled.promise?.let { runCatching { it.resolve(false) } }
        drainWriteQueueLocked()
      }
    }
  }

  private val reconnectRunnable = Runnable {
    val (addr, name, shouldReconnect) = synchronized(lock) {
      Triple(targetAddress, targetName, autoReconnect && !userDisconnected)
    }
    if (shouldReconnect && !addr.isNullOrBlank()) {
      connectInternal(addr, name, autoReconnect = true, keepAlive = keepAliveService)
    }
  }

  private fun bluetoothAdapter(): BluetoothAdapter? {
    val ctx = appContext.reactContext ?: return null
    val mgr = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: return null
    return mgr.adapter
  }

  private fun hasBluetoothPermissions(): Boolean {
    val ctx = appContext.reactContext ?: return false
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_SCAN) ==
        PackageManager.PERMISSION_GRANTED &&
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT) ==
        PackageManager.PERMISSION_GRANTED
    } else {
      ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) ==
        PackageManager.PERMISSION_GRANTED
    }
  }

  private fun statusSnapshot(): Map<String, Any?> {
    val adapter = bluetoothAdapter()
    return synchronized(lock) {
      mapOf(
        "supported" to (adapter != null),
        "bluetoothEnabled" to (adapter?.isEnabled == true),
        "permissionsGranted" to hasBluetoothPermissions(),
        "scanning" to scanning,
        "state" to connectionState,
        "deviceId" to targetAddress,
        "deviceName" to targetName,
        "mtu" to negotiatedMtu,
        "otaSupported" to (otaChar != null),
        "foregroundServiceActive" to T3TamaBleForegroundService.isActiveOrPending,
        "error" to lastError,
      )
    }
  }

  private fun emitStateChange() {
    val snap = statusSnapshot()
    val ctx = appContext.reactContext
    if (ctx != null) {
      val (state, name, keepAlive) = synchronized(lock) {
        Triple(connectionState, targetName ?: "Tama3code", keepAliveService)
      }
      if (keepAlive && (state == "connected" || state == "connecting" || state == "reconnecting")) {
        val label = when (state) {
          "connected" -> "Connected · Syncing with trine"
          "reconnecting" -> "Reconnecting…"
          else -> "Connecting…"
        }
        T3TamaBleForegroundService.start(ctx, name, label)
      } else {
        T3TamaBleForegroundService.stop(ctx)
      }
    }
    runCatching { sendEvent("onStateChange", snap) }
  }

  private fun cancelReconnect() {
    mainHandler.removeCallbacks(reconnectRunnable)
  }

  private fun scheduleReconnectLocked() {
    if (!autoReconnect || userDisconnected || targetAddress.isNullOrBlank()) return
    val delayMs = when (reconnectAttempt) {
      0 -> 2_000L
      1 -> 4_000L
      2 -> 8_000L
      else -> 15_000L
    }
    reconnectAttempt = (reconnectAttempt + 1).coerceAtMost(10)
    connectionState = "reconnecting"
    mainHandler.removeCallbacks(reconnectRunnable)
    mainHandler.postDelayed(reconnectRunnable, delayMs)
  }

  private fun handleIncomingBytes(bytes: ByteArray) {
    if (bytes.isEmpty()) return
    val completed = mutableListOf<String>()
    val text = bytes.toString(Charsets.UTF_8)
    synchronized(lock) {
      for (ch in text) {
        if (ch == '\r') continue
        if (ch == '\n') {
          if (txAccum.isNotEmpty()) {
            completed.add(txAccum.toString())
            txAccum.setLength(0)
          }
        } else if (txAccum.length < MAX_RX_LINE_BYTES) {
          txAccum.append(ch)
        } else {
          txAccum.setLength(0)
        }
      }
    }
    for (line in completed) {
      runCatching {
        sendEvent("onMessage", mapOf("line" to line))
      }
    }
  }

  @SuppressLint("MissingPermission")
  private fun drainWriteQueueLocked() {
    if (inFlightWrite != null) return
    val activeGatt = gatt ?: run {
      failAllPendingWritesLocked()
      return
    }
    while (writeQueue.isNotEmpty()) {
      val next = writeQueue.pollFirst() ?: return
      val characteristic = if (next.isOta) otaChar else rxChar
      if (characteristic == null) {
        next.promise?.let { runCatching { it.resolve(false) } }
        continue
      }
      inFlightWrite = next
      mainHandler.removeCallbacks(writeWatchdog)
      mainHandler.postDelayed(writeWatchdog, WRITE_WATCHDOG_MS)

      val ok = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          val code = activeGatt.writeCharacteristic(
            characteristic,
            next.payload,
            BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE,
          )
          code == android.bluetooth.BluetoothStatusCodes.SUCCESS
        } else {
          @Suppress("DEPRECATION")
          characteristic.writeType = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
          @Suppress("DEPRECATION")
          characteristic.value = next.payload
          @Suppress("DEPRECATION")
          activeGatt.writeCharacteristic(characteristic)
        }
      }.getOrDefault(false)

      if (!ok) {
        inFlightWrite = null
        mainHandler.removeCallbacks(writeWatchdog)
        next.promise?.let { runCatching { it.resolve(false) } }
        mainHandler.postDelayed({
          synchronized(lock) { drainWriteQueueLocked() }
        }, 20L)
      }
      return
    }
  }

  @SuppressLint("MissingPermission")
  private fun enableNextNotificationLocked(activeGatt: BluetoothGatt): Boolean {
    while (pendingNotifyChars.isNotEmpty()) {
      val characteristic = pendingNotifyChars.pollFirst() ?: break
      if (!activeGatt.setCharacteristicNotification(characteristic, true)) {
        continue
      }
      val descriptor = characteristic.getDescriptor(CCCD_UUID) ?: continue
      val started = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          activeGatt.writeDescriptor(descriptor, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) ==
            android.bluetooth.BluetoothStatusCodes.SUCCESS
        } else {
          @Suppress("DEPRECATION")
          descriptor.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
          @Suppress("DEPRECATION")
          activeGatt.writeDescriptor(descriptor)
        }
      }.getOrDefault(false)
      if (started) return true
    }
    return false
  }

  private val gattCallback = object : BluetoothGattCallback() {
    @SuppressLint("MissingPermission")
    override fun onConnectionStateChange(activeGatt: BluetoothGatt, status: Int, newState: Int) {
      var shouldEmit = true
      synchronized(lock) {
        if (gatt != activeGatt) {
          runCatching { activeGatt.close() }
          shouldEmit = false
          return@synchronized
        }
        if (status == BluetoothGatt.GATT_SUCCESS && newState == BluetoothProfile.STATE_CONNECTED) {
          lastError = null
          reconnectAttempt = 0
          negotiatedMtu = DEFAULT_MTU
          failAllPendingWritesLocked()
          txAccum.setLength(0)
          connectionState = "connecting"
          val requested = runCatching { activeGatt.requestMtu(TARGET_MTU) }.getOrDefault(false)
          if (!requested) {
            activeGatt.discoverServices()
          }
        } else {
          mainHandler.removeCallbacks(writeWatchdog)
          failAllPendingWritesLocked()
          txAccum.setLength(0)
          rxChar = null
          txChar = null
          audioChar = null
          otaChar = null
          pendingNotifyChars.clear()
          negotiatedMtu = DEFAULT_MTU
          runCatching { activeGatt.close() }
          gatt = null
          if (status != BluetoothGatt.GATT_SUCCESS && !userDisconnected) {
            lastError = "BLE disconnected (status $status)"
          }
          if (autoReconnect && !userDisconnected) {
            scheduleReconnectLocked()
          } else {
            connectionState = "disconnected"
          }
        }
      }
      if (shouldEmit) emitStateChange()
    }

    @SuppressLint("MissingPermission")
    override fun onMtuChanged(activeGatt: BluetoothGatt, mtu: Int, status: Int) {
      synchronized(lock) {
        if (gatt != activeGatt) return
        if (status == BluetoothGatt.GATT_SUCCESS && mtu > DEFAULT_MTU) {
          negotiatedMtu = mtu
        }
        activeGatt.discoverServices()
      }
    }

    @SuppressLint("MissingPermission")
    override fun onServicesDiscovered(activeGatt: BluetoothGatt, status: Int) {
      var failed = false
      synchronized(lock) {
        if (gatt != activeGatt) return
        if (status != BluetoothGatt.GATT_SUCCESS) {
          lastError = "Service discovery failed ($status)"
          failed = true
        } else {
          val service = activeGatt.getService(SERVICE_UUID)
          val rx = service?.getCharacteristic(RX_CHAR_UUID)
          val tx = service?.getCharacteristic(TX_CHAR_UUID)
          val audio = service?.getCharacteristic(AUDIO_CHAR_UUID)
          val ota = service?.getCharacteristic(OTA_CHAR_UUID)
          if (service == null || rx == null || tx == null) {
            lastError = "Tama3code BLE service not found on device"
            failed = true
          } else {
            rxChar = rx
            txChar = tx
            audioChar = audio
            otaChar = ota
            pendingNotifyChars.clear()
            pendingNotifyChars.addLast(tx)
            if (audio != null) {
              pendingNotifyChars.addLast(audio)
            }
            runCatching {
              activeGatt.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
            }
            if (!enableNextNotificationLocked(activeGatt)) {
              // Proceed anyway if CCCD descriptors are absent; otherwise mark connected when done.
              connectionState = "connected"
              lastError = null
            }
          }
        }
      }
      if (failed) {
        runCatching { activeGatt.disconnect() }
      }
      emitStateChange()
    }

    override fun onDescriptorWrite(
      activeGatt: BluetoothGatt,
      descriptor: BluetoothGattDescriptor,
      status: Int,
    ) {
      var shouldEmit = false
      synchronized(lock) {
        if (gatt != activeGatt) return
        if (descriptor.uuid == CCCD_UUID) {
          if (status != BluetoothGatt.GATT_SUCCESS && descriptor.characteristic?.uuid == TX_CHAR_UUID) {
            lastError = "Notification subscribe failed ($status)"
            pendingNotifyChars.clear()
            shouldEmit = true
          } else if (!enableNextNotificationLocked(activeGatt)) {
            connectionState = "connected"
            lastError = null
            shouldEmit = true
          }
        }
      }
      if (shouldEmit) emitStateChange()
    }

    override fun onCharacteristicWrite(
      activeGatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      status: Int,
    ) {
      synchronized(lock) {
        if (gatt != activeGatt) return
        mainHandler.removeCallbacks(writeWatchdog)
        val completed = inFlightWrite
        inFlightWrite = null
        completed?.promise?.let {
          runCatching { it.resolve(status == BluetoothGatt.GATT_SUCCESS) }
        }
        drainWriteQueueLocked()
      }
    }

    override fun onCharacteristicChanged(
      activeGatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      value: ByteArray,
    ) {
      when (characteristic.uuid) {
        TX_CHAR_UUID -> handleIncomingBytes(value)
        AUDIO_CHAR_UUID -> {
          if (value.isNotEmpty()) {
            val encoded = Base64.encodeToString(value, Base64.NO_WRAP)
            runCatching { sendEvent("onAudioChunk", mapOf("data" to encoded)) }
          }
        }
      }
    }

    @Deprecated("Deprecated in API 33")
    @Suppress("DEPRECATION")
    override fun onCharacteristicChanged(
      activeGatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
    ) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
        val bytes = characteristic.value ?: return
        when (characteristic.uuid) {
          TX_CHAR_UUID -> handleIncomingBytes(bytes)
          AUDIO_CHAR_UUID -> {
            if (bytes.isNotEmpty()) {
              val encoded = Base64.encodeToString(bytes, Base64.NO_WRAP)
              runCatching { sendEvent("onAudioChunk", mapOf("data" to encoded)) }
            }
          }
        }
      }
    }
  }

  @SuppressLint("MissingPermission")
  private fun stopScanInternal() {
    val activeScanner: BluetoothLeScanner?
    val cb: ScanCallback?
    synchronized(lock) {
      if (!scanning) return
      scanning = false
      activeScanner = scanner
      cb = scanCallback
      scanCallback = null
    }
    if (activeScanner != null && cb != null) {
      runCatching { activeScanner.stopScan(cb) }
    }
    emitStateChange()
  }

  @SuppressLint("MissingPermission")
  private fun startScanInternal(): Map<String, Any?> {
    if (!hasBluetoothPermissions()) {
      synchronized(lock) { lastError = "Bluetooth permissions are not granted" }
      return statusSnapshot()
    }
    val adapter = bluetoothAdapter()
    if (adapter == null || !adapter.isEnabled) {
      synchronized(lock) { lastError = "Bluetooth is turned off" }
      return statusSnapshot()
    }
    val leScanner = adapter.bluetoothLeScanner
    if (leScanner == null) {
      synchronized(lock) { lastError = "BLE scanner unavailable" }
      return statusSnapshot()
    }

    stopScanInternal()

    val cb = object : ScanCallback() {
      override fun onScanResult(callbackType: Int, result: ScanResult) {
        val device = result.device ?: return
        val record = result.scanRecord
        val advertisedName = record?.deviceName ?: runCatching { device.name }.getOrNull() ?: ""
        val hasService = record?.serviceUuids?.any { it.uuid == SERVICE_UUID } == true
        if (!hasService && !advertisedName.startsWith("Tama3code", ignoreCase = true)) {
          return
        }
        runCatching {
          sendEvent(
            "onDeviceFound",
            mapOf(
              "id" to device.address,
              "name" to (advertisedName.ifBlank { "Tama3code (${device.address.takeLast(5)})" }),
              "rssi" to result.rssi,
            ),
          )
        }
      }

      override fun onScanFailed(errorCode: Int) {
        synchronized(lock) {
          scanning = false
          scanCallback = null
          lastError = "BLE scan failed (code $errorCode)"
        }
        emitStateChange()
      }
    }

    // Match in onScanResult by service UUID OR advertised name prefix so devices advertising
    // their 128-bit service UUID in Scan Response are always discovered across Android chipsets.
    val filters = emptyList<ScanFilter>()
    val settings = ScanSettings.Builder()
      .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
      .build()

    synchronized(lock) {
      scanner = leScanner
      scanCallback = cb
      scanning = true
      lastError = null
    }
    runCatching { leScanner.startScan(filters, settings, cb) }.onFailure { err ->
      synchronized(lock) {
        scanning = false
        scanCallback = null
        lastError = err.message ?: "Failed to start BLE scan"
      }
    }
    emitStateChange()
    return statusSnapshot()
  }

  @SuppressLint("MissingPermission")
  private fun connectInternal(
    address: String,
    deviceName: String?,
    autoReconnect: Boolean,
    keepAlive: Boolean,
  ): Map<String, Any?> {
    val ctx = appContext.reactContext
    if (ctx == null) {
      synchronized(lock) { lastError = "Android context unavailable" }
      return statusSnapshot()
    }
    if (!hasBluetoothPermissions()) {
      synchronized(lock) { lastError = "Bluetooth permissions are not granted" }
      return statusSnapshot()
    }
    val adapter = bluetoothAdapter()
    if (adapter == null || !adapter.isEnabled) {
      synchronized(lock) { lastError = "Bluetooth is turned off" }
      return statusSnapshot()
    }

    stopScanInternal()
    cancelReconnect()

    val oldGatt: BluetoothGatt?
    synchronized(lock) {
      oldGatt = gatt
      gatt = null
      rxChar = null
      txChar = null
      audioChar = null
      otaChar = null
      pendingNotifyChars.clear()
      failAllPendingWritesLocked()
      txAccum.setLength(0)
      targetAddress = address
      if (!deviceName.isNullOrBlank()) targetName = deviceName
      this.autoReconnect = autoReconnect
      this.keepAliveService = keepAlive
      this.userDisconnected = false
      connectionState = "connecting"
      lastError = null
    }
    if (oldGatt != null) {
      runCatching { oldGatt.disconnect() }
      runCatching { oldGatt.close() }
    }

    val remote = runCatching { adapter.getRemoteDevice(address) }.getOrNull()
    if (remote == null) {
      synchronized(lock) {
        connectionState = "disconnected"
        lastError = "Invalid Bluetooth address"
      }
      emitStateChange()
      return statusSnapshot()
    }

    val newGatt = runCatching {
      remote.connectGatt(ctx.applicationContext, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
    }.getOrNull()

    if (newGatt == null) {
      synchronized(lock) {
        connectionState = "disconnected"
        lastError = "Failed to open GATT connection"
      }
      emitStateChange()
      return statusSnapshot()
    }

    synchronized(lock) {
      gatt = newGatt
    }
    emitStateChange()
    return statusSnapshot()
  }

  @SuppressLint("MissingPermission")
  private fun disconnectInternal(clearTarget: Boolean = false): Map<String, Any?> {
    cancelReconnect()
    mainHandler.removeCallbacks(writeWatchdog)
    val oldGatt: BluetoothGatt?
    synchronized(lock) {
      userDisconnected = true
      autoReconnect = false
      oldGatt = gatt
      gatt = null
      rxChar = null
      txChar = null
      audioChar = null
      otaChar = null
      pendingNotifyChars.clear()
      failAllPendingWritesLocked()
      txAccum.setLength(0)
      negotiatedMtu = DEFAULT_MTU
      connectionState = "disconnected"
      lastError = null
      if (clearTarget) {
        targetAddress = null
        targetName = null
      }
    }
    if (oldGatt != null) {
      runCatching { oldGatt.disconnect() }
      runCatching { oldGatt.close() }
    }
    appContext.reactContext?.let { T3TamaBleForegroundService.stop(it) }
    emitStateChange()
    return statusSnapshot()
  }

  private fun sendLineInternal(line: String): Boolean {
    val payload = (if (line.endsWith("\n")) line else "$line\n").toByteArray(Charsets.UTF_8)
    synchronized(lock) {
      if (connectionState != "connected" || gatt == null || rxChar == null) return false
      val chunkSize = (negotiatedMtu - 3).coerceIn(20, MAX_CHUNK_BYTES)
      var offset = 0
      while (offset < payload.size) {
        val end = (offset + chunkSize).coerceAtMost(payload.size)
        if (writeQueue.size >= MAX_WRITE_QUEUE) {
          // Drop oldest non-OTA writes if queue backs up so latest state wins without aborting OTA.
          val iterator = writeQueue.iterator()
          while (iterator.hasNext()) {
            if (!iterator.next().isOta) iterator.remove()
          }
        }
        writeQueue.addLast(
          PendingBleWrite(
            isOta = false,
            payload = payload.copyOfRange(offset, end),
            promise = null,
          ),
        )
        offset = end
      }
      drainWriteQueueLocked()
      return true
    }
  }

  private fun writeOtaChunkInternal(dataBase64: String, promise: Promise) {
    val bytes = runCatching { Base64.decode(dataBase64, Base64.DEFAULT) }.getOrNull()
    if (bytes == null || bytes.size <= 4 || bytes.size > MAX_OTA_CHUNK_BYTES) {
      promise.resolve(false)
      return
    }
    synchronized(lock) {
      if (connectionState != "connected" || gatt == null || otaChar == null) {
        promise.resolve(false)
        return
      }
      val maxAtt = (negotiatedMtu - 3).coerceAtLeast(20)
      if (bytes.size > maxAtt) {
        promise.resolve(false)
        return
      }
      writeQueue.addLast(PendingBleWrite(isOta = true, payload = bytes, promise = promise))
      drainWriteQueueLocked()
    }
  }

  override fun definition() = ModuleDefinition {
    Name("T3TamaBle")

    Events(
      "onStateChange",
      "onDeviceFound",
      "onMessage",
      "onAudioChunk",
    )

    OnCreate {
      T3TamaBleForegroundService.onStopRequested = {
        disconnectInternal(clearTarget = false)
      }
    }

    OnDestroy {
      T3TamaBleForegroundService.onStopRequested = null
      stopScanInternal()
      disconnectInternal(clearTarget = false)
    }

    AsyncFunction("getStatus") { ->
      statusSnapshot()
    }

    AsyncFunction("startScan") { ->
      startScanInternal()
    }

    AsyncFunction("stopScan") { ->
      stopScanInternal()
      statusSnapshot()
    }

    AsyncFunction("connect") {
      address: String,
      deviceName: String?,
      autoReconnect: Boolean?,
      keepAlive: Boolean?,
      ->
      connectInternal(
        address = address,
        deviceName = deviceName,
        autoReconnect = autoReconnect ?: true,
        keepAlive = keepAlive ?: true,
      )
    }

    AsyncFunction("disconnect") { clearTarget: Boolean? ->
      disconnectInternal(clearTarget = clearTarget ?: false)
    }

    AsyncFunction("setBackgroundServiceEnabled") { enabled: Boolean ->
      synchronized(lock) { keepAliveService = enabled }
      emitStateChange()
      statusSnapshot()
    }

    AsyncFunction("sendLine") { line: String ->
      sendLineInternal(line)
    }

    AsyncFunction("writeOtaChunk") { dataBase64: String, promise: Promise ->
      writeOtaChunkInternal(dataBase64, promise)
    }
  }
}
