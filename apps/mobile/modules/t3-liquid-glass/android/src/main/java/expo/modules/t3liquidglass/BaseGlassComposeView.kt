package expo.modules.t3liquidglass

import android.animation.ValueAnimator
import android.content.Context
import android.content.ContextWrapper
import android.database.ContentObserver
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

internal val LocalGlassHostVisible = compositionLocalOf { true }
internal val LocalGlassReduceMotion = compositionLocalOf { false }
internal val LocalGlassSystemDurationScale = compositionLocalOf { 1f }

internal fun readSystemAnimatorDurationScale(context: Context): Float {
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ValueAnimator.areAnimatorsEnabled()) {
    return 0f
  }
  val raw = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
    runCatching { ValueAnimator.getDurationScale() }.getOrElse {
      runCatching {
        Settings.Global.getFloat(
          context.contentResolver,
          Settings.Global.ANIMATOR_DURATION_SCALE,
          1f,
        )
      }.getOrDefault(1f)
    }
  } else {
    runCatching {
      Settings.Global.getFloat(
        context.contentResolver,
        Settings.Global.ANIMATOR_DURATION_SCALE,
        1f,
      )
    }.getOrDefault(1f)
  }
  return if (raw.isFinite() && raw > 0f) raw else 0f
}

internal fun isSystemReduceMotionEnabled(context: Context): Boolean =
  readSystemAnimatorDurationScale(context) <= 0f

/**
 * Fabric-safe ExpoView host for Jetpack Compose Liquid Glass views.
 * Aligns with ExpoComposeView's Activity lifecycle pinning, non-poisoned detached measurement,
 * and post-attach layout sync so Compose children always appear on cold start.
 */
abstract class BaseGlassComposeView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout: Boolean = true

  init {
    // Lifted thumbs and lenses grow past the control bounds, as in CodexBar-android.
    clipChildren = false
    clipToPadding = false
    // Gesture Handler lets touches through groups without a background, so content below would steal taps.
    background = ColorDrawable(Color.TRANSPARENT)
  }
  private var composeHostView: ComposeView? = null
  private var boundLifecycleOwner: LifecycleOwner? = null
  private var hostBackdropVisible by mutableStateOf(false)
  private var hostSystemDurationScale by mutableStateOf(readSystemAnimatorDurationScale(context))
  private var hostReduceMotion by mutableStateOf(hostSystemDurationScale <= 0f)
  private var reduceMotionObserverRegistered = false
  private var needsLayoutOnAttach = false
  private var postSyncScheduled = false
  private var pendingForceSync = false
  private var frameSyncScheduled = false
  private var preDrawRegistered = false

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    updateHostBackdropVisibility()
    true
  }

  private val reduceMotionObserver =
    object : ContentObserver(Handler(Looper.getMainLooper())) {
      override fun onChange(selfChange: Boolean) {
        updateHostReduceMotion()
      }
    }

  private fun updateHostReduceMotion() {
    val nextScale = readSystemAnimatorDurationScale(context)
    if (hostSystemDurationScale != nextScale) {
      hostSystemDurationScale = nextScale
    }
    val nextReduce = nextScale <= 0f
    if (hostReduceMotion != nextReduce) {
      hostReduceMotion = nextReduce
    }
  }

  private fun registerReduceMotionObserver() {
    if (reduceMotionObserverRegistered) return
    val uri = Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE) ?: return
    val registered = runCatching {
      context.contentResolver.registerContentObserver(uri, false, reduceMotionObserver)
      true
    }.getOrDefault(false)
    reduceMotionObserverRegistered = registered
  }

  private fun unregisterReduceMotionObserver() {
    if (!reduceMotionObserverRegistered) return
    runCatching {
      context.contentResolver.unregisterContentObserver(reduceMotionObserver)
    }
    reduceMotionObserverRegistered = false
  }

  private val frameSyncCallback = Choreographer.FrameCallback {
    frameSyncScheduled = false
    syncComposeChildLayout(force = false)
  }

  private val postSyncRunnable = Runnable {
    postSyncScheduled = false
    if (!isAttachedToWindow) return@Runnable
    val force = pendingForceSync
    pendingForceSync = false
    if (force) {
      forceLayout()
    }
    requestLayout()
    syncComposeChildLayout(force = force)
    scheduleFrameSync()
  }

  private fun findActivityOwners(): LifecycleOwner? {
    val current = appContext.currentActivity
    if (current is LifecycleOwner && current is SavedStateRegistryOwner) {
      return current
    }
    var ctx: Context? = context
    while (ctx is ContextWrapper) {
      if (ctx is LifecycleOwner && ctx is SavedStateRegistryOwner) {
        return ctx
      }
      ctx = ctx.baseContext
    }
    return null
  }

  private fun bindCompositionLifecycle(hostView: ComposeView) {
    val owner = findActivityOwners()
    if (owner != null) {
      if (boundLifecycleOwner !== owner) {
        boundLifecycleOwner = owner
        hostView.setViewTreeLifecycleOwner(owner)
        hostView.setViewTreeSavedStateRegistryOwner(owner as SavedStateRegistryOwner)
        hostView.setViewCompositionStrategy(
          ViewCompositionStrategy.DisposeOnLifecycleDestroyed(owner.lifecycle),
        )
      }
    } else if (boundLifecycleOwner == null) {
      hostView.setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
    }
  }

  fun disposeHostedComposition() {
    boundLifecycleOwner = null
    hostBackdropVisible = false
    unregisterPreDrawListener()
    unregisterReduceMotionObserver()
    removeCallbacks(postSyncRunnable)
    postSyncScheduled = false
    pendingForceSync = false
    if (frameSyncScheduled) {
      Choreographer.getInstance().removeFrameCallback(frameSyncCallback)
      frameSyncScheduled = false
    }
    composeHostView?.let { host ->
      host.setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnDetachedFromWindow)
      host.disposeComposition()
    }
  }

  private fun scheduleFrameSync() {
    if (!isAttachedToWindow || frameSyncScheduled) return
    frameSyncScheduled = true
    Choreographer.getInstance().postFrameCallback(frameSyncCallback)
  }

  private fun scheduleComposeLayoutSync(force: Boolean = false) {
    if (!isAttachedToWindow) {
      needsLayoutOnAttach = true
      return
    }
    if (force) {
      pendingForceSync = true
    }
    if (!postSyncScheduled) {
      postSyncScheduled = true
      post(postSyncRunnable)
    }
    scheduleFrameSync()
  }

  private fun syncComposeChildLayout(
    w: Int = width,
    h: Int = height,
    force: Boolean = false,
  ) {
    val host = composeHostView ?: return
    if (!isAttachedToWindow || !host.isAttachedToWindow || w <= 0 || h <= 0) {
      return
    }
    val inner = host.getChildAt(0)
    val innerNeedsSync =
      inner != null && (inner.width != w || inner.height != h || inner.isLayoutRequested)
    val needsSync =
      force || host.width != w || host.height != h || host.isLayoutRequested || innerNeedsSync
    if (!needsSync) {
      return
    }
    if (force || innerNeedsSync) {
      host.forceLayout()
      inner?.forceLayout()
    }
    host.measure(
      MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
    )
    host.layout(0, 0, w, h)
    host.invalidate()
    inner?.invalidate()
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    if (!isAttachedToWindow) {
      needsLayoutOnAttach = true
      setMeasuredDimension(
        MeasureSpec.getSize(widthMeasureSpec),
        MeasureSpec.getSize(heightMeasureSpec),
      )
      return
    }
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    if (!isAttachedToWindow) {
      needsLayoutOnAttach = true
      return
    }
    super.onLayout(changed, left, top, right, bottom)
    syncComposeChildLayout(right - left, bottom - top, force = changed)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (isAttachedToWindow && w > 0 && h > 0) {
      syncComposeChildLayout(w, h, force = true)
      scheduleComposeLayoutSync(force = false)
    }
  }

  private fun registerPreDrawListener() {
    if (preDrawRegistered) return
    val observer = viewTreeObserver
    if (observer.isAlive) {
      observer.addOnPreDrawListener(preDrawListener)
      preDrawRegistered = true
    }
  }

  private fun unregisterPreDrawListener() {
    if (!preDrawRegistered) return
    val observer = viewTreeObserver
    if (observer.isAlive) {
      observer.removeOnPreDrawListener(preDrawListener)
    }
    preDrawRegistered = false
  }

  private fun updateHostBackdropVisibility(winVisibility: Int = windowVisibility) {
    val visible = isViewEffectivelyVisible(this, winVisibility)
    if (hostBackdropVisible != visible) {
      hostBackdropVisible = visible
    }
  }

  override fun setAlpha(alpha: Float) {
    super.setAlpha(alpha)
    if (isAttachedToWindow) {
      updateHostBackdropVisibility()
    }
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    updateHostBackdropVisibility(visibility)
    if (visibility == View.VISIBLE) {
      updateHostReduceMotion()
    }
  }

  override fun onVisibilityChanged(changedView: View, visibility: Int) {
    super.onVisibilityChanged(changedView, visibility)
    updateHostBackdropVisibility()
    if (visibility == View.VISIBLE) {
      updateHostReduceMotion()
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    registerPreDrawListener()
    updateHostBackdropVisibility()
    updateHostReduceMotion()
    registerReduceMotionObserver()
    composeHostView?.let(::bindCompositionLifecycle)
    needsLayoutOnAttach = false
    scheduleComposeLayoutSync(force = true)
  }

  override fun onDetachedFromWindow() {
    hostBackdropVisible = false
    unregisterPreDrawListener()
    unregisterReduceMotionObserver()
    removeCallbacks(postSyncRunnable)
    postSyncScheduled = false
    pendingForceSync = false
    if (frameSyncScheduled) {
      Choreographer.getInstance().removeFrameCallback(frameSyncCallback)
      frameSyncScheduled = false
    }
    super.onDetachedFromWindow()
  }

  protected fun addGlassComposeContent(
    isDarkProvider: () -> Boolean,
    content: @Composable () -> Unit,
  ) {
    val hostView =
      ComposeView(context).apply {
        clipChildren = false
        clipToPadding = false
        bindCompositionLifecycle(this)
        setOnHierarchyChangeListener(
          object : OnHierarchyChangeListener {
            override fun onChildViewAdded(parent: View?, child: View?) {
              scheduleComposeLayoutSync(force = true)
            }

            override fun onChildViewRemoved(parent: View?, child: View?) = Unit
          },
        )
        setContent {
          CompositionLocalProvider(
            LocalGlassHostVisible provides hostBackdropVisible,
            LocalGlassReduceMotion provides hostReduceMotion,
            LocalGlassSystemDurationScale provides hostSystemDurationScale,
          ) {
            MaterialTheme(colorScheme = if (isDarkProvider()) darkColorScheme() else lightColorScheme()) {
              content()
            }
          }
        }
      }
    composeHostView = hostView
    addView(
      hostView,
      LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
    )
  }
}
