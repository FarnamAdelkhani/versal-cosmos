// Cortex-R5F core 1: conserved quantities in FP64 after every host command. SPDX-License-Identifier: Apache-2.0
#include "r5.h"

typedef volatile struct { float x, y, z, w; } vec4;

int main(void) {
    while (S->core[CORE_A72_0].alive != MAGIC) {}
    uint32_t seen = 0;
    for (uint32_t idle = 0;; ++idle) {
        if ((idle & 0x3FFFF) == 0) beat(CORE_R5_1);
        const uint32_t done = S->done;
        if (done == seen) continue;
        const uint32_t start = cycles(), n = S->bodies;
        double M = 0, ke = 0, p[3] = {0}, L[3] = {0}, c[3] = {0};
        barrier();
        const uint32_t bank = BANK * S->front;
        const vec4 *pos = (const vec4 *)(HOST_POS + bank), *vel = (const vec4 *)(HOST_VEL + bank);
        for (uint32_t i = 0; i < n; ++i) {
            const double m = pos[i].w, x = pos[i].x, y = pos[i].y, z = pos[i].z, u = vel[i].x, v = vel[i].y, w = vel[i].z;
            M += m; ke += 0.5 * m * (u * u + v * v + w * w);
            p[0] += m * u; p[1] += m * v; p[2] += m * w;
            c[0] += m * x; c[1] += m * y; c[2] += m * z;
            L[0] += m * (y * w - z * v); L[1] += m * (z * u - x * w); L[2] += m * (x * v - y * u);
        }
        if (S->done != done) continue;                  // the host moved on; these sums mix two states
        S->mass = M; S->kinetic = ke;
        for (int k = 0; k < 3; ++k) { S->momentum[k] = p[k]; S->angular[k] = L[k]; S->com[k] = M > 0 ? c[k] / M : 0; }
        S->diag_cycles = cycles() - start;
        beat(CORE_R5_1);
        barrier();
        S->diag_done = seen = done;
    }
}
