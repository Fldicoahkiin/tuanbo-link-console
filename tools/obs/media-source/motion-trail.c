/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <obs-module.h>
#include <math.h>

/* One history per OBS input, never a second decoder. Work entirely on the graphics
 * thread, and reuse the result when the preview and output request the same frame. */
struct trail {
    obs_source_t *source;
    gs_effect_t *mix;
    gs_texrender_t *frames[2];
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
    "float4 PS(V v) : TARGET { return lerp(image.Sample(tap, v.uv), history.Sample(tap, v.uv), persistence); }\n"
    "technique Draw { pass { vertex_shader = VS(v); pixel_shader = PS(v); } }\n";

static const char *trail_name(void *unused)
{
    (void)unused;
    return "团播联动台动作残影";
}

static void trail_update(void *data, obs_data_t *settings)
{
    struct trail *f = data;
    f->slow = obs_data_get_bool(settings, "long_trail");
    f->previous = 0;
}

static void *trail_create(obs_data_t *settings, obs_source_t *context)
{
    struct trail *f = bzalloc(sizeof(*f));
    f->source = context;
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

static void release_frames(struct trail *f)
{
    for (int i = 0; i < 2; ++i) {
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
    if (!(f->frames[0] || f->frames[1])) return;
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
    if (!w || !h) {
        f->previous = 0;
        obs_source_skip_video_filter(f->source);
        return;
    }
    const uint64_t now = obs_get_video_frame_time();
    gs_effect_t *plain = obs_get_base_effect(OBS_EFFECT_DEFAULT);
    if (!f->previous || now != f->previous) {
        const unsigned next = 1 - f->front;
        const int64_t cursor = obs_source_media_get_time(parent);
        const uint64_t interval = now - f->previous;
        const bool blend = f->previous && interval <= 250000000ULL && w == f->width && h == f->height &&
                           cursor >= 0 && cursor >= f->cursor && cursor - f->cursor <= 200;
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
                const float weight = expf(-(float)interval * 1e-9f * (f->slow ? 5.0f : 14.0f));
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
    }
    gs_texture_t *image = gs_texrender_get_texture(f->frames[f->front]);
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
