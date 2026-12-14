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

class GlassCodeAgentsGlanceWidget : GlanceAppWidget() {
  override val sizeMode: SizeMode = SizeMode.Exact
  override val stateDefinition: GlanceStateDefinition<*> = PreferencesGlanceStateDefinition

  override suspend fun provideGlance(context: Context, id: GlanceId) {
    val appContext = context.applicationContext
    val appWidgetId = runCatching {
      GlanceAppWidgetManager(appContext).getAppWidgetId(id)
    }.getOrDefault(AppWidgetManager.INVALID_APPWIDGET_ID)
    val refreshAction = RefreshWidgetAction.action(WidgetKind.AGENTS)

    provideContent {
      // Track state revision so warm Glance sessions re-read WidgetStore immediately on rapid Settings taps.
      @Suppress("UNUSED_VARIABLE")
      val revision = currentState(WidgetUpdater.REVISION_KEY) ?: 0L
      val config = WidgetStore.getWidgetConfig(appContext, appWidgetId, WidgetKind.AGENTS)
      val snapshot = WidgetStore.getAgentsSnapshot(appContext)
      val isRefreshing = appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID &&
        WidgetStore.isRefreshing(appContext, appWidgetId)
      val theme = WidgetColors.resolve(appContext, config.look)
      val scheme = WidgetStore.getAppScheme(appContext)
      val appOpenUrl = snapshot?.appUrl?.takeIf { it.isNotBlank() } ?: "$scheme://"
      val openAppAction = WidgetDeepLinks.openAppAction(appContext, appOpenUrl)
      val nowMs = System.currentTimeMillis()
      val size = LocalSize.current
      val widthDp = size.width.value.coerceAtLeast(48f)
      val heightDp = size.height.value.coerceAtLeast(48f)
      val metrics = WidgetLayoutClassifier.computeMetrics(
        widthDp = widthDp,
        heightDp = heightDp,
        density = config.look.density,
        showHeader = config.look.showHeader,
        requestedMaxRows = config.agents.maxRows,
        fontScale = config.look.fontScale,
      )
      val surfaceBitmap = WidgetSurfaceBitmap.renderCardSurface(widthDp, heightDp, theme)

      Box(
        modifier = GlanceModifier
          .fillMaxSize()
          .clickable(openAppAction),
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
          AgentsWidgetBody(
            context = appContext,
            snapshot = snapshot,
            config = config,
            theme = theme,
            metrics = metrics,
            widthDp = widthDp,
            heightDp = heightDp,
            isRefreshing = isRefreshing,
            nowMs = nowMs,
            openAppAction = openAppAction,
            refreshAction = refreshAction,
          )
        }
      }
    }
  }
}

@Composable
private fun AgentsWidgetBody(
  context: Context,
  snapshot: AgentsSnapshotData?,
  config: WidgetInstanceConfig,
  theme: ResolvedWidgetTheme,
  metrics: WidgetLayoutMetrics,
  widthDp: Float,
  heightDp: Float,
  isRefreshing: Boolean,
  nowMs: Long,
  openAppAction: Action,
  refreshAction: Action,
) {
  val fontScale = config.look.fontScale.coerceIn(0.85f, 1.25f)
  val title = snapshot?.text?.title ?: "Agents"

  if (snapshot == null) {
    AgentsEmptyState(
      title = title,
      subtitle = "Tap to open GlassCode",
      theme = theme,
      metrics = metrics,
      fontScale = fontScale,
      isRefreshing = isRefreshing,
      refreshAction = refreshAction,
    )
    return
  }

  val selectedRows = WidgetLayoutClassifier.selectAgentRows(
    rows = snapshot.rows,
    config = config.agents,
    staleAt = snapshot.staleAt,
    nowMs = nowMs,
    outOfDateLabel = snapshot.text.outOfDate,
  )
  val visibleRows = selectedRows.take(metrics.maxAgentRows)
  val isStale = snapshot.staleAt > 0L && nowMs >= snapshot.staleAt

  when (metrics.bucket) {
    WidgetSizeBucket.MICRO -> AgentsMicroLayout(
      snapshot = snapshot,
      visibleRows = visibleRows,
      theme = theme,
      fontScale = fontScale,
    )

    WidgetSizeBucket.STRIP_COMPACT, WidgetSizeBucket.STRIP_WIDE -> AgentsStripLayout(
      context = context,
      snapshot = snapshot,
      visibleRows = visibleRows,
      config = config,
      theme = theme,
      metrics = metrics,
      fontScale = fontScale,
      isRefreshing = isRefreshing,
      nowMs = nowMs,
      openAppAction = openAppAction,
      refreshAction = refreshAction,
    )

    else -> AgentsCardLayout(
      context = context,
      snapshot = snapshot,
      visibleRows = visibleRows,
      totalMatchedRows = selectedRows.size,
      isStale = isStale,
      config = config,
      theme = theme,
      metrics = metrics,
      widthDp = widthDp,
      heightDp = heightDp,
      fontScale = fontScale,
      isRefreshing = isRefreshing,
      nowMs = nowMs,
      openAppAction = openAppAction,
      refreshAction = refreshAction,
    )
  }
}

@Composable
private fun AgentsEmptyState(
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
        AgentsRefreshBadge(isRefreshing = isRefreshing, theme = theme, fontScale = fontScale, action = refreshAction)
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
      }
      Spacer(modifier = GlanceModifier.defaultWeight())
    } else {
      Text(
        text = "0",
        style = TextStyle(
          color = ColorProvider(theme.foregroundColor),
          fontSize = (20f * fontScale).sp,
          fontWeight = FontWeight.Bold,
          textAlign = TextAlign.Center,
        ),
        maxLines = 1,
      )
      Text(
        text = title,
        style = TextStyle(
          color = ColorProvider(theme.secondaryColor),
          fontSize = (10f * fontScale).sp,
        ),
        maxLines = 1,
      )
    }
  }
}

@Composable
private fun AgentsMicroLayout(
  snapshot: AgentsSnapshotData,
  visibleRows: List<AgentRowSnapshot>,
  theme: ResolvedWidgetTheme,
  fontScale: Float,
) {
  val attention = snapshot.counts.needsYou
  val working = snapshot.counts.working
  val failed = snapshot.counts.failed
  val headlineCount = when {
    attention > 0 -> attention
    working > 0 -> working
    failed > 0 -> failed
    else -> visibleRows.size
  }
  val dotColor = when {
    attention > 0 -> theme.amberDotColor
    failed > 0 -> theme.redDotColor
    working > 0 -> theme.blueDotColor
    else -> theme.greenDotColor
  }
  val subLabel = when {
    attention > 0 -> "Need you"
    working > 0 -> "Working"
    failed > 0 -> "Failed"
    else -> snapshot.text.title
  }

  Column(
    modifier = GlanceModifier.fillMaxSize(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Box(
        modifier = GlanceModifier
          .size(8.dp)
          .cornerRadius(4.dp)
          .background(ColorProvider(dotColor)),
      ) {}
      Spacer(modifier = GlanceModifier.width(5.dp))
      Text(
        text = "$headlineCount",
        style = TextStyle(
          color = ColorProvider(theme.foregroundColor),
          fontSize = (20f * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
    }
    Spacer(modifier = GlanceModifier.height(2.dp))
    Text(
      text = subLabel,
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
private fun AgentsStripLayout(
  context: Context,
  snapshot: AgentsSnapshotData,
  visibleRows: List<AgentRowSnapshot>,
  config: WidgetInstanceConfig,
  theme: ResolvedWidgetTheme,
  metrics: WidgetLayoutMetrics,
  fontScale: Float,
  isRefreshing: Boolean,
  nowMs: Long,
  openAppAction: Action,
  refreshAction: Action,
) {
  val topRow = visibleRows.firstOrNull()
  val rowAction = if (topRow != null && config.agents.tapAction == "openThread") {
    WidgetDeepLinks.openAppAction(context, topRow.launchUrl)
  } else {
    openAppAction
  }

  Row(
    modifier = GlanceModifier
      .fillMaxSize()
      .clickable(rowAction),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (topRow == null) {
      Image(
        provider = ImageProvider(R.drawable.glasscode_widget_mark),
        contentDescription = null,
        modifier = GlanceModifier.size(16.dp),
      )
      Spacer(modifier = GlanceModifier.width(8.dp))
      Text(
        text = snapshot.text.noActiveAgents,
        style = TextStyle(
          color = ColorProvider(theme.secondaryColor),
          fontSize = (12f * fontScale).sp,
        ),
        maxLines = 1,
        modifier = GlanceModifier.defaultWeight(),
      )
    } else {
      val (dotColor, _) = phaseVisuals(topRow.phase, theme)
      Box(
        modifier = GlanceModifier
          .size(8.dp)
          .cornerRadius(4.dp)
          .background(ColorProvider(dotColor)),
      ) {}
      Spacer(modifier = GlanceModifier.width(8.dp))
      Column(modifier = GlanceModifier.defaultWeight()) {
        Text(
          text = topRow.threadTitle.ifBlank { topRow.projectTitle },
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = (12f * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
        )
        val meta = buildRowSubtitle(topRow, config.agents, nowMs)
        if (meta.isNotBlank()) {
          Text(
            text = meta,
            style = TextStyle(
              color = ColorProvider(theme.secondaryColor),
              fontSize = (10f * fontScale).sp,
            ),
            maxLines = 1,
          )
        }
      }
      if (metrics.bucket == WidgetSizeBucket.STRIP_WIDE) {
        Spacer(modifier = GlanceModifier.width(6.dp))
        CountChips(snapshot.counts, theme, fontScale, compact = true)
      }
    }

    if (metrics.bucket == WidgetSizeBucket.STRIP_WIDE) {
      Spacer(modifier = GlanceModifier.width(6.dp))
      AgentsRefreshBadge(isRefreshing = isRefreshing, theme = theme, fontScale = fontScale, action = refreshAction)
    }
  }
}

@Composable
private fun AgentsCardLayout(
  context: Context,
  snapshot: AgentsSnapshotData,
  visibleRows: List<AgentRowSnapshot>,
  totalMatchedRows: Int,
  isStale: Boolean,
  config: WidgetInstanceConfig,
  theme: ResolvedWidgetTheme,
  metrics: WidgetLayoutMetrics,
  widthDp: Float,
  heightDp: Float,
  fontScale: Float,
  isRefreshing: Boolean,
  nowMs: Long,
  openAppAction: Action,
  refreshAction: Action,
) {
  val compact = config.look.density == "compact"
  val ago = WidgetLayoutClassifier.formatRelativeAgo(snapshot.publishedAt, nowMs)
  val bodyHeightDp = (
    heightDp -
      metrics.paddingDp * 2f -
      (if (metrics.showHeaderAllowed) 28f else 0f) -
      (if (metrics.showFooterAllowed) 20f else 0f)
    ).coerceAtLeast(48f)
  val spaciousRows = visibleRows.isNotEmpty() && (bodyHeightDp / visibleRows.size) >= 62f
  val wide = widthDp >= 220f

  Column(modifier = GlanceModifier.fillMaxSize()) {
    if (metrics.showHeaderAllowed) {
      Row(
        modifier = GlanceModifier.fillMaxWidth().padding(bottom = if (compact) 4.dp else 6.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Image(
          provider = ImageProvider(R.drawable.glasscode_widget_mark),
          contentDescription = null,
          modifier = GlanceModifier.size(if (compact) 14.dp else 16.dp),
        )
        Spacer(modifier = GlanceModifier.width(6.dp))
        Text(
          text = snapshot.text.title,
          style = TextStyle(
            color = ColorProvider(theme.foregroundColor),
            fontSize = ((if (compact) 12.5f else 14f) * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
        )
        Spacer(modifier = GlanceModifier.defaultWeight())
        if (metrics.bucket != WidgetSizeBucket.COMPACT_SQUARE) {
          CountChips(snapshot.counts, theme, fontScale, compact = compact)
          Spacer(modifier = GlanceModifier.width(5.dp))
        }
        AgentsRefreshBadge(isRefreshing = isRefreshing, theme = theme, fontScale = fontScale, action = refreshAction)
      }
    }

    Column(
      modifier = GlanceModifier.fillMaxWidth().defaultWeight(),
      verticalAlignment = if (visibleRows.isEmpty()) Alignment.CenterVertically else Alignment.Top,
      horizontalAlignment = if (visibleRows.isEmpty()) Alignment.CenterHorizontally else Alignment.Start,
    ) {
      if (visibleRows.isEmpty()) {
        Column(
          modifier = GlanceModifier
            .fillMaxWidth()
            .cornerRadius(14.dp)
            .background(ColorProvider(Color(theme.trackArgb)))
            .padding(horizontal = if (wide) 14.dp else 10.dp, vertical = if (heightDp >= 200f) 14.dp else 10.dp),
          horizontalAlignment = Alignment.CenterHorizontally,
        ) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
              modifier = GlanceModifier
                .size(8.dp)
                .cornerRadius(4.dp)
                .background(ColorProvider(theme.greenDotColor)),
            ) {}
            Spacer(modifier = GlanceModifier.width(6.dp))
            Text(
              text = snapshot.text.noActiveAgents,
              style = TextStyle(
                color = ColorProvider(theme.foregroundColor),
                fontSize = ((if (wide) 13.5f else 12f) * fontScale).sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
              ),
              maxLines = 1,
            )
          }
          Spacer(modifier = GlanceModifier.height(4.dp))
          val secondaryLine = when {
            snapshot.counts.done > 0 -> "${snapshot.counts.done} completed recently · ${snapshot.text.emptyHint}"
            else -> snapshot.text.emptyHint
          }
          Text(
            text = secondaryLine,
            style = TextStyle(
              color = ColorProvider(theme.secondaryColor),
              fontSize = ((if (wide) 11f else 10f) * fontScale).sp,
              textAlign = TextAlign.Center,
            ),
            maxLines = 2,
          )
          if (wide && heightDp >= 180f) {
            Spacer(modifier = GlanceModifier.height(6.dp))
            Text(
              text = "0 waiting · 0 working · ${snapshot.counts.done} done",
              style = TextStyle(
                color = ColorProvider(theme.secondaryColor),
                fontSize = (10f * fontScale).sp,
                textAlign = TextAlign.Center,
              ),
              maxLines = 1,
            )
          }
        }
      } else {
        visibleRows.forEachIndexed { index, row ->
          val topGap = if (index > 0) (if (compact) 4.dp else 6.dp) else 0.dp
          val tapAction = if (config.agents.tapAction == "openThread") {
            WidgetDeepLinks.openAppAction(context, row.launchUrl)
          } else {
            openAppAction
          }
          Box(
            modifier = if (spaciousRows) {
              GlanceModifier.fillMaxWidth().defaultWeight().padding(top = topGap)
            } else {
              GlanceModifier.fillMaxWidth().padding(top = topGap)
            },
          ) {
            AgentRowItem(
              row = row,
              config = config.agents,
              theme = theme,
              fontScale = fontScale,
              compact = compact,
              spacious = spaciousRows,
              showStatusPill = metrics.bucket != WidgetSizeBucket.COMPACT_SQUARE,
              nowMs = nowMs,
              action = tapAction,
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
        val footerText = when {
          isRefreshing -> "Refreshing…"
          isStale && ago.isNotBlank() -> "${snapshot.text.outOfDate} · $ago"
          ago.isNotBlank() -> "Updated $ago"
          else -> snapshot.text.emptyHint
        }
        Text(
          text = footerText,
          style = TextStyle(
            color = ColorProvider(if (isStale) theme.amberDotColor else theme.secondaryColor),
            fontSize = (10f * fontScale).sp,
          ),
          maxLines = 1,
          modifier = GlanceModifier.defaultWeight(),
        )
        val hiddenCount = (totalMatchedRows - visibleRows.size).coerceAtLeast(0)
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
          AgentsRefreshBadge(isRefreshing = isRefreshing, theme = theme, fontScale = fontScale, action = refreshAction)
        }
      }
    }
  }
}

@Composable
private fun AgentRowItem(
  row: AgentRowSnapshot,
  config: AgentContentConfig,
  theme: ResolvedWidgetTheme,
  fontScale: Float,
  compact: Boolean,
  spacious: Boolean,
  showStatusPill: Boolean,
  nowMs: Long,
  action: Action,
) {
  val (dotColor, bgColor) = phaseVisuals(row.phase, theme)
  Row(
    modifier = (if (spacious) GlanceModifier.fillMaxSize() else GlanceModifier.fillMaxWidth())
      .cornerRadius(11.dp)
      .background(ColorProvider(Color(theme.trackArgb)))
      .clickable(action)
      .padding(
        horizontal = if (spacious) 11.dp else if (compact) 7.dp else 9.dp,
        vertical = if (spacious) 9.dp else if (compact) 4.dp else 5.dp,
      ),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Box(
      modifier = GlanceModifier
        .size(if (spacious) 8.dp else 7.dp)
        .cornerRadius(4.dp)
        .background(ColorProvider(dotColor)),
    ) {}
    Spacer(modifier = GlanceModifier.width(if (spacious) 8.dp else 7.dp))
    Column(modifier = GlanceModifier.defaultWeight()) {
      Text(
        text = row.threadTitle.ifBlank { row.projectTitle },
        style = TextStyle(
          color = ColorProvider(theme.foregroundColor),
          fontSize = ((if (spacious) 13f else if (compact) 11f else 12f) * fontScale).sp,
          fontWeight = FontWeight.Bold,
        ),
        maxLines = 1,
      )
      val subtitle = buildRowSubtitle(row, config, nowMs)
      if (subtitle.isNotBlank()) {
        Text(
          text = subtitle,
          style = TextStyle(
            color = ColorProvider(theme.secondaryColor),
            fontSize = ((if (spacious) 11f else if (compact) 9.5f else 10f) * fontScale).sp,
          ),
          maxLines = 1,
        )
      }
    }
    if (showStatusPill && row.status.isNotBlank()) {
      Spacer(modifier = GlanceModifier.width(6.dp))
      Box(
        modifier = GlanceModifier
          .cornerRadius(8.dp)
          .background(ColorProvider(bgColor))
          .padding(horizontal = if (spacious) 7.dp else 6.dp, vertical = if (spacious) 3.dp else 2.dp),
      ) {
        Text(
          text = row.status,
          style = TextStyle(
            color = ColorProvider(dotColor),
            fontSize = ((if (spacious) 10f else 9.5f) * fontScale).sp,
            fontWeight = FontWeight.Bold,
          ),
          maxLines = 1,
        )
      }
    }
  }
}

@Composable
private fun CountChips(
  counts: AgentCountsSnapshot,
  theme: ResolvedWidgetTheme,
  fontScale: Float,
  compact: Boolean,
) {
  Row(verticalAlignment = Alignment.CenterVertically) {
    if (counts.needsYou > 0) {
      CountPill("${counts.needsYou}", theme.amberDotColor, theme.amberBgColor, fontScale, compact)
      Spacer(modifier = GlanceModifier.width(3.dp))
    }
    if (counts.working > 0) {
      CountPill("${counts.working}", theme.blueDotColor, theme.blueBgColor, fontScale, compact)
      Spacer(modifier = GlanceModifier.width(3.dp))
    }
    if (counts.failed > 0) {
      CountPill("${counts.failed}", theme.redDotColor, theme.redBgColor, fontScale, compact)
    }
  }
}

@Composable
private fun CountPill(
  text: String,
  fg: Color,
  bg: Color,
  fontScale: Float,
  compact: Boolean,
) {
  Box(
    modifier = GlanceModifier
      .cornerRadius(8.dp)
      .background(ColorProvider(bg))
      .padding(horizontal = if (compact) 5.dp else 6.dp, vertical = 2.dp),
  ) {
    Text(
      text = text,
      style = TextStyle(
        color = ColorProvider(fg),
        fontSize = (9.5f * fontScale).sp,
        fontWeight = FontWeight.Bold,
      ),
      maxLines = 1,
    )
  }
}

@Composable
private fun AgentsRefreshBadge(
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

private fun phaseVisuals(phase: String, theme: ResolvedWidgetTheme): Pair<Color, Color> = when (phase) {
  "waiting_for_approval", "waiting_for_input" -> theme.amberDotColor to theme.amberBgColor
  "failed" -> theme.redDotColor to theme.redBgColor
  "completed" -> theme.greenDotColor to theme.greenBgColor
  "stale" -> theme.amberDotColor to theme.amberBgColor
  else -> theme.blueDotColor to theme.blueBgColor
}

private fun buildRowSubtitle(
  row: AgentRowSnapshot,
  config: AgentContentConfig,
  nowMs: Long,
): String {
  val parts = mutableListOf<String>()
  if (row.projectTitle.isNotBlank()) parts.add(row.projectTitle)
  if (config.showModelProvider) {
    val modelInfo = row.model.ifBlank { row.provider }
    if (modelInfo.isNotBlank()) parts.add(modelInfo)
  }
  if (config.showElapsedTime) {
    val ago = if (row.updatedAtMs > 0L) {
      WidgetLayoutClassifier.formatRelativeAgo(row.updatedAtMs, nowMs)
    } else {
      row.relativeTime
    }
    if (ago.isNotBlank()) parts.add(ago)
  }
  return parts.joinToString(" · ")
}
