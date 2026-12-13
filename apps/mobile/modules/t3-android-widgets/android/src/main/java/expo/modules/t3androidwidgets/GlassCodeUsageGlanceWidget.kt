package expo.modules.t3androidwidgets

import android.appwidget.AppWidgetManager
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.currentState
import androidx.glance.state.GlanceStateDefinition
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import kotlin.math.roundToInt

class GlassCodeUsageGlanceWidget : GlanceAppWidget() {
  override val sizeMode: SizeMode = SizeMode.Exact
  override val stateDefinition: GlanceStateDefinition<*> = PreferencesGlanceStateDefinition

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val appContext = context.applicationContext
    val appWidgetId = runCatching {
      GlanceAppWidgetManager(appContext).getAppWidgetId(id)
    }.getOrDefault(AppWidgetManager.INVALID_APPWIDGET_ID)
    val refreshAction = RefreshWidgetAction.action(WidgetKind.USAGE)

    provideContent {
      // Track state revision so warm Glance sessions re-read WidgetStore immediately on rapid Settings taps.
      @Suppress("UNUSED_VARIABLE")
      val revision = currentState(WidgetUpdater.REVISION_KEY) ?: 0L
      val config = WidgetStore.getWidgetConfig(appContext, appWidgetId, WidgetKind.USAGE)
      val snapshot = WidgetStore.getUsageSnapshot(appContext)
      val isRefreshing = appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID &&
        WidgetStore.isRefreshing(appContext, appWidgetId)
      val theme = WidgetColors.resolve(appContext, config.look)
      val scheme = WidgetStore.getAppScheme(appContext)
      val openUrl = snapshot?.url?.takeIf { it.isNotBlank() } ?: "$scheme://settings/usage?tab=limits"
      val openAction = WidgetDeepLinks.openAppAction(appContext, openUrl)
      val nowMs = System.currentTimeMillis()
      val size = LocalSize.current
      val widthDp = size.width.value.coerceAtLeast(48f)
      val heightDp = size.height.value.coerceAtLeast(48f)
      val metrics = WidgetLayoutClassifier.computeMetrics(
        widthDp = widthDp,
        heightDp = heightDp,
        density = config.look.density,
        showHeader = config.look.showHeader,
      )
      val surfaceBitmap = WidgetSurfaceBitmap.renderCardSurface(widthDp, heightDp, theme)

      Box(
        modifier = GlanceModifier
          .fillMaxSize()
          .clickable(openAction),
      ) {
        Image(
          provider = ImageProvider(surfaceBitmap),
          contentDescription = null,
          contentScale = ContentScale.FillBounds,
          modifier = GlanceModifier.fillMaxSize(),
        )

        Column(
          modifier = GlanceModifier
            .fillMaxSize()
            .padding(metrics.paddingDp.dp),
        ) {
          UsageWidgetBody(
            snapshot = snapshot,
            config = config,
            theme = theme,
            metrics = metrics,
            widthDp = widthDp,
            isRefreshing = isRefreshing,
            nowMs = nowMs,
            refreshAction = refreshAction,
          )
        }
      }
    }
  }
}

@Composable
private fun UsageWidgetBody(
  snapshot: UsageSnapshotData?,
  config: WidgetInstanceConfig,
  theme: ResolvedWidgetTheme,
  metrics: WidgetLayoutMetrics,
  widthDp: Float,
  isRefreshing: Boolean,
  nowMs: Long,
  refreshAction: Action,
) {
  val fontScale = config.look.fontScale.coerceIn(0.85f, 1.25f)
  val titleText = snapshot?.text?.usageTitle ?: "Usage"

  if (snapshot == null) {
    UsageEmptyState(
      title = titleText,
      subtitle = "Tap to open GlassCode",
      theme = theme,
      metrics = metrics,
      fontScale = fontScale,
      isRefreshing = isRefreshing,
      refreshAction = refreshAction,
    )
    return
  }

  val providers = WidgetLayoutClassifier.selectUsageProviders(snapshot.providers, config.usage)
    .filter { it.windows.isNotEmpty() || it.detail.isNotBlank() }
  val visibleProviders = providers.take(metrics.maxUsageProviders)

  if (visibleProviders.isEmpty()) {
    UsageEmptyState(
      title = titleText,
      subtitle = snapshot.text.noLimits,
      theme = theme,
      metrics = metrics,
      fontScale = fontScale,
      isRefreshing = isRefreshing,
      refreshAction = refreshAction,
    )
    return
  }

  when (metrics.bucket) {
    WidgetSizeBucket.MICRO -> UsageMicroLayout(
      provider = visibleProviders.first(),
      config = config,
      theme = theme,
      fontScale = fontScale,
      nowMs = nowMs,
    )

    WidgetSizeBucket.STRIP_COMPACT, WidgetSizeBucket.STRIP_WIDE -> UsageStripLayout(
      providers = visibleProviders,
      config = config,
      theme = theme,
      metrics = metrics,
      fontScale = fontScale,
      isRefreshing = isRefreshing,
      refreshAction = refreshAction,
      nowMs = nowMs,
    )

    else -> UsageCardLayout(
      snapshot = snapshot,
      providers = visibleProviders,
      totalFilteredProviders = providers.size,
      config = config,
      theme = theme,
      metrics = metrics,
      widthDp = widthDp,
      fontScale = fontScale,
      isRefreshing = isRefreshing,
      nowMs = nowMs,
      refreshAction = refreshAction,
    )
  }
}

@Composable
private fun UsageEmptyState(
  title: String,
  subtitle: String,
  theme: ResolvedWidgetTheme,
  metrics: WidgetLayoutMetrics,
  fontScale: Float,
  isRefreshing: Boolean,
  refreshAction: Action,
) {
  Column(
    modifier = GlanceModifier.fillMaxSize(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    if (metrics.bucket != WidgetSizeBucket.MICRO) {
      Row(
        modifier = GlanceModifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Image(
          provider = ImageProvider(R.drawable.glasscode_widget_mark),
          contentDescription = null,
          modifier = GlanceModifier.size(16.dp),
        )
        Spacer(modifier = GlanceModifier.width(6.dp))
        Text(
          text = title,
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = (13f * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
        )
        Spacer(modifier = GlanceModifier.defaultWeight())
        RefreshBadge(isRefreshing = isRefreshing, theme = theme, fontScale = fontScale, action = refreshAction)
      }
      Spacer(modifier = GlanceModifier.defaultWeight())
    }
    Text(
      text = if (metrics.bucket == WidgetSizeBucket.MICRO) title else subtitle,
      style = TextStyle(
        color = ColorProvider(theme.secondaryColor),
        fontSize = (if (metrics.bucket == WidgetSizeBucket.MICRO) 11f else 12f * fontScale).sp,
        textAlign = TextAlign.Center,
      ),
      maxLines = 2,
    )
    if (metrics.bucket != WidgetSizeBucket.MICRO) {
      Spacer(modifier = GlanceModifier.defaultWeight())
    }
  }
}

@Composable
private fun UsageMicroLayout(
  provider: UsageProviderSnapshot,
  config: WidgetInstanceConfig,
  theme: ResolvedWidgetTheme,
  fontScale: Float,
  nowMs: Long,
) {
  val window = provider.windows.firstOrNull()
  val remaining = window?.remaining ?: 0
  val displayVal = WidgetLayoutClassifier.formatPercentValue(remaining, config.usage.valueMode)
  val barArgb = resolveProviderBarColor(provider, remaining, config.look, theme)

  Column(
    modifier = GlanceModifier.fillMaxSize(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    if (config.usage.displayStyle == "numbers") {
      Text(
        text = "${displayVal}%",
        style = TextStyle(
          color = ColorProvider(Color(barArgb)),
          fontSize = (20f * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
    } else {
      val ringBmp = WidgetSurfaceBitmap.renderProgressRing(
        sizePx = 76,
        percent = displayVal,
        fillArgb = barArgb,
        trackArgb = theme.trackArgb,
      )
      Box(contentAlignment = Alignment.Center) {
        Image(
          provider = ImageProvider(ringBmp),
          contentDescription = null,
          modifier = GlanceModifier.size(38.dp),
        )
        Text(
          text = "$displayVal",
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = (11f * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
        )
      }
    }
    Spacer(modifier = GlanceModifier.height(2.dp))
    Text(
      text = shortProviderName(provider.name),
      style = TextStyle(
        color = ColorProvider(theme.secondaryColor),
        fontSize = (10f * fontScale).sp,
        fontWeight = FontWeight.Medium,
      ),
      maxLines = 1,
    )
  }
}

@Composable
private fun UsageStripLayout(
  providers: List<UsageProviderSnapshot>,
  config: WidgetInstanceConfig,
  theme: ResolvedWidgetTheme,
  metrics: WidgetLayoutMetrics,
  fontScale: Float,
  isRefreshing: Boolean,
  refreshAction: Action,
  nowMs: Long,
) {
  Row(
    modifier = GlanceModifier.fillMaxSize(),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    providers.forEachIndexed { index, provider ->
      if (index > 0) {
        Spacer(modifier = GlanceModifier.width(8.dp))
      }
      val window = provider.windows.firstOrNull()
      val remaining = window?.remaining ?: 0
      val displayVal = WidgetLayoutClassifier.formatPercentValue(remaining, config.usage.valueMode)
      val barArgb = resolveProviderBarColor(provider, remaining, config.look, theme)

      Row(
        modifier = GlanceModifier.defaultWeight(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        if (config.usage.displayStyle == "rings") {
          val ring = WidgetSurfaceBitmap.renderProgressRing(
            sizePx = 64,
            percent = displayVal,
            fillArgb = barArgb,
            trackArgb = theme.trackArgb,
          )
          Box(contentAlignment = Alignment.Center) {
            Image(
              provider = ImageProvider(ring),
              contentDescription = null,
              modifier = GlanceModifier.size(30.dp),
            )
            Text(
              text = "$displayVal",
              style = TextStyle(
                color = ColorProvider(theme.foregroundColor),
                fontSize = (9.5f * fontScale).sp,
                fontWeight = FontWeight.Bold,
              ),
              maxLines = 1,
            )
          }
          Spacer(modifier = GlanceModifier.width(6.dp))
          Column(modifier = GlanceModifier.defaultWeight()) {
            Text(
              text = shortProviderName(provider.name),
              style = TextStyle(
                color = ColorProvider(theme.foregroundColor),
                fontSize = (11f * fontScale).sp,
                fontWeight = FontWeight.Bold,
              ),
              maxLines = 1,
            )
            if (window != null) {
              val reset = resolveWindowReset(window, nowMs)
              Text(
                text = if (config.usage.showResetTime && reset.isNotBlank()) reset else window.label,
                style = TextStyle(
                  color = ColorProvider(theme.secondaryColor),
                  fontSize = (9.5f * fontScale).sp,
                ),
                maxLines = 1,
              )
            }
          }
        } else {
          Column(modifier = GlanceModifier.defaultWeight()) {
            Row(
              modifier = GlanceModifier.fillMaxWidth(),
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Text(
                text = shortProviderName(provider.name),
                style = TextStyle(
                  color = ColorProvider(theme.foregroundColor),
                  fontSize = (11f * fontScale).sp,
                  fontWeight = FontWeight.Bold,
                ),
                maxLines = 1,
                modifier = GlanceModifier.defaultWeight(),
              )
              Text(
                text = "${displayVal}%",
                style = TextStyle(
                  color = ColorProvider(Color(barArgb)),
                  fontSize = (11f * fontScale).sp,
                  fontWeight = FontWeight.Bold,
                ),
                maxLines = 1,
              )
            }
            if (config.usage.displayStyle != "numbers") {
              Spacer(modifier = GlanceModifier.height(4.dp))
              val bar = WidgetSurfaceBitmap.renderUsageBar(
                widthPx = 180,
                heightPx = 12,
                percent = displayVal,
                fillArgb = barArgb,
                trackArgb = theme.trackArgb,
                paceLeftFraction = computePaceFraction(window, config.usage.valueMode, nowMs),
              )
              Image(
                provider = ImageProvider(bar),
                contentDescription = null,
                contentScale = ContentScale.FillBounds,
                modifier = GlanceModifier.fillMaxWidth().height(5.dp),
              )
            } else if (window != null && config.usage.showResetTime) {
              val reset = resolveWindowReset(window, nowMs)
              if (reset.isNotBlank()) {
                Text(
                  text = reset,
                  style = TextStyle(
                    color = ColorProvider(theme.secondaryColor),
                    fontSize = (9.5f * fontScale).sp,
                  ),
                  maxLines = 1,
                )
              }
            }
          }
        }
      }
    }

    if (metrics.bucket == WidgetSizeBucket.STRIP_WIDE) {
      Spacer(modifier = GlanceModifier.width(6.dp))
      RefreshBadge(isRefreshing = isRefreshing, theme = theme, fontScale = fontScale, action = refreshAction)
    }
  }
}

@Composable
private fun UsageCardLayout(
  snapshot: UsageSnapshotData,
  providers: List<UsageProviderSnapshot>,
  totalFilteredProviders: Int,
  config: WidgetInstanceConfig,
  theme: ResolvedWidgetTheme,
  metrics: WidgetLayoutMetrics,
  widthDp: Float,
  fontScale: Float,
  isRefreshing: Boolean,
  nowMs: Long,
  refreshAction: Action,
) {
  val compact = config.look.density == "compact"
  val updatedTs = if (snapshot.publishedAt > 0L) snapshot.publishedAt else snapshot.checkedAt
  val ago = WidgetLayoutClassifier.formatRelativeAgo(updatedTs, nowMs)
  val isStale = providers.any { it.expiresAt > 0L && nowMs >= it.expiresAt }
  val suffixWord = if (config.usage.valueMode == "used") snapshot.text.used else snapshot.text.left

  Column(modifier = GlanceModifier.fillMaxSize()) {
  if (metrics.showHeaderAllowed) {
    Row(
      modifier = GlanceModifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Image(
        provider = ImageProvider(R.drawable.glasscode_widget_mark),
        contentDescription = null,
        modifier = GlanceModifier.size(if (compact) 14.dp else 16.dp),
      )
      Spacer(modifier = GlanceModifier.width(6.dp))
      Text(
        text = snapshot.text.usageTitle,
        style = TextStyle(
          color = ColorProvider(theme.foregroundColor),
          fontSize = ((if (compact) 12f else 13f) * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
      Spacer(modifier = GlanceModifier.defaultWeight())
      if (isStale && ago.isNotBlank()) {
        Text(
          text = ago,
          style = TextStyle(
            color = ColorProvider(theme.amberDotColor),
            fontSize = (10f * fontScale).sp,
          ),
          maxLines = 1,
        )
        Spacer(modifier = GlanceModifier.width(4.dp))
      }
      RefreshBadge(isRefreshing = isRefreshing, theme = theme, fontScale = fontScale, action = refreshAction)
    }
    Spacer(modifier = GlanceModifier.height(if (compact) 6.dp else 8.dp))
  }

  val useTwoCols = metrics.twoColumnUsage &&
    providers.size >= 2 &&
    config.usage.displayStyle != "compact"

  if (useTwoCols) {
    val rows = providers.chunked(2)
    val tightRings = config.usage.displayStyle == "rings" && rows.size >= 2
    Column(modifier = GlanceModifier.fillMaxWidth().defaultWeight()) {
      rows.forEachIndexed { rowIdx, pair ->
        if (rowIdx > 0) Spacer(modifier = GlanceModifier.height(if (compact || tightRings) 4.dp else 10.dp))
        Row(
          modifier = GlanceModifier.fillMaxWidth(),
          verticalAlignment = Alignment.Top,
        ) {
          pair.forEachIndexed { colIdx, provider ->
            if (colIdx > 0) Spacer(modifier = GlanceModifier.width(10.dp))
            Column(modifier = GlanceModifier.defaultWeight()) {
              UsageProviderBlock(
                provider = provider,
                config = config,
                theme = theme,
                maxWindows = metrics.maxWindowsPerProvider,
                barWidthPx = ((widthDp / 2f) * 1.4f).roundToInt().coerceIn(100, 260),
                fontScale = fontScale,
                compact = compact || tightRings,
                suffixWord = suffixWord,
                nowMs = nowMs,
              )
            }
          }
          if (pair.size == 1) {
            Spacer(modifier = GlanceModifier.defaultWeight())
          }
        }
      }
    }
  } else {
    Column(modifier = GlanceModifier.fillMaxWidth().defaultWeight()) {
      providers.forEachIndexed { idx, provider ->
        if (idx > 0) Spacer(modifier = GlanceModifier.height(if (compact) 5.dp else 8.dp))
        UsageProviderBlock(
          provider = provider,
          config = config,
          theme = theme,
          maxWindows = metrics.maxWindowsPerProvider,
          barWidthPx = (widthDp * 1.3f).roundToInt().coerceIn(120, 340),
          fontScale = fontScale,
          compact = compact,
          suffixWord = suffixWord,
          nowMs = nowMs,
        )
      }
    }
  }

  if (metrics.showFooterAllowed) {
    Spacer(modifier = GlanceModifier.height(if (compact) 3.dp else 5.dp))
    Row(
      modifier = GlanceModifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      val footerLeft = when {
        isRefreshing -> "Refreshing…"
        ago.isNotBlank() -> "Updated $ago"
        else -> snapshot.text.refresh
      }
      Text(
        text = footerLeft,
        style = TextStyle(
          color = ColorProvider(if (isStale) theme.amberDotColor else theme.secondaryColor),
          fontSize = (9.5f * fontScale).sp,
        ),
        maxLines = 1,
        modifier = GlanceModifier.defaultWeight(),
      )
      val hiddenCount = (totalFilteredProviders - providers.size).coerceAtLeast(0)
      if (hiddenCount > 0) {
        Text(
          text = "+$hiddenCount more",
          style = TextStyle(
            color = ColorProvider(theme.secondaryColor),
            fontSize = (9.5f * fontScale).sp,
          ),
          maxLines = 1,
        )
      } else if (!metrics.showHeaderAllowed) {
        RefreshBadge(isRefreshing = isRefreshing, theme = theme, fontScale = fontScale, action = refreshAction)
      }
    }
  }
  }
}

@Composable
private fun UsageProviderBlock(
  provider: UsageProviderSnapshot,
  config: WidgetInstanceConfig,
  theme: ResolvedWidgetTheme,
  maxWindows: Int,
  barWidthPx: Int,
  fontScale: Float,
  compact: Boolean,
  suffixWord: String,
  nowMs: Long,
) {
  val windows = provider.windows.take(maxWindows)
  if (windows.isEmpty()) {
    Text(
      text = provider.name,
      style = TextStyle(
        color = ColorProvider(theme.foregroundColor),
        fontSize = (11.5f * fontScale).sp,
        fontWeight = FontWeight.Bold,
      ),
      maxLines = 1,
    )
    if (provider.detail.isNotBlank()) {
      Text(
        text = provider.detail,
        style = TextStyle(
          color = ColorProvider(theme.secondaryColor),
          fontSize = (10f * fontScale).sp,
        ),
        maxLines = 1,
      )
    }
    return
  }

  when (config.usage.displayStyle) {
    "compact" -> {
      val first = windows.first()
      val displayVal = WidgetLayoutClassifier.formatPercentValue(first.remaining, config.usage.valueMode)
      val barArgb = resolveProviderBarColor(provider, first.remaining, config.look, theme)
      val reset = if (config.usage.showResetTime) resolveWindowReset(first, nowMs) else ""
      Row(
        modifier = GlanceModifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Box(
          modifier = GlanceModifier
            .size(7.dp)
            .cornerRadius(4.dp)
            .background(ColorProvider(Color(barArgb))),
        ) {}
        Spacer(modifier = GlanceModifier.width(6.dp))
        Text(
          text = provider.name,
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = (11.5f * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
          modifier = GlanceModifier.defaultWeight(),
        )
        if (reset.isNotBlank()) {
          Text(
            text = reset,
            style = TextStyle(
              color = ColorProvider(theme.secondaryColor),
              fontSize = (10f * fontScale).sp,
            ),
            maxLines = 1,
          )
          Spacer(modifier = GlanceModifier.width(6.dp))
        }
        Text(
          text = "${displayVal}%",
          style = TextStyle(
            color = ColorProvider(Color(barArgb)),
            fontSize = (11.5f * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
        )
      }
    }

    "rings" -> {
      Text(
        text = provider.name,
        style = TextStyle(
          color = ColorProvider(theme.foregroundColor),
          fontSize = ((if (compact) 11f else 12f) * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
      Spacer(modifier = GlanceModifier.height(if (compact) 2.dp else 4.dp))
      Row(
        modifier = GlanceModifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        windows.forEachIndexed { idx, window ->
          if (idx > 0) Spacer(modifier = GlanceModifier.width(8.dp))
          val displayVal = WidgetLayoutClassifier.formatPercentValue(window.remaining, config.usage.valueMode)
          val barArgb = resolveProviderBarColor(provider, window.remaining, config.look, theme)
          val ringBmp = WidgetSurfaceBitmap.renderProgressRing(
            sizePx = if (compact) 64 else 82,
            percent = displayVal,
            fillArgb = barArgb,
            trackArgb = theme.trackArgb,
          )
          val reset = if (config.usage.showResetTime) resolveWindowReset(window, nowMs) else ""
          Column(
            modifier = GlanceModifier.defaultWeight(),
            horizontalAlignment = Alignment.CenterHorizontally,
          ) {
            Box(contentAlignment = Alignment.Center) {
              Image(
                provider = ImageProvider(ringBmp),
                contentDescription = null,
                modifier = GlanceModifier.size(if (compact) 31.dp else 40.dp),
              )
              Text(
                text = "${displayVal}%",
                style = TextStyle(
                  color = ColorProvider(theme.foregroundColor),
                  fontSize = ((if (compact) 8.5f else 10f) * fontScale).sp,
                  fontWeight = FontWeight.Bold,
                ),
                maxLines = 1,
              )
            }
            Spacer(modifier = GlanceModifier.height(1.dp))
            Text(
              text = if (reset.isNotBlank()) "${window.label} · $reset" else window.label,
              style = TextStyle(
                color = ColorProvider(theme.secondaryColor),
                fontSize = ((if (compact) 8.5f else 9.5f) * fontScale).sp,
                textAlign = TextAlign.Center,
              ),
              maxLines = 1,
            )
          }
        }
      }
    }

    "numbers" -> {
      Text(
        text = provider.name,
        style = TextStyle(
          color = ColorProvider(theme.foregroundColor),
          fontSize = ((if (compact) 11f else 12f) * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
      Spacer(modifier = GlanceModifier.height(3.dp))
      windows.forEachIndexed { idx, window ->
        if (idx > 0) Spacer(modifier = GlanceModifier.height(2.dp))
        val displayVal = WidgetLayoutClassifier.formatPercentValue(window.remaining, config.usage.valueMode)
        val barArgb = resolveProviderBarColor(provider, window.remaining, config.look, theme)
        val reset = if (config.usage.showResetTime) resolveWindowReset(window, nowMs) else ""
        Row(
          modifier = GlanceModifier.fillMaxWidth(),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Text(
            text = "${displayVal}%",
            style = TextStyle(
              color = ColorProvider(Color(barArgb)),
              fontSize = ((if (compact) 14f else 16f) * fontScale).sp,
              fontWeight = FontWeight.Bold,
            ),
            maxLines = 1,
          )
          Spacer(modifier = GlanceModifier.width(5.dp))
          Text(
            text = "$suffixWord · ${window.label}",
            style = TextStyle(
              color = ColorProvider(theme.secondaryColor),
              fontSize = (10f * fontScale).sp,
            ),
            maxLines = 1,
            modifier = GlanceModifier.defaultWeight(),
          )
          if (reset.isNotBlank()) {
            Text(
              text = reset,
              style = TextStyle(
                color = ColorProvider(theme.secondaryColor),
                fontSize = (9.5f * fontScale).sp,
              ),
              maxLines = 1,
            )
          }
        }
      }
    }

    else -> {
      // "bars" (default)
      Text(
        text = provider.name,
        style = TextStyle(
          color = ColorProvider(theme.foregroundColor),
          fontSize = ((if (compact) 11f else 12f) * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
      Spacer(modifier = GlanceModifier.height(if (compact) 3.dp else 4.dp))
      windows.forEachIndexed { idx, window ->
        if (idx > 0) Spacer(modifier = GlanceModifier.height(if (compact) 4.dp else 6.dp))
        val displayVal = WidgetLayoutClassifier.formatPercentValue(window.remaining, config.usage.valueMode)
        val barArgb = resolveProviderBarColor(provider, window.remaining, config.look, theme)
        val reset = if (config.usage.showResetTime) resolveWindowReset(window, nowMs) else ""
        Row(
          modifier = GlanceModifier.fillMaxWidth(),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Text(
            text = window.label,
            style = TextStyle(
              color = ColorProvider(theme.secondaryColor),
              fontSize = (10f * fontScale).sp,
            ),
            maxLines = 1,
            modifier = GlanceModifier.defaultWeight(),
          )
          if (reset.isNotBlank()) {
            Text(
              text = "$reset · ",
              style = TextStyle(
                color = ColorProvider(theme.secondaryColor),
                fontSize = (9.5f * fontScale).sp,
              ),
              maxLines = 1,
            )
          }
          Text(
            text = "${displayVal}%",
            style = TextStyle(
              color = ColorProvider(theme.foregroundColor),
              fontSize = (10.5f * fontScale).sp,
              fontWeight = FontWeight.Bold,
            ),
            maxLines = 1,
          )
        }
        Spacer(modifier = GlanceModifier.height(2.dp))
        val barBmp = WidgetSurfaceBitmap.renderUsageBar(
          widthPx = barWidthPx,
          heightPx = if (compact) 12 else 14,
          percent = displayVal,
          fillArgb = barArgb,
          trackArgb = theme.trackArgb,
          paceLeftFraction = computePaceFraction(window, config.usage.valueMode, nowMs),
        )
        Image(
          provider = ImageProvider(barBmp),
          contentDescription = null,
          contentScale = ContentScale.FillBounds,
          modifier = GlanceModifier.fillMaxWidth().height(if (compact) 5.dp else 6.dp),
        )
      }
    }
  }
}

@Composable
private fun RefreshBadge(
  isRefreshing: Boolean,
  theme: ResolvedWidgetTheme,
  fontScale: Float,
  action: Action,
) {
  Box(
    modifier = GlanceModifier
      .cornerRadius(10.dp)
      .background(ColorProvider(Color(theme.trackArgb)))
      .clickable(action)
      .padding(horizontal = 6.dp, vertical = 3.dp),
    contentAlignment = Alignment.Center,
  ) {
    if (isRefreshing) {
      Text(
        text = "…",
        style = TextStyle(
          color = ColorProvider(theme.accentColor),
          fontSize = (10f * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
    } else {
      Image(
        provider = ImageProvider(R.drawable.glasscode_widget_ic_refresh),
        contentDescription = "Refresh",
        modifier = GlanceModifier.size(12.dp),
      )
    }
  }
}

private fun resolveProviderBarColor(
  provider: UsageProviderSnapshot,
  remainingPercent: Int,
  look: WidgetLookConfig,
  theme: ResolvedWidgetTheme,
): Int {
  if (remainingPercent <= 15) {
    return if (theme.isDark) 0xFFFF8A84.toInt() else 0xFFDC2626.toInt()
  }
  if (look.accentColorMode == "custom") {
    return theme.accentArgb
  }
  val providerHex = if (theme.isDark) provider.colorDark else provider.colorLight
  if (!providerHex.isNullOrBlank()) {
    return WidgetColors.parseHexArgb(providerHex, theme.accentArgb)
  }
  return theme.accentArgb
}

private fun resolveWindowReset(window: UsageWindowSnapshot, nowMs: Long): String {
  val earliest = window.accounts
    .map { it.resetsAt }
    .filter { it > nowMs }
    .minOrNull()
  if (earliest != null) {
    val dur = WidgetLayoutClassifier.formatResetDuration(earliest, nowMs)
    if (dur.isNotBlank()) return dur
  }
  return window.reset
}

private fun computePaceFraction(
  window: UsageWindowSnapshot?,
  valueMode: String,
  nowMs: Long,
): Float? {
  val account = window?.accounts?.firstOrNull { it.durationMs > 0L && it.resetsAt > nowMs } ?: return null
  val left = ((account.resetsAt - nowMs).toDouble() / account.durationMs.toDouble()).toFloat()
  if (left !in 0.03f..0.97f) return null
  return if (valueMode == "used") 1f - left else left
}

private fun shortProviderName(name: String): String = when {
  name.equals("Antigravity", ignoreCase = true) -> "AntiG"
  name.length > 10 -> name.take(9) + "…"
  else -> name
}
