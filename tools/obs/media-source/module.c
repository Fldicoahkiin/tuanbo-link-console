/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <obs-module.h>

extern struct obs_source_info ffmpeg_source;
extern struct obs_source_info tblink_motion_trail;
extern struct obs_source_info tblink_slow_shutter;
extern bool dance_init(void);
extern struct obs_source_info tblink_choreography;
extern bool tblink_particles_init(void);
extern struct obs_source_info tblink_particles;

const char *obs_module_text(const char *key)
{
    obs_module_t *module = obs_get_module("obs-ffmpeg");
    return module ? obs_module_get_locale_text(module, key) : key;
}

static const char *source_name(void *unused)
{
    (void)unused;
    return "团播联动台视频";
}

__declspec(dllexport) void tblink_media_register(void)
{
    ffmpeg_source.id = "tblink_media_source";
    ffmpeg_source.get_name = source_name;
    obs_register_source(&ffmpeg_source);
    obs_register_source(&tblink_motion_trail);
    obs_register_source(&tblink_slow_shutter);
    if (dance_init()) obs_register_source(&tblink_choreography);
    if (tblink_particles_init()) obs_register_source(&tblink_particles);
}
