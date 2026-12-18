/* SPDX-License-Identifier: GPL-2.0-or-later
 * Private DirectML session. Only the worker touches ORT. The graphics thread
 * never waits for inference or for a buffer held by the worker. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <math.h>
#include <stdio.h>
#include "onnxruntime_c_api.h"
#include "vision.h"

#ifdef VISION_TEST
#define report(msg) fprintf(stderr, "%s\n", msg)
#else
extern void blog(int level, const char *, ...);
#define report(msg) blog(100, "[TBLINK] Pose: %s", msg)
#endif
static HMODULE ort;
static const OrtApi *api;
static OrtEnv *env;
static OrtSession *detector, *landmarks;
static OrtMemoryInfo *cpu;
static float tensor[256*256*3];
static bool good(OrtStatus *status)
{
    if (!status) return true;
    report(api->GetErrorMessage(status));
    api->ReleaseStatus(status);
    return false;
}
static bool load_model(HMODULE self, int id, OrtSessionOptions *opts, OrtSession **session)
{
    HRSRC res = FindResourceW(self, MAKEINTRESOURCEW(id), MAKEINTRESOURCEW(10));
    void *memory = res ? LockResource(LoadResource(self, res)) : NULL;
    return memory && good(api->CreateSessionFromArray(env, memory, SizeofResource(self, res), opts, session));
}
static bool init(void)
{
    HMODULE self;
    wchar_t file[32768];
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                            (LPCWSTR)&init, &self)) return false;
    DWORD len = GetModuleFileNameW(self, file, 32768);
    if (!len || len > 32730 || !wcsrchr(file,L'\\')) return false;
    wcscpy(wcsrchr(file,L'\\') + 1, L"tblink-vision.tbdll");
    ort = LoadLibraryExW(file, NULL, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!ort) return false;
    const OrtApiBase *(ORT_API_CALL *base)(void) = (void *)GetProcAddress(ort,"OrtGetApiBase");
    OrtStatus *(ORT_API_CALL *dml)(OrtSessionOptions *,int) = (void *)GetProcAddress(ort,"OrtSessionOptionsAppendExecutionProvider_DML");
    if (!base || !dml || !(api=base()->GetApi(ORT_API_VERSION))) return false;
    OrtSessionOptions *opts = NULL;
    bool ok = good(api->CreateEnv(ORT_LOGGING_LEVEL_ERROR,"tblink",&env)) &&
        good(api->CreateSessionOptions(&opts)) && good(api->DisableMemPattern(opts)) &&
        good(api->SetSessionExecutionMode(opts, ORT_SEQUENTIAL)) &&
        good(api->SetIntraOpNumThreads(opts,1)) && good(dml(opts,0)) &&
        good(api->CreateCpuMemoryInfo(OrtArenaAllocator,OrtMemTypeDefault,&cpu)) &&
        load_model(self,101,opts,&detector) && load_model(self,102,opts,&landmarks);
    if (opts) api->ReleaseSessionOptions(opts);
    return ok;
}
static void unload(void)
{
    if (landmarks) api->ReleaseSession(landmarks);
    if (detector) api->ReleaseSession(detector);
    if (cpu) api->ReleaseMemoryInfo(cpu);
    if (env) api->ReleaseEnv(env);
    if (ort) FreeLibrary(ort);
}

static bool run(bool detect, float **outputs)
{
    const char *input = detect ? "input_1:0" : "input_1";
    const int64_t dims[] = {1,detect?3:256,detect?224:256,detect?224:3};
    const char *names[] = { detect ? "Identity:0" : "Identity", detect ? "Identity_1:0" : "Identity_1", "Identity_2" };
    const size_t counts[] = {detect?2254*12:195,detect?2254:1,256*256};
    OrtValue *in = NULL, *out[3] = {0};
    size_t n = detect?2:3;
    bool ok = good(api->CreateTensorWithDataAsOrtValue(cpu, tensor, sizeof(tensor), dims, 4,
                   ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &in)) &&
        good(api->Run(detect ? detector : landmarks, NULL, &input, (const OrtValue *const *)&in, 1, names, n, out));
    for (size_t i=0; i<n; i++) {
        float *data = NULL;
        if (ok && (ok=good(api->GetTensorMutableData(out[i],(void **)&data))))
            memcpy(outputs[i],data,counts[i]*sizeof(float));
        if (out[i]) api->ReleaseValue(out[i]);
    }
    if (in) api->ReleaseValue(in);
    return ok;
}
// Coordinates in a square letterbox. Do not stretch tall performers to the model aspect.
static int pixel(float x, float y, float w, float h)
{
    x = ((x-.5f)/w+.5f)*SIDE;
    y = ((y-.5f)/h+.5f)*SIDE;
    if (!(x>=0 && x<SIDE && y>=0 && y<SIDE)) return -1;
    return ((int)y*SIDE+(int)x)*4;
}
struct candidate { float x,y,r,score,dx,dy; };
static int rank(const void *a,const void *b)
{
    float d=((const struct candidate *)b)->score-((const struct candidate *)a)->score;
    return (d>0)-(d<0);
}

struct wrist_track { float x,y; int side; };
static struct wrist_track wrists[12];
static int tracked;
static bool infer(const struct pose_input *image, struct pose_result *result)
{
    static float offsets[2254*12], scores[2254], mask[256*256], pose[195], confidence;
    static struct candidate found[2254];
    float w=fminf(1,image->aspect), h=fminf(1,1/image->aspect);
    for (int y=0; y<224; y++) for (int x=0; x<224; x++) {
        int src=pixel((x+.5f)/224,(y+.5f)/224,w,h);
        for (int c=0;c<3;c++) tensor[c*224*224+y*224+x]=src<0?0:image->rgba[src+c]/127.5f-1;
    }
    if (!run(true,(float *[]){offsets,scores})) return false;
    int n=0;
    for (int i=0; i<2254; i++) {
        if (scores[i]<-.5f) continue;
        int grid=i<1568?28:i<1960?14:7;
        int cell=i<1568?i/2:i<1960?(i-1568)/2:(i-1960)/6;
        float *d=offsets+i*12+4;
        float x=((cell%grid)+.5f)/grid+d[0]/224, y=((cell/grid)+.5f)/grid+d[1]/224;
        float dx=(d[2]-d[0])/224, dy=(d[3]-d[1])/224, r=hypotf(dx,dy);
        if (r>.045f && r<1.6f) found[n++]=(struct candidate){x,y,r,scores[i],-dy/r,dx/r};
    }
    qsort(found,n,sizeof(*found),rank);
    memset(result,0,sizeof(*result));
    tracked=0;
    int used=0;
    for (int i=0; i<n && used<6; i++) {
        struct candidate a=found[i];
        bool dup=false;
        for (int j=0; j<used; j++) {
            if (hypotf(a.x-found[j].x,a.y-found[j].y)<.48f*fminf(a.r,found[j].r)) dup=true;
        }
        if (dup) continue;
        found[used++]=a;
        for (int y=0;y<256;y++) for(int x=0;x<256;x++) {
            float u=(x-127.5f)*a.r/128, v=(y-127.5f)*a.r/128;
            int src=pixel(a.x+u*a.dx-v*a.dy,a.y+u*a.dy+v*a.dx,w,h);
            for(int c=0;c<3;c++) tensor[(y*256+x)*3+c]=src<0?0:image->rgba[src+c]/255.f;
        }
        if (!run(false,(float *[]){pose,&confidence,mask})) return false;
        if (confidence<.55f) continue;
        result->people++;
        for(int y=0;y<SIDE;y++) for(int x=0;x<SIDE;x++) {
            float u=(((x+.5f)/SIDE-.5f)*w+.5f-a.x)*128/a.r;
            float v=(((y+.5f)/SIDE-.5f)*h+.5f-a.y)*128/a.r;
            int px=(int)floorf(128+u*a.dx+v*a.dy), py=(int)floorf(128+v*a.dx-u*a.dy);
            if ((unsigned)px>=256 || (unsigned)py>=256) continue;
            float value=mask[py*256+px];
            if (value<-5) continue;
            uint8_t *p=&result->rgba[(y*SIDE+x)*4];
            p[0]=(uint8_t)fmaxf(p[0],255.f/(1+expf(-value)));
        }
        for (int k=15;k<=16;k++) {
            float *pt=pose+k*5;
            if (pt[3]<0 || pt[4]<0) continue;
            float u=(pt[0]-128)*a.r/128, v=(pt[1]-128)*a.r/128;
            int pos=pixel(a.x+u*a.dx-v*a.dy,a.y+u*a.dy+v*a.dx,w,h);
            if (pos<0) continue;
            int cx=pos/4%SIDE,cy=pos/4/SIDE;
            wrists[tracked++]=(struct wrist_track){(float)cx,(float)cy,k};
            for(int y=cy-14;y<=cy+14;y++) for(int x=cx-14;x<=cx+14;x++) {
                if ((unsigned)x>=SIDE || (unsigned)y>=SIDE) continue;
                float dx=(x-cx)*w,dy=(y-cy)*h;
                result->rgba[(y*SIDE+x)*4+1]=(uint8_t)(255*expf(-(dx*dx+dy*dy)/14));
            }
        }
    }
    return true;
}

struct pose_task {
    LONG refs;
    struct wrist_track tracks[12];
    int tracked;
    uint64_t last;
    SRWLOCK lock;
    struct pose_result result;
    uint64_t stamp;
    bool fresh;
};
static struct pose_input pending;
static struct pose_result completed;
static struct pose_task *owner;
static SRWLOCK submit=SRWLOCK_INIT;
static HANDLE thread,event;
static volatile LONG stopping,failed;
static uint64_t timestamp;
struct pose_task *pose_create(void)
{
    struct pose_task *job=calloc(1,sizeof(*job));
    if (job) job->refs=1;
    return job;
}
void pose_release(struct pose_task *job)
{
    if (job && !InterlockedDecrement(&job->refs)) free(job);
}
// Bind each wrist to at most one previous observation. Cut the line on
// occlusion, a long delay, a large jump, or an ambiguous crossing.
static void track_wrists(struct pose_task *job,uint64_t stamp)
{
    if(stamp-job->last<125000000ULL) for(int i=0;i<tracked;i++) {
        int best=-1;
        float nearDist=54,second=54;
        struct wrist_track a=wrists[i];
        for(int j=0;j<job->tracked;j++) {
            struct wrist_track b=job->tracks[j];
            if(b.side!=a.side) continue;
            float distance=hypotf(b.x-a.x,b.y-a.y);
            if(distance<nearDist) { second=nearDist; nearDist=distance; best=j; }
            else if(distance<second) second=distance;
        }
        if(best<0 || second<nearDist*1.4f) continue;
        struct wrist_track b=job->tracks[best];
        job->tracks[best].side=-1;
        for(float t=0;t<nearDist;t+=1.f) {
            int x=(int)(a.x+(b.x-a.x)*t/nearDist),y=(int)(a.y+(b.y-a.y)*t/nearDist);
            for(int v=y-5;v<=y+5;v++) for(int u=x-5;u<=x+5;u++) {
                if((unsigned)u>=SIDE || (unsigned)v>=SIDE) continue;
                uint8_t *level=&completed.rgba[(v*SIDE+u)*4+1];
                *level=(uint8_t)fmaxf(*level,210.f*expf(-((u-x)*(u-x)+(v-y)*(v-y))/9.f));
            }
        }
    }
    job->last=stamp;
    job->tracked=tracked;
    memcpy(job->tracks,wrists,tracked*sizeof(*wrists));
}
static DWORD WINAPI worker(void *unused)
{
    (void)unused;
    if (!init()) {
        report("DirectML startup failed");
        InterlockedExchange(&failed,1);
    }
    for (;;) {
        WaitForSingleObject(event,INFINITE);
        AcquireSRWLockExclusive(&submit);
        struct pose_task *job=owner;
        uint64_t stamp=timestamp;
        ReleaseSRWLockExclusive(&submit);
        if (job && !failed) {
            if (!infer(&pending,&completed)) InterlockedExchange(&failed,1);
            else {
                track_wrists(job,stamp);
                AcquireSRWLockExclusive(&job->lock);
                job->result=completed;
                job->stamp=stamp;
                job->fresh=true;
                ReleaseSRWLockExclusive(&job->lock);
            }
        }
        AcquireSRWLockExclusive(&submit);
        pose_release(owner);
        owner=NULL;
        ReleaseSRWLockExclusive(&submit);
        if (InterlockedCompareExchange(&stopping,0,0)) break;
    }
    unload();
    return 0;
}
bool pose_send(struct pose_task *job,struct pose_input *input,uint64_t stamp)
{
    if (!job || failed || !TryAcquireSRWLockExclusive(&submit)) return false;
    if (!thread) {
        event=CreateEventW(NULL,FALSE,FALSE,NULL);
        if (event) thread=CreateThread(NULL,0,worker,NULL,0,NULL);
        if (!thread) { report("Worker unavailable"); InterlockedExchange(&failed,1); }
    }
    bool sent=thread && !owner;
    if (sent) {
        pending=*input;
        timestamp=stamp;
        owner=job;
        InterlockedIncrement(&owner->refs);
        SetEvent(event);
    }
    ReleaseSRWLockExclusive(&submit);
    return sent;
}
int pose_read(struct pose_task *job,struct pose_result *out,uint64_t *stamp)
{
    if (!job || InterlockedCompareExchange(&failed,0,0)) return -1;
    if (!TryAcquireSRWLockExclusive(&job->lock)) return 0;
    bool ok=job->fresh;
    if (ok) {
        *out=job->result;
        *stamp=job->stamp;
        job->fresh=false;
    }
    ReleaseSRWLockExclusive(&job->lock);
    return ok?1:0;
}
void pose_shutdown(void)
{
    InterlockedExchange(&stopping,1);
    if (thread) {
        SetEvent(event);
        WaitForSingleObject(thread,INFINITE);
        CloseHandle(thread);
    }
    if (event) CloseHandle(event);
}

#ifdef VISION_TEST
int main(int argc, char **argv)
{
    if (!init()) return 1;
    pending.aspect=1;
    if (argc>1) {
        FILE *input=fopen(argv[1],"rb");
        if (!input || fread(pending.rgba,1,BYTES,input)!=BYTES) return 2;
        fclose(input);
    }
    for (int i=0;i<4;i++) {
        LARGE_INTEGER start,stop,freq;
        QueryPerformanceFrequency(&freq);
        QueryPerformanceCounter(&start);
        if (!infer(&pending,&completed)) return 3;
        QueryPerformanceCounter(&stop);
        unsigned pixels=0,hands=0;
        for(int j=0;j<SIDE*SIDE;j++) {
            pixels+=completed.rgba[j*4]>127;
            hands+=completed.rgba[j*4+1]>127;
        }
        printf("people=%d mask=%u wrists=%u time=%.2f ms\n",completed.people,pixels,hands,(stop.QuadPart-start.QuadPart)*1000.0/freq.QuadPart);
    }
    unload();
    return 0;
}
#endif
