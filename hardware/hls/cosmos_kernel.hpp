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
#define COSMOS_NMAX 16384       // on-chip j-body cache depth
#endif
#ifndef COSMOS_EXACT_RSQRT
#define COSMOS_EXACT_RSQRT 0    // 0: table + quadratic; 1: FP32 sqrt and divide cores
#endif

static const int kPE = COSMOS_PE;
static const int kLanes = COSMOS_LANES;
static const int kTile = kPE * kLanes;
static const int kNMax = COSMOS_NMAX;

struct body_t  { float x, y, z, m; };      // 128-bit AXI beat
struct accel_t { float x, y, z, w; };      // w is always zero

enum cosmos_status { COSMOS_OK = 0, COSMOS_BAD_COUNT = 1, COSMOS_BAD_SOFTENING = 2, COSMOS_BAD_G = 3 };

// out[i] = g * sum_j m_j (r_j - r_i) / (|r_j - r_i|^2 + eps2)^(3/2)
// eps2 must be a normal float in [2^-40, 2^40]. Inputs must be finite (host checks them).
extern "C" int cosmos_force(const body_t *in, accel_t *out, int n, float eps2, float g);

// x^(-3/2), exposed for unit testing.
float cosmos_inv_r3(float x);
