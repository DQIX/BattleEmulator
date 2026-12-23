cmake_minimum_required(VERSION 3.28)
project(newDirectory)

set(CMAKE_CXX_STANDARD 20)

if(MSVC)
    # ポリシーの設定
    if(POLICY CMP0091)
        cmake_policy(SET CMP0091 NEW)  # ポリシーをNEWに設定
    endif()
endif()

# MinGWビルドかMSVCビルドかを判別するフラグを定義
if(MINGW)
    add_definitions(-DMINGW_BUILD)
elseif(MSVC)
    add_definitions(-DMSVC_BUILD)
    add_compile_options(/utf-8)
endif()

#if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
#    set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -Wall -Wextra -pedantic -Werror -Wshadow -Wstrict-aliasing -Wunreachable-code -Wnull-dereference -Winit-self -Wfloat-equal -Wconversion -Wstrict-overflow=5 -fsanitize=undefined")
#endif()


if (MSVC AND CMAKE_BUILD_TYPE STREQUAL "Debug")
    message(STATUS "AddressSanitizer (ASan) is enabled for Debug build")

    # AddressSanitizer を有効化
    add_compile_options(/fsanitize=address)
    add_link_options(/INCREMENTAL:NO /DEBUG)  # INCREMENTAL LINKING は無効化
endif ()

set(SOURCES
        main.cpp
        lcg.cpp
        lcg.h
        BattleEmulator.cpp
        BattleEmulator.h
        ActionOptimizer.cpp
        BurudogaSearch.cpp
        BurudogaSearch.h
        BurudogaMode.h
        ActionOptimizer.h
        Player.h
        camera.cpp
        camera.h
        debug.cpp
        debug.h
        BattleResult.h
)

option(BURUDOGA_ALL_MODES "Burudoga: generate all 24 equipment targets instead of manual presets" OFF)

# Explicit inventory overrides take precedence over the presets.
option(no_seisui "Burudoga: disallow holy water" OFF)
if(no_seisui)
    add_compile_definitions(no_seisui=1)
endif()

# Empty uses the mode's stock; zero explicitly disables herbs.
set(yakusou "" CACHE STRING "Burudoga: medicinal herb limit (empty = mode default)")
if(NOT yakusou STREQUAL "")
    if(NOT yakusou MATCHES "^(0|[1-9][0-9]*)$" OR yakusou GREATER 349)
        message(FATAL_ERROR "yakusou must be an integer from 0 to 349")
    endif()
    add_compile_definitions(yakusou=${yakusou})
endif()

# e.g. cmake -S . -B build -Dlv3=ON -Dheisi=ON -Dtate=ON -Dyakusou=4
set(selected_flags)
foreach(flag IN ITEMS lv1 lv2 lv3 lv4 ougi heisi dou tate no_tate)
    option(${flag} "Burudoga: select ${flag}" OFF)
    if(${flag})
        list(APPEND selected_flags ${flag}=1)
    endif()
endforeach()

if(selected_flags)
    add_executable(burudoga ${SOURCES})
    target_compile_definitions(burudoga PRIVATE ${selected_flags})
elseif(BURUDOGA_ALL_MODES)
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS BurudogaModes.txt)
    file(STRINGS BurudogaModes.txt modes REGEX "^lv")
    foreach(mode IN LISTS modes)
        separate_arguments(fields UNIX_COMMAND "${mode}")
        list(GET fields 3 suffix)
        list(SUBLIST fields 0 3 flags)
        add_executable(burudoga_${suffix} ${SOURCES})
        target_compile_definitions(burudoga_${suffix} PRIVATE ${flags})
    endforeach()
else()
    # 本番：Lv2・兵士の剣・盾あり・聖水1個・薬草3個
    add_executable(burudoga_lv2_tate_soldier ${SOURCES})
    target_compile_definitions(burudoga_lv2_tate_soldier PRIVATE lv2=1 heisi=1 tate=1)
    if(yakusou STREQUAL "")
        target_compile_definitions(burudoga_lv2_tate_soldier PRIVATE yakusou=3)
    endif()

    add_executable(burudoga_no ${SOURCES})
    target_compile_definitions(burudoga_no PRIVATE no_tate=1)

    add_executable(burudoga_tate ${SOURCES})
    target_compile_definitions(burudoga_tate PRIVATE tate=1)

    add_executable(burudoga_no_lv3 ${SOURCES})
    target_compile_definitions(burudoga_no_lv3 PRIVATE lv3_no=1)

    add_executable(burudoga_lv1_tate ${SOURCES})
    target_compile_definitions(burudoga_lv1_tate PRIVATE lv1_tate=1)

    add_executable(burudoga_lv2_tate ${SOURCES})
    target_compile_definitions(burudoga_lv2_tate PRIVATE lv2_tate=1)
endif()


string(TIMESTAMP BUILD_DATE "%Y-%m-%d" UTC)
string(TIMESTAMP BUILD_TIME "%H:%M:%S" UTC)
add_definitions(-DBUILD_DATE="${BUILD_DATE}" -DBUILD_TIME="${BUILD_TIME}")

if(MINGW)
    set(CMAKE_C_FLAGS "${CMAKE_C_FLAGS} -O3 -march=x86-64 -mtune=generic -ffunction-sections -fdata-sections")
    set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -O3 -march=x86-64 -mtune=generic -ffunction-sections -fdata-sections -fno-inline-small-functions")
    set(CMAKE_EXE_LINKER_FLAGS "-Wl,--gc-sections")
elseif(MSVC)
    set(CMAKE_CXX_FLAGS_RELEASE "${CMAKE_CXX_FLAGS_RELEASE} /Zi /O2")
    set(CMAKE_EXE_LINKER_FLAGS_RELEASE "${CMAKE_EXE_LINKER_FLAGS_RELEASE} /DEBUG /OPT:REF /OPT:ICF")
endif()

# MinGWの最適化フラグに応じたマクロ設定
if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
    if(CMAKE_CXX_FLAGS MATCHES "-O3")
        add_definitions(-DOPTIMIZATION_O3_ENABLED)
    elseif(CMAKE_CXX_FLAGS MATCHES "-O2")
        add_definitions(-DOPTIMIZATION_O2_ENABLED)
    else()
        add_definitions(-DNO_OPTIMIZATION)
    endif()
endif()

# MSVCの最適化フラグに応じたマクロ設定
if(MSVC)
    if(CMAKE_CXX_FLAGS_RELEASE MATCHES "/O2")
        add_definitions(-DOPTIMIZATION_O2_ENABLED)
    elseif(CMAKE_CXX_FLAGS_RELEASE MATCHES "/Od")
        add_definitions(-DNO_OPTIMIZATION)
    endif()
endif()
