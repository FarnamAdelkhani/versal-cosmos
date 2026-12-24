// Memory shared by the host, both Cortex-A72 cores and both Cortex-R5F cores.
// It lives in DDR4 that no core caches. Offsets are part of the host protocol (scripts/board.js).
// SPDX-License-Identifier: Apache-2.0
#pragma once
#include <stddef.h>
#include <stdint.h>

#define SHARED_BASE 0x40000000u
#define HOST_POS    0x41000000u     // x y z m, FP32
#define HOST_VEL    0x41400000u     // vx vy vz 0
#define HOST_ACC    0x41800000u     // ax ay az 0, refreshed by load and audit
#define BANK        0x200000u       // positions and velocities have two copies: bank 0 and bank 1
#define NMAX        65536u
#define MAGIC       0x434F534Du     // "COSM"

enum { CORE_A72_0, CORE_A72_1, CORE_R5_0, CORE_R5_1, CORES };
enum { CMD_LOAD = 1, CMD_STEP = 2, CMD_AUDIT = 3, CMD_WATCHDOG_TEST = 4 };
enum { ST_OK = 0, ST_BAD_INPUT = 1, ST_KERNEL_REJECTED = 2, ST_WATCHDOG = 3, ST_NOT_LOADED = 4, ST_BAD_COMMAND = 5 };

typedef volatile struct {
    uint32_t alive, id, beat, fault;            // fault: 0, or 0x80000000 | exception class
    uint64_t fault_pc, fault_addr;
} core_t;                                       // 32 bytes

typedef volatile struct {
    // 0x000: written by the host. seq is written last.
    uint32_t seq, cmd, n, steps;
    float eps2, g, dt; uint32_t pad0[9];
    // 0x040: written by A72 #0
    uint32_t done, status, kernel_rc, kernel_calls;
    uint64_t kernel_ticks, total_ticks;         // for the last command
    uint32_t tick_hz, bodies, busy, total_steps;
    uint32_t pipelines, kernels, mhz, nmax;     // what this image contains
    // 0x080: written by A72 #1
    uint32_t audit_done, audit_n; double audit_max, audit_rms, potential;
    uint64_t ref_ticks, neon_ticks; double neon_rms;
    uint32_t audit_targets, pad2;               // bodies audited; above 8,192 an evenly spaced sample
    uint32_t audit_req, pad3[3];                // 0x0C0: written by A72 #0
    // 0x0D0: written by R5F #0
    uint32_t trip, trips, longest_busy_cycles, led;
    // 0x0E0: written by R5F #1
    uint32_t diag_done, diag_cycles; double kinetic, momentum[3], angular[3], com[3], mass;
    uint32_t pad4[4];
    core_t core[CORES];                         // 0x150
    // 0x1D0: written by A72 #1
    uint32_t net_mbps, net_port, net_rx, net_tx, net_errors;   // port: 0 none, else 1 or 2
    float celsius, hottest;       // chip temperature now, and highest since start
    uint32_t front;                             // written by A72 #0: the bank that holds the latest state
} shared_t;

#ifdef __cplusplus
#define SA static_assert
#else
#define SA _Static_assert
#endif
SA(offsetof(shared_t, done) == 0x40, "layout");
SA(offsetof(shared_t, audit_done) == 0x80, "layout");
SA(offsetof(shared_t, audit_req) == 0xC0, "layout");
SA(offsetof(shared_t, trip) == 0xD0, "layout");
SA(offsetof(shared_t, diag_done) == 0xE0, "layout");
SA(offsetof(shared_t, core) == 0x150, "layout");
SA(offsetof(shared_t, net_mbps) == 0x1D0 && sizeof(shared_t) == 0x1F0, "layout");
#define S ((shared_t *)(uintptr_t)SHARED_BASE)
