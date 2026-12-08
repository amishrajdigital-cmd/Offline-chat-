cmake_minimum_required(VERSION 3.22.1)
project(rajai_llama LANGUAGES C CXX)

# ---------------------------------------------------------------------------
# RAJ AI native inference engine.
#
# llama.cpp is fetched at configure time and pinned to an exact commit + hash
# so every build (local or CI) uses the same code. Only the CPU backend and the
# minimal set of targets are built to keep the APK small.
# ---------------------------------------------------------------------------
set(LLAMA_CPP_COMMIT "1579b02545274244eb159d204218d8dfab37baf0") # v1.1.1
set(LLAMA_CPP_SHA256 "4dbb399c78926173db017bf6305c2293193d6701def327ecb886790ec8016862")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# Link llama.cpp statically into our single .so (avoids shipping several .so).
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(LLAMA_STANDALONE OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_COMMON OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_APP OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_MTMD OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_HTML OFF CACHE BOOL "" FORCE)
set(LLAMA_OPENSSL OFF CACHE BOOL "" FORCE)

# CPU-only backend; disable everything GPU/accelerator related.
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(GGML_CCACHE OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_BACKEND_DL OFF CACHE BOOL "" FORCE)
set(GGML_VULKAN OFF CACHE BOOL "" FORCE)
set(GGML_CUDA OFF CACHE BOOL "" FORCE)
set(GGML_METAL OFF CACHE BOOL "" FORCE)
set(GGML_OPENCL OFF CACHE BOOL "" FORCE)
set(GGML_SYCL OFF CACHE BOOL "" FORCE)
set(GGML_KLEIDIAI OFF CACHE BOOL "" FORCE)
set(GGML_LLAMAFILE ON CACHE BOOL "" FORCE)

include(FetchContent)
FetchContent_Declare(
    llama_cpp
    URL "https://github.com/ggml-org/llama.cpp/archive/${LLAMA_CPP_COMMIT}.tar.gz"
    URL_HASH "SHA256=${LLAMA_CPP_SHA256}"
)
FetchContent_MakeAvailable(llama_cpp)

# Android's bionic does not provide posix_madvise()/POSIX_MADV_* (used by
# llama.cpp's mmap code). madvise() is available and equivalent for our use.
if(ANDROID)
    target_compile_definitions(llama PRIVATE
        posix_madvise=madvise
        POSIX_MADV_WILLNEED=MADV_WILLNEED
        POSIX_MADV_RANDOM=MADV_RANDOM
    )
endif()

# Keep inference fast even in debug builds (Gradle passes CMAKE_BUILD_TYPE=Debug).
foreach(tgt llama ggml ggml-base ggml-cpu)
    if(TARGET ${tgt})
        target_compile_options(${tgt} PRIVATE -O2)
    endif()
endforeach()

add_library(rajai_llama SHARED rajai_llama.cpp)

target_compile_options(rajai_llama PRIVATE -O2 -fvisibility=hidden -ffunction-sections -fdata-sections)
target_link_options(rajai_llama PRIVATE -Wl,--gc-sections)

target_link_libraries(rajai_llama PRIVATE
    llama
    android
    log
)
