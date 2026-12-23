// COSMOS gravitational force kernel for AMD Versal (portable C++14 / Vitis HLS).
// SPDX-License-Identifier: Apache-2.0
#pragma once
#include <cstdint>

#ifndef COSMOS_PE
#define COSMOS_PE 16            // physical pipelines, one interaction per clock each
#endif
#ifndef COSMOS_LANES
#define COSMOS_LANES 8          // i-bodies interleaved per pipeline; must cover FP32 add latency
#endif
#ifndef COSMOS_NMAX
#define COSMOS_NMAX 65536       // on-chip j-body cache depth
#endif

static const int kPE = COSMOS_PE;
static const int kLanes = COSMOS_LANES;
static const int kTile = kPE * kLanes;
static const int kNMax = COSMOS_NMAX;
static const int kBlock = 256;             // sources per FP32 partial sum

// 128-bit AXI beats. The alignment matters: without it HLS cannot form bursts.
struct alignas(16) body_t  { float x, y, z, m; };
struct alignas(16) accel_t { float x, y, z, w; };      // w is always zero

enum cosmos_status { COSMOS_OK = 0, COSMOS_BAD_COUNT = 1, COSMOS_BAD_SOFTENING = 2, COSMOS_BAD_G = 3 };

// out[i] = g * sum_j m_j (r_j - r_i) / (|r_j - r_i|^2 + eps2)^(3/2)   for first <= i < first + count
// The sum runs over all n bodies, so several kernels can share one system by taking different targets.
// first must be a multiple of kTile. eps2 must be a normal float in [2^-40, 2^40].
// Inputs must be finite (the host checks them).
extern "C" int cosmos_force(const body_t *in, accel_t *out, int n, int first, int count, float eps2, float g);

// x^(-3/2), exposed for unit testing.
float cosmos_inv_r3(float x);
