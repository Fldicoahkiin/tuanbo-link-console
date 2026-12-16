// Use the original libobs raw video callback shared by the supported OBS versions.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <sddl.h>
#include <stdint.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
struct video_data { uint8_t *data[8]; uint32_t linesize[8]; uint64_t timestamp; };
struct video_scale_info { int format; uint32_t width, height; int range, colorspace; };
struct obs_video_info { const char *graphics_module; uint32_t fps_num, fps_den, base_width, base_height, output_width, output_height; int output_format; uint32_t adapter; bool gpu_conversion; int colorspace, range, scale_type; };
typedef void (*frame_callback)(void *, struct video_data *);
static void (*add_video)(const struct video_scale_info *, frame_callback, void *);
static void (*remove_video)(frame_callback, void *);
static bool (*video_info)(struct obs_video_info *);
static uint32_t (*get_version)(void);
static HANDLE worker, ready, stopped;
static volatile LONG stopping;
static CRITICAL_SECTION lock;
static uint8_t *latest;
static uint32_t width, height, sequence;
static uint64_t timestamp;
static void on_frame(void *unused, struct video_data *frame) {
    (void)unused;
    if (!TryEnterCriticalSection(&lock)) return;
    if (latest && frame->data[0] && frame->linesize[0] >= width * 4) {
        uint8_t *pixels = latest + 32;
        if (frame->linesize[0] == width * 4) memcpy(pixels, frame->data[0], (size_t)height * width * 4);
        else for (uint32_t y = 0; y < height; y++) memcpy(pixels + y * width * 4, frame->data[0] + y * frame->linesize[0], width * 4);
        sequence++; timestamp = frame->timestamp; SetEvent(ready);
    }
    LeaveCriticalSection(&lock);
}
static const DWORD transfer_timeout_ms = 2000;
static bool transfer(HANDLE pipe, void *bytes, DWORD size, bool writing, DWORD timeout_ms) {
    while (size && !stopping) {
        OVERLAPPED op = {0}; op.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
        if (!op.hEvent) return false;
        DWORD count = 0;
        BOOL done = writing ? WriteFile(pipe, bytes, size, &count, &op) : ReadFile(pipe, bytes, size, &count, &op);
        if (!done && GetLastError() == ERROR_IO_PENDING) {
            HANDLE events[2] = {stopped, op.hEvent};
            if (WaitForMultipleObjects(2, events, FALSE, timeout_ms) != WAIT_OBJECT_0 + 1) CancelIoEx(pipe, &op);
            done = GetOverlappedResult(pipe, &op, &count, TRUE);
        }
        CloseHandle(op.hEvent);
        if (!done || !count) return false;
        bytes = (uint8_t *)bytes + count; size -= count;
    }
    return size == 0;
}
static bool connect_client(HANDLE pipe) {
    OVERLAPPED op = {0}; op.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
    if (!op.hEvent) return false;
    BOOL done = ConnectNamedPipe(pipe, &op); DWORD count;
    DWORD error = GetLastError();
    if (!done && error == ERROR_PIPE_CONNECTED) done = TRUE;
    else if (!done && error == ERROR_IO_PENDING) {
        HANDLE events[2] = {stopped, op.hEvent};
        if (WaitForMultipleObjects(2, events, FALSE, INFINITE) != WAIT_OBJECT_0 + 1) CancelIoEx(pipe, &op);
        done = GetOverlappedResult(pipe, &op, &count, TRUE);
    }
    CloseHandle(op.hEvent); return done && !stopping;
}
/* OBS started as administrator owns its objects through the Administrators group, so
 * OWNER RIGHTS alone refuses a normal-privilege console of the same Windows user.
 * Admit that user's SID as well; other users and remote clients stay refused. */
static bool pipe_security(PSECURITY_DESCRIPTOR *descriptor) {
    HANDLE token = NULL;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return false;
    bool built = false;
    DWORD size = 0;
    GetTokenInformation(token, TokenUser, NULL, 0, &size);
    TOKEN_USER *user = size ? malloc(size) : NULL;
    wchar_t *sid = NULL;
    if (user && GetTokenInformation(token, TokenUser, user, size, &size) && ConvertSidToStringSidW(user->User.Sid, &sid)) {
        wchar_t sddl[256];
        int written = swprintf(sddl, 256, L"D:P(A;;GA;;;OW)(A;;GA;;;%ls)(A;;GA;;;SY)", sid);
        built = written > 0 && written < 256 && ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, SDDL_REVISION_1, descriptor, NULL);
    }
    if (sid) LocalFree(sid);
    free(user); CloseHandle(token);
    return built;
}
/* Sized ACKs are in units of 32 physical pixels. ACK 1 keeps the current
 * dimensions, including for clients predating size negotiation. */
static bool start_frames(struct obs_video_info *info, unsigned edge, uint8_t **packet) {
    uint32_t longest = info->output_width > info->output_height ? info->output_width : info->output_height;
    double ratio = edge < longest ? (double)edge / longest : 1;
    width = ((uint32_t)(info->output_width * ratio) + 1) & ~1u;
    height = ((uint32_t)(info->output_height * ratio) + 1) & ~1u;
    if (width < 2 || height < 2) return false;
    size_t size = 32 + (size_t)width * height * 4;
    latest = malloc(size);
    *packet = malloc(size);
    if (!latest || !*packet) { free(latest); latest = NULL; free(*packet); *packet = NULL; return false; }
    ResetEvent(ready);
    struct video_scale_info conversion = {6, width, height, 0, 0}; // VIDEO_FORMAT_RGBA
    add_video(&conversion, on_frame, NULL);
    return true;
}
static void stop_frames(uint8_t **packet) {
    remove_video(on_frame, NULL);
    EnterCriticalSection(&lock); free(latest); latest = NULL; LeaveCriticalSection(&lock);
    free(*packet); *packet = NULL;
}
static DWORD WINAPI serve(void *unused) {
    (void)unused;
    wchar_t name[128]; swprintf(name, 128, L"\\\\.\\pipe\\tblink-obs-preview-%lu", GetCurrentProcessId());
    PSECURITY_DESCRIPTOR descriptor = NULL;
    if (!pipe_security(&descriptor)) return 1;
    SECURITY_ATTRIBUTES security = {sizeof(security), descriptor, FALSE};
    while (!stopping) {
        HANDLE pipe = CreateNamedPipeW(name, PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED, PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, 1, 65536, 64, 0, &security);
        if (pipe == INVALID_HANDLE_VALUE) break;
        if (!connect_client(pipe)) { CloseHandle(pipe); continue; }
        struct obs_video_info info = {0};
        if (stopping || !video_info(&info) || !info.output_width || !info.output_height) { CloseHandle(pipe); continue; }
        unsigned edge = 960;
        uint8_t *packet = NULL;
        sequence = 0;
        if (!start_frames(&info, edge, &packet)) { CloseHandle(pipe); continue; }
        uint32_t delivered = 0;
        while (!stopping) {
            if (WaitForSingleObject(ready, 2000) != WAIT_OBJECT_0) break;
            EnterCriticalSection(&lock);
            if (sequence == delivered) { LeaveCriticalSection(&lock); continue; }
            delivered = sequence;
            uint32_t length = width * height * 4;
            uint32_t header[6] = {0x31504254, width, height, width * 4, length, 0x80000000u | sequence};
            /* OBS can write the next frame while the pipe sends this one. */
            uint8_t *spare = packet; packet = latest; latest = spare;
            memcpy(packet, header, 24); memcpy(packet + 24, &timestamp, 8);
            LeaveCriticalSection(&lock);
            if (!transfer(pipe, packet, length + 32, true, transfer_timeout_ms)) break;
            /* The ACK requests the next frame. The canvas may stay idle between requests.
             * A closed client or the module's stop event still ends this read. */
            uint8_t ack;
            if (!transfer(pipe, &ack, 1, false, INFINITE)) break;
            if (ack == 1) continue;
            if (ack < 6 || ack > 30) break;
            unsigned requested = (unsigned)ack * 32;
            if (requested != edge) {
                stop_frames(&packet);
                edge = requested;
                if (!start_frames(&info, edge, &packet)) break;
            }
        }
        if (packet) stop_frames(&packet);
        DisconnectNamedPipe(pipe); CloseHandle(pipe);
    }
    LocalFree(descriptor);
    return 0;
}
#include "seek.h"
#include "vj-mesh.h"
__declspec(dllexport) void obs_module_set_pointer(void *module) { (void)module; }
__declspec(dllexport) uint32_t obs_module_ver(void) { HMODULE obs = GetModuleHandleW(L"obs.dll"); get_version = (void *)GetProcAddress(obs, "obs_get_version"); return get_version ? get_version() : 0; }
__declspec(dllexport) const char *obs_module_name(void) { return "TBLINK realtime preview"; }
__declspec(dllexport) const char *obs_module_description(void) { return "Local rendered-frame preview transport"; }
__declspec(dllexport) bool obs_module_load(void) {
    HMODULE obs = GetModuleHandleW(L"obs.dll");
    add_video = (void *)GetProcAddress(obs, "obs_add_raw_video_callback");
    remove_video = (void *)GetProcAddress(obs, "obs_remove_raw_video_callback");
    video_info = (void *)GetProcAddress(obs, "obs_get_video_info");
    if (!add_video || !remove_video || !video_info || !load_seek(obs)) return false;
    InitializeCriticalSection(&lock); ready = CreateEventW(NULL, FALSE, FALSE, NULL);
    if (!ready) { DeleteCriticalSection(&lock); return false; }
    stopped = CreateEventW(NULL, TRUE, FALSE, NULL);
    if (!stopped) { CloseHandle(ready); DeleteCriticalSection(&lock); return false; }
    stopping = 0; worker = CreateThread(NULL, 0, serve, NULL, 0, NULL);
    if (!worker) { CloseHandle(stopped); CloseHandle(ready); DeleteCriticalSection(&lock); return false; }
    seek_add_tick(seek_tick, NULL);
    for (unsigned i = 0; i < SEEK_WORKERS; i++) {
        seek_workers[i] = CreateThread(NULL, 0, serve_seek, NULL, 0, NULL);
        if (!seek_workers[i]) {
            InterlockedExchange(&stopping, 1); SetEvent(stopped);
            for (unsigned j = 0; j < i; j++) { WaitForSingleObject(seek_workers[j], INFINITE); CloseHandle(seek_workers[j]); }
            seek_remove_tick(seek_tick, NULL);
            WaitForSingleObject(worker, INFINITE); CloseHandle(worker); CloseHandle(stopped); CloseHandle(ready); DeleteCriticalSection(&lock); return false;
        }
    }
    register_vj_mesh(obs);
    return true;
}
__declspec(dllexport) void obs_module_unload(void) {
    InterlockedExchange(&stopping, 1); SetEvent(ready); SetEvent(stopped);
    WaitForSingleObject(worker, INFINITE);
    for (unsigned i = 0; i < SEEK_WORKERS; i++) { WaitForSingleObject(seek_workers[i], INFINITE); CloseHandle(seek_workers[i]); }
    seek_remove_tick(seek_tick, NULL); CloseHandle(worker); CloseHandle(ready); CloseHandle(stopped); DeleteCriticalSection(&lock);
}
