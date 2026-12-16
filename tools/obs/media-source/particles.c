/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <obs-module.h>
#include <math.h>

static const char shader[] =
#include "particles.h"
;

/* Render callbacks are serialized on the graphics thread. Compile once at
 * module load, before advertising the filter or cutting to the first clip. */
static gs_effect_t *program;

bool tblink_particles_init(void)
{
    obs_enter_graphics();
    program = gs_effect_create(shader, "tblink-particles.effect", NULL);
    obs_leave_graphics();
    if (!program) blog(LOG_ERROR, "[TBLINK] Could not compile particle filter");
    return program != NULL;
}

__declspec(dllexport) void tblink_particles_release(void)
{
    if (!program) return;
    obs_enter_graphics();
    gs_effect_destroy(program);
    program = NULL;
    obs_leave_graphics();
}

struct particles {
    obs_source_t *source;
    uint64_t previous;
    double time;
    float shape, strength, speed, density, drift, fall;
};

static const char *name(void *unused)
{
    (void)unused;
    return "团播联动台粒子";
}

static void defaults(obs_data_t *s)
{
    obs_data_set_default_int(s, "strength", 100);
    obs_data_set_default_int(s, "speed", 100);
    obs_data_set_default_int(s, "density", 100);
    obs_data_set_default_int(s, "drift", 24);
    obs_data_set_default_int(s, "fall", 79);
}

static float value(obs_data_t *s, const char *key, int min, int max)
{
    int64_t v = obs_data_get_int(s, key);
    return (float)(v < min ? min : v > max ? max : v);
}

static void update(void *data, obs_data_t *s)
{
    struct particles *p = data;
    p->shape = value(s, "shape", 0, 10);
    p->strength = value(s, "strength", 0, 100) / 100.f;
    p->speed = value(s, "speed", 25, 200) / 100.f;
    p->density = value(s, "density", 25, 200) / 100.f;
    p->drift = value(s, "drift", -1000, 1000) / 1000.f;
    p->fall = value(s, "fall", -1000, 1000) / 1000.f;
}

static void *create(obs_data_t *s, obs_source_t *source)
{
    struct particles *p = bzalloc(sizeof(*p));
    p->source = source;
    update(p, s);
    return p;
}

static void destroy(void *data)
{
    bfree(data);
}

static void param(const char *key, float v)
{
    gs_effect_set_float(gs_effect_get_param_by_name(program, key), v);
}

static void render(void *data, gs_effect_t *unused)
{
    (void)unused;
    struct particles *p = data;
    obs_source_t *target = obs_filter_get_target(p->source);
    const uint32_t w = target ? obs_source_get_base_width(target) : 0;
    const uint32_t h = target ? obs_source_get_base_height(target) : 0;
    if (!program || !w || !h || !p->strength) {
        obs_source_skip_video_filter(p->source);
        return;
    }
    if (!obs_source_process_filter_begin(p->source, GS_RGBA, OBS_NO_DIRECT_RENDERING)) return;
    const uint64_t now = obs_get_video_frame_time();
    if (p->previous && now > p->previous && now - p->previous < 1000000000ULL)
        p->time += (now - p->previous) * 1e-9 * p->speed;
    p->previous = now;
    const float side = (float)(w < h ? w : h);
    param("scale_x", w / side * p->density);
    param("scale_y", h / side * p->density);
    param("kind", p->shape);
    param("amount", p->strength);
    param("slope", atan2f(p->drift, p->fall));
    /* Wrap at a multiple of the cell hash period to retain subpixel precision. */
    param("dx", (float)fmod(p->drift * p->time * p->density, 128.0));
    param("dy", (float)fmod(p->fall * p->time * p->density, 128.0));
    param("phase", (float)fmod(p->time, 6.283185307179586 * 64.0));
    obs_source_process_filter_end(p->source, program, 0, 0);
}

struct obs_source_info tblink_particles = {
    .id = "tblink_particles",
    .type = OBS_SOURCE_TYPE_FILTER,
    .output_flags = OBS_SOURCE_VIDEO,
    .get_name = name,
    .get_defaults = defaults,
    .create = create,
    .destroy = destroy,
    .update = update,
    .video_render = render,
};
