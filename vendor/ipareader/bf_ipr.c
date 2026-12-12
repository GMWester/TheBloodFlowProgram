/* BloodTranslate: a small entry point for IPAReader compiled to WebAssembly. */
#include <emscripten.h>
#include <stdlib.h>
#include "ipareader.h"

EMSCRIPTEN_KEEPALIVE float *bf_synth(const char *ipa, const char *voice, int rate, float speed, float pitch, int *n_out) {
    ipr_voice v;
    if (ipr_voice_builtin(voice, &v) != IPR_OK) ipr_voice_builtin("female", &v);
    ipr_options o;
    ipr_options_default(&o);
    o.sample_rate = rate;
    o.speed = speed;
    o.pitch_shift = pitch;
    float *s = NULL;
    size_t n = 0;
    if (ipr_synth_float(ipa, &v, &o, &s, &n) != IPR_OK) { *n_out = 0; return NULL; }
    *n_out = (int)n;
    return s;
}

EMSCRIPTEN_KEEPALIVE void bf_free(void *p) { ipr_free(p); }
