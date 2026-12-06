package expo.modules.t3agentnotifications

import android.content.ContentResolver
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri

internal object NotificationSoundCatalog {
  const val DEFAULT_ID = "default"
  const val DEFAULT_CHANNEL_ID = "agent-alerts"
  const val DEFAULT_CHANNEL_NAME = "Agent alerts"
  const val CUSTOM_CHANNEL_PREFIX = "agent-alerts-"

  data class Entry(
    val id: String,
    val rawResourceName: String,
    val rawResId: Int,
    val channelLabel: String,
  )

  private val entries = listOf(
    Entry("glass_prism", "gc_notif_glass_prism", R.raw.gc_notif_glass_prism, "Glass Prism"),
    Entry("obsidian_sonar", "gc_notif_obsidian_sonar", R.raw.gc_notif_obsidian_sonar, "Obsidian Sonar"),
    Entry("neon_pulse", "gc_notif_neon_pulse", R.raw.gc_notif_neon_pulse, "Neon Pulse"),
    Entry("aurora_chord", "gc_notif_aurora_chord", R.raw.gc_notif_aurora_chord, "Aurora Chord"),
    Entry("cyber_lock", "gc_notif_cyber_lock", R.raw.gc_notif_cyber_lock, "Cyber Lock"),
    Entry("velvet_horizon", "gc_notif_velvet_horizon", R.raw.gc_notif_velvet_horizon, "Velvet Horizon"),
    Entry("pastel_pop", "gc_notif_pastel_pop", R.raw.gc_notif_pastel_pop, "Pastel Pop"),
    Entry("kirakira_box", "gc_notif_kirakira_box", R.raw.gc_notif_kirakira_box, "Sparkle Music Box"),
    Entry("pixel_levelup", "gc_notif_pixel_levelup", R.raw.gc_notif_pixel_levelup, "Pixel Level Up"),
    Entry("warp_beam", "gc_notif_warp_beam", R.raw.gc_notif_warp_beam, "Warp Beam"),
    Entry("spring_coin", "gc_notif_spring_coin", R.raw.gc_notif_spring_coin, "Arcade Coin"),
    Entry("clean_chime", "gc_notif_clean_chime", R.raw.gc_notif_clean_chime, "Clean Chime"),
    Entry("soft_bell", "gc_notif_soft_bell", R.raw.gc_notif_soft_bell, "Soft Bell"),
  )

  private val byId = entries.associateBy { it.id }

  fun normalizeId(rawId: String?): String =
    if (rawId != null && byId.containsKey(rawId)) rawId else DEFAULT_ID

  fun channelIdFor(soundId: String): String {
    val normalized = normalizeId(soundId)
    return if (normalized == DEFAULT_ID) DEFAULT_CHANNEL_ID else "$CUSTOM_CHANNEL_PREFIX$normalized"
  }

  fun channelNameFor(soundId: String): String {
    val entry = byId[normalizeId(soundId)] ?: return DEFAULT_CHANNEL_NAME
    return "$DEFAULT_CHANNEL_NAME (${entry.channelLabel})"
  }

  fun isCustomAlertChannelId(channelId: String): Boolean =
    channelId.startsWith(CUSTOM_CHANNEL_PREFIX)

  fun rawResourceId(context: Context, soundId: String): Int {
    val entry = byId[normalizeId(soundId)] ?: return 0
    val pkgResId = context.resources.getIdentifier(entry.rawResourceName, "raw", context.packageName)
    return if (pkgResId != 0) pkgResId else entry.rawResId
  }

  fun soundUriFor(context: Context, soundId: String): Uri? {
    val entry = byId[normalizeId(soundId)] ?: return null
    if (rawResourceId(context, entry.id) == 0) return null
    return Uri.Builder()
      .scheme(ContentResolver.SCHEME_ANDROID_RESOURCE)
      .authority(context.packageName)
      .appendPath("raw")
      .appendPath(entry.rawResourceName)
      .build()
  }

  fun notificationAudioAttributes(): AudioAttributes =
    AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_NOTIFICATION)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
}
