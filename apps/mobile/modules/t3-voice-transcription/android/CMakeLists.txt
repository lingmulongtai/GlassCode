cmake_minimum_required(VERSION 3.22.1)

project(t3_transcribe_jni LANGUAGES C CXX)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(ANDROID_ABI STREQUAL "arm64-v8a" OR ANDROID_ABI STREQUAL "x86_64")
  if(NOT DEFINED TRANSCRIBE_CPP_SOURCE_DIR OR NOT EXISTS "${TRANSCRIBE_CPP_SOURCE_DIR}/CMakeLists.txt")
    message(FATAL_ERROR "TRANSCRIBE_CPP_SOURCE_DIR does not point to transcribe.cpp: ${TRANSCRIBE_CPP_SOURCE_DIR}")
  endif()

  set(TRANSCRIBE_BUILD_SHARED OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_BUILD_TESTS OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_INSTALL OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_USE_OPENMP OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_USE_SYSTEM_BLAS OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_METAL OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_VULKAN OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_CUDA OFF CACHE BOOL "" FORCE)
  set(TRANSCRIBE_HIP OFF CACHE BOOL "" FORCE)
  set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
  set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
  if(ANDROID_ABI STREQUAL "x86_64")
    set(TRANSCRIBE_X86_CONSERVATIVE ON CACHE BOOL "" FORCE)
  endif()

  add_subdirectory(
    "${TRANSCRIBE_CPP_SOURCE_DIR}"
    "${CMAKE_CURRENT_BINARY_DIR}/transcribe_cpp"
    EXCLUDE_FROM_ALL
  )

  # Upstream src/CMakeLists.txt references CMAKE_SOURCE_DIR/include instead of PROJECT_SOURCE_DIR/include.
  target_include_directories(transcribe PUBLIC "${TRANSCRIBE_CPP_SOURCE_DIR}/include")

  add_library(t3_transcribe_jni SHARED src/main/cpp/t3_transcribe_jni.cpp)
  target_compile_definitions(t3_transcribe_jni PRIVATE T3_TRANSCRIBE_ENABLED=1)
  target_include_directories(t3_transcribe_jni PRIVATE "${TRANSCRIBE_CPP_SOURCE_DIR}/include")
  target_link_libraries(t3_transcribe_jni PRIVATE transcribe log)
else()
  # 32-bit Android ABIs stay buildable with a runtime stub reporting unsupported.
  add_library(t3_transcribe_jni SHARED src/main/cpp/t3_transcribe_jni.cpp)
  target_compile_definitions(t3_transcribe_jni PRIVATE T3_TRANSCRIBE_ENABLED=0)
  target_link_libraries(t3_transcribe_jni PRIVATE log)
endif()

target_link_options(
  t3_transcribe_jni PRIVATE "-Wl,-z,common-page-size=16384" "-Wl,-z,max-page-size=16384"
)
