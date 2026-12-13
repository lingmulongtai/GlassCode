package expo.modules.t3androidwidgets

import org.json.JSONArray
import org.json.JSONObject

enum class WidgetKind(val wire: String) {
  AGENTS("agents"),
  USAGE("usage");

  companion object {
    fun fromWire(value: String?): WidgetKind =
      if (value.equals("usage", ignoreCase = true) || value.equals("SubscriptionUsage", ignoreCase = true)) {
        USAGE
      } else {
        AGENTS
      }
  }
}

data class AgentStateFilters(
  val working: Boolean = true,
  val waiting: Boolean = true,
  val needsInput: Boolean = true,
  val done: Boolean = true,
  val error: Boolean = true,
)

data class WidgetLookConfig(
  val stylePreset: String = "liquidGlass",
  val cornerMode: String = "launcher",
  val cornerRadiusDp: Int = 24,
  val backgroundMode: String = "appTheme",
  val backgroundColor: String = "#141C2E",
  val backgroundOpacity: Int = 74,
  val textColorMode: String = "auto",
  val textColor: String = "#FFFFFF",
  val accentColorMode: String = "app",
  val accentColor: String = "#6E9BFF",
  val colorScheme: String = "dark",
  val fontScale: Float = 1.0f,
  val density: String = "regular",
  val showHeader: Boolean = true,
  val showBorder: Boolean = true,
)

data class AgentContentConfig(
  val environmentIds: List<String> = emptyList(),
  val projectKeys: List<String> = emptyList(),
  val states: AgentStateFilters = AgentStateFilters(),
  val maxRows: Int = 4,
  val sortOrder: String = "priority",
  val showModelProvider: Boolean = true,
  val showElapsedTime: Boolean = true,
  val tapAction: String = "openThread",
)

data class UsageContentConfig(
  val providerIds: List<String> = emptyList(),
  val limitKinds: String = "both",
  val displayStyle: String = "bars",
  val showResetTime: Boolean = true,
  val valueMode: String = "remaining",
)

data class WidgetInstanceConfig(
  val version: Int = 1,
  val kind: WidgetKind = WidgetKind.AGENTS,
  val look: WidgetLookConfig = WidgetLookConfig(),
  val agents: AgentContentConfig = AgentContentConfig(),
  val usage: UsageContentConfig = UsageContentConfig(),
) {
  fun toJsonString(): String {
    val root = JSONObject()
    root.put("version", version)
    root.put("kind", kind.wire)
    root.put("look", JSONObject().apply {
      put("stylePreset", look.stylePreset)
      put("cornerMode", look.cornerMode)
      put("cornerRadiusDp", look.cornerRadiusDp)
      put("backgroundMode", look.backgroundMode)
      put("backgroundColor", look.backgroundColor)
      put("backgroundOpacity", look.backgroundOpacity)
      put("textColorMode", look.textColorMode)
      put("textColor", look.textColor)
      put("accentColorMode", look.accentColorMode)
      put("accentColor", look.accentColor)
      put("colorScheme", look.colorScheme)
      put("fontScale", look.fontScale.toDouble())
      put("density", look.density)
      put("showHeader", look.showHeader)
      put("showBorder", look.showBorder)
    })
    root.put("agents", JSONObject().apply {
      put("environmentIds", JSONArray(agents.environmentIds))
      put("projectKeys", JSONArray(agents.projectKeys))
      put("states", JSONObject().apply {
        put("working", agents.states.working)
        put("waiting", agents.states.waiting)
        put("needsInput", agents.states.needsInput)
        put("done", agents.states.done)
        put("error", agents.states.error)
      })
      put("maxRows", agents.maxRows)
      put("sortOrder", agents.sortOrder)
      put("showModelProvider", agents.showModelProvider)
      put("showElapsedTime", agents.showElapsedTime)
      put("tapAction", agents.tapAction)
    })
    root.put("usage", JSONObject().apply {
      put("providerIds", JSONArray(usage.providerIds))
      put("limitKinds", usage.limitKinds)
      put("displayStyle", usage.displayStyle)
      put("showResetTime", usage.showResetTime)
      put("valueMode", usage.valueMode)
    })
    return root.toString()
  }

  companion object {
    private val HEX_REGEX = Regex("^#?([0-9a-fA-F]{6})$")

    fun normalizeHex(raw: String?, fallback: String): String {
      if (raw == null) return fallback
      val match = HEX_REGEX.matchEntire(raw.trim()) ?: return fallback
      return "#${match.groupValues[1].uppercase()}"
    }

    fun defaultLook(preset: String): WidgetLookConfig = when (preset) {
      "solid" -> WidgetLookConfig(
        stylePreset = "solid",
        backgroundMode = "appTheme",
        backgroundOpacity = 100,
        colorScheme = "dark",
        showBorder = false,
      )
      "transparent" -> WidgetLookConfig(
        stylePreset = "transparent",
        backgroundMode = "wallpaperTint",
        backgroundOpacity = 18,
        colorScheme = "auto",
        showBorder = false,
      )
      "oneUi" -> WidgetLookConfig(
        stylePreset = "oneUi",
        backgroundMode = "dynamic",
        backgroundOpacity = 88,
        accentColorMode = "dynamic",
        colorScheme = "auto",
        showBorder = false,
      )
      else -> WidgetLookConfig(
        stylePreset = "liquidGlass",
        backgroundMode = "appTheme",
        backgroundOpacity = 74,
        colorScheme = "dark",
        showBorder = true,
      )
    }

    fun defaults(kind: WidgetKind): WidgetInstanceConfig = WidgetInstanceConfig(
      version = 1,
      kind = kind,
      look = defaultLook("liquidGlass"),
      agents = AgentContentConfig(),
      usage = UsageContentConfig(),
    )

    fun fromJson(json: String?, fallbackKind: WidgetKind): WidgetInstanceConfig {
      if (json.isNullOrBlank()) return defaults(fallbackKind)
      return runCatching {
        val obj = JSONObject(json)
        val kind = if (obj.has("kind")) WidgetKind.fromWire(obj.optString("kind")) else fallbackKind
        val lookObj = obj.optJSONObject("look") ?: obj
        val preset = pickString(
          lookObj.optString("stylePreset", ""),
          setOf("liquidGlass", "solid", "transparent", "oneUi"),
          "liquidGlass",
        )
        val baseLook = defaultLook(preset)
        val look = WidgetLookConfig(
          stylePreset = preset,
          cornerMode = pickString(
            lookObj.optString("cornerMode", ""),
            setOf("launcher", "custom", "square"),
            baseLook.cornerMode,
          ),
          cornerRadiusDp = lookObj.optInt("cornerRadiusDp", baseLook.cornerRadiusDp).coerceIn(0, 36),
          backgroundMode = pickString(
            lookObj.optString("backgroundMode", ""),
            setOf("appTheme", "dynamic", "solid", "wallpaperTint"),
            baseLook.backgroundMode,
          ),
          backgroundColor = normalizeHex(lookObj.optString("backgroundColor", ""), baseLook.backgroundColor),
          backgroundOpacity = lookObj.optInt("backgroundOpacity", baseLook.backgroundOpacity).coerceIn(0, 100),
          textColorMode = pickString(
            lookObj.optString("textColorMode", ""),
            setOf("auto", "custom"),
            baseLook.textColorMode,
          ),
          textColor = normalizeHex(lookObj.optString("textColor", ""), baseLook.textColor),
          accentColorMode = pickString(
            lookObj.optString("accentColorMode", ""),
            setOf("app", "dynamic", "custom"),
            baseLook.accentColorMode,
          ),
          accentColor = normalizeHex(lookObj.optString("accentColor", ""), baseLook.accentColor),
          colorScheme = pickString(
            lookObj.optString("colorScheme", ""),
            setOf("auto", "dark", "light"),
            baseLook.colorScheme,
          ),
          fontScale = lookObj.optDouble("fontScale", baseLook.fontScale.toDouble())
            .toFloat()
            .coerceIn(0.85f, 1.25f),
          density = pickString(
            lookObj.optString("density", ""),
            setOf("compact", "regular"),
            baseLook.density,
          ),
          showHeader = lookObj.optBoolean("showHeader", baseLook.showHeader),
          showBorder = lookObj.optBoolean("showBorder", baseLook.showBorder),
        )

        val agentsObj = obj.optJSONObject("agents") ?: JSONObject()
        val statesObj = agentsObj.optJSONObject("states") ?: JSONObject()
        val agents = AgentContentConfig(
          environmentIds = jsonStringList(agentsObj.optJSONArray("environmentIds")),
          projectKeys = jsonStringList(agentsObj.optJSONArray("projectKeys")),
          states = AgentStateFilters(
            working = statesObj.optBoolean("working", true),
            waiting = statesObj.optBoolean("waiting", true),
            needsInput = statesObj.optBoolean("needsInput", true),
            done = statesObj.optBoolean("done", true),
            error = statesObj.optBoolean("error", true),
          ),
          maxRows = agentsObj.optInt("maxRows", 4).coerceIn(1, 8),
          sortOrder = pickString(
            agentsObj.optString("sortOrder", ""),
            setOf("priority", "recent", "project"),
            "priority",
          ),
          showModelProvider = agentsObj.optBoolean("showModelProvider", true),
          showElapsedTime = agentsObj.optBoolean("showElapsedTime", true),
          tapAction = pickString(
            agentsObj.optString("tapAction", ""),
            setOf("openThread", "openApp"),
            "openThread",
          ),
        )

        val usageObj = obj.optJSONObject("usage") ?: JSONObject()
        val usage = UsageContentConfig(
          providerIds = jsonStringList(usageObj.optJSONArray("providerIds")),
          limitKinds = pickString(
            usageObj.optString("limitKinds", ""),
            setOf("both", "session", "weekly"),
            "both",
          ),
          displayStyle = pickString(
            usageObj.optString("displayStyle", ""),
            setOf("bars", "rings", "numbers", "compact"),
            "bars",
          ),
          showResetTime = usageObj.optBoolean("showResetTime", true),
          valueMode = pickString(
            usageObj.optString("valueMode", ""),
            setOf("remaining", "used"),
            "remaining",
          ),
        )
        WidgetInstanceConfig(1, kind, look, agents, usage)
      }.getOrElse { defaults(fallbackKind) }
    }

    private fun pickString(value: String, allowed: Set<String>, fallback: String): String =
      if (value in allowed) value else fallback

    private fun jsonStringList(array: JSONArray?): List<String> {
      if (array == null) return emptyList()
      val seen = LinkedHashSet<String>()
      for (i in 0 until array.length()) {
        val v = array.optString(i, "").trim()
        if (v.isNotEmpty()) seen.add(v)
      }
      return seen.toList()
    }
  }
}

data class UsageAccountSnapshot(
  val name: String,
  val color: String?,
  val remaining: Int?,
  val refill: Int,
  val resetsAt: Long,
  val reset: String,
  val durationMs: Long,
)

data class UsageWindowSnapshot(
  val kind: String,
  val label: String,
  val remaining: Int,
  val reset: String,
  val accounts: List<UsageAccountSnapshot>,
)

data class UsageProviderSnapshot(
  val driver: String,
  val name: String,
  val colorLight: String?,
  val colorDark: String?,
  val detail: String,
  val windows: List<UsageWindowSnapshot>,
  val expiresAt: Long,
  val totalWindows: Int,
)

data class UsageTextSnapshot(
  val usageTitle: String = "Usage",
  val updated: String = "Updated {time}",
  val resetsIn: String = "resets in {duration}",
  val resetsAt: String = "resets {time}",
  val refresh: String = "Tap to refresh",
  val left: String = "left",
  val used: String = "used",
  val tapToConnect: String = "Tap to open GlassCode",
  val noLimits: String = "No subscription limits available.",
)

data class UsageSnapshotData(
  val checkedAt: Long,
  val publishedAt: Long,
  val url: String,
  val providers: List<UsageProviderSnapshot>,
  val text: UsageTextSnapshot,
) {
  companion object {
    fun fromJson(json: String?): UsageSnapshotData? {
      if (json.isNullOrBlank()) return null
      return runCatching {
        val obj = JSONObject(json)
        val textObj = obj.optJSONObject("text")
        val text = UsageTextSnapshot(
          usageTitle = textObj?.optString("usageTitle", "Usage")?.ifBlank { "Usage" } ?: "Usage",
          updated = textObj?.optString("updated", "Updated {time}")?.ifBlank { "Updated {time}" } ?: "Updated {time}",
          resetsIn = textObj?.optString("resetsIn", "resets in {duration}")?.ifBlank { "resets in {duration}" } ?: "resets in {duration}",
          resetsAt = textObj?.optString("resetsAt", "resets {time}")?.ifBlank { "resets {time}" } ?: "resets {time}",
          refresh = textObj?.optString("refresh", "Tap to refresh")?.ifBlank { "Tap to refresh" } ?: "Tap to refresh",
          left = textObj?.optString("left", "left")?.ifBlank { "left" } ?: "left",
          used = textObj?.optString("used", "used")?.ifBlank { "used" } ?: "used",
          tapToConnect = textObj?.optString("tapToConnect", "Tap to open GlassCode")?.ifBlank { "Tap to open GlassCode" } ?: "Tap to open GlassCode",
          noLimits = textObj?.optString("noLimits", "No subscription limits available.")?.ifBlank { "No subscription limits available." } ?: "No subscription limits available.",
        )
        val providersArr = obj.optJSONArray("providers") ?: JSONArray()
        val providers = buildList {
          for (i in 0 until providersArr.length()) {
            val p = providersArr.optJSONObject(i) ?: continue
            val colorsObj = p.optJSONObject("colors")
            val windowsArr = p.optJSONArray("windows") ?: JSONArray()
            val windows = buildList {
              for (wIdx in 0 until windowsArr.length()) {
                val w = windowsArr.optJSONObject(wIdx) ?: continue
                val accArr = w.optJSONArray("accounts") ?: JSONArray()
                val accounts = buildList {
                  for (aIdx in 0 until accArr.length()) {
                    val a = accArr.optJSONObject(aIdx) ?: continue
                    val rem = if (a.has("remaining") && !a.isNull("remaining")) a.optInt("remaining") else null
                    add(
                      UsageAccountSnapshot(
                        name = a.optString("name", ""),
                        color = a.optString("color", "").ifBlank { null },
                        remaining = rem,
                        refill = a.optInt("refill", 0),
                        resetsAt = a.optLong("resetsAt", 0L),
                        reset = a.optString("reset", ""),
                        durationMs = a.optLong("durationMs", 0L),
                      ),
                    )
                  }
                }
                add(
                  UsageWindowSnapshot(
                    kind = w.optString("kind", ""),
                    label = w.optString("label", ""),
                    remaining = w.optInt("remaining", 0).coerceIn(0, 100),
                    reset = w.optString("reset", ""),
                    accounts = accounts,
                  ),
                )
              }
            }
            val name = p.optString("name", "")
            val driver = p.optString("driver", "").ifBlank { name.lowercase() }
            add(
              UsageProviderSnapshot(
                driver = driver,
                name = name,
                colorLight = colorsObj?.optString("light", "")?.ifBlank { null },
                colorDark = colorsObj?.optString("dark", "")?.ifBlank { null },
                detail = p.optString("detail", ""),
                windows = windows,
                expiresAt = p.optLong("expiresAt", 0L),
                totalWindows = p.optInt("totalWindows", windows.size),
              ),
            )
          }
        }
        val checkedAt = obj.optLong("checkedAt", 0L)
        val publishedAt = obj.optLong("publishedAt", checkedAt)
        UsageSnapshotData(
          checkedAt = checkedAt,
          publishedAt = publishedAt,
          url = obj.optString("url", ""),
          providers = providers,
          text = text,
        )
      }.getOrNull()
    }
  }
}

data class AgentRowSnapshot(
  val id: String,
  val environmentId: String,
  val environmentLabel: String,
  val threadId: String,
  val projectKey: String,
  val projectTitle: String,
  val threadTitle: String,
  val phase: String,
  val status: String,
  val model: String,
  val provider: String,
  val updatedAtMs: Long,
  val relativeTime: String,
  val deepLink: String,
  val launchUrl: String,
)

data class AgentCountsSnapshot(
  val needsYou: Int = 0,
  val working: Int = 0,
  val done: Int = 0,
  val failed: Int = 0,
)

data class AgentTextSnapshot(
  val title: String = "Agents",
  val updated: String = "Updated {time}",
  val outOfDate: String = "Out of date",
  val noActiveAgents: String = "No active agents",
  val emptyHint: String = "Tap to open GlassCode",
)

data class AgentsSnapshotData(
  val appUrl: String,
  val publishedAt: Long,
  val staleAt: Long,
  val counts: AgentCountsSnapshot,
  val rows: List<AgentRowSnapshot>,
  val totalRows: Int,
  val text: AgentTextSnapshot,
) {
  companion object {
    fun fromJson(json: String?): AgentsSnapshotData? {
      if (json.isNullOrBlank()) return null
      return runCatching {
        val obj = JSONObject(json)
        val openUrls = obj.optJSONObject("openUrls")
        val appUrl = openUrls?.optString("*", "") ?: ""
        val countsObj = obj.optJSONObject("counts")
        val counts = AgentCountsSnapshot(
          needsYou = countsObj?.optInt("needsYou", 0) ?: 0,
          working = countsObj?.optInt("working", 0) ?: 0,
          done = countsObj?.optInt("done", 0) ?: 0,
          failed = countsObj?.optInt("failed", 0) ?: 0,
        )
        val textObj = obj.optJSONObject("text")
        val text = AgentTextSnapshot(
          title = textObj?.optString("title", "Agents")?.ifBlank { "Agents" } ?: "Agents",
          updated = textObj?.optString("updated", "Updated {time}")?.ifBlank { "Updated {time}" } ?: "Updated {time}",
          outOfDate = textObj?.optString("outOfDate", "Out of date")?.ifBlank { "Out of date" } ?: "Out of date",
          noActiveAgents = textObj?.optString("noActiveAgents", "No active agents")?.ifBlank { "No active agents" } ?: "No active agents",
          emptyHint = textObj?.optString("emptyHint", "Tap to open GlassCode")?.ifBlank { "Tap to open GlassCode" } ?: "Tap to open GlassCode",
        )
        val rowsArr = obj.optJSONArray("rows") ?: JSONArray()
        val rows = buildList {
          for (i in 0 until rowsArr.length()) {
            val r = rowsArr.optJSONObject(i) ?: continue
            val id = r.optString("id", "row-$i")
            val envId = r.optString("environmentId", "")
            val projectTitle = r.optString("projectTitle", "")
            val launchUrl = openUrls?.optString(id, "")?.ifBlank { null }
              ?: r.optString("launchUrl", "").ifBlank { null }
              ?: appUrl
            add(
              AgentRowSnapshot(
                id = id,
                environmentId = envId,
                environmentLabel = r.optString("environmentLabel", ""),
                threadId = r.optString("threadId", ""),
                projectKey = r.optString("projectKey", "").ifBlank { "$envId:$projectTitle" },
                projectTitle = projectTitle,
                threadTitle = r.optString("threadTitle", ""),
                phase = r.optString("phase", "running"),
                status = r.optString("status", ""),
                model = r.optString("model", ""),
                provider = r.optString("provider", ""),
                updatedAtMs = r.optLong("updatedAtMs", 0L),
                relativeTime = r.optString("relativeTime", ""),
                deepLink = r.optString("deepLink", ""),
                launchUrl = launchUrl,
              ),
            )
          }
        }
        AgentsSnapshotData(
          appUrl = appUrl,
          publishedAt = obj.optLong("publishedAt", 0L),
          staleAt = obj.optLong("staleAt", 0L),
          counts = counts,
          rows = rows,
          totalRows = obj.optInt("totalRows", rows.size),
          text = text,
        )
      }.getOrNull()
    }
  }
}
