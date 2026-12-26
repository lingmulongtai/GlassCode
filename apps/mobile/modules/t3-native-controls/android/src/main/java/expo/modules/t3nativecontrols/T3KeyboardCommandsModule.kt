package expo.modules.t3nativecontrols

import android.content.Context
import android.view.KeyEvent
import android.view.View
import android.view.Window
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class T3KeyboardCommandsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3KeyboardCommands")

    View(T3KeyboardCommandsView::class) {
      Prop("enabledCommands") { view: T3KeyboardCommandsView, commands: List<String> ->
        view.enabledCommands = commands.toSet()
      }
      Events("onCommand")
    }
  }
}

class T3KeyboardCommandsView(
  context: Context,
  appContext: AppContext
) : ExpoView(context, appContext) {
  private val onCommand by EventDispatcher()
  var enabledCommands = emptySet<String>()
  private val jumpModifier = JumpModifierTracker { held ->
    if (held && !enabledCommands.contains("thread.jump.1")) return@JumpModifierTracker false
    onCommand(mapOf("command" to if (held) "threadJumpHold" else "threadJumpRelease"))
    true
  }

  private var keyCapture: KeyCaptureCallback? = null

  // Keys reach views only along the focus path, and often nothing is focused, so capture them
  // where the activity's window receives them.
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    installKeyCapture()
  }

  override fun onDetachedFromWindow() {
    keyCapture?.let { capture ->
      capture.detach()
      val window = appContext.currentActivity?.window
      if (window?.callback === capture) window.callback = capture.base
    }
    keyCapture = null
    super.onDetachedFromWindow()
  }

  // The activity can still be unknown at attach, and other code may swap the window callback, so
  // this runs again whenever the window gains focus. Modal Dialog windows (such as CommandPalette)
  // stay on View.dispatchKeyEvent so they receive Dialog keys without replacing the activity callback.
  private fun installKeyCapture() {
    val window = appContext.currentActivity?.window
    val activityToken = window?.decorView?.windowToken
    if (window == null || activityToken == null || windowToken !== activityToken) return
    val current = window.callback
    if (current == null || current === keyCapture) return
    keyCapture?.detach()
    keyCapture = KeyCaptureCallback(current, ::handleKeyEvent).also { window.callback = it }
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean =
    if (keyCapture == null && handleKeyEvent(event)) true else super.dispatchKeyEvent(event)

  private fun isTerminalFocused(): Boolean {
    var view: View? = appContext.currentActivity?.currentFocus
    while (view != null) {
      if (view.javaClass.name.endsWith(".T3TerminalView")) return true
      view = view.parent as? View
    }
    return false
  }

  private fun handleKeyEvent(event: KeyEvent): Boolean {
    jumpModifier.onKeyEvent(event)
    val command = commandFor(event)?.takeIf { enabledCommands.contains(it) } ?: return false
    onCommand(mapOf("command" to command))
    return true
  }

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    if (hasWindowFocus) installKeyCapture()
    // A release while another window has focus never arrives.
    if (!hasWindowFocus) jumpModifier.release()
  }

  private fun commandFor(event: KeyEvent): String? {
    if (event.action != KeyEvent.ACTION_DOWN || event.repeatCount != 0) {
      return null
    }
    val hasPrimaryMod = event.isCtrlPressed || event.isMetaPressed
    if (!hasPrimaryMod && !event.isAltPressed && !event.isShiftPressed) {
      return when (event.keyCode) {
        KeyEvent.KEYCODE_ESCAPE -> "paletteDismiss"
        KeyEvent.KEYCODE_DPAD_DOWN -> "paletteNext"
        KeyEvent.KEYCODE_DPAD_UP -> "palettePrevious"
        else -> null
      }
    }
    if (!hasPrimaryMod || event.isAltPressed) {
      return null
    }
    if (event.isShiftPressed) {
      return when (event.keyCode) {
        KeyEvent.KEYCODE_C -> "copyThreadReference"
        KeyEvent.KEYCODE_H -> "cycleHost"
        KeyEvent.KEYCODE_F -> "files"
        KeyEvent.KEYCODE_T -> "terminal"
        KeyEvent.KEYCODE_R -> "review"
        else -> null
      }
    }
    // Let Ctrl+key PTY control sequences (Ctrl+K, Ctrl+N, Ctrl+F, Ctrl+B, Ctrl+\, Ctrl+[)
    // pass straight through to the focused terminal; Meta+key, Ctrl+Shift+*, and Ctrl+1..9 stay active.
    val ctrlOnlyInTerminal = event.isCtrlPressed && !event.isMetaPressed && isTerminalFocused()
    return when (event.keyCode) {
      KeyEvent.KEYCODE_K -> if (ctrlOnlyInTerminal) null else "commandPalette"
      KeyEvent.KEYCODE_N -> if (ctrlOnlyInTerminal) null else "newTask"
      KeyEvent.KEYCODE_F -> if (ctrlOnlyInTerminal) null else "focusSearch"
      KeyEvent.KEYCODE_B, KeyEvent.KEYCODE_BACKSLASH ->
        if (ctrlOnlyInTerminal) null else "toggleSidebar"
      KeyEvent.KEYCODE_LEFT_BRACKET -> if (ctrlOnlyInTerminal) null else "back"
      KeyEvent.KEYCODE_1 -> "thread.jump.1"
      KeyEvent.KEYCODE_2 -> "thread.jump.2"
      KeyEvent.KEYCODE_3 -> "thread.jump.3"
      KeyEvent.KEYCODE_4 -> "thread.jump.4"
      KeyEvent.KEYCODE_5 -> "thread.jump.5"
      KeyEvent.KEYCODE_6 -> "thread.jump.6"
      KeyEvent.KEYCODE_7 -> "thread.jump.7"
      KeyEvent.KEYCODE_8 -> "thread.jump.8"
      KeyEvent.KEYCODE_9 -> "thread.jump.9"
      else -> null
    }
  }
}

/**
 * Tracks Ctrl held on its own, for the thread jump hints. [report] returns whether it reported a
 * hold, so a release is only reported after one.
 */
class JumpModifierTracker(private val report: (held: Boolean) -> Boolean) {
  private var reported = false

  fun onKeyEvent(event: KeyEvent) {
    val down = event.action == KeyEvent.ACTION_DOWN
    val ctrlKey = isCtrlKey(event.keyCode)
    val ctrlAlone = isCtrlAlone(event, ctrlKey)
    when {
      down && ctrlKey && ctrlAlone -> {
        if (!reported) reported = report(true)
      }
      // A digit keeps the hints for the next jump; any other key makes this another shortcut.
      down && ctrlAlone && event.keyCode in KeyEvent.KEYCODE_1..KeyEvent.KEYCODE_9 -> {}
      down || ctrlKey -> release()
    }
  }

  private fun isCtrlKey(keyCode: Int) =
    keyCode == KeyEvent.KEYCODE_CTRL_LEFT || keyCode == KeyEvent.KEYCODE_CTRL_RIGHT

  // The Ctrl key's own press may not carry the Ctrl meta state yet.
  private fun isCtrlAlone(event: KeyEvent, ctrlKey: Boolean) =
    (event.isCtrlPressed || ctrlKey) &&
      !event.isShiftPressed &&
      !event.isAltPressed &&
      !event.isMetaPressed

  fun release() {
    if (!reported) return
    reported = false
    report(false)
  }
}

/** Hands each key to [onKey] first, then to the window callback it wraps. */
class KeyCaptureCallback(
  val base: Window.Callback,
  onKey: (KeyEvent) -> Boolean
) : Window.Callback by base {
  private var onKey: ((KeyEvent) -> Boolean)? = onKey

  // Another callback may have wrapped this one, so a detached view stops capturing in place.
  fun detach() {
    onKey = null
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean =
    onKey?.invoke(event) == true || base.dispatchKeyEvent(event)
}
