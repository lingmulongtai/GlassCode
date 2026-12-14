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
import androidx.glance.layout.ColumnScope
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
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
        fontScale = config.look.fontScale,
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
            heightDp = heightDp,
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
  heightDp: Float,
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
      heightDp = heightDp,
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
            fontSize = (13.5f * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
        )
        Spacer(modifier = GlanceModifier.defaultWeight())
        RefreshBadge(isRefreshing = isRefreshing, theme = theme, fontScale = fontScale, action = refreshAction)
      }
      Spacer(modifier = GlanceModifier.defaultWeight())
      Column(
        modifier = GlanceModifier
          .cornerRadius(14.dp)
          .background(ColorProvider(Color(theme.trackArgb)))
          .padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        Text(
          text = subtitle,
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = (13f * fontScale).sp,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
          ),
          maxLines = 2,
        )
        Spacer(modifier = GlanceModifier.height(3.dp))
        Text(
          text = "Open GlassCode to sync limits",
          style = TextStyle(
            color = ColorProvider(theme.secondaryColor),
            fontSize = (10.5f * fontScale).sp,
            textAlign = TextAlign.Center,
          ),
          maxLines = 1,
        )
      }
      Spacer(modifier = GlanceModifier.defaultWeight())
    } else {
      Text(
        text = title,
        style = TextStyle(
          color = ColorProvider(theme.secondaryColor),
          fontSize = (11f * fontScale).sp,
          textAlign = TextAlign.Center,
        ),
        maxLines = 2,
      )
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
          fontSize = (22f * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
    } else {
      val ringBmp = WidgetSurfaceBitmap.renderProgressRing(
        sizePx = 92,
        percent = displayVal,
        fillArgb = barArgb,
        trackArgb = theme.trackArgb,
      )
      Box(contentAlignment = Alignment.Center) {
        Image(
          provider = ImageProvider(ringBmp),
          contentDescription = null,
          modifier = GlanceModifier.size(44.dp),
        )
        Text(
          text = "$displayVal",
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = (12f * fontScale).sp,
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
                heightPx = 16,
                percent = displayVal,
                fillArgb = barArgb,
                trackArgb = theme.trackArgb,
                paceLeftFraction = computePaceFraction(window, config.usage.valueMode, nowMs),
              )
              Image(
                provider = ImageProvider(bar),
                contentDescription = null,
                contentScale = ContentScale.FillBounds,
                modifier = GlanceModifier.fillMaxWidth().height(7.dp),
              )
              if (metrics.bucket == WidgetSizeBucket.STRIP_WIDE && window != null && config.usage.showResetTime) {
                val reset = resolveWindowReset(window, nowMs)
                if (reset.isNotBlank()) {
                  Spacer(modifier = GlanceModifier.height(2.dp))
                  Text(
                    text = "${window.label} · $reset",
                    style = TextStyle(
                      color = ColorProvider(theme.secondaryColor),
                      fontSize = (9.5f * fontScale).sp,
                    ),
                    maxLines = 1,
                  )
                }
              }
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

private enum class UsageDensityTier {
  TIGHT,
  BALANCED,
  SPACIOUS,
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
  heightDp: Float,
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
  val complementWord = if (config.usage.valueMode == "used") snapshot.text.left else snapshot.text.used

  val useTwoCols = metrics.twoColumnUsage &&
    providers.size >= 2 &&
    config.usage.displayStyle != "compact"
  val bodyHeightDp = (
    heightDp -
      metrics.paddingDp * 2f -
      (if (metrics.showHeaderAllowed) 28f else 0f) -
      (if (metrics.showFooterAllowed) 20f else 0f)
    ).coerceAtLeast(56f)
  val providerRows = if (useTwoCols) (providers.size + 1) / 2 else providers.size
  val maxWinsRendered = providers
    .maxOfOrNull { it.windows.take(metrics.maxWindowsPerProvider).size }
    ?.coerceAtLeast(1)
    ?: 1
  val perWindowHeightDp = ((bodyHeightDp / providerRows.coerceAtLeast(1)) - 22f) / maxWinsRendered
  val tier = when {
    perWindowHeightDp >= 54f -> UsageDensityTier.SPACIOUS
    perWindowHeightDp >= 36f -> UsageDensityTier.BALANCED
    else -> UsageDensityTier.TIGHT
  }
  val extraSpacious = perWindowHeightDp >= 78f

  Column(modifier = GlanceModifier.fillMaxSize()) {
    if (metrics.showHeaderAllowed) {
      Row(
        modifier = GlanceModifier.fillMaxWidth().padding(bottom = if (compact) 5.dp else 7.dp),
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
            fontSize = ((if (compact) 12.5f else 14f) * fontScale).sp,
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
    }

    if (useTwoCols) {
      val rows = providers.chunked(2)
      val tightRings = config.usage.displayStyle == "rings" && rows.size >= 2
      Column(modifier = GlanceModifier.fillMaxWidth().defaultWeight()) {
        rows.forEachIndexed { rowIdx, pair ->
          val topGap = if (rowIdx > 0) (if (compact || tightRings) 5.dp else 8.dp) else 0.dp
          Row(
            modifier = GlanceModifier.fillMaxWidth().defaultWeight().padding(top = topGap),
            verticalAlignment = Alignment.Top,
          ) {
            pair.forEachIndexed { colIdx, provider ->
              val startGap = if (colIdx > 0) 8.dp else 0.dp
              Column(modifier = GlanceModifier.defaultWeight().fillMaxHeight().padding(start = startGap)) {
                UsageProviderBlock(
                  provider = provider,
                  config = config,
                  theme = theme,
                  maxWindows = metrics.maxWindowsPerProvider,
                  barWidthPx = ((widthDp / 2f) * 1.4f).roundToInt().coerceIn(100, 260),
                  fontScale = fontScale,
                  compact = compact || tightRings,
                  tier = tier,
                  extraSpacious = extraSpacious,
                  wide = widthDp >= 280f,
                  suffixWord = suffixWord,
                  complementWord = complementWord,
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
          val topGap = if (idx > 0) (if (compact) 5.dp else 8.dp) else 0.dp
          Column(
            modifier = GlanceModifier.fillMaxWidth().defaultWeight().padding(top = topGap),
          ) {
            UsageProviderBlock(
              provider = provider,
              config = config,
              theme = theme,
              maxWindows = metrics.maxWindowsPerProvider,
              barWidthPx = (widthDp * 1.3f).roundToInt().coerceIn(120, 340),
              fontScale = fontScale,
              compact = compact,
              tier = tier,
              extraSpacious = extraSpacious,
              wide = widthDp >= 240f,
              suffixWord = suffixWord,
              complementWord = complementWord,
              nowMs = nowMs,
            )
          }
        }
      }
    }

    if (metrics.showFooterAllowed) {
      Row(
        modifier = GlanceModifier.fillMaxWidth().padding(top = if (compact) 4.dp else 6.dp),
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
            fontSize = (10f * fontScale).sp,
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
              fontSize = (10f * fontScale).sp,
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
private fun ColumnScope.UsageProviderBlock(
  provider: UsageProviderSnapshot,
  config: WidgetInstanceConfig,
  theme: ResolvedWidgetTheme,
  maxWindows: Int,
  barWidthPx: Int,
  fontScale: Float,
  compact: Boolean,
  tier: UsageDensityTier,
  extraSpacious: Boolean,
  wide: Boolean,
  suffixWord: String,
  complementWord: String,
  nowMs: Long,
) {
  val windows = provider.windows.take(maxWindows)
  val spacious = tier == UsageDensityTier.SPACIOUS
  val balanced = tier == UsageDensityTier.BALANCED
  val barHeightDp = when {
    extraSpacious -> 14.dp
    spacious -> 11.dp
    balanced -> 8.dp
    compact -> 5.dp
    else -> 6.dp
  }
  val barHeightPx = when {
    extraSpacious -> 32
    spacious -> 24
    balanced -> 18
    compact -> 12
    else -> 14
  }
  val innerTrackArgb = if (theme.isDark) 0x26FFFFFF else 0x1F0F172A

  if (windows.isEmpty()) {
    Column(
      modifier = GlanceModifier
        .fillMaxSize()
        .cornerRadius(12.dp)
        .background(ColorProvider(Color(theme.trackArgb)))
        .padding(horizontal = 10.dp, vertical = 8.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Text(
        text = provider.name,
        style = TextStyle(
          color = ColorProvider(theme.foregroundColor),
          fontSize = ((if (spacious) 14f else 12f) * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
      if (provider.detail.isNotBlank()) {
        Text(
          text = provider.detail,
          style = TextStyle(
            color = ColorProvider(theme.secondaryColor),
            fontSize = (11f * fontScale).sp,
          ),
          maxLines = 2,
        )
      }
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
        modifier = GlanceModifier
          .fillMaxSize()
          .cornerRadius(11.dp)
          .background(ColorProvider(Color(theme.trackArgb)))
          .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Box(
          modifier = GlanceModifier
            .size(8.dp)
            .cornerRadius(4.dp)
            .background(ColorProvider(Color(barArgb))),
        ) {}
        Spacer(modifier = GlanceModifier.width(7.dp))
        Text(
          text = provider.name,
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = ((if (spacious) 13.5f else 12f) * fontScale).sp,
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
              fontSize = (10.5f * fontScale).sp,
            ),
            maxLines = 1,
          )
          Spacer(modifier = GlanceModifier.width(7.dp))
        }
        Text(
          text = "${displayVal}%",
          style = TextStyle(
            color = ColorProvider(Color(barArgb)),
            fontSize = ((if (spacious) 14.5f else 12.5f) * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
        )
      }
    }

    "rings" -> {
      val ringDp = when {
        extraSpacious -> 66.dp
        spacious -> 54.dp
        balanced -> 44.dp
        compact -> 31.dp
        else -> 38.dp
      }
      val ringPx = when {
        extraSpacious -> 136
        spacious -> 112
        balanced -> 92
        compact -> 64
        else -> 80
      }
      Row(
        modifier = GlanceModifier.fillMaxWidth().padding(bottom = if (compact) 3.dp else 5.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = provider.name,
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = ((if (spacious) 14f else if (compact) 11.5f else 12.5f) * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
          modifier = GlanceModifier.defaultWeight(),
        )
        if (spacious && provider.detail.isNotBlank()) {
          Text(
            text = provider.detail,
            style = TextStyle(
              color = ColorProvider(theme.secondaryColor),
              fontSize = (10.5f * fontScale).sp,
            ),
            maxLines = 1,
          )
        }
      }
      Row(
        modifier = GlanceModifier.fillMaxWidth().defaultWeight(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        windows.forEachIndexed { idx, window ->
          val startGap = if (idx > 0) 8.dp else 0.dp
          val displayVal = WidgetLayoutClassifier.formatPercentValue(window.remaining, config.usage.valueMode)
          val barArgb = resolveProviderBarColor(provider, window.remaining, config.look, theme)
          val ringBmp = WidgetSurfaceBitmap.renderProgressRing(
            sizePx = ringPx,
            percent = displayVal,
            fillArgb = barArgb,
            trackArgb = if (spacious) innerTrackArgb else theme.trackArgb,
          )
          val reset = if (config.usage.showResetTime) resolveWindowReset(window, nowMs) else ""
          Column(
            modifier = GlanceModifier
              .defaultWeight()
              .fillMaxHeight()
              .padding(start = startGap),
            verticalAlignment = Alignment.CenterVertically,
            horizontalAlignment = Alignment.CenterHorizontally,
          ) {
            Column(
              modifier = if (spacious) {
                GlanceModifier
                  .fillMaxSize()
                  .cornerRadius(12.dp)
                  .background(ColorProvider(Color(theme.trackArgb)))
                  .padding(horizontal = 6.dp, vertical = 6.dp)
              } else {
                GlanceModifier.fillMaxWidth()
              },
              verticalAlignment = Alignment.CenterVertically,
              horizontalAlignment = Alignment.CenterHorizontally,
            ) {
              Box(contentAlignment = Alignment.Center) {
                Image(
                  provider = ImageProvider(ringBmp),
                  contentDescription = null,
                  modifier = GlanceModifier.size(ringDp),
                )
                Text(
                  text = "${displayVal}%",
                  style = TextStyle(
                    color = ColorProvider(theme.foregroundColor),
                    fontSize = ((if (extraSpacious) 15f else if (spacious) 13f else if (compact) 8.5f else 10.5f) * fontScale).sp,
                    fontWeight = FontWeight.Bold,
                  ),
                  maxLines = 1,
                )
              }
              Spacer(modifier = GlanceModifier.height(if (spacious) 4.dp else 2.dp))
              Text(
                text = if (reset.isNotBlank()) "${window.label} · $reset" else window.label,
                style = TextStyle(
                  color = ColorProvider(theme.secondaryColor),
                  fontSize = ((if (spacious) 10.5f else if (compact) 8.5f else 9.5f) * fontScale).sp,
                  textAlign = TextAlign.Center,
                ),
                maxLines = 1,
              )
            }
          }
        }
      }
    }

    "numbers" -> {
      Row(
        modifier = GlanceModifier.fillMaxWidth().padding(bottom = if (compact) 3.dp else 5.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = provider.name,
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = ((if (spacious) 14f else if (compact) 11.5f else 12.5f) * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
          modifier = GlanceModifier.defaultWeight(),
        )
        if (spacious && provider.detail.isNotBlank()) {
          Text(
            text = provider.detail,
            style = TextStyle(
              color = ColorProvider(theme.secondaryColor),
              fontSize = (10.5f * fontScale).sp,
            ),
            maxLines = 1,
          )
        }
      }
      Column(modifier = GlanceModifier.fillMaxWidth().defaultWeight()) {
        windows.forEachIndexed { idx, window ->
          val topGap = if (idx > 0) (if (spacious) 7.dp else 4.dp) else 0.dp
          val displayVal = WidgetLayoutClassifier.formatPercentValue(window.remaining, config.usage.valueMode)
          val barArgb = resolveProviderBarColor(provider, window.remaining, config.look, theme)
          val reset = if (config.usage.showResetTime) resolveWindowReset(window, nowMs) else ""
          val showTile = spacious || balanced
          Box(modifier = GlanceModifier.fillMaxWidth().defaultWeight().padding(top = topGap)) {
            Row(
              modifier = if (showTile) {
                GlanceModifier
                  .fillMaxSize()
                  .cornerRadius(12.dp)
                  .background(ColorProvider(Color(theme.trackArgb)))
                  .padding(horizontal = 10.dp, vertical = 6.dp)
              } else {
                GlanceModifier.fillMaxWidth()
              },
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Text(
                text = "${displayVal}%",
                style = TextStyle(
                  color = ColorProvider(Color(barArgb)),
                  fontSize = ((if (extraSpacious) 26f else if (spacious) 22f else if (balanced) 18f else 14.5f) * fontScale).sp,
                  fontWeight = FontWeight.Bold,
                ),
                maxLines = 1,
              )
              Spacer(modifier = GlanceModifier.width(8.dp))
              Column(modifier = GlanceModifier.defaultWeight()) {
                Text(
                  text = "${window.label} · $suffixWord",
                  style = TextStyle(
                    color = ColorProvider(if (showTile) theme.foregroundColor else theme.secondaryColor),
                    fontSize = ((if (spacious) 12.5f else 10.5f) * fontScale).sp,
                    fontWeight = if (showTile) FontWeight.Medium else FontWeight.Normal,
                  ),
                  maxLines = 1,
                )
                if (reset.isNotBlank()) {
                  Text(
                    text = formatResetCaption(reset, wide && spacious),
                    style = TextStyle(
                      color = ColorProvider(theme.secondaryColor),
                      fontSize = ((if (spacious) 10.5f else 9.5f) * fontScale).sp,
                    ),
                    maxLines = 1,
                  )
                }
              }
            }
          }
        }
      }
    }

    else -> {
      // "bars" (default) — scale typography, bar thickness, and per-limit tiles to fill available area.
      val showTile = spacious || balanced
      Row(
        modifier = GlanceModifier.fillMaxWidth().padding(bottom = if (compact) 3.dp else 5.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = provider.name,
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = ((if (extraSpacious) 15.5f else if (spacious) 14f else if (compact) 11.5f else 12.5f) * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
          modifier = GlanceModifier.defaultWeight(),
        )
        val headerMeta = when {
          provider.detail.isNotBlank() && wide -> provider.detail
          spacious && provider.totalWindows > windows.size -> "${windows.size}/${provider.totalWindows} limits"
          else -> ""
        }
        if (headerMeta.isNotBlank()) {
          Text(
            text = headerMeta,
            style = TextStyle(
              color = ColorProvider(theme.secondaryColor),
              fontSize = (10.5f * fontScale).sp,
            ),
            maxLines = 1,
          )
        }
      }
      Column(modifier = GlanceModifier.fillMaxWidth().defaultWeight()) {
        windows.forEachIndexed { idx, window ->
          val topGap = if (idx > 0) (if (spacious) 7.dp else if (balanced) 5.dp else 4.dp) else 0.dp
          val displayVal = WidgetLayoutClassifier.formatPercentValue(window.remaining, config.usage.valueMode)
          val complementVal = 100 - displayVal
          val barArgb = resolveProviderBarColor(provider, window.remaining, config.look, theme)
          val reset = if (config.usage.showResetTime) resolveWindowReset(window, nowMs) else ""
          val paceLabel = if (spacious && wide) computePaceStatusLabel(window, nowMs) else ""
          val barBmp = WidgetSurfaceBitmap.renderUsageBar(
            widthPx = barWidthPx,
            heightPx = barHeightPx,
            percent = displayVal,
            fillArgb = barArgb,
            trackArgb = if (showTile) innerTrackArgb else theme.trackArgb,
            paceLeftFraction = computePaceFraction(window, config.usage.valueMode, nowMs),
          )
          Box(modifier = GlanceModifier.fillMaxWidth().defaultWeight().padding(top = topGap)) {
            Column(
              modifier = if (showTile) {
                GlanceModifier
                  .fillMaxSize()
                  .cornerRadius(12.dp)
                  .background(ColorProvider(Color(theme.trackArgb)))
                  .padding(horizontal = 10.dp, vertical = if (spacious) 8.dp else 5.dp)
              } else {
                GlanceModifier.fillMaxWidth()
              },
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Row(
                modifier = GlanceModifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
              ) {
                Text(
                  text = window.label,
                  style = TextStyle(
                    color = ColorProvider(if (showTile) theme.foregroundColor else theme.secondaryColor),
                    fontSize = ((if (extraSpacious) 13.5f else if (spacious) 12.5f else if (balanced) 11.5f else 10f) * fontScale).sp,
                    fontWeight = if (showTile) FontWeight.Medium else FontWeight.Normal,
                  ),
                  maxLines = 1,
                  modifier = GlanceModifier.defaultWeight(),
                )
                if (!spacious && reset.isNotBlank()) {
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
                  text = if (spacious && wide) "${displayVal}% $suffixWord" else "${displayVal}%",
                  style = TextStyle(
                    color = ColorProvider(theme.foregroundColor),
                    fontSize = ((if (extraSpacious) 16f else if (spacious) 14.5f else if (balanced) 12.5f else 10.5f) * fontScale).sp,
                    fontWeight = FontWeight.Bold,
                  ),
                  maxLines = 1,
                )
              }
              Spacer(modifier = GlanceModifier.height(if (spacious) 6.dp else 3.dp))
              Image(
                provider = ImageProvider(barBmp),
                contentDescription = null,
                contentScale = ContentScale.FillBounds,
                modifier = GlanceModifier.fillMaxWidth().height(barHeightDp),
              )
              if (spacious) {
                Spacer(modifier = GlanceModifier.height(4.dp))
                Row(
                  modifier = GlanceModifier.fillMaxWidth(),
                  verticalAlignment = Alignment.CenterVertically,
                ) {
                  val leftDetail = buildList {
                    if (reset.isNotBlank()) add(formatResetCaption(reset, wide))
                    if (paceLabel.isNotBlank()) add(paceLabel)
                  }.joinToString(" · ")
                  val rightDetail = if (window.accounts.size > 1) {
                    "${window.accounts.size} accounts"
                  } else {
                    "${complementVal}% $complementWord"
                  }
                  Text(
                    text = leftDetail.ifBlank { rightDetail },
                    style = TextStyle(
                      color = ColorProvider(theme.secondaryColor),
                      fontSize = ((if (extraSpacious) 11f else 10f) * fontScale).sp,
                    ),
                    maxLines = 1,
                    modifier = GlanceModifier.defaultWeight(),
                  )
                  if (leftDetail.isNotBlank() && wide) {
                    Text(
                      text = rightDetail,
                      style = TextStyle(
                        color = ColorProvider(theme.secondaryColor),
                        fontSize = ((if (extraSpacious) 11f else 10f) * fontScale).sp,
                      ),
                      maxLines = 1,
                    )
                  }
                }
              }
            }
          }
        }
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

private fun formatResetCaption(reset: String, wide: Boolean): String {
  val trimmed = reset.trim()
  if (trimmed.isEmpty()) return ""
  return if (wide && trimmed[0].isDigit()) "Resets in $trimmed" else trimmed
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

private fun computePaceStatusLabel(
  window: UsageWindowSnapshot,
  nowMs: Long,
): String {
  val account = window.accounts.firstOrNull { it.durationMs > 0L && it.resetsAt > nowMs } ?: return ""
  val timeLeftPct = (((account.resetsAt - nowMs).toDouble() / account.durationMs.toDouble()) * 100.0).toFloat()
  val delta = window.remaining - timeLeftPct
  return when {
    delta <= -15f -> "Under pace"
    delta >= 15f -> "On pace"
    else -> "On pace"
  }
}

private fun shortProviderName(name: String): String = when {
  name.equals("Antigravity", ignoreCase = true) -> "AntiG"
  name.length > 10 -> name.take(9) + "…"
  else -> name
}
