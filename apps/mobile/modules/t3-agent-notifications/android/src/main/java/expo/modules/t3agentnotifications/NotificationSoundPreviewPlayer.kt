package expo.modules.t3agentnotifications

import android.content.Context
import android.media.MediaPlayer
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings

internal object NotificationSoundPreviewPlayer {
  private const val DEFAULT_PREVIEW_TIMEOUT_MS = 2_200L

  private val lock = Any()
  private val mainHandler = Handler(Looper.getMainLooper())
  private var mediaPlayer: MediaPlayer? = null
  private var ringtone: Ringtone? = null

  private val stopDefaultRunnable = Runnable {
    synchronized(lock) {
      stopRingtoneLocked()
    }
  }

  fun play(context: Context, soundId: String?): Boolean {
    val normalized = NotificationSoundCatalog.normalizeId(soundId)
    val appContext = context.applicationContext ?: context
    return synchronized(lock) {
      stopLocked()
      if (normalized == NotificationSoundCatalog.DEFAULT_ID) {
        playDefaultLocked(appContext)
      } else {
        playCustomLocked(appContext, normalized)
      }
    }
  }

  fun stop() {
    synchronized(lock) {
      stopLocked()
    }
  }

  private fun playDefaultLocked(context: Context): Boolean {
    return runCatching {
      val next = RingtoneManager.getRingtone(context, Settings.System.DEFAULT_NOTIFICATION_URI)
        ?: return false
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        next.isLooping = false
      }
      next.audioAttributes = NotificationSoundCatalog.notificationAudioAttributes()
      ringtone = next
      next.play()
      mainHandler.postDelayed(stopDefaultRunnable, DEFAULT_PREVIEW_TIMEOUT_MS)
      true
    }.getOrDefault(false)
  }

  private fun playCustomLocked(context: Context, soundId: String): Boolean {
    val resId = NotificationSoundCatalog.rawResourceId(context, soundId)
    if (resId == 0) return false
    var player: MediaPlayer? = null
    return runCatching {
      val next = MediaPlayer()
      player = next
      next.setAudioAttributes(NotificationSoundCatalog.notificationAudioAttributes())
      val afd = context.resources.openRawResourceFd(resId) ?: run {
        next.release()
        return false
      }
      afd.use {
        next.setDataSource(it.fileDescriptor, it.startOffset, it.length)
      }
      next.setOnCompletionListener { completed ->
        synchronized(lock) {
          releaseMediaPlayerLocked(completed)
        }
      }
      next.setOnErrorListener { errored, _, _ ->
        synchronized(lock) {
          releaseMediaPlayerLocked(errored)
        }
        true
      }
      next.prepare()
      mediaPlayer = next
      next.start()
      true
    }.getOrElse {
      runCatching { player?.release() }
      mediaPlayer = null
      false
    }
  }

  private fun stopLocked() {
    mainHandler.removeCallbacks(stopDefaultRunnable)
    stopRingtoneLocked()
    releaseMediaPlayerLocked(mediaPlayer)
  }

  private fun stopRingtoneLocked() {
    runCatching { ringtone?.stop() }
    ringtone = null
  }

  private fun releaseMediaPlayerLocked(target: MediaPlayer?) {
    if (target == null) return
    runCatching {
      if (target.isPlaying) {
        target.stop()
      }
    }
    runCatching { target.release() }
    if (mediaPlayer === target) {
      mediaPlayer = null
    }
  }
}
