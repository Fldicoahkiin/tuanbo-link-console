/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <obs-module.h>
#include <math.h>

/* One history per OBS input, never a second decoder. Work entirely on the graphics
 * thread, and reuse the result when the preview and output request the same frame. */
struct trail {
    obs_source_t *source;
    gs_effect_t *mix;
    gs_texrender_t *frames[3];  /* Shutter holds one finished frame while the other two collect light. */
    uint64_t period, phase, integrated;
    unsigned held;
    bool shutter, rear_sync, light_paint;
    uint64_t previous;
    int64_t cursor;
    uint32_t width, height;
    unsigned front;
    bool slow;
};

static const char mix_shader[] =
    "uniform float4x4 ViewProj; uniform texture2d image; uniform texture2d history; uniform float persistence;\n"
    "sampler_state tap { Filter = Linear; AddressU = Clamp; AddressV = Clamp; };\n"
    "struct V { float4 pos : POSITION; float2 uv : TEXCOORD0; };\n"
    "V VS(V v) { v.pos = mul(float4(v.pos.xyz, 1.0), ViewProj); return v; }\n"
    "uniform float exposure; uniform float highlights;\n"
    "float4 PS(V v) : TARGET {\n"
    "  float4 a = image.Sample(tap, v.uv); float4 b = history.Sample(tap, v.uv);\n"
    "  if (exposure < 0.5) return lerp(a, b, persistence);\n"
    "  if (highlights > 0.5) {\n"
    "    float peak = max(b.r, max(b.g, b.b));\n"
    "    return peak > max(0.72, max(a.r, max(a.g, a.b))) ? b : a;\n"
    "  }\n"
    "  float3 light = lerp(a.rgb * a.rgb, b.rgb * b.rgb, persistence);\n"
    "  return float4(sqrt(light), lerp(a.a, b.a, persistence));\n"
    "}\n"
    "technique Draw { pass { vertex_shader = VS(v); pixel_shader = PS(v); } }\n";

static const char *trail_name(void *unused)
{
    (void)unused;
    return "团播联动台动作残影";
}

static const char *shutter_name(void *unused)
{
    (void)unused;
    return "团播联动台慢门";
}

static void trail_update(void *data, obs_data_t *settings)
{
    struct trail *f = data;
    if (f->shutter) {
        const int64_t rate = obs_data_get_int(settings, "exposures_per_second");
        f->period = 1000000000ULL / (rate >= 1 && rate <= 60 ? rate : 8);
        f->rear_sync = obs_data_get_bool(settings, "rear_sync");
        f->light_paint = obs_data_get_bool(settings, "light_paint");
    } else {
        f->slow = obs_data_get_bool(settings, "long_trail");
    }
    f->previous = 0;
}

static void *create_filter(obs_data_t *settings, obs_source_t *context, bool shutter)
{
    struct trail *f = bzalloc(sizeof(*f));
    f->source = context;
    f->shutter = shutter;
    obs_enter_graphics();
    f->mix = gs_effect_create(mix_shader, "tblink-motion-trail.effect", NULL);
    obs_leave_graphics();
    if (!f->mix) {
        blog(LOG_ERROR, "[TBLINK] Could not compile motion trail");
        bfree(f);
        return NULL;
    }
    trail_update(f, settings);
    return f;
}

static void *trail_create(obs_data_t *settings, obs_source_t *context)
{
    return create_filter(settings, context, false);
}

static void *shutter_create(obs_data_t *settings, obs_source_t *context)
{
    return create_filter(settings, context, true);
}

static void release_frames(struct trail *f)
{
    for (int i = 0; i < 3; ++i) {
        if (f->frames[i]) gs_texrender_destroy(f->frames[i]);
        f->frames[i] = NULL;
    }
    f->previous = 0;
}

static void trail_destroy(void *data)
{
    struct trail *f = data;
    obs_enter_graphics();
    release_frames(f);
    gs_effect_destroy(f->mix);
    obs_leave_graphics();
    bfree(f);
}

static void trail_tick(void *data, float seconds)
{
    (void)seconds;
    struct trail *f = data;
    if (!(f->frames[0] || f->frames[1] || f->frames[2])) return;
    if (!obs_source_enabled(f->source) || obs_get_video_frame_time() - f->previous > 250000000ULL) {
        obs_enter_graphics();
        release_frames(f);
        obs_leave_graphics();
    }
}

static void trail_render(void *data, gs_effect_t *unused)
{
    (void)unused;
    struct trail *f = data;
    obs_source_t *target = obs_filter_get_target(f->source);
    obs_source_t *parent = obs_filter_get_parent(f->source);
    if (!parent || !target) return;
    const uint32_t w = obs_source_get_base_width(target), h = obs_source_get_base_height(target);
    if (!w || !h || (f->shutter && obs_source_media_get_state(parent) != OBS_MEDIA_STATE_PLAYING)) {
        f->previous = 0;
        obs_source_skip_video_filter(f->source);
        return;
    }
    const uint64_t now = obs_get_video_frame_time();
    gs_effect_t *plain = obs_get_base_effect(OBS_EFFECT_DEFAULT);
    if (!f->previous || now != f->previous) {
        const int64_t cursor = obs_source_media_get_time(parent);
        const uint64_t interval = now - f->previous;
        const bool continuous = f->previous && interval <= 250000000ULL && w == f->width && h == f->height &&
                                cursor >= 0 && cursor >= f->cursor && cursor - f->cursor <= (int64_t)(interval / 1000000) + 85;
        /* A fresh exposure never reads the preceding one. Show the first source frame
         * immediately, then swap only at shutter close. Keep fractional frame time so
         * 1/8 s also works at 25, 30, 50 and 60 fps without drifting. */
        unsigned next = 1 - f->front;
        bool blend = continuous;
        bool closed = true;
        if (f->shutter) {
            next = (f->front + 1) % 3;
            if (next == f->held) next = (next + 1) % 3;
            f->phase = continuous ? f->phase + interval : 0;
            closed = !continuous || f->phase >= f->period;
            if (closed) f->phase %= f->period;
            blend = continuous && f->integrated > 0;
        }
        if (!f->frames[next]) f->frames[next] = gs_texrender_create(GS_RGBA, GS_ZS_NONE);
        gs_texrender_t *out = f->frames[next];
        if (out) gs_texrender_reset(out);
        if (!out || !gs_texrender_begin(out, w, h)) {
            blog(LOG_ERROR, "[TBLINK] Motion trail render target unavailable (%ux%u)", w, h);
            f->previous = 0;
            obs_source_skip_video_filter(f->source);
            return;
        }
        gs_ortho(0, (float)w, 0, (float)h, -100, 100);
        gs_blend_state_push();
        gs_blend_function(GS_BLEND_ONE, GS_BLEND_ZERO);
        bool ok = obs_source_process_filter_begin(f->source, GS_RGBA, OBS_NO_DIRECT_RENDERING);
        if (ok) {
            if (blend) {
                /* Time-weighted mean in approximate linear light. Rear sync reserves
                 * most of the final shot for the sharp pose at shutter close. */
                float weight = f->shutter ? (float)f->integrated / (float)(f->integrated + interval)
                                          : expf(-(float)interval * 1e-9f * (f->slow ? 5.0f : 14.0f));
                if (closed && f->rear_sync) weight *= 0.38f;
                gs_effect_set_float(gs_effect_get_param_by_name(f->mix, "exposure"), f->shutter ? 1.0f : 0.0f);
                gs_effect_set_float(gs_effect_get_param_by_name(f->mix, "highlights"), f->light_paint ? 1.0f : 0.0f);
                gs_effect_set_float(gs_effect_get_param_by_name(f->mix, "persistence"), weight);
                gs_effect_set_texture(gs_effect_get_param_by_name(f->mix, "history"), gs_texrender_get_texture(f->frames[f->front]));
            }
            obs_source_process_filter_end(f->source, blend ? f->mix : plain, w, h);
        }
        gs_blend_state_pop();
        gs_texrender_end(out);
        if (!ok) {
            f->previous = 0;
            obs_source_skip_video_filter(f->source);
            return;
        }
        f->previous = now;
        f->cursor = cursor;
        f->width = w;
        f->height = h;
        f->front = next;
        f->integrated = closed ? 0 : f->integrated + interval;
        if (closed) f->held = next;
    }
    gs_texture_t *image = gs_texrender_get_texture(f->frames[f->held]);
    gs_effect_set_texture(gs_effect_get_param_by_name(plain, "image"), image);
    while (gs_effect_loop(plain, "Draw")) gs_draw_sprite(image, 0, w, h);
}

struct obs_source_info tblink_motion_trail = {
    .id = "tblink_motion_trail",
    .type = OBS_SOURCE_TYPE_FILTER,
    .output_flags = OBS_SOURCE_VIDEO | OBS_SOURCE_CUSTOM_DRAW,
    .get_name = trail_name,
    .create = trail_create,
    .destroy = trail_destroy,
    .update = trail_update,
    .video_tick = trail_tick,
    .video_render = trail_render,
};

/* A distinct ID lets older installations report a missing filter instead of
 * treating new exposure settings as a legacy trail. */
struct obs_source_info tblink_slow_shutter = {
    .id = "tblink_slow_shutter",
    .type = OBS_SOURCE_TYPE_FILTER,
    .output_flags = OBS_SOURCE_VIDEO | OBS_SOURCE_CUSTOM_DRAW,
    .get_name = shutter_name,
    .create = shutter_create,
    .destroy = trail_destroy,
    .update = trail_update,
    .video_tick = trail_tick,
    .video_render = trail_render,
};
