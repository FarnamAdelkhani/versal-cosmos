// Cortex-A72 core 1: Ethernet link and independent auditor. Recomputes the kernel's forces in FP64 and times
// a NEON FP32 version of the same loop for comparison. SPDX-License-Identifier: Apache-2.0
#include <arm_neon.h>
#include <string.h>
#include "a72.h"
#include "net.h"

static vec4 pos[NMAX] __attribute__((aligned(64))), acc[NMAX] __attribute__((aligned(64))), out[NMAX] __attribute__((aligned(64)));
static float px[NMAX] __attribute__((aligned(64))), py[NMAX] __attribute__((aligned(64))), pz[NMAX] __attribute__((aligned(64))), pm[NMAX] __attribute__((aligned(64)));

// SysMon's hottest on-chip sensor, in signed 1/128 degree Celsius.
static void temperature(void) {
    const float c = (float)(int16_t)*(volatile uint32_t *)0xF1271030ul / 128.0f;
    S->celsius = c; if (c > S->hottest) S->hottest = c;
}
static void beat(void) { temperature(); S->core[CORE_A72_1].beat++; S->core[CORE_A72_1].id = midr(); S->core[CORE_A72_1].alive = MAGIC; }

static void reference(uint32_t n, uint32_t stride, double eps2, double g, double *worst, double *rms, double *neon_rms, double *potential) {
    double w = 0, sum = 0, nsum = 0, pot = 0;
    for (uint32_t i = 0; i < n; i += stride) {
        double ax = 0, ay = 0, az = 0, phi = 0;
        for (uint32_t j = 0; j < n; ++j) {
            const double dx = (double)pos[j].x - pos[i].x, dy = (double)pos[j].y - pos[i].y, dz = (double)pos[j].z - pos[i].z;
            const double r2 = dx * dx + dy * dy + dz * dz + eps2, inv = 1.0 / __builtin_sqrt(r2), s = pos[j].w * inv * inv * inv;
            ax += dx * s; ay += dy * s; az += dz * s;
            if (j != i) phi -= pos[j].w * inv;
        }
        ax *= g; ay *= g; az *= g; pot += 0.5 * g * pos[i].w * phi;
        const double ex = acc[i].x - ax, ey = acc[i].y - ay, ez = acc[i].z - az, m2 = ax * ax + ay * ay + az * az;
        const double e2 = m2 > 0 ? (ex * ex + ey * ey + ez * ez) / m2 : 0;
        if (!(e2 <= w)) w = e2;
        sum += e2;
        const double nx = out[i].x - ax, ny = out[i].y - ay, nz = out[i].z - az;
        if (m2 > 0) nsum += (nx * nx + ny * ny + nz * nz) / m2;
        if (n > 8192 || (i & 63) == 0) { beat(); net_poll(); }
    }
    const double m = (n + stride - 1) / stride;
    *worst = __builtin_sqrt(w); *rms = __builtin_sqrt(sum / m); *neon_rms = __builtin_sqrt(nsum / m); *potential = pot * n / m;
}

static void neon_forces(uint32_t n, uint32_t stride, float eps2, float g) {        // four sources at a time, two Newton steps
    const float32x4_t e = vdupq_n_f32(eps2);
    for (uint32_t i = 0; i < n; i += stride) {
        const float32x4_t xi = vdupq_n_f32(px[i]), yi = vdupq_n_f32(py[i]), zi = vdupq_n_f32(pz[i]);
        float32x4_t ax = vdupq_n_f32(0), ay = ax, az = ax;
        for (uint32_t j = 0; j < n; j += 4) {                     // arrays are padded with zero mass
            const float32x4_t dx = vsubq_f32(vld1q_f32(px + j), xi), dy = vsubq_f32(vld1q_f32(py + j), yi), dz = vsubq_f32(vld1q_f32(pz + j), zi);
            const float32x4_t r2 = vfmaq_f32(vfmaq_f32(vfmaq_f32(e, dx, dx), dy, dy), dz, dz);
            float32x4_t q = vrsqrteq_f32(r2);
            q = vmulq_f32(q, vrsqrtsq_f32(vmulq_f32(r2, q), q));
            q = vmulq_f32(q, vrsqrtsq_f32(vmulq_f32(r2, q), q));
            const float32x4_t s = vmulq_f32(vmulq_f32(vld1q_f32(pm + j), q), vmulq_f32(q, q));
            ax = vfmaq_f32(ax, dx, s); ay = vfmaq_f32(ay, dy, s); az = vfmaq_f32(az, dz, s);
        }
        out[i].x = g * vaddvq_f32(ax); out[i].y = g * vaddvq_f32(ay); out[i].z = g * vaddvq_f32(az);
        if (n > 8192 || (i & 255) == 0) { beat(); net_poll(); }
    }
}

int main(void) {
    while (S->core[CORE_A72_0].alive != MAGIC) {}
    net_init();
    uint32_t seen = 0;
    for (uint32_t idle = 0;; ++idle) {
        if ((idle & 0x3FFFF) == 0) beat();
        net_poll();
        const uint32_t r = S->audit_req;
        if (r == seen) continue;
        seen = r;
        barrier();
        const uint32_t n = S->bodies, stride = n > 8192 ? (uint32_t)(((uint64_t)n * n + (1u << 26) - 1) >> 26) : 1;   // about 3 s at any size
        memcpy(pos, (const void *)(uintptr_t)(HOST_POS + BANK * S->front), sizeof(vec4) * n);
        memcpy(acc, (const void *)(uintptr_t)HOST_ACC, sizeof(vec4) * n);
        for (uint32_t i = 0; i < ((n + 3) & ~3u); ++i) { const int in = i < n; px[i] = in ? pos[i].x : 0; py[i] = in ? pos[i].y : 0; pz[i] = in ? pos[i].z : 0; pm[i] = in ? pos[i].w : 0; }
        uint64_t t = ticks();
        neon_forces(n, stride, S->eps2, S->g);
        S->neon_ticks = (ticks() - t) * stride;           // time for all bodies
        double worst, rms, neon_rms, potential;
        t = ticks();
        reference(n, stride, S->eps2, S->g, &worst, &rms, &neon_rms, &potential);
        S->ref_ticks = (ticks() - t) * stride; S->audit_targets = (n + stride - 1) / stride;
        S->audit_max = worst; S->audit_rms = rms; S->neon_rms = neon_rms; S->potential = potential; S->audit_n = n;
        barrier();
        S->audit_done = r;
    }
}
