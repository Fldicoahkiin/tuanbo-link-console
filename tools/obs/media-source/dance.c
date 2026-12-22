/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <obs-module.h>
#include <math.h>
#include "vision.h"
static const char shader[] =
#include "dance.h"
;
static gs_effect_t *program;
static gs_texture_t *empty;

bool dance_init(void)
{
    obs_enter_graphics();
    program=gs_effect_create(shader,"tblink-choreography.effect",NULL);
    uint32_t black=0;
    const uint8_t *bytes=(const uint8_t *)&black;
    empty=gs_texture_create(1,1,GS_RGBA,1,&bytes,0);
    obs_leave_graphics();
    if (!program || !empty) blog(LOG_ERROR,"[TBLINK] Stage shader unavailable");
    return program && empty;
}

__declspec(dllexport) void dance_stop(void)
{
    pose_shutdown();
    obs_enter_graphics();
    if (program) gs_effect_destroy(program);
    if (empty) gs_texture_destroy(empty);
    obs_leave_graphics();
}
static const char *const corner_names[] = { "cornerX0", "cornerY0", "cornerX1", "cornerY1", "cornerX2", "cornerY2", "cornerX3", "cornerY3" };
struct dance_filter {
    float corners[8];
    obs_source_t *source;
    int mode,elapsed,old_time,old_mode,status;
    int64_t token,old_token;
    float phase,power,x,y,size,speed,angle,hue,protect,count;
    uint32_t width,height;
    uint64_t previous,stamp,staged,mask_time;
    gs_texrender_t *capture,*scaled,*old,*fading;
    gs_texture_t *mask;
    gs_stagesurf_t *surface;
    struct pose_task *job;
    struct pose_input *input;
    struct pose_result *output;
    bool has_history,has_people;
    int held;
};
static void status(struct dance_filter *p,int value)
{
    if (p->status==value) return;
    p->status=value;
    obs_data_t *data=obs_source_get_settings(p->source);
    obs_data_set_int(data,"recognition",value);
    obs_data_release(data);
    if(value<0) blog(LOG_ERROR,"[TBLINK] Person effect unavailable (%d), preserving original",value);
}
static void clear(struct dance_filter *p)
{
    if(p->old) gs_texrender_destroy(p->old);
    if(p->fading) gs_texrender_destroy(p->fading);
    if(p->capture) gs_texrender_destroy(p->capture);
    if(p->scaled) gs_texrender_destroy(p->scaled);
    if(p->surface) gs_stagesurface_destroy(p->surface);
    if(p->mask) gs_texture_destroy(p->mask);
    pose_release(p->job);
    bfree(p->input);
    bfree(p->output);
    p->job=NULL; p->input=NULL; p->output=NULL;
    p->mask=NULL; p->surface=NULL;
    p->capture=p->scaled=p->old=p->fading=NULL;
    p->previous=p->staged=p->mask_time=p->stamp=0;
    p->has_history=p->has_people=false;
}
static void destroy(void *data)
{
    obs_enter_graphics();
    clear(data);
    obs_leave_graphics();
    bfree(data);
}
static void tick(void *data,float seconds)
{
    (void)seconds;
    struct dance_filter *p=data;
    if (p->capture && (!obs_source_enabled(p->source) || obs_get_video_frame_time()>p->previous+1000000000ULL)) {
        obs_enter_graphics();
        clear(p);
        obs_leave_graphics();
    }
}
static void update(void *data,obs_data_t *s)
{
    struct dance_filter *p=data;
    p->mode=(int)obs_data_get_int(s,"mode");
    if (p->mode==36) for (int i=0;i<8;i++)
        p->corners[i]=(float)obs_data_get_int(s,corner_names[i])*.001f;
    p->token=obs_data_get_int(s,"token");
    p->phase=obs_data_get_int(s,"phase")*.0001f;
    p->elapsed=(int)obs_data_get_int(s,"elapsed");
    p->power=obs_data_get_int(s,"power")*.01f;
    p->speed=obs_data_get_int(s,"speed")*.01f;
    p->angle=obs_data_get_int(s,"angle")*.017453293f;
    p->x=obs_data_get_int(s,"x")*.01f;
    p->y=obs_data_get_int(s,"y")*.01f;
    p->size=fmaxf(.05f,obs_data_get_int(s,"size")*.01f);
    p->count=fmaxf(1.f,(float)obs_data_get_int(s,"count"));
    p->hue=obs_data_get_int(s,"hue")/360.f;
    p->protect=obs_data_get_int(s,"protect")*.01f;
}
static void *create(obs_data_t *s,obs_source_t *source)
{
    struct dance_filter *p=bzalloc(sizeof(*p));
    p->source=source;
    update(p,s);
    return p;
}
static const char *name(void *unused) { (void)unused; return "团播联动台舞台效果"; }
static void param(const char *key,float value)
{
    gs_effect_set_float(gs_effect_get_param_by_name(program,key),value);
}
static void texture(gs_effect_t *fx,const char *key,gs_texture_t *tex)
{
    gs_effect_set_texture(gs_effect_get_param_by_name(fx,key),tex);
}
static bool target(gs_texrender_t **slot,uint32_t w,uint32_t h)
{
    if(!*slot) *slot=gs_texrender_create(GS_RGBA,GS_ZS_NONE);
    if(!*slot) return false;
    gs_texrender_reset(*slot);
    if(!gs_texrender_begin(*slot,w,h)) return false;
    gs_ortho(0,(float)w,0,(float)h,-100,100);
    gs_blend_state_push();
    gs_blend_function(GS_BLEND_ONE,GS_BLEND_ZERO);
    return true;
}
static void finish(gs_texrender_t *slot)
{
    gs_blend_state_pop();
    gs_texrender_end(slot);
}
static void draw(gs_effect_t *fx,gs_texture_t *tex,uint32_t w,uint32_t h)
{
    texture(fx,"image",tex);
    while(gs_effect_loop(fx,"Draw")) gs_draw_sprite(tex,0,w,h);
}
static void analyse(struct dance_filter *p,gs_texture_t *img,uint64_t now)
{
    if (!p->input) {
        p->job=pose_create();
        p->input=bzalloc(sizeof(*p->input));
        p->output=bzalloc(sizeof(*p->output));
        p->surface=gs_stagesurface_create(SIDE,SIDE,GS_RGBA);
        p->mask=gs_texture_create(SIDE,SIDE,GS_RGBA,1,NULL,GS_DYNAMIC);
    }
    if(!p->surface || !p->mask || !p->job) { status(p,-2); return; }
    int read=pose_read(p->job,p->output,&p->stamp);
    if (read<0) { status(p,-1); p->has_people=false; return; }
    if (read>0) {
        p->has_people=p->output->people && now-p->stamp<250000000ULL;
        status(p,p->has_people?2:1);
        if (p->has_people) {
            for(int i=0;i<SIDE*SIDE;i++) {
                uint8_t *v=p->output->rgba+i*4;
                if(p->mask_time) v[1]=(uint8_t)fmaxf(v[1],p->input->rgba[i*4+3]*expf(-(float)(now-p->mask_time)*1e-9f*8.f));
                p->input->rgba[i*4+3]=v[1];
            }
            gs_texture_set_image(p->mask,p->output->rgba,4*SIDE,false);
            p->mask_time=now;
        }
    }
    if(now-p->mask_time>250000000ULL) p->has_people=false;
    if(!p->has_people) p->has_history=false;
    if(p->staged && now>p->staged) {
        uint8_t *pixels;
        uint32_t stride;
        if(!gs_stagesurface_map(p->surface,&pixels,&stride)) { status(p,-2); return; }
        for(int y=0;y<SIDE;y++) {
            uint8_t *dst=p->input->rgba+y*SIDE*4;
            for(int x=0;x<SIDE;x++) memcpy(dst+x*4,pixels+y*stride+x*4,3);
        }
        gs_stagesurface_unmap(p->surface);
        p->input->aspect=(float)p->width/p->height;
        pose_send(p->job,p->input,p->staged);
        p->staged=0;
    }
    if (!target(&p->scaled,SIDE,SIDE)) { status(p,-2); return; }
    draw(obs_get_base_effect(OBS_EFFECT_DEFAULT),img,SIDE,SIDE);
    finish(p->scaled);
    gs_stage_texture(p->surface,gs_texrender_get_texture(p->scaled));
    p->staged=now;
}
static void render(void *data,gs_effect_t *unused)
{
    (void)unused;
    struct dance_filter *p=data;
    obs_source_t *source=obs_filter_get_target(p->source);
    uint32_t w=source?obs_source_get_base_width(source):0, h=source?obs_source_get_base_height(source):0;
    if (!w || !h || !program || !p->power) { obs_source_skip_video_filter(p->source); return; }
    const uint64_t now=obs_get_video_frame_time();
    if (p->previous && (p->old_token!=p->token || p->width!=w || p->height!=h || p->mode!=p->old_mode ||
        now-p->previous>250000000ULL || p->elapsed<p->old_time || p->elapsed-p->old_time>250)) clear(p);
    p->width=w; p->height=h;
    p->old_mode=p->mode; p->old_token=p->token; p->old_time=p->elapsed;
    bool ai=p->mode<8;
    bool cached=ai || p->mode==26;
    bool fresh=p->previous!=now;
    gs_texture_t *img=NULL;
    if (cached) {
        if(fresh) {
            if(!target(&p->capture,w,h)) { status(p,-2); obs_source_skip_video_filter(p->source); return; }
            bool ok=obs_source_process_filter_begin(p->source,GS_RGBA,OBS_NO_DIRECT_RENDERING);
            if(ok) obs_source_process_filter_end(p->source,obs_get_base_effect(OBS_EFFECT_DEFAULT),w,h);
            finish(p->capture);
            if(!ok) return;
        }
        img=gs_texrender_get_texture(p->capture);
        if(ai && fresh) analyse(p,img,now);
    } else if (!obs_source_process_filter_begin(p->source,GS_RGBA,OBS_NO_DIRECT_RENDERING)) return;
    p->previous=now;
    param("mode",(float)p->mode); param("phase",p->phase); param("seconds",p->elapsed*.001f*p->speed);
    param("power",p->power); param("pivotX",p->x); param("pivotY",p->y);
    param("aspect",(float)w/h); param("radius",p->size); param("rotation",p->angle);
    param("tint",p->hue); param("guard",p->protect); param("emitters",p->count);
    // D3D11 requires every uniform to be bound even when the active branch
    // does not sample a corner. The same shader also serves non-card modes.
    for (int i=0;i<8;i++) param(corner_names[i],p->mode==36?p->corners[i]:0.f);
    param("valid",p->has_people); param("saved",p->has_history);
    texture(program,"matte",p->has_people?p->mask:empty);
    texture(program,"history",p->has_history?gs_texrender_get_texture(p->old):empty);
    if(!cached) { obs_source_process_filter_end(p->source,program,w,h); return; }
    draw(program,img,w,h);
    // Pose prints store a masked frame. A freeze holds the entire first image.
    if (fresh && ((p->mode==26 && !p->has_history) || (p->has_people &&
        (p->mode==1 || p->mode==0) && (!p->has_history || (p->mode==0 && p->elapsed-p->held>=115))))) {
        gs_texrender_t **slot=p->mode==0?&p->fading:&p->old;
        if(!target(slot,w,h)) { status(p,-2); return; }
        texture(program,"matte",p->has_people?p->mask:empty);
        texture(program,"history",p->mode==0 && p->has_history?gs_texrender_get_texture(p->old):empty);
        param("saved",p->mode==0 && p->has_history?.56f:0.f);
        // Private passes use negative modes, outside the public effect table.
        param("mode",p->mode==26?-2.f:-1.f);
        draw(program,img,w,h);
        finish(*slot);
        if(p->mode==0) {
            gs_texrender_t *swap=p->old;
            p->old=p->fading;
            p->fading=swap;
        }
        p->held=p->elapsed;
        p->has_history=true;
    }
}
struct obs_source_info tblink_choreography={
    .id="tblink_choreography",.type=OBS_SOURCE_TYPE_FILTER,
    .output_flags=OBS_SOURCE_VIDEO | OBS_SOURCE_CUSTOM_DRAW,
    .get_name=name,.create=create,.destroy=destroy,.update=update,.video_tick=tick,.video_render=render
};
