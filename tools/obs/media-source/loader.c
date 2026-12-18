/* SPDX-License-Identifier: GPL-2.0-or-later */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdbool.h>
#include <stdint.h>
#include <wchar.h>

static HMODULE backend;

__declspec(dllexport) void obs_module_set_pointer(void *module) { (void)module; }
__declspec(dllexport) uint32_t obs_module_ver(void)
{
    HMODULE obs = GetModuleHandleW(L"obs.dll");
    uint32_t (*version)(void) = obs ? (void *)GetProcAddress(obs, "obs_get_version") : NULL;
    return version ? version() : 0;
}
__declspec(dllexport) const char *obs_module_name(void) { return "TBLINK video source"; }
__declspec(dllexport) const char *obs_module_description(void) { return "Frame-accurate local video for TBLINK"; }

__declspec(dllexport) bool obs_module_load(void)
{
    // ProgramData is shared by side-by-side OBS installations. Only the private
    // backend imports the FFmpeg 62 ABI; older OBS can load this front end.
    if (obs_module_ver() >> 24 < 32) return true;
    HMODULE self;
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                            (LPCWSTR)&obs_module_load, &self)) return false;
    wchar_t path[32768];
    DWORD used = GetModuleFileNameW(self, path, sizeof(path) / sizeof(*path));
    if (!used || used >= sizeof(path) / sizeof(*path)) return false;
    wchar_t *file = wcsrchr(path, L'\\');
    const wchar_t name[] = L"tblink-media-ffmpeg62.tbdll";
    if (!file || (size_t)(file + 1 - path) + sizeof(name) / sizeof(*name) > sizeof(path) / sizeof(*path)) return false;
    wcscpy(file + 1, name);
    DWORD previous_mode;
    bool changed_mode = SetThreadErrorMode(SEM_FAILCRITICALERRORS | SEM_NOOPENFILEERRORBOX, &previous_mode);
    backend = LoadLibraryExW(path, NULL, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_APPLICATION_DIR |
                                          LOAD_LIBRARY_SEARCH_SYSTEM32);
    DWORD error = backend ? 0 : GetLastError();
    if (changed_mode) SetThreadErrorMode(previous_mode, NULL);
    if (!backend) {
        void (*log)(int, const char *, ...) = (void *)GetProcAddress(GetModuleHandleW(L"obs.dll"), "blog");
        if (log) log(200, "[TBLINK] Video source unavailable for this FFmpeg installation (Win32 %lu)", error);
        return true;
    }
    void (*register_source)(void) = (void *)GetProcAddress(backend, "tblink_media_register");
    if (!register_source) { FreeLibrary(backend); backend = NULL; return false; }
    register_source();
    return true;
}

__declspec(dllexport) void obs_module_unload(void)
{
    if (backend) {
        void (*release)(void) = (void *)GetProcAddress(backend, "tblink_particles_release");
        if (release) release();
        void (*stop)(void) = (void *)GetProcAddress(backend, "dance_stop");
        if (stop) stop();
        FreeLibrary(backend);
        backend = NULL;
    }
}
