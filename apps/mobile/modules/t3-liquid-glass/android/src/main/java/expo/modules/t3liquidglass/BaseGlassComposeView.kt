package expo.modules.t3liquidglass

import android.content.Context
import android.view.ViewGroup
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * Fabric-safe ExpoView host for Jetpack Compose Liquid Glass views.
 * Mirrors T3WorkspaceNavigationView's unattached-measure guard so RN 0.88 Fabric
 * never crashes ComposeView when measuring before attaching to the Window.
 */
abstract class BaseGlassComposeView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout: Boolean = true

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    if (!isAttachedToWindow) {
      setMeasuredDimension(
        MeasureSpec.getSize(widthMeasureSpec),
        MeasureSpec.getSize(heightMeasureSpec),
      )
      return
    }
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    if (isAttachedToWindow) {
      super.onLayout(changed, left, top, right, bottom)
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    requestLayout()
  }

  protected fun addGlassComposeContent(
    isDarkProvider: () -> Boolean,
    content: @Composable () -> Unit,
  ) {
    addView(
      ComposeView(context).apply {
        clipChildren = false
        clipToPadding = false
        setViewCompositionStrategy(
          ViewCompositionStrategy.DisposeOnDetachedFromWindowOrReleasedFromPool,
        )
        setContent {
          MaterialTheme(colorScheme = if (isDarkProvider()) darkColorScheme() else lightColorScheme()) {
            content()
          }
        }
      },
      LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
    )
  }
}
