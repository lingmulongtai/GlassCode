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
    fontScale: Float = 1f,
  ): WidgetLayoutMetrics {
    val bucket = classifySize(widthDp, heightDp)
    val compact = density == "compact"
    val fs = fontScale.coerceIn(0.85f, 1.25f)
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
        val pad = if (compact) 8 else 10
        val showFooter = !showHeader || heightDp >= 150f
        val headerCost = if (showHeader) ceil(16f * fs + if (compact) 7f else 10f).toInt() else 0
        val footerCost = if (showFooter) ceil(11f * fs + 7f).toInt() else 0
        val rowGap = if (compact) 4 else 5
        val rowHeight = ceil((if (compact) 25f else 28f) * fs + if (compact) 9f else 12f).toInt()
        val avail = max(rowHeight.toFloat(), heightDp - pad * 2 - headerCost - footerCost - 4f)
        val fitRows = max(1, min(4, floor((avail + rowGap) / (rowHeight + rowGap)).toInt()))
        WidgetLayoutMetrics(
          bucket = bucket,
          paddingDp = pad,
          showHeaderAllowed = showHeader,
          showFooterAllowed = showFooter,
          maxAgentRows = min(requestedMaxRows, fitRows),
          maxUsageProviders = 2,
          maxWindowsPerProvider = if (heightDp >= 148f) 2 else 1,
          twoColumnUsage = false,
        )
      }
      WidgetSizeBucket.MEDIUM -> {
        val pad = if (compact) 10 else 11
        val headerCost = if (showHeader) ceil(16f * fs + if (compact) 8f else 10f).toInt() else 0
        val footerCost = ceil(11f * fs + if (compact) 7f else 9f).toInt()
        val rowGap = if (compact) 4 else 6
        val rowHeight = ceil((if (compact) 25f else 28f) * fs + if (compact) 9f else 13f).toInt()
        val avail = max(rowHeight.toFloat(), heightDp - pad * 2 - headerCost - footerCost - 4f)
        val fitRows = max(1, min(5, floor((avail + rowGap) / (rowHeight + rowGap)).toInt()))
        WidgetLayoutMetrics(
          bucket = bucket,
          paddingDp = pad,
          showHeaderAllowed = showHeader,
          showFooterAllowed = true,
          maxAgentRows = min(requestedMaxRows, fitRows),
          maxUsageProviders = if (widthDp >= 260f) 4 else 2,
          maxWindowsPerProvider = when {
            heightDp >= 190f -> 3
            heightDp >= 145f -> 2
            else -> 1
          },
          twoColumnUsage = widthDp >= 260f,
        )
      }
      WidgetSizeBucket.EXPANDED -> {
        val pad = if (compact) 10 else 12
        val headerCost = if (showHeader) ceil(16f * fs + if (compact) 8f else 12f).toInt() else 0
        val footerCost = ceil(11f * fs + if (compact) 8f else 10f).toInt()
        val rowGap = if (compact) 4 else 6
        val rowHeight = ceil((if (compact) 25f else 28f) * fs + if (compact) 9f else 13f).toInt()
        val avail = max(rowHeight.toFloat(), heightDp - pad * 2 - headerCost - footerCost - 4f)
        val fitRows = max(2, min(8, floor((avail + rowGap) / (rowHeight + rowGap)).toInt()))
        WidgetLayoutMetrics(
          bucket = bucket,
          paddingDp = pad,
          showHeaderAllowed = showHeader,
          showFooterAllowed = true,
          maxAgentRows = min(requestedMaxRows, fitRows),
          maxUsageProviders = 4,
          maxWindowsPerProvider = when {
            heightDp >= 280f -> 4
            heightDp >= 210f -> 3
            else -> 2
          },
          twoColumnUsage = widthDp >= 260f,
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
