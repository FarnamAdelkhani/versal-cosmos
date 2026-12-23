// Error of alternative accumulator designs, against long double. SPDX-License-Identifier: Apache-2.0
#include "../hls/cosmos_kernel.hpp"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <random>
#include <vector>
int main() {
    std::printf("n,design,rms_relative_error,max_relative_error\n");
    for (int n : {1024, 4096, 16384, 65536}) {
        std::mt19937 gen(11); std::normal_distribution<float> N(0, 1);
        std::vector<body_t> b(n);
        for (body_t &v : b) { v.x = N(gen) * 5; v.y = N(gen); v.z = N(gen) * 5; v.m = 1.0f / n; }
        b[0].m = 1.0f;                                    // one dominant attractor, as in the galaxy scenes
        const float eps2 = 0.01f; const int targets = 512;
        double sum[4] = {}, worst[4] = {};
        for (int t = 0; t < targets; ++t) {
            const int i = 1 + t * ((n - 1) / targets);
            long double ref[3] = {}; float plain[3] = {}, block[3] = {}, total[3] = {}, exact[3] = {}; double wide[3] = {};
            for (int j = 0; j < n; ++j) {
                const float d[3] = {b[j].x - b[i].x, b[j].y - b[i].y, b[j].z - b[i].z};
                const float r2 = ((eps2 + d[0] * d[0]) + d[1] * d[1]) + d[2] * d[2], s = b[j].m * cosmos_inv_r3(r2);
                const float se = b[j].m * (1.0f / (r2 * std::sqrt(r2)));
                const long double D[3] = {(long double)b[j].x - b[i].x, (long double)b[j].y - b[i].y, (long double)b[j].z - b[i].z};
                const long double R = D[0] * D[0] + D[1] * D[1] + D[2] * D[2] + eps2, S = b[j].m / (R * std::sqrt(R));
                for (int k = 0; k < 3; ++k) { ref[k] += D[k] * S; plain[k] += d[k] * s; block[k] += d[k] * s; wide[k] += d[k] * s; exact[k] += d[k] * se; }
                if (j % 256 == 255 || j == n - 1) for (int k = 0; k < 3; ++k) { total[k] += block[k]; block[k] = 0; }
            }
            const long double mag = std::sqrt(ref[0] * ref[0] + ref[1] * ref[1] + ref[2] * ref[2]);
            for (int v = 0; v < 4; ++v) {
                long double e = 0;
                for (int k = 0; k < 3; ++k) { const long double a = v == 0 ? plain[k] : v == 1 ? exact[k] : v == 2 ? total[k] : (long double)wide[k]; e += (a - ref[k]) * (a - ref[k]); }
                const double q = double(std::sqrt(e) / mag); sum[v] += q * q; worst[v] = std::max(worst[v], q);
            }
        }
        const char *name[] = {"table + one FP32 total", "sqrt/div + one FP32 total", "table + 256-term FP32 blocks (built)", "table + FP64 total"};
        for (int v = 0; v < 4; ++v) std::printf("%d,%s,%.2e,%.2e\n", n, name[v], std::sqrt(sum[v] / targets), worst[v]);
    }
}
