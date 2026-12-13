package expo.modules.t3androidwidgets

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

enum class WidgetSizeBucket {
  MICRO,
  STRIP_COMPACT,
  STRIP_WIDE,
  COMPACT_SQUARE,
  MEDIUM,
  EXPANDED,
}

data class WidgetLayoutMetrics(
  val bucket: WidgetSizeBucket,
  val paddingDp: Int,
  val showHeaderAllowed: Boolean,
  val showFooterAllowed: Boolean,
  val maxAgentRows: Int,
  val maxUsageProviders: Int,
  val maxWindowsPerProvider: Int,
  val twoColumnUsage: Boolean,
)

object WidgetLayoutClassifier {
  fun classifySize(widthDp: Float, heightDp: Float): WidgetSizeBucket {
    val w = max(40f, widthDp)
    val h = max(40f, heightDp)
    if (h < 105f) {
      return when {
        w < 105f -> WidgetSizeBucket.MICRO
        w < 230f -> WidgetSizeBucket.STRIP_COMPACT
        else -> WidgetSizeBucket.STRIP_WIDE
      }
    }
    if (w < 195f && h < 200f) return WidgetSizeBucket.COMPACT_SQUARE
    if (w >= 195f && h >= 215f) return WidgetSizeBucket.EXPANDED
    return WidgetSizeBucket.MEDIUM
  }

  fun computeMetrics(
    widthDp: Float,
    heightDp: Float,
    density: String,
    showHeader: Boolean,
    requestedMaxRows: Int = 4,
  ): WidgetLayoutMetrics {
    val bucket = classifySize(widthDp, heightDp)
    val compact = density == "compact"
    return when (bucket) {
      WidgetSizeBucket.MICRO -> WidgetLayoutMetrics(
        bucket = bucket,
        paddingDp = if (compact) 6 else 8,
        showHeaderAllowed = false,
        showFooterAllowed = false,
        maxAgentRows = 1,
        maxUsageProviders = 1,
        maxWindowsPerProvider = 1,
        twoColumnUsage = false,
      )
      WidgetSizeBucket.STRIP_COMPACT -> WidgetLayoutMetrics(
        bucket = bucket,
        paddingDp = if (compact) 8 else 10,
        showHeaderAllowed = false,
        showFooterAllowed = false,
        maxAgentRows = 1,
        maxUsageProviders = 2,
        maxWindowsPerProvider = 1,
        twoColumnUsage = false,
      )
      WidgetSizeBucket.STRIP_WIDE -> WidgetLayoutMetrics(
        bucket = bucket,
        paddingDp = if (compact) 8 else 10,
        showHeaderAllowed = false,
        showFooterAllowed = false,
        maxAgentRows = 1,
        maxUsageProviders = 3,
        maxWindowsPerProvider = 1,
        twoColumnUsage = false,
      )
      WidgetSizeBucket.COMPACT_SQUARE -> {
        val baseRows = if (compact) 3 else 2
        WidgetLayoutMetrics(
          bucket = bucket,
          paddingDp = if (compact) 8 else 10,
          showHeaderAllowed = showHeader,
          showFooterAllowed = !showHeader || heightDp >= 150f,
          maxAgentRows = min(requestedMaxRows, baseRows + if (showHeader) 0 else 1),
          maxUsageProviders = 2,
          maxWindowsPerProvider = if (compact) 2 else 1,
          twoColumnUsage = false,
        )
      }
      WidgetSizeBucket.MEDIUM -> {
        val pad = if (compact) 10 else 12
        val headerCost = if (showHeader) (if (compact) 22 else 26) else 0
        val footerCost = 14
        val rowHeight = if (compact) 30 else 36
        val avail = max(36f, heightDp - pad * 2 - headerCost - footerCost - 6)
        val fitRows = max(1, min(5, floor(avail / rowHeight).toInt()))
        WidgetLayoutMetrics(
          bucket = bucket,
          paddingDp = pad,
          showHeaderAllowed = showHeader,
          showFooterAllowed = true,
          maxAgentRows = min(requestedMaxRows, fitRows),
          maxUsageProviders = if (widthDp >= 280f) 3 else 2,
          maxWindowsPerProvider = if (heightDp >= 155f) 2 else 1,
          twoColumnUsage = widthDp >= 260f,
        )
      }
      WidgetSizeBucket.EXPANDED -> {
        val pad = if (compact) 10 else 14
        val headerCost = if (showHeader) (if (compact) 24 else 28) else 0
        val footerCost = 16
        val rowHeight = if (compact) 32 else 38
        val avail = max(72f, heightDp - pad * 2 - headerCost - footerCost - 8)
        val fitRows = max(2, min(8, floor(avail / rowHeight).toInt()))
        WidgetLayoutMetrics(
          bucket = bucket,
          paddingDp = pad,
          showHeaderAllowed = showHeader,
          showFooterAllowed = true,
          maxAgentRows = min(requestedMaxRows, fitRows),
          maxUsageProviders = 4,
          maxWindowsPerProvider = if (heightDp >= 280f) 3 else 2,
          twoColumnUsage = widthDp >= 280f,
        )
      }
    }
  }

  fun phasePriority(phase: String): Int = when (phase) {
    "waiting_for_approval", "waiting_for_input" -> 0
    "failed" -> 1
    "running", "starting" -> 2
    "completed" -> 3
    else -> 4
  }

  fun matchesStateFilter(phase: String, filters: AgentStateFilters): Boolean = when (phase) {
    "starting", "running", "stale" -> filters.working
    "waiting_for_approval" -> filters.waiting
    "waiting_for_input" -> filters.needsInput
    "completed" -> filters.done
    "failed" -> filters.error
    else -> filters.working
  }

  fun selectAgentRows(
    rows: List<AgentRowSnapshot>,
    config: AgentContentConfig,
    staleAt: Long,
    nowMs: Long,
    outOfDateLabel: String,
  ): List<AgentRowSnapshot> {
    val isStale = staleAt > 0L && nowMs >= staleAt
    val normalized = if (isStale) {
      rows.map { row ->
        if (row.phase == "completed" || row.phase == "failed") row
        else row.copy(phase = "stale", status = outOfDateLabel)
      }
    } else {
      rows
    }

    val envSet = config.environmentIds.takeIf { it.isNotEmpty() }?.toSet()
    val projSet = config.projectKeys.takeIf { it.isNotEmpty() }?.toSet()

    val filtered = normalized.filter { row ->
      if (!matchesStateFilter(row.phase, config.states)) return@filter false
      if (envSet != null && row.environmentId !in envSet) return@filter false
      if (projSet != null && row.projectKey !in projSet && row.projectTitle !in projSet) return@filter false
      true
    }

    val comparator: Comparator<AgentRowSnapshot> = when (config.sortOrder) {
      "recent" -> compareByDescending<AgentRowSnapshot> { it.updatedAtMs }.thenBy { it.threadId }
      "project" -> compareBy<AgentRowSnapshot> { it.projectTitle.lowercase() }
        .thenBy { phasePriority(it.phase) }
        .thenByDescending { it.updatedAtMs }
      else -> compareBy<AgentRowSnapshot> { phasePriority(it.phase) }
        .thenByDescending { it.updatedAtMs }
        .thenBy { it.threadId }
    }

    return filtered.sortedWith(comparator).take(config.maxRows)
  }

  fun selectUsageProviders(
    providers: List<UsageProviderSnapshot>,
    config: UsageContentConfig,
  ): List<UsageProviderSnapshot> {
    val filterSet = config.providerIds
      .takeIf { it.isNotEmpty() }
      ?.map { it.lowercase() }
      ?.toSet()

    val filtered = if (filterSet == null) {
      providers
    } else {
      providers.filter { p ->
        p.driver.lowercase() in filterSet || p.name.lowercase() in filterSet
      }
    }

    return filtered.map { provider ->
      val windows = when (config.limitKinds) {
        "session" -> provider.windows.filter { it.kind == "session" }
        "weekly" -> provider.windows.filter { it.kind == "weekly" }
        else -> provider.windows
      }
      val sorted = windows.sortedWith(
        compareBy<UsageWindowSnapshot> {
          when (it.kind) {
            "session" -> 0
            "weekly" -> 1
            else -> 2
          }
        }.thenBy { it.remaining },
      )
      provider.copy(windows = sorted)
    }
  }

  fun formatPercentValue(remainingPercent: Int, valueMode: String): Int {
    val clamped = remainingPercent.coerceIn(0, 100)
    return if (valueMode == "used") 100 - clamped else clamped
  }

  fun formatRelativeAgo(timestampMs: Long, nowMs: Long): String {
    if (timestampMs <= 0L) return ""
    val diffMs = max(0L, nowMs - timestampMs)
    val mins = (diffMs / 60_000L).toInt()
    if (mins < 1) return "just now"
    if (mins < 60) return "${mins}m ago"
    val hours = mins / 60
    if (hours < 24) return "${hours}h ago"
    val days = hours / 24
    return "${days}d ago"
  }

  fun formatResetDuration(resetsAtMs: Long, nowMs: Long): String {
    val diffMs = resetsAtMs - nowMs
    if (diffMs <= 0L) return ""
    val totalMins = max(1, ceil(diffMs.toDouble() / 60_000.0).toInt())
    if (totalMins < 60) return "${totalMins}m"
    val hours = totalMins / 60
    val remMins = totalMins % 60
    if (hours < 24) return if (remMins > 0) "${hours}h ${remMins}m" else "${hours}h"
    val days = hours / 24
    val remHours = hours % 24
    return if (remHours > 0) "${days}d ${remHours}h" else "${days}d"
  }
}
