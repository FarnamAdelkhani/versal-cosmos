// Cortex-A72 core 0: host commands, orbit integration and the FPGA force kernel.
// SPDX-License-Identifier: Apache-2.0
#include <string.h>
#include "a72.h"

#define KERNEL ((volatile uint32_t *)0xA7000000ul)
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

static int run_kernel(void) {
    clean(pos, sizeof(vec4) * loaded);
    discard(acc, sizeof(vec4) * loaded);
    KERNEL[0x18 / 4] = (uint32_t)(uintptr_t)pos; KERNEL[0x1C / 4] = 0;
    KERNEL[0x24 / 4] = (uint32_t)(uintptr_t)acc; KERNEL[0x28 / 4] = 0;
    KERNEL[0x30 / 4] = loaded;
    union { float f; uint32_t u; } e = {S->eps2}, g = {S->g};
    KERNEL[0x38 / 4] = e.u; KERNEL[0x40 / 4] = g.u;
    barrier();
    const uint64_t t = ticks();
    KERNEL[0] = 1;
    S->busy = ++calls;                                   // the R5F watchdog times this
    while (!(KERNEL[0] & 2)) if (S->trip) { release(); return ST_WATCHDOG; }
    kernel_ticks += ticks() - t;
    S->busy = 0;
    S->kernel_rc = KERNEL[0x10 / 4];
    discard(acc, sizeof(vec4) * loaded);
    return S->kernel_rc ? ST_KERNEL_REJECTED : ST_OK;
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
    for (uint32_t i = 0; i < n; ++i) if (!finite4(&pos[i]) || !finite4(&vel[i]) || pos[i].w < 0) return ST_BAD_INPUT;
    loaded = n; S->bodies = n; S->total_steps = 0;
    const int rc = run_kernel();
    if (rc) loaded = 0;
    return rc;
}
static int step(uint32_t steps, float dt) {              // kick-drift-kick, as in engine/physics/gravity.js
    const float h = 0.5f * dt;
    if (!loaded) return ST_NOT_LOADED;
    for (uint32_t s = 0; s < steps; ++s) {
        for (uint32_t i = 0; i < loaded; ++i) {
            vel[i].x += acc[i].x * h; vel[i].y += acc[i].y * h; vel[i].z += acc[i].z * h;
            pos[i].x += vel[i].x * dt; pos[i].y += vel[i].y * dt; pos[i].z += vel[i].z * dt;
        }
        const int rc = run_kernel();
        if (rc) { loaded = 0; return rc; }
        for (uint32_t i = 0; i < loaded; ++i) { vel[i].x += acc[i].x * h; vel[i].y += acc[i].y * h; vel[i].z += acc[i].z * h; }
        S->core[CORE_A72_0].beat++; S->total_steps++;
    }
    return ST_OK;
}
static void publish(void) {
    memcpy((void *)(uintptr_t)HOST_POS, pos, sizeof(vec4) * loaded);
    memcpy((void *)(uintptr_t)HOST_VEL, vel, sizeof(vec4) * loaded);
    memcpy((void *)(uintptr_t)HOST_ACC, acc, sizeof(vec4) * loaded);
    barrier();
}

int main(void) {
    uart_init();
    if (!(SCNTR[0] & 1)) SCNTR[0] = 1;
    memset((void *)(uintptr_t)SHARED_BASE, 0, sizeof(shared_t));   // DDR4 holds noise after power-up
    S->tick_hz = 100000000u;                             // nominal; the host checks it against wall time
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
            if (!rc) { const uint32_t r = S->audit_req + 1; S->audit_req = r; while (S->audit_done != r && !S->core[CORE_A72_1].fault) S->core[CORE_A72_0].beat++; }
            break;
        case CMD_WATCHDOG_TEST:                          // claim to be busy without starting the kernel
            S->busy = ++calls; while (!S->trip) {}
            release(); rc = ST_WATCHDOG; break;
        }
        S->total_ticks = ticks() - t; S->kernel_ticks = kernel_ticks; S->kernel_calls = calls - before;
        if (loaded && S->cmd != CMD_AUDIT) publish();
        S->status = (uint32_t)rc;
        barrier();
        S->done = seq;
        if (S->cmd != CMD_STEP) { put("command "); put_u(S->cmd); put(", "); put_u(loaded); put(" bodies, status "); put_u((uint64_t)rc); put("\r\n"); }
    }
}
