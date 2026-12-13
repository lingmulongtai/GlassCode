package expo.modules.t3nativecontrols

import android.content.Context
import android.view.KeyEvent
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

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val command = commandFor(event)?.takeIf { enabledCommands.contains(it) }
    if (command != null) onCommand(mapOf("command" to command))
    return command != null || super.dispatchKeyEvent(event)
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
    return when (event.keyCode) {
      KeyEvent.KEYCODE_K -> "commandPalette"
      KeyEvent.KEYCODE_N -> "newTask"
      KeyEvent.KEYCODE_F -> "focusSearch"
      KeyEvent.KEYCODE_B, KeyEvent.KEYCODE_BACKSLASH -> "toggleSidebar"
      KeyEvent.KEYCODE_LEFT_BRACKET -> "back"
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
