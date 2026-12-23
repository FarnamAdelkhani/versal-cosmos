// Cortex-A72 core 0: host commands, orbit integration and the FPGA force kernels.
// KERNELS, KERNEL_PE and KERNEL_MHZ describe the FPGA image (software.py sets them).
// SPDX-License-Identifier: Apache-2.0
#include <arm_neon.h>
#include <string.h>
#include "a72.h"

#define KERNEL(k) ((volatile uint32_t *)(0xA7000000ul + 0x10000ul * (k)))
#define TILE   (KERNEL_PE * 8u)
#define UART   ((volatile uint32_t *)0xFF000000ul)
#define SCNTR  ((volatile uint32_t *)0xFF140000ul)      // system counter control

static vec4 pos[NMAX] __attribute__((aligned(64))), vel[NMAX] __attribute__((aligned(64)));
static vec4 acc[NMAX] __attribute__((aligned(64)));
static uint32_t loaded, calls;
static uint64_t kernel_ticks;

static void put(const char *s) {
    for (; *s; ++s) { while (UART[6] & (1u << 5)) {} UART[0] = (uint32_t)*s; }
}
static void put_u(uint64_t v) {
    char b[21]; int i = 20; b[i] = 0;
    do b[--i] = (char)('0' + v % 10); while (v /= 10);
    put(b + i);
}
static void uart_init(void) {                            // 115200 8N1 from the 100 MHz reference clock
    while (UART[6] & (1u << 3)) {}
    UART[12] = 0; UART[9] = 54; UART[10] = 16; UART[11] = 0x70; UART[12] = 0x301;
}

static void release(void) { S->busy = 0; while (S->trip) {} }   // the supervisor clears its own trip

// Every kernel reads all bodies and computes forces on its own share of them, in whole tiles.
static int run_kernels(void) {
    const uint32_t n = loaded, tiles = (n + TILE - 1) / TILE;
    clean(pos, sizeof(vec4) * n);
    union { float f; uint32_t u; } e = {S->eps2}, g = {S->g};
    uint32_t used = 0, first = 0, rc = 0;
    for (; used < KERNELS && first < n; ++used) {
        const uint32_t share = TILE * (tiles / KERNELS + (used < tiles % KERNELS)), count = share < n - first ? share : n - first;
        volatile uint32_t *k = KERNEL(used);
        k[0x18 / 4] = (uint32_t)(uintptr_t)pos; k[0x1C / 4] = 0;
        k[0x24 / 4] = (uint32_t)(uintptr_t)acc; k[0x28 / 4] = 0;
        k[0x30 / 4] = n; k[0x38 / 4] = first; k[0x40 / 4] = count;
        k[0x48 / 4] = e.u; k[0x50 / 4] = g.u;
        first += count;
    }
    barrier();
    const uint64_t t = ticks();
    for (uint32_t k = 0; k < used; ++k) KERNEL(k)[0] = 1;
    S->busy = ++calls;                                   // the R5F watchdog times this
    for (uint32_t k = 0; k < used; ++k) while (!(KERNEL(k)[0] & 2)) if (S->trip) { release(); return ST_WATCHDOG; }
    kernel_ticks += ticks() - t;
    S->busy = 0;
    for (uint32_t k = 0; k < used; ++k) rc |= KERNEL(k)[0x10 / 4];
    S->kernel_rc = rc;
    discard(acc, sizeof(vec4) * n);                      // drop anything the core read ahead; it never writes this array
    return rc ? ST_KERNEL_REJECTED : ST_OK;
}

static int finite4(const vec4 *v) {
    const uint32_t *u = (const uint32_t *)v;
    for (int k = 0; k < 4; ++k) if ((u[k] & 0x7F800000u) == 0x7F800000u) return 0;
    return 1;
}
static int load(void) {
    const uint32_t n = S->n;
    loaded = 0;
    if (n < 1 || n > NMAX) return ST_BAD_INPUT;
    memcpy(pos, (const void *)(uintptr_t)HOST_POS, sizeof(vec4) * n);
    memcpy(vel, (const void *)(uintptr_t)HOST_VEL, sizeof(vec4) * n);
    discard(acc, sizeof acc);                            // write back start-up zeros before the FPGA owns this array
    for (uint32_t i = 0; i < n; ++i) vel[i].w = 0;
    for (uint32_t i = 0; i < n; ++i) if (!finite4(&pos[i]) || !finite4(&vel[i]) || pos[i].w < 0) return ST_BAD_INPUT;
    loaded = n; S->bodies = n; S->total_steps = 0;
    const int rc = run_kernels();
    if (rc) loaded = 0;
    return rc;
}
// Kick-drift-kick, as in engine/physics/gravity.js. Between two steps of one command the closing and opening
// half kicks use the same accelerations, so they are applied together. The unused lanes hold acc.w = vel.w = 0,
// which leaves the masses in pos.w unchanged.
static void kick(float h) {
    const float32x4_t H = vdupq_n_f32(h);
    for (uint32_t i = 0; i < loaded; ++i) { float *v = &vel[i].x; vst1q_f32(v, vfmaq_f32(vld1q_f32(v), vld1q_f32(&acc[i].x), H)); }
}
static void kick_drift(float h, float dt) {
    const float32x4_t H = vdupq_n_f32(h), D = vdupq_n_f32(dt);
    for (uint32_t i = 0; i < loaded; ++i) {
        float *v = &vel[i].x, *p = &pos[i].x;
        const float32x4_t u = vfmaq_f32(vld1q_f32(v), vld1q_f32(&acc[i].x), H);
        vst1q_f32(v, u); vst1q_f32(p, vfmaq_f32(vld1q_f32(p), u, D));
    }
}
static int step(uint32_t steps, float dt) {
    if (!loaded) return ST_NOT_LOADED;
    for (uint32_t s = 0; s < steps; ++s) {
        kick_drift(s ? dt : 0.5f * dt, dt);
        const int rc = run_kernels();
        if (rc) { loaded = 0; return rc; }
        S->core[CORE_A72_0].beat++; S->total_steps++;
    }
    kick(0.5f * dt);
    return ST_OK;
}
// A step writes the bank that is not in use, so the network can still send the previous snapshot meanwhile.
// The host starts step k + 2 only after it has all of snapshot k.
static void publish(int swap, int forces) {
    const uint32_t bank = swap ? S->front ^ 1 : 0;
    memcpy((void *)(uintptr_t)(HOST_POS + BANK * bank), pos, sizeof(vec4) * loaded);
    memcpy((void *)(uintptr_t)(HOST_VEL + BANK * bank), vel, sizeof(vec4) * loaded);
    if (forces) memcpy((void *)(uintptr_t)HOST_ACC, acc, sizeof(vec4) * loaded);
    barrier();
    S->front = bank;
    barrier();
}

int main(void) {
    uart_init();
    if (!(SCNTR[0] & 1)) SCNTR[0] = 1;
    memset((void *)(uintptr_t)SHARED_BASE, 0, sizeof(shared_t));   // DDR4 holds noise after power-up
    S->tick_hz = 100000000u;                             // nominal; the host checks it against wall time
    S->pipelines = KERNELS * KERNEL_PE; S->kernels = KERNELS; S->mhz = KERNEL_MHZ; S->nmax = NMAX;
    S->core[CORE_A72_0].id = midr();
    barrier();
    S->core[CORE_A72_0].alive = MAGIC;                   // releases the other cores
    put("\r\nCOSMOS on VMK180\r\n");
    uint32_t seen = 0, up = 0;
    for (uint32_t idle = 0;; ++idle) {
        static const char *const names[CORES] = {"Cortex-A72 #0", "Cortex-A72 #1", "Cortex-R5F #0", "Cortex-R5F #1"};
        for (int c = 0; c < CORES; ++c) if (!(up & (1u << c)) && S->core[c].alive == MAGIC) { up |= 1u << c; put(names[c]); put(" is running\r\n"); }
        if ((idle & 0x3FFFF) == 0) S->core[CORE_A72_0].beat++;
        const uint32_t seq = S->seq;
        if (seq == seen) continue;
        seen = seq;
        barrier();
        kernel_ticks = 0; const uint32_t before = calls; const uint64_t t = ticks();
        int rc = ST_BAD_COMMAND;
        switch (S->cmd) {
        case CMD_LOAD: rc = load(); break;
        case CMD_STEP: rc = step(S->steps, S->dt); break;
        case CMD_AUDIT:
            rc = loaded ? ST_OK : ST_NOT_LOADED;
            if (!rc) publish(0, 1);
            if (!rc) { const uint32_t r = S->audit_req + 1; S->audit_req = r; while (S->audit_done != r && !S->core[CORE_A72_1].fault) S->core[CORE_A72_0].beat++; }
            break;
        case CMD_WATCHDOG_TEST:                          // claim to be busy without starting the kernel
            S->busy = ++calls; while (!S->trip) {}
            release(); rc = ST_WATCHDOG; break;
        }
        S->total_ticks = ticks() - t; S->kernel_ticks = kernel_ticks; S->kernel_calls = calls - before;
        if (loaded && S->cmd != CMD_AUDIT) publish(S->cmd == CMD_STEP, S->cmd == CMD_LOAD);
        S->status = (uint32_t)rc;
        barrier();
        S->done = seq;
        if (S->cmd != CMD_STEP) { put("command "); put_u(S->cmd); put(", "); put_u(loaded); put(" bodies, status "); put_u((uint64_t)rc); put("\r\n"); }
    }
}
