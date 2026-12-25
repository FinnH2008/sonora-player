// Startet Node in der App und schreibt dessen Ausgaben ins Android-Protokoll.
#include <android/log.h>
#include <jni.h>
#include <node.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

namespace {

void forwardOutput() {
  int ends[2];
  if (pipe(ends) != 0) return;
  dup2(ends[1], STDOUT_FILENO);
  dup2(ends[1], STDERR_FILENO);
  close(ends[1]);
  std::thread([input = ends[0]] {
    FILE* stream = fdopen(input, "r");
    char line[2048];
    while (fgets(line, sizeof line, stream)) {
      line[strcspn(line, "\n")] = 0;
      __android_log_write(ANDROID_LOG_INFO, "SonoraKern", line);
    }
  }).detach();
  // Sonst ginge gerade die letzte Meldung verloren, wegen der Node aufgibt.
  atexit([] { usleep(200'000); });
}

}  // namespace

extern "C" JNIEXPORT jint JNICALL
Java_app_sonora_player_EngineService_runNode(JNIEnv* env, jobject, jobjectArray arguments) {
  forwardOutput();
  // Node verlangt alle Argumente in einem zusammenhängenden Stück Speicher.
  std::string memory;
  std::vector<size_t> offsets;
  for (jsize i = 0; i < env->GetArrayLength(arguments); ++i) {
    auto text = static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
    const char* chars = env->GetStringUTFChars(text, nullptr);
    offsets.push_back(memory.size());
    memory.append(chars).push_back('\0');
    env->ReleaseStringUTFChars(text, chars);
    env->DeleteLocalRef(text);
  }
  std::vector<char*> argv;
  for (size_t offset : offsets) argv.push_back(memory.data() + offset);
  int count = static_cast<int>(argv.size());
  argv.push_back(nullptr);
  return node::Start(count, argv.data());
}
