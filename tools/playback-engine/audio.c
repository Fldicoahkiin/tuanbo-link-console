#define INITGUID
#include "engine.h"
#include <avrt.h>
#include <string.h>

static void seek_locked(UINT64 frame) {
  engine.origin = frame; engine.loaded = engine.consumed = engine.submitted = 0;
  engine.position_ms = (double)frame * 1000.0 / engine.rate;
  engine.clock_qpc = 0; engine.starved = FALSE; engine.read_error = S_OK;
  engine.envelope.from = engine.envelope.to; engine.envelope.frames = 0;
  memset(engine.monitor, 0, sizeof(engine.monitor)); engine.monitor_at = 0;
  engine.epoch++; SetEvent(engine.data_wake);
}
static void release_locked(void) {
  if (engine.client) IAudioClient_Stop(engine.client);
  if (engine.clock) IAudioClock_Release(engine.clock);
  if (engine.render) IAudioRenderClient_Release(engine.render);
  if (engine.client) IAudioClient_Release(engine.client);
  engine.clock = NULL; engine.render = NULL; engine.client = NULL;
  engine.state = EMPTY; engine.epoch++;
}
/* The command thread owns the unstarted endpoint and the first two seconds of unscaled stereo PCM. */
static IAudioClient *spare_client;
static LPWSTR spare_id;
static UINT32 spare_rate, spare_buffer_frames, spare_frames;
static UINT64 spare_frequency, spare_start, spare_base;
static IAudioRenderClient *spare_render;
static IAudioClock *spare_clock;
static BY_HANDLE_FILE_INFORMATION spare_info;
static wchar_t spare_path[4096];
static int16_t spare_samples[48000 * 2 * 2];

HRESULT audio_standby_pcm(const wchar_t *path, UINT32 rate, double base_ms, double start_ms, double end_ms) {
  spare_frames = 0;
  if (!spare_client || spare_rate != rate) return E_UNEXPECTED;
  HANDLE file = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
  if (file == INVALID_HANDLE_VALUE) return HRESULT_FROM_WIN32(GetLastError());
  spare_start = (UINT64)llround(start_ms * rate / 1000.0);
  spare_base = (UINT64)llround(base_ms * rate / 1000.0);
  UINT64 end = (UINT64)llround(end_ms * rate / 1000.0);
  if (end <= spare_start) { CloseHandle(file); return E_INVALIDARG; }
  DWORD wanted = (DWORD)min((UINT64)rate * 2, end - spare_start) * 4, read = 0;
  LARGE_INTEGER offset; offset.QuadPart = (LONGLONG)((spare_start - spare_base) * 4);
  BOOL ok = GetFileInformationByHandle(file, &spare_info) && SetFilePointerEx(file, offset, NULL, FILE_BEGIN) &&
    ReadFile(file, spare_samples, wanted, &read, NULL);
  HRESULT hr = !ok ? HRESULT_FROM_WIN32(GetLastError()) : read != wanted ? HRESULT_FROM_WIN32(ERROR_HANDLE_EOF) : S_OK;
  if (SUCCEEDED(hr)) { wcscpy_s(spare_path, 4096, path); spare_frames = read / 4; }
  CloseHandle(file); return hr;
}
static BOOL same_pcm(const BY_HANDLE_FILE_INFORMATION *info) {
  return info->dwVolumeSerialNumber == spare_info.dwVolumeSerialNumber && info->nFileIndexHigh == spare_info.nFileIndexHigh &&
    info->nFileIndexLow == spare_info.nFileIndexLow && info->nFileSizeHigh == spare_info.nFileSizeHigh && info->nFileSizeLow == spare_info.nFileSizeLow &&
    CompareFileTime(&info->ftLastWriteTime, &spare_info.ftLastWriteTime) == 0;
}
static HRESULT render_services(IAudioClient *client, IAudioRenderClient **render, IAudioClock **clock, UINT32 *frames, UINT64 *frequency) {
  HRESULT hr = IAudioClient_GetBufferSize(client, frames);
  if (SUCCEEDED(hr)) hr = IAudioClient_GetService(client, &IID_IAudioRenderClient, (void **)render);
  if (SUCCEEDED(hr)) hr = IAudioClient_GetService(client, &IID_IAudioClock, (void **)clock);
  if (SUCCEEDED(hr)) hr = IAudioClock_GetFrequency(*clock, frequency);
  return SUCCEEDED(hr) && !*frequency ? E_FAIL : hr;
}
static void release_spare(void) {
  spare_frames = 0;
  if (spare_clock) IAudioClock_Release(spare_clock);
  if (spare_render) IAudioRenderClient_Release(spare_render);
  spare_clock = NULL; spare_render = NULL;
  if (spare_client) IAudioClient_Release(spare_client);
  spare_client = NULL;
  CoTaskMemFree(spare_id); spare_id = NULL;
}
void audio_release(void) { EnterCriticalSection(&engine.lock); release_locked(); release_spare(); LeaveCriticalSection(&engine.lock); }

static HRESULT resolve_endpoint(const wchar_t *id, IMMDevice **device) {
  IMMDeviceEnumerator *enumerator = NULL;
  HRESULT hr = CoCreateInstance(&CLSID_MMDeviceEnumerator, NULL, CLSCTX_ALL, &IID_IMMDeviceEnumerator, (void **)&enumerator);
  if (SUCCEEDED(hr)) {
    hr = wcscmp(id, L"default") == 0 ? IMMDeviceEnumerator_GetDefaultAudioEndpoint(enumerator, eRender, eMultimedia, device)
      : IMMDeviceEnumerator_GetDevice(enumerator, id, device);
    IMMDeviceEnumerator_Release(enumerator);
  }
  return hr;
}
static HRESULT open_endpoint(IMMDevice *device, UINT32 rate, IAudioClient **client) {
  HRESULT hr = IMMDevice_Activate(device, &IID_IAudioClient, CLSCTX_ALL, NULL, (void **)client);
  WAVEFORMATEX format = { WAVE_FORMAT_PCM, 2, rate, rate * 4, 4, 16, 0 };
  if (SUCCEEDED(hr)) hr = IAudioClient_Initialize(*client, AUDCLNT_SHAREMODE_SHARED,
    AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
    100000, 0, &format, NULL);
  if (SUCCEEDED(hr)) hr = IAudioClient_SetEventHandle(*client, engine.audio_wake);
  return hr;
}
static BOOL spare_matches(IMMDevice *device, UINT32 rate) {
  if (!spare_client || !spare_id || spare_rate != rate) return FALSE;
  LPWSTR id = NULL; UINT32 padding = 0;
  BOOL match = SUCCEEDED(IMMDevice_GetId(device, &id)) && wcscmp(id, spare_id) == 0 &&
    SUCCEEDED(IAudioClient_GetCurrentPadding(spare_client, &padding));
  CoTaskMemFree(id);
  return match;
}
HRESULT audio_standby(const wchar_t *device_id, UINT32 rate) {
  if (!*device_id) { release_spare(); return S_OK; }
  IMMDevice *device = NULL;
  HRESULT hr = resolve_endpoint(device_id, &device);
  if (FAILED(hr)) { release_spare(); return hr; }
  if (!spare_matches(device, rate)) {
    release_spare();
    hr = IMMDevice_GetId(device, &spare_id);
    if (SUCCEEDED(hr)) hr = open_endpoint(device, rate, &spare_client);
    if (SUCCEEDED(hr)) hr = render_services(spare_client, &spare_render, &spare_clock, &spare_buffer_frames, &spare_frequency);
    if (FAILED(hr)) release_spare(); else spare_rate = rate;
  }
  IMMDevice_Release(device);
  return hr;
}
void audio_volume(double volume, double duration_ms) {
  EnterCriticalSection(&engine.lock);
  UINT64 start = engine.origin + engine.submitted;
  double from = playback_gain(&engine.envelope, start);
  engine.envelope = (PlaybackEnvelope){ from, volume, start, (UINT64)llround(duration_ms * engine.rate / 1000.0) };
  engine.volume = volume;
  LeaveCriticalSection(&engine.lock);
}
HRESULT audio_prepare(const wchar_t *path, UINT32 rate, double start_ms, double end_ms, const wchar_t *device_id, double base_ms, BOOL streaming) {
  IMMDevice *device = NULL;
  HANDLE file = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
  if (file == INVALID_HANDLE_VALUE) return HRESULT_FROM_WIN32(GetLastError());
  LARGE_INTEGER size;
  BY_HANDLE_FILE_INFORMATION info;
  BOOL same = spare_frames && wcscmp(path, spare_path) == 0 && GetFileInformationByHandle(file, &info) && same_pcm(&info);
  BOOL valid = GetFileSizeEx(file, &size); CloseHandle(file);
  UINT64 start = (UINT64)llround(start_ms * rate / 1000.0), end = (UINT64)llround(end_ms * rate / 1000.0);
  UINT64 base = (UINT64)llround(base_ms * rate / 1000.0);
  if (!valid || size.QuadPart < 0 || end <= start || start < base || start - base >= (UINT64)size.QuadPart / 4 ||
      (!streaming && (size.QuadPart % 4 || end - base > (UINT64)size.QuadPart / 4))) return E_INVALIDARG;
  EnterCriticalSection(&engine.lock);
  release_locked();
  HRESULT hr = resolve_endpoint(device_id, &device);
  UINT32 prefetched = 0;
  if (SUCCEEDED(hr) && spare_matches(device, rate)) {
    engine.client = spare_client; spare_client = NULL;
    engine.render = spare_render; spare_render = NULL;
    engine.clock = spare_clock; spare_clock = NULL;
    engine.buffer_frames = spare_buffer_frames; engine.clock_frequency = spare_frequency;
    if (same && !streaming && start == spare_start && base == spare_base) {
      prefetched = (UINT32)min((UINT64)spare_frames, end - start);
      memcpy(engine.ring, spare_samples, (size_t)prefetched * 4);
    }
  } else if (SUCCEEDED(hr)) {
    hr = open_endpoint(device, rate, &engine.client);
    if (SUCCEEDED(hr)) hr = render_services(engine.client, &engine.render, &engine.clock, &engine.buffer_frames, &engine.clock_frequency);
  }
  release_spare();
  if (SUCCEEDED(hr)) {
    engine.rate = rate; engine.start = start; engine.end = end; engine.audio_error = 0; engine.underruns = 0;
    engine.pcm_base = base; engine.streaming = streaming;
    wcscpy_s(engine.path, 4096, path); seek_locked(start); engine.loaded = prefetched; engine.state = READY;
  } else { release_locked(); engine.audio_error = (int32_t)hr; engine.state = FAILED; }
  if (device) IMMDevice_Release(device);
  LeaveCriticalSection(&engine.lock);
  return hr;
}
/* The device position is relative to the last reset; the song position also includes a seek. */
static void record_device_position_locked(UINT64 position, UINT64 qpc) {
  double frames = (double)position * engine.rate / engine.clock_frequency;
  double remaining = (double)(engine.end - engine.origin);
  engine.clock_qpc = qpc;
  engine.position_ms = ((double)engine.origin + fmin(frames, remaining)) * 1000.0 / engine.rate;
}
HRESULT audio_pause(void) {
  EnterCriticalSection(&engine.lock);
  HRESULT hr = engine.client ? IAudioClient_Stop(engine.client) : E_UNEXPECTED;
  if (SUCCEEDED(hr)) {
    if (engine.state == PLAYING) {
      /* Stop freezes WASAPI's clock, which can be past the last render event.
       * An inaccurate sample keeps the last reliable position, as during playback. */
      UINT64 position = 0;
      hr = IAudioClock_GetPosition(engine.clock, &position, NULL);
      if (hr == S_OK) record_device_position_locked(position, 0);
    }
    engine.clock_qpc = 0;
    if (SUCCEEDED(hr)) engine.state = PAUSED;
  }
  LeaveCriticalSection(&engine.lock); return hr;
}
HRESULT audio_stop(void) {
  EnterCriticalSection(&engine.lock);
  // A failed preparation may never have acquired an endpoint. Stopping it is
  // still a valid, idempotent cancellation, not a second playback failure.
  HRESULT hr = engine.client ? IAudioClient_Stop(engine.client) : S_OK;
  if (SUCCEEDED(hr)) { engine.state = STOPPED; engine.audio_error = 0; engine.clock_qpc = 0; engine.epoch++; }
  LeaveCriticalSection(&engine.lock); SetEvent(engine.data_wake); return hr;
}
HRESULT audio_seek(double ms) {
  EnterCriticalSection(&engine.lock);
  UINT64 frame = (UINT64)llround(ms * engine.rate / 1000.0);
  HRESULT hr = engine.client && frame >= engine.start && frame < engine.end ? IAudioClient_Stop(engine.client) : E_INVALIDARG;
  if (SUCCEEDED(hr)) hr = IAudioClient_Reset(engine.client);
  if (SUCCEEDED(hr)) { seek_locked(frame); engine.state = PAUSED; }
  LeaveCriticalSection(&engine.lock); return hr;
}
/* One dropout (2026-11-10 decision 2): counted once, however many wake-ups it lasts, and playback goes on. */
static void starve_locked(void) { if (!engine.starved) { engine.starved = TRUE; engine.underruns++; } }
static HRESULT fill_locked(void) {
  UINT32 padding = 0;
  HRESULT hr = IAudioClient_GetCurrentPadding(engine.client, &padding);
  if (FAILED(hr)) return hr;
  UINT64 remaining = engine.end - engine.origin - engine.submitted;
  if (engine.state == PLAYING && !remaining && !padding) {
    hr = IAudioClient_Stop(engine.client);
    if (SUCCEEDED(hr)) {
      engine.position_ms = (double)engine.end * 1000.0 / engine.rate;
      engine.state = ENDED;
    }
    return hr;
  }
  // An empty endpoint mid-stream is a real output starvation, even if the disk
  // ring still contains data. Do not report only disk-buffer shortages.
  BOOL short_fill = engine.state == PLAYING && engine.submitted && remaining && !padding;
  UINT32 needed = engine.buffer_frames - padding;
  if (needed > remaining) needed = (UINT32)remaining;
  UINT64 available = engine.loaded - engine.consumed;
  // A persistent read error cannot cut off samples already queued on either side of WASAPI.
  if (remaining && !available && !padding && FAILED(engine.read_error)) return engine.read_error;
  // Start with two seconds of this range available, including when resuming near its end.
  if (!engine.streaming && engine.state != PLAYING && available < min(remaining, (UINT64)engine.rate * 2)) return S_FALSE;
  if (needed && available < needed) {
    if (engine.state != PLAYING) return S_FALSE;
    // The disk ring ran dry: send what it has; the device plays silence for the rest of this period.
    short_fill = TRUE; needed = (UINT32)available;
  }
  if (short_fill) starve_locked();
  if (!needed) return S_OK;
  BYTE *bytes = NULL; hr = IAudioRenderClient_GetBuffer(engine.render, needed, &bytes);
  if (FAILED(hr)) return hr;
  int16_t *target = (int16_t *)bytes;
  for (UINT32 i = 0; i < needed; i++) {
    UINT32 index = (UINT32)((engine.consumed + i) % RING_FRAMES) * 2;
    double gain = playback_gain(&engine.envelope, engine.origin + engine.submitted + i) * engine.master_gain;
    for (int side = 0; side < 2; side++) {
      long sample = lrint(engine.ring[index + side] * gain);
      target[i * 2 + side] = (int16_t)(sample > INT16_MAX ? INT16_MAX : sample < INT16_MIN ? INT16_MIN : sample);
    }
    UINT32 monitor_index = engine.monitor_at * 2;
    engine.monitor[monitor_index] = target[i * 2]; engine.monitor[monitor_index + 1] = target[i * 2 + 1];
    engine.monitor_at = (engine.monitor_at + 1) % ANALYSIS_FRAMES;
  }
  hr = IAudioRenderClient_ReleaseBuffer(engine.render, needed, 0);
  if (SUCCEEDED(hr)) { engine.consumed += needed; engine.submitted += needed; if (!short_fill) engine.starved = FALSE; SetEvent(engine.data_wake); }
  return hr;
}
HRESULT audio_play(void) {
  HRESULT hr = S_FALSE;
  // Only the control thread waits for disk prefill. Playback threads never do I/O.
  HANDLE events[] = { engine.quit, engine.prefill_wake };
  ULONGLONG deadline = GetTickCount64() + 5000;
  while (hr == S_FALSE) {
    EnterCriticalSection(&engine.lock);
    if (engine.state != READY && engine.state != PAUSED) hr = E_UNEXPECTED;
    else hr = fill_locked();
    if (hr == S_OK) {
      hr = IAudioClient_Start(engine.client);
      if (SUCCEEDED(hr)) {
        engine.clock_qpc = 0; engine.state = PLAYING;
        UINT64 position = 0, qpc = 0;
        if (IAudioClock_GetPosition(engine.clock, &position, &qpc) == S_OK) record_device_position_locked(position, qpc);
        SetEvent(engine.audio_wake);
      }
    }
    LeaveCriticalSection(&engine.lock);
    if (hr == S_FALSE) {
      ULONGLONG now = GetTickCount64();
      if (now >= deadline) break;
      DWORD wait = WaitForMultipleObjects(2, events, FALSE, (DWORD)(deadline - now));
      if (wait == WAIT_OBJECT_0) return E_ABORT;
      if (wait == WAIT_FAILED) return HRESULT_FROM_WIN32(GetLastError());
      if (wait == WAIT_TIMEOUT) break;
    }
  }
  return hr == S_FALSE ? HRESULT_FROM_WIN32(ERROR_TIMEOUT) : hr;
}
DWORD WINAPI audio_worker(void *unused) {
  (void)unused; CoInitializeEx(NULL, COINIT_MULTITHREADED);
  DWORD task = 0; HANDLE priority = AvSetMmThreadCharacteristicsW(L"Pro Audio", &task);
  HANDLE events[] = { engine.quit, engine.audio_wake };
  while (WaitForMultipleObjects(2, events, FALSE, 2) != WAIT_OBJECT_0) {
    EnterCriticalSection(&engine.lock);
    if (engine.state == PLAYING) {
      UINT64 position = 0, qpc = 0;
      HRESULT hr = IAudioClock_GetPosition(engine.clock, &position, &qpc);
      // An inaccurate clock reading is unusable for MTC. Rendering and the
      // endpoint's actual drain are independent of that position observation.
      if (hr == S_OK) {
        BOOL first = position && engine.position_ms <= (double)engine.origin * 1000.0 / engine.rate;
        record_device_position_locked(position, qpc);
        if (first) SetEvent(engine.status_wake);
      }
      hr = fill_locked();
      if (FAILED(hr)) { engine.audio_error = (int32_t)hr; engine.state = FAILED; engine.clock_qpc = 0; IAudioClient_Stop(engine.client); }
    }
    LeaveCriticalSection(&engine.lock);
  }
  if (priority) AvRevertMmThreadCharacteristics(priority);
  CoUninitialize(); return 0;
}
/* The producer creates this marker only after a successful decode whose end precedes the
 * requested end. An ordinary short read of a growing file must never signal EOF. */
static UINT64 completed_pcm_frames(HANDLE file, const wchar_t *path) {
  wchar_t marker[4100];
  wcscpy_s(marker, 4100, path);
  wcscat_s(marker, 4100, L".eof");
  LARGE_INTEGER size;
  if (GetFileAttributesW(marker) == INVALID_FILE_ATTRIBUTES || !GetFileSizeEx(file, &size)
      || size.QuadPart <= 0 || size.QuadPart % 4) return 0;
  return (UINT64)size.QuadPart / 4;
}
DWORD WINAPI reader_worker(void *unused) {
  (void)unused;
  HANDLE file = INVALID_HANDLE_VALUE; UINT32 epoch = 0;
  /* When the reads of this epoch started failing (0: they do not). */
  ULONGLONG failing_since = 0;
  int16_t block[8192 * 2];
  while (WaitForSingleObject(engine.quit, 0) != WAIT_OBJECT_0) {
    wchar_t path[4096]; UINT64 frame = 0; UINT32 count = 0, next_epoch; BOOL streaming = FALSE;
    EnterCriticalSection(&engine.lock);
    next_epoch = engine.epoch;
    if (engine.state == READY || engine.state == PLAYING || engine.state == PAUSED) {
      UINT64 space = RING_FRAMES - (engine.loaded - engine.consumed);
      UINT64 remaining = engine.end - engine.origin - engine.loaded;
      count = (UINT32)fmin(8192.0, (double)(space < remaining ? space : remaining));
      frame = engine.origin + engine.loaded - engine.pcm_base; streaming = engine.streaming; wcscpy_s(path, 4096, engine.path);
    }
    LeaveCriticalSection(&engine.lock);
    if (epoch != next_epoch && file != INVALID_HANDLE_VALUE) { CloseHandle(file); file = INVALID_HANDLE_VALUE; }
    if (epoch != next_epoch) failing_since = 0;
    epoch = next_epoch;
    if (!count) { WaitForSingleObject(engine.data_wake, 10); continue; }
    if (file == INVALID_HANDLE_VALUE) file = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    LARGE_INTEGER offset; offset.QuadPart = (LONGLONG)(frame * 4);
    DWORD read = 0; BOOL ok = file != INVALID_HANDLE_VALUE && SetFilePointerEx(file, offset, NULL, FILE_BEGIN) && ReadFile(file, block, count * 4, &read, NULL);
    DWORD error = ok ? 0 : GetLastError();
    if (ok && !streaming && read != count * 4) { ok = FALSE; error = ERROR_HANDLE_EOF; }
    UINT64 final_frames = 0;
    if (streaming && ok && read < count * 4) final_frames = completed_pcm_frames(file, path);
    // A growing PCM may end mid-frame while FFmpeg is writing. Only consume
    // complete stereo frames; the next read resumes at this aligned position.
    count = read / 4;
    // Retry the read independently of rendering. The render thread owns the endpoint
    // and can tell when the last buffered samples have actually left it.
    ULONGLONG now = GetTickCount64();
    if (ok) failing_since = 0;
    else if (!failing_since) failing_since = now;
    EnterCriticalSection(&engine.lock);
    if (epoch == engine.epoch) {
      if (final_frames && engine.pcm_base + final_frames > engine.origin && engine.pcm_base + final_frames < engine.end)
        engine.end = engine.pcm_base + final_frames;
      engine.read_error = !ok && now - failing_since >= 1000
        ? HRESULT_FROM_WIN32(error ? error : ERROR_READ_FAULT) : S_OK;
      if (ok) for (UINT32 i = 0; i < count; i++) {
        UINT32 at = (UINT32)(engine.loaded++ % RING_FRAMES) * 2;
        engine.ring[at] = block[i * 2]; engine.ring[at + 1] = block[i * 2 + 1];
      }
      if ((count || FAILED(engine.read_error)) && (engine.state == READY || engine.state == PAUSED)) SetEvent(engine.prefill_wake);
    }
    LeaveCriticalSection(&engine.lock);
    if (!ok && file != INVALID_HANDLE_VALUE) { CloseHandle(file); file = INVALID_HANDLE_VALUE; }
    if (!ok || !count) WaitForSingleObject(engine.data_wake, 10);
  }
  if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
  return 0;
}
