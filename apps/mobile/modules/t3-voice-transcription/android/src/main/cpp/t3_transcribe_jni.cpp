#include <jni.h>
#include <android/log.h>

#include <atomic>
#include <cstdint>
#include <exception>
#include <fstream>
#include <mutex>
#include <new>
#include <string>
#include <vector>

#if T3_TRANSCRIBE_ENABLED
#include "transcribe.h"
#endif

namespace {

constexpr const char* kLogTag = "T3TranscribeJni";
constexpr int64_t kMaxPcm16Bytes = 16000LL * 2LL * 3601LL;

void throwJavaException(JNIEnv* env, const char* className, const char* message) {
  if (env->ExceptionCheck()) return;
  jclass cls = env->FindClass(className);
  if (cls != nullptr) {
    env->ThrowNew(cls, message != nullptr ? message : "Native speech error");
    env->DeleteLocalRef(cls);
  }
}

struct JniUtf8String {
  JNIEnv* env;
  jstring jstr;
  const char* chars;

  JniUtf8String(JNIEnv* e, jstring s) : env(e), jstr(s), chars(nullptr) {
    if (s != nullptr) {
      chars = e->GetStringUTFChars(s, nullptr);
    }
  }
  ~JniUtf8String() {
    if (jstr != nullptr && chars != nullptr) {
      env->ReleaseStringUTFChars(jstr, chars);
    }
  }
  JniUtf8String(const JniUtf8String&) = delete;
  JniUtf8String& operator=(const JniUtf8String&) = delete;
};

// Decode standard UTF-8 into UTF-16 so ART CheckJNI never rejects non-BMP codepoints.
jstring newJavaStringFromUtf8(JNIEnv* env, const char* text) {
  if (text == nullptr || text[0] == '\0') {
    return env->NewStringUTF("");
  }
  std::vector<jchar> utf16;
  const auto* bytes = reinterpret_cast<const uint8_t*>(text);
  size_t i = 0;
  while (bytes[i] != 0) {
    uint32_t cp = 0xFFFD;
    const uint8_t b0 = bytes[i];
    if (b0 < 0x80) {
      cp = b0;
      i += 1;
    } else if ((b0 & 0xE0) == 0xC0 && bytes[i + 1] != 0) {
      const uint8_t b1 = bytes[i + 1];
      if ((b1 & 0xC0) == 0x80) {
        cp = ((b0 & 0x1F) << 6) | (b1 & 0x3F);
        i += 2;
      } else {
        i += 1;
      }
    } else if ((b0 & 0xF0) == 0xE0 && bytes[i + 1] != 0 && bytes[i + 2] != 0) {
      const uint8_t b1 = bytes[i + 1];
      const uint8_t b2 = bytes[i + 2];
      if ((b1 & 0xC0) == 0x80 && (b2 & 0xC0) == 0x80) {
        cp = ((b0 & 0x0F) << 12) | ((b1 & 0x3F) << 6) | (b2 & 0x3F);
        i += 3;
      } else {
        i += 1;
      }
    } else if ((b0 & 0xF8) == 0xF0 && bytes[i + 1] != 0 && bytes[i + 2] != 0 && bytes[i + 3] != 0) {
      const uint8_t b1 = bytes[i + 1];
      const uint8_t b2 = bytes[i + 2];
      const uint8_t b3 = bytes[i + 3];
      if ((b1 & 0xC0) == 0x80 && (b2 & 0xC0) == 0x80 && (b3 & 0xC0) == 0x80) {
        cp = ((b0 & 0x07) << 18) | ((b1 & 0x3F) << 12) | ((b2 & 0x3F) << 6) | (b3 & 0x3F);
        i += 4;
      } else {
        i += 1;
      }
    } else {
      i += 1;
    }

    if (cp <= 0xFFFF) {
      if (cp >= 0xD800 && cp <= 0xDFFF) cp = 0xFFFD;
      utf16.push_back(static_cast<jchar>(cp));
    } else if (cp <= 0x10FFFF) {
      cp -= 0x10000;
      utf16.push_back(static_cast<jchar>(0xD800 + (cp >> 10)));
      utf16.push_back(static_cast<jchar>(0xDC00 + (cp & 0x3FF)));
    } else {
      utf16.push_back(0xFFFD);
    }
  }
  return env->NewString(utf16.data(), static_cast<jsize>(utf16.size()));
}

#if T3_TRANSCRIBE_ENABLED

struct TranscribeHolder {
  transcribe_model* model = nullptr;
  transcribe_session* session = nullptr;
  std::mutex mu;
  std::atomic<bool> aborted{false};
};

std::once_flag g_log_once;

void androidLogCallback(transcribe_log_level level, const char* msg, void* /*userdata*/) {
  if (msg == nullptr) return;
  if (level == TRANSCRIBE_LOG_LEVEL_ERROR) {
    __android_log_print(ANDROID_LOG_ERROR, kLogTag, "%s", msg);
  } else if (level == TRANSCRIBE_LOG_LEVEL_WARN) {
    __android_log_print(ANDROID_LOG_WARN, kLogTag, "%s", msg);
  }
}

bool abortCallback(void* userData) {
  auto* flag = static_cast<std::atomic<bool>*>(userData);
  return flag != nullptr && flag->load(std::memory_order_acquire);
}

bool readPcm16FileAsFloat(const char* path, std::vector<float>& out, std::string& errorMessage) {
  std::ifstream file(path, std::ios::binary | std::ios::ate);
  if (!file.is_open()) {
    errorMessage = "Could not open decoded PCM audio file.";
    return false;
  }
  const std::streamoff size = file.tellg();
  if (size <= 0 || (size % 2) != 0) {
    errorMessage = "The recording did not contain complete audio samples.";
    return false;
  }
  if (size > kMaxPcm16Bytes) {
    errorMessage = "Recording exceeds sixty minutes.";
    return false;
  }
  file.seekg(0, std::ios::beg);
  const size_t sampleCount = static_cast<size_t>(size / 2);
  std::vector<int16_t> pcm16(sampleCount);
  if (!file.read(reinterpret_cast<char*>(pcm16.data()), size)) {
    errorMessage = "Could not read decoded PCM audio samples.";
    return false;
  }
  out.resize(sampleCount);
  constexpr float kScale = 1.0f / 32768.0f;
  for (size_t i = 0; i < sampleCount; ++i) {
    out[i] = static_cast<float>(pcm16[i]) * kScale;
  }
  return true;
}

#endif  // T3_TRANSCRIBE_ENABLED

}  // namespace

extern "C" {

JNIEXPORT jboolean JNICALL
Java_expo_modules_t3voicetranscription_NativeTranscribeBridge_nativeIsSupported(
    JNIEnv* /*env*/,
    jobject /*thiz*/) {
#if T3_TRANSCRIBE_ENABLED
  return JNI_TRUE;
#else
  return JNI_FALSE;
#endif
}

JNIEXPORT jstring JNICALL
Java_expo_modules_t3voicetranscription_NativeTranscribeBridge_nativeVersion(
    JNIEnv* env,
    jobject /*thiz*/) {
#if T3_TRANSCRIBE_ENABLED
  const char* ver = transcribe_version();
  return env->NewStringUTF(ver != nullptr ? ver : "unknown");
#else
  return env->NewStringUTF("unsupported");
#endif
}

JNIEXPORT jlong JNICALL
Java_expo_modules_t3voicetranscription_NativeTranscribeBridge_nativeLoadModel(
    JNIEnv* env,
    jobject /*thiz*/,
    jstring modelPath,
    jint nThreads) {
#if !T3_TRANSCRIBE_ENABLED
  throwJavaException(
      env,
      "java/lang/UnsupportedOperationException",
      "On-device GGUF speech models require a 64-bit Android device.");
  return 0;
#else
  try {
    std::call_once(g_log_once, []() { transcribe_log_set(androidLogCallback, nullptr); });

    JniUtf8String pathUtf8(env, modelPath);
    if (pathUtf8.chars == nullptr || pathUtf8.chars[0] == '\0') {
      throwJavaException(env, "java/lang/IllegalArgumentException", "Model path must not be empty.");
      return 0;
    }

    transcribe_model_load_params lp;
    transcribe_model_load_params_init(&lp);
    lp.backend = TRANSCRIBE_BACKEND_CPU;
    lp.no_mmap = false;

    transcribe_model* model = nullptr;
    const transcribe_status loadStatus = transcribe_model_load_file(pathUtf8.chars, &lp, &model);
    if (loadStatus != TRANSCRIBE_OK || model == nullptr) {
      if (model != nullptr) transcribe_model_free(model);
      const char* statusMsg = transcribe_status_string(loadStatus);
      throwJavaException(
          env,
          "java/lang/RuntimeException",
          statusMsg != nullptr ? statusMsg : "Failed to load speech model.");
      return 0;
    }

    transcribe_session_params sp;
    transcribe_session_params_init(&sp);
    sp.n_threads = static_cast<int>(nThreads > 0 ? nThreads : 0);

    transcribe_session* session = nullptr;
    const transcribe_status sessionStatus = transcribe_session_init(model, &sp, &session);
    if (sessionStatus != TRANSCRIBE_OK || session == nullptr) {
      if (session != nullptr) transcribe_session_free(session);
      transcribe_model_free(model);
      const char* statusMsg = transcribe_status_string(sessionStatus);
      throwJavaException(
          env,
          "java/lang/RuntimeException",
          statusMsg != nullptr ? statusMsg : "Failed to initialize speech session.");
      return 0;
    }

    auto* holder = new (std::nothrow) TranscribeHolder();
    if (holder == nullptr) {
      transcribe_session_free(session);
      transcribe_model_free(model);
      throwJavaException(env, "java/lang/OutOfMemoryError", "Could not allocate native speech handle.");
      return 0;
    }
    holder->model = model;
    holder->session = session;
    return reinterpret_cast<jlong>(holder);
  } catch (const std::exception& e) {
    throwJavaException(env, "java/lang/RuntimeException", e.what());
    return 0;
  } catch (...) {
    throwJavaException(env, "java/lang/RuntimeException", "Unknown native failure loading model.");
    return 0;
  }
#endif
}

JNIEXPORT void JNICALL
Java_expo_modules_t3voicetranscription_NativeTranscribeBridge_nativeAbort(
    JNIEnv* /*env*/,
    jobject /*thiz*/,
    jlong handle) {
#if T3_TRANSCRIBE_ENABLED
  if (handle == 0) return;
  auto* holder = reinterpret_cast<TranscribeHolder*>(handle);
  holder->aborted.store(true, std::memory_order_release);
#else
  (void)handle;
#endif
}

JNIEXPORT jstring JNICALL
Java_expo_modules_t3voicetranscription_NativeTranscribeBridge_nativeTranscribePcm16(
    JNIEnv* env,
    jobject /*thiz*/,
    jlong handle,
    jstring pcm16Path,
    jstring language,
    jboolean cleanStyle) {
#if !T3_TRANSCRIBE_ENABLED
  (void)handle;
  (void)pcm16Path;
  (void)language;
  (void)cleanStyle;
  throwJavaException(
      env,
      "java/lang/UnsupportedOperationException",
      "On-device GGUF speech models require a 64-bit Android device.");
  return nullptr;
#else
  try {
    if (handle == 0) {
      throwJavaException(env, "java/lang/IllegalStateException", "Native speech model is not loaded.");
      return nullptr;
    }
    auto* holder = reinterpret_cast<TranscribeHolder*>(handle);
    std::lock_guard<std::mutex> guard(holder->mu);
    if (holder->model == nullptr || holder->session == nullptr) {
      throwJavaException(env, "java/lang/IllegalStateException", "Native speech session is closed.");
      return nullptr;
    }

    JniUtf8String pcmPathUtf8(env, pcm16Path);
    if (pcmPathUtf8.chars == nullptr || pcmPathUtf8.chars[0] == '\0') {
      throwJavaException(env, "java/lang/IllegalArgumentException", "PCM file path must not be empty.");
      return nullptr;
    }
    JniUtf8String langUtf8(env, language);

    std::vector<float> samples;
    std::string ioError;
    if (!readPcm16FileAsFloat(pcmPathUtf8.chars, samples, ioError)) {
      throwJavaException(env, "java/lang/IllegalArgumentException", ioError.c_str());
      return nullptr;
    }

    holder->aborted.store(false, std::memory_order_release);
    transcribe_set_abort_callback(holder->session, abortCallback, &holder->aborted);

    transcribe_run_params rp;
    transcribe_run_params_init(&rp);
    rp.task = TRANSCRIBE_TASK_TRANSCRIBE;
    rp.timestamps = TRANSCRIBE_TIMESTAMPS_NONE;
    rp.language = (langUtf8.chars != nullptr && langUtf8.chars[0] != '\0') ? langUtf8.chars : nullptr;
    if (cleanStyle == JNI_TRUE &&
        transcribe_model_supports(holder->model, TRANSCRIBE_FEATURE_TRANSCRIPT_STYLE)) {
      rp.transcript_style = TRANSCRIBE_TRANSCRIPT_STYLE_CLEAN;
    }

    const transcribe_status status = transcribe_run(
        holder->session, samples.data(), static_cast<int>(samples.size()), &rp);
    transcribe_set_abort_callback(holder->session, nullptr, nullptr);

    if (status == TRANSCRIBE_ERR_ABORTED || transcribe_was_aborted(holder->session)) {
      throwJavaException(
          env,
          "java/util/concurrent/CancellationException",
          "Voice transcription was cancelled.");
      return nullptr;
    }

    if (status != TRANSCRIBE_OK) {
      const char* statusMsg = transcribe_status_string(status);
      throwJavaException(
          env,
          "java/lang/RuntimeException",
          statusMsg != nullptr ? statusMsg : "On-device transcription failed.");
      return nullptr;
    }

    const char* text = transcribe_full_text(holder->session);
    return newJavaStringFromUtf8(env, text);
  } catch (const std::exception& e) {
    throwJavaException(env, "java/lang/RuntimeException", e.what());
    return nullptr;
  } catch (...) {
    throwJavaException(env, "java/lang/RuntimeException", "Unknown native failure transcribing audio.");
    return nullptr;
  }
#endif
}

JNIEXPORT void JNICALL
Java_expo_modules_t3voicetranscription_NativeTranscribeBridge_nativeFreeModel(
    JNIEnv* /*env*/,
    jobject /*thiz*/,
    jlong handle) {
#if T3_TRANSCRIBE_ENABLED
  if (handle == 0) return;
  auto* holder = reinterpret_cast<TranscribeHolder*>(handle);
  holder->aborted.store(true, std::memory_order_release);
  {
    std::lock_guard<std::mutex> guard(holder->mu);
    if (holder->session != nullptr) {
      transcribe_session_free(holder->session);
      holder->session = nullptr;
    }
    if (holder->model != nullptr) {
      transcribe_model_free(holder->model);
      holder->model = nullptr;
    }
  }
  delete holder;
#else
  (void)handle;
#endif
}

}  // extern "C"
