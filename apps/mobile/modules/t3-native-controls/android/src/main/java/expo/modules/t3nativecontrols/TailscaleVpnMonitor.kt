package expo.modules.t3nativecontrols

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.provider.Settings
import java.util.Locale

const val TAILSCALE_PACKAGE = "com.tailscale.ipn"
const val TAILSCALE_IPN_RECEIVER = "com.tailscale.ipn.IPNReceiver"
const val ACTION_CONNECT_VPN = "com.tailscale.ipn.CONNECT_VPN"

data class TailscaleVpnStatus(
  val installed: Boolean,
  val vpnActive: Boolean,
  val tailscaleActive: Boolean,
  val otherVpnActive: Boolean,
) {
  fun toMap(): Map<String, Any> = mapOf(
    "installed" to installed,
    "vpnActive" to vpnActive,
    "tailscaleActive" to tailscaleActive,
    "otherVpnActive" to otherVpnActive,
  )

  companion object {
    val EMPTY = TailscaleVpnStatus(
      installed = false,
      vpnActive = false,
      tailscaleActive = false,
      otherVpnActive = false,
    )
  }
}

private val DOMAIN_SEPARATOR_REGEX = Regex("[\\s,;]+")

internal fun isTailscaleIpv6Ula(bytes: ByteArray): Boolean =
  bytes.size == 16 &&
    (bytes[0].toInt() and 0xff) == 0xfd &&
    (bytes[1].toInt() and 0xff) == 0x7a &&
    (bytes[2].toInt() and 0xff) == 0x11 &&
    (bytes[3].toInt() and 0xff) == 0x5c &&
    (bytes[4].toInt() and 0xff) == 0xa1 &&
    (bytes[5].toInt() and 0xff) == 0xe0

internal fun isCgnatIpv4(bytes: ByteArray): Boolean =
  bytes.size == 4 &&
    (bytes[0].toInt() and 0xff) == 100 &&
    (bytes[1].toInt() and 0xc0) == 64

internal fun isTailscaleDns(bytes: ByteArray): Boolean = when {
  bytes.size == 4 ->
    (bytes[0].toInt() and 0xff) == 100 &&
      (bytes[1].toInt() and 0xff) == 100 &&
      (bytes[2].toInt() and 0xff) == 100 &&
      (bytes[3].toInt() and 0xff) == 100
  bytes.size == 16 && isTailscaleIpv6Ula(bytes) ->
    (6..14).all { index -> bytes[index].toInt() == 0 } &&
      (bytes[15].toInt() and 0xff) == 0x53
  else -> false
}

internal fun isTailscaleDomain(domains: String?): Boolean =
  !domains.isNullOrBlank() &&
    domains
      .split(DOMAIN_SEPARATOR_REGEX)
      .asSequence()
      .map { it.trim().trimEnd('.').lowercase(Locale.ROOT) }
      .any { token -> token == "ts.net" || token.endsWith(".ts.net") }

internal fun isTailscaleLink(
  linkAddresses: List<ByteArray>,
  dnsServers: List<ByteArray>,
  domains: String?,
  tailscaleInstalled: Boolean,
): Boolean =
  linkAddresses.any(::isTailscaleIpv6Ula) ||
    dnsServers.any(::isTailscaleDns) ||
    isTailscaleDomain(domains) ||
    (tailscaleInstalled && linkAddresses.any(::isCgnatIpv4))

class TailscaleVpnMonitor {
  private data class PendingEmission(
    val status: TailscaleVpnStatus,
    val listener: (TailscaleVpnStatus) -> Unit,
  )

  private val lock = Any()
  private val vpnNetworks = mutableMapOf<Network, Boolean>()
  private var connectivityManager: ConnectivityManager? = null
  private var activeCallback: ConnectivityManager.NetworkCallback? = null
  private var appContext: Context? = null
  private var onChangeListener: ((TailscaleVpnStatus) -> Unit)? = null
  private var lastEmittedStatus: TailscaleVpnStatus? = null

  fun readStatus(context: Context): TailscaleVpnStatus = synchronized(lock) {
    buildStatusLocked(context.applicationContext, liveScan = true)
  }

  fun startObserving(context: Context, onChange: (TailscaleVpnStatus) -> Unit) {
    val applicationContext = context.applicationContext
    val cm = applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      ?: return

    val callbackToRegister = prepareObservationLocked(applicationContext, cm, onChange) ?: return

    // Split-tunnel Tailscale VPNs omit NET_CAPABILITY_INTERNET; removing
    // NET_CAPABILITY_NOT_VPN is required to receive VPN callbacks.
    val request = NetworkRequest.Builder()
      .addTransportType(NetworkCapabilities.TRANSPORT_VPN)
      .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
      .build()

    val registered = runCatching {
      cm.registerNetworkCallback(request, callbackToRegister)
      true
    }.getOrDefault(false)

    finalizeRegistration(cm, callbackToRegister, registered)
  }

  fun stopObserving() {
    val cm: ConnectivityManager?
    val callback: ConnectivityManager.NetworkCallback?
    synchronized(lock) {
      cm = connectivityManager
      callback = activeCallback
      activeCallback = null
      connectivityManager = null
      appContext = null
      onChangeListener = null
      lastEmittedStatus = null
      vpnNetworks.clear()
    }
    if (cm != null && callback != null) {
      runCatching { cm.unregisterNetworkCallback(callback) }
    }
  }

  fun requestTailscaleConnect(context: Context): Boolean {
    if (!isTailscaleInstalled(context)) return false
    return runCatching {
      val intent = Intent(ACTION_CONNECT_VPN).apply {
        component = ComponentName(TAILSCALE_PACKAGE, TAILSCALE_IPN_RECEIVER)
        addFlags(Intent.FLAG_INCLUDE_STOPPED_PACKAGES)
      }
      context.sendBroadcast(intent)
      true
    }.getOrDefault(false)
  }

  fun openVpnSettings(context: Context): Boolean = runCatching {
    val intent = Intent(Settings.ACTION_VPN_SETTINGS).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    context.startActivity(intent)
    true
  }.getOrDefault(false)

  private fun prepareObservationLocked(
    applicationContext: Context,
    cm: ConnectivityManager,
    onChange: (TailscaleVpnStatus) -> Unit,
  ): ConnectivityManager.NetworkCallback? = synchronized(lock) {
    appContext = applicationContext
    onChangeListener = onChange
    if (activeCallback != null) {
      null
    } else {
      connectivityManager = cm
      vpnNetworks.clear()
      seedFromLiveScanLocked(cm, isTailscaleInstalled(applicationContext))
      lastEmittedStatus = buildStatusLocked(applicationContext, liveScan = false)

      val callback = createNetworkCallback()
      activeCallback = callback
      callback
    }
  }

  private fun finalizeRegistration(
    cm: ConnectivityManager,
    callbackToRegister: ConnectivityManager.NetworkCallback,
    registered: Boolean,
  ) {
    if (!registered) {
      clearFailedRegistration(callbackToRegister)
      return
    }
    val shouldUnregister = synchronized(lock) { activeCallback !== callbackToRegister }
    if (shouldUnregister) {
      runCatching { cm.unregisterNetworkCallback(callbackToRegister) }
    }
  }

  private fun clearFailedRegistration(callbackToRegister: ConnectivityManager.NetworkCallback) {
    synchronized(lock) {
      if (activeCallback === callbackToRegister) {
        activeCallback = null
        connectivityManager = null
        vpnNetworks.clear()
        lastEmittedStatus = null
      }
    }
  }

  private fun createNetworkCallback(): ConnectivityManager.NetworkCallback =
    object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        handleNetworkUpdated(this, network, linkPropertiesOverride = null)
      }

      override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
        handleNetworkUpdated(this, network, linkPropertiesOverride = linkProperties)
      }

      override fun onCapabilitiesChanged(
        network: Network,
        networkCapabilities: NetworkCapabilities,
      ) {
        if (!networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
          handleNetworkLost(this, network)
        } else {
          handleNetworkUpdated(this, network, linkPropertiesOverride = null)
        }
      }

      override fun onLost(network: Network) {
        handleNetworkLost(this, network)
      }
    }

  private fun handleNetworkUpdated(
    callback: ConnectivityManager.NetworkCallback,
    network: Network,
    linkPropertiesOverride: LinkProperties?,
  ) {
    val emission = synchronized(lock) {
      updateNetworkLocked(callback, network, linkPropertiesOverride)
    }
    emission?.let { it.listener(it.status) }
  }

  private fun updateNetworkLocked(
    callback: ConnectivityManager.NetworkCallback,
    network: Network,
    linkPropertiesOverride: LinkProperties?,
  ): PendingEmission? {
    val ctx = appContext
    val cm = connectivityManager
    if (activeCallback !== callback || ctx == null || cm == null) return null

    val installed = isTailscaleInstalled(ctx)
    val linkProperties = linkPropertiesOverride ?: runCatching {
      cm.getLinkProperties(network)
    }.getOrNull()
    val isTailscale = when {
      linkProperties != null -> evaluateLinkProperties(linkProperties, installed)
      network in vpnNetworks -> vpnNetworks.getValue(network)
      else -> null
    }
    return if (isTailscale != null) {
      vpnNetworks[network] = isTailscale
      nextEmissionLocked(ctx)
    } else {
      null
    }
  }

  private fun handleNetworkLost(
    callback: ConnectivityManager.NetworkCallback,
    network: Network,
  ) {
    val emission = synchronized(lock) {
      val ctx = appContext
      if (activeCallback !== callback || ctx == null || vpnNetworks.remove(network) == null) {
        null
      } else {
        nextEmissionLocked(ctx)
      }
    }
    emission?.let { it.listener(it.status) }
  }

  private fun nextEmissionLocked(context: Context): PendingEmission? {
    val status = buildStatusLocked(context, liveScan = false)
    val listener = onChangeListener
    if (status == lastEmittedStatus) return null
    lastEmittedStatus = status
    return listener?.let { PendingEmission(status, it) }
  }

  private fun isVpnNetwork(cm: ConnectivityManager, network: Network): Boolean =
    runCatching { cm.getNetworkCapabilities(network) }
      .getOrNull()
      ?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true

  private fun seedFromLiveScanLocked(cm: ConnectivityManager, installed: Boolean) {
    @Suppress("DEPRECATION")
    val networks = runCatching { cm.allNetworks }.getOrNull() ?: return
    for (network in networks) {
      if (!isVpnNetwork(cm, network)) continue
      val linkProperties = runCatching { cm.getLinkProperties(network) }.getOrNull()
      if (linkProperties != null) {
        vpnNetworks[network] = evaluateLinkProperties(linkProperties, installed)
      }
    }
  }

  private fun findConnectivityManagerLocked(context: Context): ConnectivityManager? =
    connectivityManager
      ?: (context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager)

  private fun classifyLiveVpnNetworkLocked(
    cm: ConnectivityManager,
    network: Network,
    installed: Boolean,
  ): Boolean {
    val linkProperties = runCatching { cm.getLinkProperties(network) }.getOrNull()
    val isTailscale = if (linkProperties != null) {
      evaluateLinkProperties(linkProperties, installed)
    } else {
      vpnNetworks[network] ?: false
    }
    if (linkProperties != null && network in vpnNetworks) {
      vpnNetworks[network] = isTailscale
    }
    return isTailscale
  }

  private fun scanLiveVpnNetworksLocked(
    cm: ConnectivityManager,
    installed: Boolean,
  ): Map<Network, Boolean>? {
    @Suppress("DEPRECATION")
    val networks = runCatching { cm.allNetworks }.getOrNull() ?: return null
    vpnNetworks.keys.retainAll(networks.toHashSet())

    val live = LinkedHashMap<Network, Boolean>()
    for (network in networks) {
      if (isVpnNetwork(cm, network)) {
        live[network] = classifyLiveVpnNetworkLocked(cm, network, installed)
      } else {
        vpnNetworks.remove(network)
      }
    }
    return live
  }

  private fun buildStatusLocked(context: Context, liveScan: Boolean): TailscaleVpnStatus {
    val installed = isTailscaleInstalled(context)
    val cm = if (liveScan) findConnectivityManagerLocked(context) else null
    val activeVpnNetworks = cm?.let { scanLiveVpnNetworksLocked(it, installed) } ?: vpnNetworks
    val anyVpn = activeVpnNetworks.isNotEmpty()
    val anyTailscale = activeVpnNetworks.values.any { it }
    return TailscaleVpnStatus(
      installed = installed,
      vpnActive = anyVpn,
      tailscaleActive = anyTailscale,
      otherVpnActive = anyVpn && !anyTailscale,
    )
  }

  private fun evaluateLinkProperties(linkProperties: LinkProperties, installed: Boolean): Boolean {
    val linkAddresses = linkProperties.linkAddresses.mapNotNull { it.address?.address }
    val dnsServers = linkProperties.dnsServers.mapNotNull { it.address }
    return isTailscaleLink(
      linkAddresses = linkAddresses,
      dnsServers = dnsServers,
      domains = linkProperties.domains,
      tailscaleInstalled = installed,
    )
  }

  private fun isTailscaleInstalled(context: Context): Boolean {
    val pm = context.packageManager
    val hasLaunchIntent = runCatching {
      pm.getLaunchIntentForPackage(TAILSCALE_PACKAGE) != null
    }.getOrDefault(false)
    if (hasLaunchIntent) return true

    return runCatching {
      val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(TAILSCALE_PACKAGE, PackageManager.PackageInfoFlags.of(0))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(TAILSCALE_PACKAGE, 0)
      }
      info.applicationInfo?.enabled == true
    }.getOrDefault(false)
  }
}
