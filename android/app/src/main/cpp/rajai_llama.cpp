// RAJ AI — JNI bridge to llama.cpp (pinned v1.1.1).
//
// Threading model: a single global engine guarded by a mutex. Generation holds
// the mutex for its whole lifetime, so unload/load cannot race a running
// generation. Cancellation uses an atomic flag polled between tokens.
//
// Streaming: tokens are delivered to a Kotlin `TokenCallback` on the JNI
// thread that called nativeGenerate. The Kotlin plugin runs generation on a
// background executor and re-posts tokens to the WebView thread.
//
// Errors: native functions throw java.lang.IllegalStateException with a
// human-readable message; the Kotlin layer maps them to Capacitor rejections.
// No output is ever fabricated.

#include <jni.h>
#include <android/log.h>

#include "llama.h"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <vector>

#define LOG_TAG "RajAINative"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

struct EngineState {
  std::mutex mtx;
  llama_model *model = nullptr;
  llama_context *ctx = nullptr;
  const llama_vocab *vocab = nullptr;
  std::string modelPath;
  int nCtx = 0;
  int nThreads = 0;
  std::atomic<bool> cancel{false};
  std::atomic<bool> busy{false};
  std::atomic<int> state{0}; // 0 idle, 1 loading, 2 ready, 3 generating
};

EngineState g;

std::once_flag g_backend_once;

void ensureBackend() {
  std::call_once(g_backend_once, []() {
    llama_backend_init();
    LOGI("llama.cpp backend initialised");
  });
}

void throwJava(JNIEnv *env, const std::string &message) {
  jclass cls = env->FindClass("java/lang/IllegalStateException");
  if (cls) env->ThrowNew(cls, message.c_str());
}

std::string jstringToUtf8(JNIEnv *env, jstring value) {
  if (!value) return {};
  const char *chars = env->GetStringUTFChars(value, nullptr);
  if (!chars) return {};
  std::string out(chars);
  env->ReleaseStringUTFChars(value, chars);
  return out;
}

// Convert UTF-8 (may contain 4-byte code points) to UTF-16 for NewString.
std::u16string utf8ToUtf16(const std::string &utf8) {
  std::u16string out;
  out.reserve(utf8.size());
  size_t i = 0;
  while (i < utf8.size()) {
    unsigned char c = static_cast<unsigned char>(utf8[i]);
    uint32_t cp = 0;
    size_t extra = 0;
    if (c < 0x80) {
      cp = c;
    } else if ((c & 0xE0) == 0xC0) {
      cp = c & 0x1F;
      extra = 1;
    } else if ((c & 0xF0) == 0xE0) {
      cp = c & 0x0F;
      extra = 2;
    } else if ((c & 0xF8) == 0xF0) {
      cp = c & 0x07;
      extra = 3;
    } else {
      i++;
      continue; // invalid leading byte, skip
    }
    if (i + extra >= utf8.size() + (extra == 0 ? 1 : 0)) {
      // truncated sequence
      break;
    }
    bool ok = true;
    for (size_t k = 1; k <= extra; k++) {
      if (i + k >= utf8.size()) {
        ok = false;
        break;
      }
      unsigned char cc = static_cast<unsigned char>(utf8[i + k]);
      if ((cc & 0xC0) != 0x80) {
        ok = false;
        break;
      }
      cp = (cp << 6) | (cc & 0x3F);
    }
    if (!ok) {
      i++;
      continue;
    }
    i += extra + 1;
    if (cp <= 0xFFFF) {
      out.push_back(static_cast<char16_t>(cp));
    } else if (cp <= 0x10FFFF) {
      cp -= 0x10000;
      out.push_back(static_cast<char16_t>(0xD800 + (cp >> 10)));
      out.push_back(static_cast<char16_t>(0xDC00 + (cp & 0x3FF)));
    }
  }
  return out;
}

void emitToken(JNIEnv *env, jobject callback, const std::string &piece) {
  if (!callback || piece.empty()) return;
  jclass cls = env->GetObjectClass(callback);
  if (!cls) return;
  jmethodID mid = env->GetMethodID(cls, "onToken", "(Ljava/lang/String;)V");
  if (!mid) {
    env->DeleteLocalRef(cls);
    return;
  }
  std::u16string utf16 = utf8ToUtf16(piece);
  jstring token = env->NewString(reinterpret_cast<const jchar *>(utf16.data()),
                                 static_cast<jsize>(utf16.size()));
  if (token) {
    env->CallVoidMethod(callback, mid, token);
    env->DeleteLocalRef(token);
    if (env->ExceptionCheck()) {
      // A failing listener must not corrupt native state; stop generation.
      env->ExceptionClear();
      g.cancel.store(true);
    }
  }
  env->DeleteLocalRef(cls);
}

void freeModelLocked() {
  if (g.ctx) {
    llama_free(g.ctx);
    g.ctx = nullptr;
  }
  if (g.model) {
    llama_model_free(g.model);
    g.model = nullptr;
  }
  g.vocab = nullptr;
  g.modelPath.clear();
  g.nCtx = 0;
  g.nThreads = 0;
  g.state.store(0);
  g.busy.store(false);
}

std::string buildPrompt(const std::vector<std::string> &roles,
                        const std::vector<std::string> &contents) {
  std::vector<llama_chat_message> messages;
  messages.reserve(roles.size());
  for (size_t i = 0; i < roles.size() && i < contents.size(); i++) {
    messages.push_back({roles[i].c_str(), contents[i].c_str()});
  }

  const char *tmpl = g.model ? llama_model_chat_template(g.model, nullptr) : nullptr;
  if (tmpl && !messages.empty()) {
    int32_t needed = llama_chat_apply_template(
        tmpl, messages.data(), messages.size(), true, nullptr, 0);
    if (needed > 0) {
      std::vector<char> buf(static_cast<size_t>(needed) + 1);
      int32_t written = llama_chat_apply_template(
          tmpl, messages.data(), messages.size(), true, buf.data(),
          static_cast<int32_t>(buf.size()));
      if (written > 0) return std::string(buf.data(), static_cast<size_t>(written));
    }
  }

  // Fallback for models without a chat template.
  std::string prompt;
  for (size_t i = 0; i < messages.size(); i++) {
    prompt += messages[i].role;
    prompt += ": ";
    prompt += messages[i].content;
    prompt += "\n";
  }
  prompt += "assistant: ";
  return prompt;
}

std::vector<llama_token> tokenizePrompt(const std::string &prompt, int maxTokens) {
  int32_t n = -llama_tokenize(g.vocab, prompt.c_str(),
                              static_cast<int32_t>(prompt.size()), nullptr, 0, true, true);
  if (n < 0) return {};
  std::vector<llama_token> tokens(static_cast<size_t>(n));
  if (llama_tokenize(g.vocab, prompt.c_str(), static_cast<int32_t>(prompt.size()),
                     tokens.data(), n, true, true) < 0) {
    return {};
  }

  // Truncate the oldest tokens if the prompt cannot fit alongside the output.
  int limit = g.nCtx - maxTokens - 4;
  if (limit < 1) limit = g.nCtx / 2;
  if (static_cast<int>(tokens.size()) > limit) {
    tokens.erase(tokens.begin(), tokens.end() - limit);
  }
  return tokens;
}

void setBatchTokens(llama_batch_ext *batch, const llama_token *tokens, int32_t count,
                    llama_pos pos0) {
  llama_batch_ext_clear(batch);
  for (int32_t i = 0; i < count; i++) {
    int32_t idx = llama_batch_ext_add_token(batch, 0, tokens[i]);
    llama_pos pos = pos0 + i;
    llama_batch_ext_set_pos(batch, idx, &pos);
  }
  llama_batch_ext_set_output_logits(batch, count - 1, true);
}

std::string jsonEscape(const std::string &value) {
  std::string out;
  out.reserve(value.size() + 8);
  for (char ch : value) {
    switch (ch) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (static_cast<unsigned char>(ch) < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned char>(ch));
          out += buf;
        } else {
          out += ch;
        }
    }
  }
  return out;
}

} // namespace

extern "C" {

JNIEXPORT jboolean JNICALL
Java_com_amishraj_rajai_NativeInference_nativeInit(JNIEnv *, jobject) {
  ensureBackend();
  return JNI_TRUE;
}

JNIEXPORT jstring JNICALL
Java_com_amishraj_rajai_NativeInference_nativeVersion(JNIEnv *env, jobject) {
  // llama.cpp does not expose a version string in llama.h; report the pinned tag.
  return env->NewStringUTF("llama.cpp v1.1.1");
}

JNIEXPORT jboolean JNICALL
Java_com_amishraj_rajai_NativeInference_nativeLoadModel(JNIEnv *env, jobject,
                                                        jstring jpath, jint nCtx,
                                                        jint nThreads, jint nGpuLayers) {
  ensureBackend();
  std::string path = jstringToUtf8(env, jpath);
  if (path.empty()) {
    throwJava(env, "Model path is empty");
    return JNI_FALSE;
  }

  std::lock_guard<std::mutex> lock(g.mtx);
  g.state.store(1);
  freeModelLocked();
  g.state.store(1);

  llama_model_params mparams = llama_model_default_params();
  mparams.n_gpu_layers = nGpuLayers > 0 ? nGpuLayers : 0;
  mparams.load_mode = LLAMA_LOAD_MODE_MMAP;

  LOGI("Loading model %s (n_ctx=%d threads=%d)", path.c_str(), nCtx, nThreads);
  llama_model *model = llama_model_load_from_file(path.c_str(), mparams);
  if (!model) {
    g.state.store(0);
    throwJava(env, "Failed to load GGUF model (unsupported or corrupted file)");
    return JNI_FALSE;
  }

  llama_context_params cparams = llama_context_default_params();
  cparams.n_ctx = static_cast<uint32_t>(nCtx > 0 ? nCtx : 2048);
  cparams.n_batch = static_cast<uint32_t>(cparams.n_ctx < 512 ? cparams.n_ctx : 512);
  cparams.n_ubatch = cparams.n_batch;
  cparams.n_threads = nThreads > 0 ? nThreads : 2;
  cparams.n_threads_batch = cparams.n_threads;
  cparams.no_perf = false;

  llama_context *ctx = llama_init_from_model(model, cparams);
  if (!ctx) {
    llama_model_free(model);
    g.state.store(0);
    throwJava(env, "Failed to create llama context (out of memory?)");
    return JNI_FALSE;
  }

  g.model = model;
  g.ctx = ctx;
  g.vocab = llama_model_get_vocab(model);
  g.modelPath = path;
  g.nCtx = static_cast<int>(cparams.n_ctx);
  g.nThreads = cparams.n_threads;
  g.state.store(2);
  g.busy.store(false);
  LOGI("Model loaded successfully");
  return JNI_TRUE;
}

JNIEXPORT void JNICALL
Java_com_amishraj_rajai_NativeInference_nativeUnloadModel(JNIEnv *, jobject) {
  std::lock_guard<std::mutex> lock(g.mtx);
  freeModelLocked();
}

JNIEXPORT jboolean JNICALL
Java_com_amishraj_rajai_NativeInference_nativeIsLoaded(JNIEnv *, jobject) {
  return g.model && g.ctx ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jstring JNICALL
Java_com_amishraj_rajai_NativeInference_nativeModelInfo(JNIEnv *env, jobject) {
  std::lock_guard<std::mutex> lock(g.mtx);
  if (!g.model) return env->NewStringUTF("{}");
  char desc[256] = {0};
  llama_model_desc(g.model, desc, sizeof(desc));
  uint64_t size = llama_model_size(g.model);
  uint64_t params = llama_model_n_params(g.model);
  int32_t ctxTrain = llama_model_n_ctx_train(g.model);
  bool hasTemplate = llama_model_chat_template(g.model, nullptr) != nullptr;

  std::string json = "{";
  json += "\"desc\":\"" + jsonEscape(desc) + "\",";
  json += "\"sizeBytes\":" + std::to_string(size) + ",";
  json += "\"params\":" + std::to_string(params) + ",";
  json += "\"nCtxTrain\":" + std::to_string(ctxTrain) + ",";
  json += "\"nCtx\":" + std::to_string(g.nCtx) + ",";
  json += "\"chatTemplate\":" + std::string(hasTemplate ? "true" : "false");
  json += "}";
  return env->NewStringUTF(json.c_str());
}

JNIEXPORT jstring JNICALL
Java_com_amishraj_rajai_NativeInference_nativeStatus(JNIEnv *env, jobject) {
  int state = g.state.load();
  const char *name = state == 1 ? "loading" : state == 2 ? "ready"
                     : state == 3 ? "generating" : "idle";
  std::string json = "{";
  json += "\"status\":\"" + std::string(name) + "\",";
  json += "\"busy\":" + std::string(g.busy.load() ? "true" : "false") + ",";
  json += "\"loaded\":" + std::string(g.model ? "true" : "false") + ",";
  json += "\"nCtx\":" + std::to_string(g.nCtx) + ",";
  json += "\"threads\":" + std::to_string(g.nThreads);
  json += "}";
  return env->NewStringUTF(json.c_str());
}

JNIEXPORT jboolean JNICALL
Java_com_amishraj_rajai_NativeInference_nativeCancel(JNIEnv *, jobject) {
  bool wasBusy = g.busy.load();
  g.cancel.store(true);
  return wasBusy ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jstring JNICALL
Java_com_amishraj_rajai_NativeInference_nativeGenerate(
    JNIEnv *env, jobject, jobjectArray jroles, jobjectArray jcontents,
    jint maxTokens, jfloat temperature, jfloat topP, jint topK, jint seed,
    jobject callback) {
  ensureBackend();

  std::vector<std::string> roles;
  std::vector<std::string> contents;
  jsize nRoles = jroles ? env->GetArrayLength(jroles) : 0;
  jsize nContents = jcontents ? env->GetArrayLength(jcontents) : 0;
  jsize n = nRoles < nContents ? nRoles : nContents;
  for (jsize i = 0; i < n; i++) {
    auto role = static_cast<jstring>(env->GetObjectArrayElement(jroles, i));
    auto content = static_cast<jstring>(env->GetObjectArrayElement(jcontents, i));
    roles.push_back(jstringToUtf8(env, role));
    contents.push_back(jstringToUtf8(env, content));
    if (role) env->DeleteLocalRef(role);
    if (content) env->DeleteLocalRef(content);
  }

  std::lock_guard<std::mutex> lock(g.mtx);
  if (!g.model || !g.ctx || !g.vocab) {
    throwJava(env, "No model is loaded");
    return env->NewStringUTF("{\"error\":true}");
  }

  g.cancel.store(false);
  g.busy.store(true);
  g.state.store(3);

  const auto start = std::chrono::steady_clock::now();
  int generated = 0;
  bool cancelled = false;

  llama_sampler *smpl = nullptr;
  llama_batch_ext *batch = nullptr;
  std::vector<llama_token> promptTokens;

  auto fail = [&](const std::string &message) -> jstring {
    if (batch) llama_batch_ext_free(batch);
    if (smpl) llama_sampler_free(smpl);
    g.busy.store(false);
    g.state.store(g.model ? 2 : 0);
    throwJava(env, message);
    return env->NewStringUTF("{\"error\":true}");
  };

  std::string prompt = buildPrompt(roles, contents);
  if (prompt.empty()) return fail("Empty prompt");

  promptTokens = tokenizePrompt(prompt, maxTokens > 0 ? maxTokens : 512);
  if (promptTokens.empty()) return fail("Failed to tokenize prompt");

  auto sparams = llama_sampler_chain_default_params();
  sparams.no_perf = false;
  smpl = llama_sampler_chain_init(sparams);
  if (!smpl) return fail("Failed to create sampler");

  if (temperature <= 0.0f) {
    llama_sampler_chain_add(smpl, llama_sampler_init_greedy());
  } else {
    if (topK > 0) llama_sampler_chain_add(smpl, llama_sampler_init_top_k(topK));
    if (topP > 0.0f && topP < 1.0f) {
      llama_sampler_chain_add(smpl, llama_sampler_init_top_p(topP, 1));
    }
    llama_sampler_chain_add(smpl, llama_sampler_init_temp(temperature));
    llama_sampler_chain_add(smpl, llama_sampler_init_dist(static_cast<uint32_t>(seed)));
  }

  batch = llama_batch_ext_init(g.ctx);
  if (!batch) return fail("Failed to allocate batch");

  const int nPrompt = static_cast<int>(promptTokens.size());
  setBatchTokens(batch, promptTokens.data(), nPrompt, 0);

  if (llama_model_has_encoder(g.model)) {
    if (llama_process(g.ctx, LLAMA_PROCESS_TYPE_ENCODE, batch) < 0) {
      return fail("Failed to encode prompt");
    }
    llama_token decoderStart = llama_model_decoder_start_token(g.model);
    if (decoderStart == LLAMA_TOKEN_NULL) decoderStart = llama_vocab_bos(g.vocab);
    setBatchTokens(batch, &decoderStart, 1, 0);
  }

  if (llama_process(g.ctx, LLAMA_PROCESS_TYPE_DECODE, batch) < 0) {
    return fail("Failed to evaluate prompt");
  }

  int nPos = nPrompt;
  const int limit = maxTokens > 0 ? maxTokens : 512;

  for (int i = 0; i < limit; i++) {
    if (g.cancel.load()) {
      cancelled = true;
      break;
    }

    llama_token next = llama_sampler_sample(smpl, g.ctx, -1);
    if (llama_vocab_is_eog(g.vocab, next)) break;

    char buf[256];
    int pieceLen = llama_token_to_piece(g.vocab, next, buf, sizeof(buf), 0, true);
    if (pieceLen > 0) emitToken(env, callback, std::string(buf, static_cast<size_t>(pieceLen)));

    generated++;
    setBatchTokens(batch, &next, 1, nPos);
    nPos++;

    if (llama_process(g.ctx, LLAMA_PROCESS_TYPE_DECODE, batch) < 0) break;
  }

  const auto end = std::chrono::steady_clock::now();
  long long ms = std::chrono::duration_cast<std::chrono::milliseconds>(end - start).count();

  llama_batch_ext_free(batch);
  llama_sampler_free(smpl);

  g.busy.store(false);
  g.state.store(g.model ? 2 : 0);

  std::string json = "{";
  json += "\"tokens\":" + std::to_string(generated) + ",";
  json += "\"ms\":" + std::to_string(ms) + ",";
  json += "\"cancelled\":" + std::string(cancelled ? "true" : "false");
  json += "}";
  return env->NewStringUTF(json.c_str());
}

} // extern "C"
