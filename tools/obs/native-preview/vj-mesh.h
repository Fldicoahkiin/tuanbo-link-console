/* Optional VJ calibration filter. This is the public obs_source_info prefix
 * through video_render. obs_register_source_s accepts the prefix size. */
struct vj_source_info {
    const char *id;
    int type;
    uint32_t output_flags;
    const char *(*get_name)(void *);
    void *(*create)(void *, void *);
    void (*destroy)(void *);
    uint32_t (*get_width)(void *);
    uint32_t (*get_height)(void *);
    void (*get_defaults)(void *);
    void *(*get_properties)(void *);
    void (*update)(void *, void *);
    void (*activate)(void *);
    void (*deactivate)(void *);
    void (*show)(void *);
    void (*hide)(void *);
    void (*video_tick)(void *, float);
    void (*video_render)(void *, void *);
};

struct vj_point { float x, y; };
struct vj_mesh {
    void *source;
    void *effect;
    void *params[9];
    struct vj_point points[9];
    void *mask_params[8];
    struct vj_point mask[8];
    void *mask_on_param, *test_on_param;
    float mask_on, test_on;
    SRWLOCK lock;
};

static struct {
    void (*register_source)(const struct vj_source_info *, size_t);
    double (*get_double)(void *, const char *);
    void (*set_default)(void *, const char *, double);
    void (*enter_graphics)(void);
    void (*leave_graphics)(void);
    void *(*create_effect)(const char *, const char *, char **);
    void (*destroy_effect)(void *);
    void *(*get_param)(const void *, const char *);
    void (*set_point)(void *, const struct vj_point *);
    void (*set_float)(void *, float);
    bool (*filter_begin)(void *, int, int);
    void (*filter_end)(void *, void *, uint32_t, uint32_t);
    void (*release)(void *);
    void (*log)(int, const char *, ...);
} mesh_api;

/* Triangles have the same winding and diagonal as VJ_MESH_TRIANGLES.
 * Recover a source UV from the destination triangle's barycentric weights. */
#define VJ_TRI(a, b, c) \
    "    weights = meshWeights(v.uv, p" #a ", p" #b ", p" #c ");\n" \
    "    if (weights.x >= -0.00001 && weights.y >= -0.00001 && weights.z >= -0.00001)\n" \
    "        return RegionPixel(uv" #a "*weights.x + uv" #b "*weights.y + uv" #c "*weights.z);\n"

static const char mesh_shader[] =
    "uniform float4x4 ViewProj;\n"
    "uniform texture2d image;\n"
    "uniform float2 p0; uniform float2 p1; uniform float2 p2;\n"
    "uniform float2 p3; uniform float2 p4; uniform float2 p5;\n"
    "uniform float2 p6; uniform float2 p7; uniform float2 p8;\n"
    "uniform float maskOn; uniform float testOn;\n"
    "uniform float2 m0; uniform float2 m1; uniform float2 m2; uniform float2 m3;\n"
    "uniform float2 m4; uniform float2 m5; uniform float2 m6; uniform float2 m7;\n"
    "sampler_state linearClamp { Filter=Linear; AddressU=Clamp; AddressV=Clamp; };\n"
    "struct VertData { float4 pos : POSITION; float2 uv : TEXCOORD0; };\n"
    "VertData MeshVertex(VertData v) { v.pos = mul(float4(v.pos.xyz, 1.0), ViewProj); return v; }\n"
    "float determinant(float2 u, float2 v) { return u.x*v.y - u.y*v.x; }\n"
    "float3 meshWeights(float2 p, float2 a, float2 b, float2 c) {\n"
    "    float denom = max(determinant(b-a, c-a), 0.000001);\n"
    "    float u = determinant(p-a, c-a) / denom;\n"
    "    float v = determinant(b-a, p-a) / denom;\n"
    "    return float3(1.0-u-v, u, v);\n"
    "}\n"
    "bool crosses(float2 p, float2 a, float2 b) {\n"
    "    if ((a.y > p.y) == (b.y > p.y)) return false;\n"
    "    return p.x < (b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x;\n"
    "}\n"
    "float4 TestCard(float2 uv) {\n"
    "    if (uv.x < 0.006 || uv.x > 0.994 || uv.y < 0.01 || uv.y > 0.99) return float4(1,1,1,1);\n"
    "    if (uv.y > 0.78) {\n"
    "        if (uv.x < 0.167) return float4(1,0,0,1);\n"
    "        if (uv.x < 0.333) return float4(0,1,0,1);\n"
    "        if (uv.x < 0.500) return float4(0,0,1,1);\n"
    "        if (uv.x < 0.667) return float4(1,1,0,1);\n"
    "        if (uv.x < 0.833) return float4(0,1,1,1);\n"
    "        return float4(1,0,1,1);\n"
    "    }\n"
    "    if (abs(uv.x-.5)<.004 || abs(uv.y-.5)<.006) return float4(1,.7,0,1);\n"
    "    if (frac(uv.x*16.0)<.045 || frac(uv.y*12.0)<.055) return float4(.78,.78,.78,1);\n"
    "    return float4(.04,.04,.04,1);\n"
    "}\n"
    "float4 RegionPixel(float2 uv) {\n"
    "    if (testOn > .5) return TestCard(uv);\n"
    "    return image.Sample(linearClamp, uv);\n"
    "}\n"
    "float4 MeshPixel(VertData v) : TARGET {\n"
    "    if (maskOn > .5) {\n"
    "        bool inside = crosses(v.uv,m0,m1) != crosses(v.uv,m1,m2);\n"
    "        inside = inside != crosses(v.uv,m2,m3); inside = inside != crosses(v.uv,m3,m4);\n"
    "        inside = inside != crosses(v.uv,m4,m5); inside = inside != crosses(v.uv,m5,m6);\n"
    "        inside = inside != crosses(v.uv,m6,m7); inside = inside != crosses(v.uv,m7,m0);\n"
    "        if (!inside) return float4(0,0,0,0);\n"
    "    }\n"
    "    float2 uv0=float2(0.0,0.0), uv1=float2(0.5,0.0), uv2=float2(1.0,0.0);\n"
    "    float2 uv3=float2(0.0,0.5), uv4=float2(0.5,0.5), uv5=float2(1.0,0.5);\n"
    "    float2 uv6=float2(0.0,1.0), uv7=float2(0.5,1.0), uv8=float2(1.0,1.0);\n"
    "    float3 weights;\n"
    VJ_TRI(0, 1, 4) VJ_TRI(0, 4, 3) VJ_TRI(1, 2, 5) VJ_TRI(1, 5, 4)
    VJ_TRI(3, 4, 7) VJ_TRI(3, 7, 6) VJ_TRI(4, 5, 8) VJ_TRI(4, 8, 7)
    "    return float4(0.0, 0.0, 0.0, 0.0);\n}\n"
    "technique Draw { pass { vertex_shader=MeshVertex(v); pixel_shader=MeshPixel(v); } }\n";
#undef VJ_TRI

static void vj_mesh_defaults(void *settings) {
    for (unsigned i = 0; i < 9; i++) {
        char key[] = {'x', '0' + i, 0};
        mesh_api.set_default(settings, key, (i % 3) / 2.0);
        key[0] = 'y';
        mesh_api.set_default(settings, key, (i / 3) / 2.0);
    }
}

static void vj_mesh_update(void *data, void *settings) {
    struct vj_mesh *mesh = data;
    AcquireSRWLockExclusive(&mesh->lock);
    for (unsigned i = 0; i < 9; i++) {
        char key[] = {'x', '0' + i, 0};
        mesh->points[i].x = (float)mesh_api.get_double(settings, key);
        key[0] = 'y';
        mesh->points[i].y = (float)mesh_api.get_double(settings, key);
    }
    mesh->mask_on = (float)mesh_api.get_double(settings, "mask_on");
    mesh->test_on = (float)mesh_api.get_double(settings, "test_on");
    for (unsigned i = 0; i < 8; i++) {
        char key[] = {'m', 'x', '0' + i, 0};
        mesh->mask[i].x = (float)mesh_api.get_double(settings, key);
        key[1] = 'y';
        mesh->mask[i].y = (float)mesh_api.get_double(settings, key);
    }
    ReleaseSRWLockExclusive(&mesh->lock);
}

static void *vj_mesh_effect(void) {
    char *error = NULL;
    void *effect = mesh_api.create_effect(mesh_shader, "tblink_vj_mesh.effect", &error);
    if (error) {
        mesh_api.log(100, "[TBLINK VJ] %s", error);
        mesh_api.release(error);
    }
    return effect;
}

static void *vj_mesh_create(void *settings, void *source) {
    struct vj_mesh *mesh = calloc(1, sizeof(*mesh));
    if (!mesh) return NULL;
    mesh->source = source;
    InitializeSRWLock(&mesh->lock);
    mesh_api.enter_graphics();
    mesh->effect = vj_mesh_effect();
    if (mesh->effect) {
        for (unsigned i = 0; i < 9; i++) {
            const char name[] = {'p', '0' + i, 0};
            mesh->params[i] = mesh_api.get_param(mesh->effect, name);
        }
        for (unsigned i = 0; i < 8; i++) {
            const char name[] = {'m', '0' + i, 0};
            mesh->mask_params[i] = mesh_api.get_param(mesh->effect, name);
        }
        mesh->mask_on_param = mesh_api.get_param(mesh->effect, "maskOn");
        mesh->test_on_param = mesh_api.get_param(mesh->effect, "testOn");
    }
    mesh_api.leave_graphics();
    if (!mesh->effect) { free(mesh); return NULL; }
    vj_mesh_update(mesh, settings);
    return mesh;
}

static void vj_mesh_destroy(void *data) {
    struct vj_mesh *mesh = data;
    mesh_api.enter_graphics();
    mesh_api.destroy_effect(mesh->effect);
    mesh_api.leave_graphics();
    free(mesh);
}

static void vj_mesh_render(void *data, void *effect) {
    (void)effect;
    struct vj_mesh *mesh = data;
    if (!mesh_api.filter_begin(mesh->source, 3 /* GS_RGBA */, 0 /* OBS_NO_DIRECT_RENDERING */)) return;
    AcquireSRWLockShared(&mesh->lock);
    for (unsigned i = 0; i < 9; i++) mesh_api.set_point(mesh->params[i], &mesh->points[i]);
    for (unsigned i = 0; i < 8; i++) mesh_api.set_point(mesh->mask_params[i], &mesh->mask[i]);
    mesh_api.set_float(mesh->mask_on_param, mesh->mask_on);
    mesh_api.set_float(mesh->test_on_param, mesh->test_on);
    ReleaseSRWLockShared(&mesh->lock);
    mesh_api.filter_end(mesh->source, mesh->effect, 0, 0);
}

static const char *vj_mesh_name(void *data) { (void)data; return "TBLINK VJ Mesh"; }

static void register_vj_mesh(HMODULE obs) {
#define VJ_API(field, symbol) mesh_api.field = (void *)GetProcAddress(obs, #symbol); if (!mesh_api.field) return
    VJ_API(register_source, obs_register_source_s);
    VJ_API(get_double, obs_data_get_double);
    VJ_API(set_default, obs_data_set_default_double);
    VJ_API(enter_graphics, obs_enter_graphics);
    VJ_API(leave_graphics, obs_leave_graphics);
    VJ_API(create_effect, gs_effect_create);
    VJ_API(destroy_effect, gs_effect_destroy);
    VJ_API(get_param, gs_effect_get_param_by_name);
    VJ_API(set_point, gs_effect_set_vec2);
    VJ_API(set_float, gs_effect_set_float);
    VJ_API(filter_begin, obs_source_process_filter_begin);
    VJ_API(filter_end, obs_source_process_filter_end);
    VJ_API(release, bfree);
    VJ_API(log, blog);
#undef VJ_API
    mesh_api.enter_graphics();
    void *effect = vj_mesh_effect();
    if (effect) mesh_api.destroy_effect(effect);
    mesh_api.leave_graphics();
    if (!effect) return;
    struct vj_source_info info = {
        .id = "tblink_vj_mesh", .type = 1 /* OBS_SOURCE_TYPE_FILTER */, .output_flags = 1 /* OBS_SOURCE_VIDEO */,
        .get_name = vj_mesh_name, .create = vj_mesh_create, .destroy = vj_mesh_destroy,
        .get_defaults = vj_mesh_defaults, .update = vj_mesh_update, .video_render = vj_mesh_render,
    };
    mesh_api.register_source(&info, sizeof(info));
    info.id = "tblink_vj_region";
    mesh_api.register_source(&info, sizeof(info));
}
