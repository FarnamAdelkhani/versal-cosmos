// Self-checking testbench shared by g++, HLS C simulation and RTL co-simulation.
// SPDX-License-Identifier: Apache-2.0
#include "../hls/cosmos_kernel.hpp"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>

// Component errors are scaled by sum_j |a_ij|, the natural conditioning of the sum. Summation of
// n FP32 terms has a worst-case bound near n*2^-24; observed errors are far smaller.
static const double kTolerance = 4e-6;
static int failures = 0;
static void check(bool ok, const std::string &what) {
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what.c_str());
    if (!ok) ++failures;
}

struct force_error { double max, rms; };
static force_error compare(const std::vector<body_t> &b, const std::vector<accel_t> &a, const double *ref, double eps2, double g) {
    const int n = int(b.size());
    double worst = 0, sum = 0;
    for (int i = 0; i < n; ++i) {
        double ax = 0, ay = 0, az = 0, mag = 0;
        for (int j = 0; j < n; ++j) {
            const double dx = double(b[j].x) - b[i].x, dy = double(b[j].y) - b[i].y, dz = double(b[j].z) - b[i].z;
            const double d2 = dx * dx + dy * dy + dz * dz, r2 = d2 + eps2, s = g * b[j].m / (r2 * std::sqrt(r2));
            ax += dx * s; ay += dy * s; az += dz * s; mag += std::sqrt(d2) * std::fabs(s);
        }
        if (ref) { ax = ref[3 * i]; ay = ref[3 * i + 1]; az = ref[3 * i + 2]; }
        const double ex = a[i].x - ax, ey = a[i].y - ay, ez = a[i].z - az;
        const double e = std::sqrt(ex * ex + ey * ey + ez * ez) / (mag > 0 ? mag : 1.0);
        if (!(e <= worst)) worst = e;                   // also propagates NaN
        sum += e * e;
    }
    force_error r = {worst, std::sqrt(sum / n)};
    return r;
}

static void golden(const std::string &dir, const char *name) {
    std::ifstream f((dir + "/" + name + ".txt").c_str());
    int n = 0; double eps2 = 0, g = 0;
    f >> n >> eps2 >> g;
    if (!f || n < 1) { check(false, std::string("cannot read golden vector ") + name); return; }
    std::vector<body_t> in(n); std::vector<accel_t> out(n); std::vector<double> ref(3 * n);
    for (int i = 0; i < n; ++i) {
        double v[4]; for (double &c : v) f >> c;
        in[i].x = float(v[0]); in[i].y = float(v[1]); in[i].z = float(v[2]); in[i].m = float(v[3]);
        f >> ref[3 * i] >> ref[3 * i + 1] >> ref[3 * i + 2];
    }
    const bool parsed = bool(f);
    in.resize(1024); out.resize(1024);                  // co-simulation copies the full port depth
    const int rc = cosmos_force(in.data(), out.data(), n, 0, n, float(eps2), float(g));
    in.resize(n); out.resize(n);
    const force_error e = compare(in, out, ref.data(), eps2, g);
    char msg[160]; std::snprintf(msg, sizeof msg, "golden %-15s n=%-4d max=%.2e rms=%.2e", name, n, e.max, e.rms);
    check(parsed && rc == COSMOS_OK && e.max < kTolerance, msg);
}

static float uniform(uint32_t &s) { s = s * 1664525u + 1013904223u; return float(s >> 8) / 16777216.0f; }

int main(int argc, char **argv) {
    const std::string dir = argc > 1 ? argv[1] : "golden";
    const bool quick = argc > 2;                        // co-simulation runs a subset
    std::printf("COSMOS kernel: PE=%d lanes=%d nmax=%d\n", kPE, kLanes, kNMax);

    body_t one[1024] = {}; accel_t res[1024] = {};
    check(cosmos_force(one, res, 0, 0, 0, 0.01f, 1) == COSMOS_BAD_COUNT, "rejects n = 0");
    check(cosmos_force(one, res, 1, 0, 1, 0.0f, 1) == COSMOS_BAD_SOFTENING, "rejects zero softening");
    golden(dir, "two_body");
    golden(dir, "uniform_131");
    if (quick) golden(dir, "plummer_512");              // more than one block
    if (!quick) {
        check(cosmos_force(one, res, -5, 0, -5, 0.01f, 1) == COSMOS_BAD_COUNT, "rejects n < 0");
        check(cosmos_force(one, res, kNMax + 1, 0, kNMax + 1, 0.01f, 1) == COSMOS_BAD_COUNT, "rejects n > NMAX");
        check(cosmos_force(one, res, 1, 0, 1, -1.0f, 1) == COSMOS_BAD_SOFTENING, "rejects negative softening");
        check(cosmos_force(one, res, 1, 0, 1, NAN, 1) == COSMOS_BAD_SOFTENING, "rejects NaN softening");
        check(cosmos_force(one, res, 1, 0, 1, INFINITY, 1) == COSMOS_BAD_SOFTENING, "rejects infinite softening");
        check(cosmos_force(one, res, 1, 0, 1, 0.01f, NAN) == COSMOS_BAD_G, "rejects NaN gravity");
        const char *names[] = {"single", "plummer_512", "mass_ratio_257", "coincident_64", "zero_mass_40"};
        for (const char *nm : names) golden(dir, nm);

        double worst = 0;
        for (int e = -40; e <= 80; ++e)
            for (int k = 0; k < 20000; ++k) {
                const float x = std::ldexp(1.0f + k / 20000.0f, e);
                const double t = 1.0 / (double(x) * std::sqrt(double(x)));
                worst = std::fmax(worst, std::fabs(cosmos_inv_r3(x) / t - 1));
            }
        char msg[160]; std::snprintf(msg, sizeof msg, "x^(-3/2) max relative error %.2e over 2.4M samples", worst);
        check(worst < 2.5e-7, msg);

        check(cosmos_force(one, res, 600, 1, 1, 0.01f, 1) == COSMOS_BAD_COUNT, "rejects a target range that starts inside a tile");
        check(cosmos_force(one, res, 600, 0, 601, 0.01f, 1) == COSMOS_BAD_COUNT, "rejects a target range past the end");
        {   // four kernels sharing one system must give exactly what one gives
            const int n = 2500; uint32_t s = 3; std::vector<body_t> b(n); std::vector<accel_t> a(n), c(n);
            for (body_t &v : b) { v.x = uniform(s); v.y = uniform(s); v.z = uniform(s); v.m = uniform(s); }
            cosmos_force(b.data(), a.data(), n, 0, n, 0.01f, 1);
            for (int t = 0; t < n; t += kTile) cosmos_force(b.data(), c.data(), n, t, std::min(kTile, n - t), 0.01f, 1);
            check(!std::memcmp(a.data(), c.data(), sizeof(accel_t) * n), "split target ranges give identical results");
        }

        const int sizes[] = {1, kPE - 1, 255, 256, 257, kTile - 1, kTile, kTile + 1, 1000, 1025, 4096, 4097};
        uint32_t seed = 7;
        for (int n : sizes) {
            if (n < 1 || n > kNMax) continue;
            std::vector<body_t> b(n); std::vector<accel_t> a(n + 1), again(n);
            for (body_t &v : b) { v.x = uniform(seed) * 20 - 10; v.y = uniform(seed) * 20 - 10; v.z = uniform(seed) - 0.5f; v.m = uniform(seed); }
            a[n].x = 12345.0f;
            const int rc = cosmos_force(b.data(), a.data(), n, 0, n, 0.01f, 1.0f);
            const bool guard = a[n].x == 12345.0f;
            cosmos_force(b.data(), again.data(), n, 0, n, 0.01f, 1.0f);
            bool same = true;
            for (int i = 0; i < n; ++i) same = same && a[i].x == again[i].x && a[i].y == again[i].y && a[i].z == again[i].z && a[i].w == 0;
            const force_error e = compare(b, a, nullptr, double(0.01f), 1);
            std::snprintf(msg, sizeof msg, "random n=%-5d max=%.2e rms=%.2e, repeatable, in bounds", n, e.max, e.rms);
            check(rc == COSMOS_OK && guard && same && e.max < kTolerance, msg);
        }
    }
    std::printf("%s: %d failure(s)\n", failures ? "FAILED" : "ALL PASSED", failures);
    return failures ? 1 : 0;
}
