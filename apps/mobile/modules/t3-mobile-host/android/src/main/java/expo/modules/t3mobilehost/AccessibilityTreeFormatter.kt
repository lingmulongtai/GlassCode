package expo.modules.t3mobilehost

data class BoundsRect(
  val left: Int,
  val top: Int,
  val right: Int,
  val bottom: Int,
)

data class RawUiNode(
  val className: String = "",
  val text: String? = null,
  val contentDescription: String? = null,
  val resourceId: String? = null,
  val packageName: String? = null,
  val bounds: BoundsRect = BoundsRect(0, 0, 0, 0),
  val clickable: Boolean = false,
  val editable: Boolean = false,
  val scrollable: Boolean = false,
  val checkable: Boolean = false,
  val checked: Boolean = false,
  val enabled: Boolean = true,
  val focused: Boolean = false,
  val selected: Boolean = false,
  val password: Boolean = false,
  val visibleToUser: Boolean = true,
  val children: List<RawUiNode> = emptyList(),
  val nativeKey: Any? = null,
)

data class FormattedUiNode(
  val id: String,
  val className: String,
  val text: String?,
  val contentDescription: String?,
  val resourceId: String?,
  val packageName: String?,
  val bounds: BoundsRect,
  val centerX: Int,
  val centerY: Int,
  val clickable: Boolean,
  val editable: Boolean,
  val scrollable: Boolean,
  val checkable: Boolean,
  val checked: Boolean,
  val enabled: Boolean,
  val focused: Boolean,
  val selected: Boolean,
  val password: Boolean,
  val depth: Int,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "id" to id,
    "nodeId" to id,
    "className" to className,
    "text" to text,
    "contentDescription" to contentDescription,
    "resourceId" to resourceId,
    "packageName" to packageName,
    "bounds" to mapOf(
      "left" to bounds.left,
      "top" to bounds.top,
      "right" to bounds.right,
      "bottom" to bounds.bottom,
    ),
    "centerX" to centerX,
    "centerY" to centerY,
    "clickable" to clickable,
    "editable" to editable,
    "scrollable" to scrollable,
    "checkable" to checkable,
    "checked" to checked,
    "enabled" to enabled,
    "focused" to focused,
    "selected" to selected,
    "password" to password,
    "depth" to depth,
  )
}

data class FormattedScreenTree(
  val nodes: List<FormattedUiNode>,
  val truncated: Boolean,
  val nativeKeys: Map<String, Any> = emptyMap(),
)

object AccessibilityTreeFormatter {
  const val DEFAULT_MAX_NODES = 180
  const val DEFAULT_MAX_DEPTH = 24
  const val MAX_TEXT_LENGTH = 240
  const val PASSWORD_REDACTION = "[password]"

  fun formatScreenTree(
    roots: List<RawUiNode>,
    maxNodes: Int = DEFAULT_MAX_NODES,
    maxDepth: Int = DEFAULT_MAX_DEPTH,
  ): FormattedScreenTree {
    val effectiveMaxNodes = maxNodes.coerceIn(1, 1000)
    val effectiveMaxDepth = maxDepth.coerceIn(1, 64)

    val formattedNodes = ArrayList<FormattedUiNode>(minOf(effectiveMaxNodes, 64))
    val nativeKeys = LinkedHashMap<String, Any>()
    var truncated = false

    fun traverse(node: RawUiNode, depth: Int) {
      if (truncated) return
      if (!node.visibleToUser) return
      if (depth > effectiveMaxDepth) {
        truncated = true
        return
      }

      val isEmptyNonInteractive =
        !node.clickable &&
          !node.editable &&
          !node.scrollable &&
          !node.password &&
          node.text.isNullOrBlank() &&
          node.contentDescription.isNullOrBlank() &&
          node.resourceId.isNullOrBlank()

      if (!isEmptyNonInteractive) {
        if (formattedNodes.size >= effectiveMaxNodes) {
          truncated = true
          return
        }

        val id = "n${formattedNodes.size + 1}"
        val safeText = if (node.password) {
          PASSWORD_REDACTION
        } else {
          clampText(node.text)
        }
        val safeDescription = if (node.password) {
          if (!node.contentDescription.isNullOrBlank()) PASSWORD_REDACTION else null
        } else {
          clampText(node.contentDescription)
        }
        val safeResourceId = node.resourceId?.trim()?.takeIf { it.isNotEmpty() }
        val safePackage = node.packageName?.trim()?.takeIf { it.isNotEmpty() }

        formattedNodes.add(
          FormattedUiNode(
            id = id,
            className = node.className,
            text = safeText,
            contentDescription = safeDescription,
            resourceId = safeResourceId,
            packageName = safePackage,
            bounds = node.bounds,
            centerX = (node.bounds.left + node.bounds.right) / 2,
            centerY = (node.bounds.top + node.bounds.bottom) / 2,
            clickable = node.clickable,
            editable = node.editable,
            scrollable = node.scrollable,
            checkable = node.checkable,
            checked = node.checked,
            enabled = node.enabled,
            focused = node.focused,
            selected = node.selected,
            password = node.password,
            depth = depth,
          ),
        )
        if (node.nativeKey != null) {
          nativeKeys[id] = node.nativeKey
        }
      }

      for (child in node.children) {
        if (truncated) return
        traverse(child, depth + 1)
      }
    }

    for (root in roots) {
      if (truncated) break
      traverse(root, 0)
    }

    return FormattedScreenTree(
      nodes = formattedNodes,
      truncated = truncated,
      nativeKeys = nativeKeys,
    )
  }

  private fun clampText(value: String?): String? {
    if (value.isNullOrBlank()) return null
    return if (value.length > MAX_TEXT_LENGTH) {
      value.substring(0, MAX_TEXT_LENGTH)
    } else {
      value
    }
  }
}
