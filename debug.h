//
// Created by Owner on 2024/02/07.
//

#ifndef NEWDIRECTORY_DEBUG_H
#define NEWDIRECTORY_DEBUG_H

// DEBUGが未定義の場合、デフォルトで無効になるように設定
#define DEBUG 1

// DEBUGモードが有効な場合にのみデバッグ出力を有効にする
#ifdef DEBUG
#define DEBUG_COUT(x) std::cout << x << std::endl
#else
#define DEBUG_COUT(x)
#endif

//#define DEBUG1 1

// DEBUGモードが有効な場合にのみデバッグ出力を有効にする
#ifdef DEBUG1
#define DEBUG_COUT1(x) std::cout << x << std::endl
#else
#define DEBUG_COUT1(x)
#endif

// DEBUG3: run the Gerunikku search and display the camera branches in dumpTable.
// Comment this out to return to the single DEBUG2 battle trace.
#if defined(gerunikku) && !defined(OPTIMIZE_MODE)
#define DEBUG3 1
#endif
#ifndef DEBUG3
#define DEBUG2 1
#endif

#ifdef DEBUG2
#define DEBUG_COUT2(x) std::cout << x << std::endl
#else
#define DEBUG_COUT2(x)
#endif


#ifdef DEBUG3
#define DEBUG_COUT3(x) std::cout << x << std::endl
#else
#define DEBUG_COUT3(x)
#endif

// TRACE boundary/RNG diagnostics are available in debug builds only.
// In NDEBUG/Release builds the macro expands to nothing, so the runtime
// condition and stream expression are both removed by the preprocessor.
#if !defined(NDEBUG)
#define DEBUG_TRACE_BOUNDARIES 1
#endif

#ifdef DEBUG_TRACE_BOUNDARIES
#define DEBUG_TRACE_IF(condition, statement) do { if (condition) { statement; } } while (false)
#else
#define DEBUG_TRACE_IF(condition, statement) do { } while (false)
#endif


class debug {

};


#endif //NEWDIRECTORY_DEBUG_H
