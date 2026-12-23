// Cortex-R5F core 0: independent supervisor. Stops a stalled kernel run and shows one
// heartbeat LED per processor core. SPDX-License-Identifier: Apache-2.0
#include "r5.h"

#define LEDS ((volatile uint32_t *)0xA6000000u)         // AXI GPIO in the fabric: data, direction
#define LIMIT 1200000000u                               // cycles, about 2 s at 600 MHz; the longest valid run is far shorter

int main(void) {
    while (S->core[CORE_A72_0].alive != MAGIC) {}
    LEDS[1] = 0;
    uint32_t watching = 0, started = 0, longest = 0, blink = cycles(), led = 0, last[CORES] = {0};
    for (;;) {
        const uint32_t now = cycles(), busy = S->busy;
        if (busy != watching) {
            const uint32_t held = now - started;          // the run that just ended
            if (watching && held <= LIMIT && held > longest && !S->trip) S->longest_busy_cycles = longest = held;
            watching = busy; started = now;
            if (!busy && S->trip) { barrier(); S->trip = 0; }
        } else if (busy) {
            const uint32_t held = now - started;
            if (held > LIMIT && !S->trip) { S->trips++; barrier(); S->trip = 1; }
        }
        if (now - blink > 150000000u) {                 // a quarter second; a lit LED toggles only if its core moved
            blink = now;
            beat(CORE_R5_0);
            for (int c = 0; c < CORES; ++c) { const uint32_t b = S->core[c].beat; if (b != last[c]) led ^= 1u << c; last[c] = b; }
            LEDS[0] = led; S->led = led;
        }
    }
}
