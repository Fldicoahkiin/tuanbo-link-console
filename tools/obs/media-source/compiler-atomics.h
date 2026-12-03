#pragma once
/* Use Clang's atomics for the MSVC intrinsics named by the libobs headers. */
#define __iso_volatile_load32(ptr) __atomic_load_n((ptr), __ATOMIC_RELAXED)
#define __iso_volatile_load8(ptr) __atomic_load_n((ptr), __ATOMIC_RELAXED)
#define _InterlockedExchange8(ptr, val) __atomic_exchange_n((ptr), (val), __ATOMIC_SEQ_CST)
