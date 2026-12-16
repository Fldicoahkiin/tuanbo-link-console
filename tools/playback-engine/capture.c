#include "engine.h"
#include <io.h>
#include <fcntl.h>
#include <string.h>

// A separate, explicitly started helper per endpoint. EOF from the owner stops capture.
static bool write_silence(UINT64 frames) {
  static const float zeros[4096] = { 0 };
  while (frames) {
    size_t n = frames > 2048 ? 2048 : (size_t)frames;
    if (fwrite(zeros, 8, n, stdout) != n) return false;
    frames -= n;
  }
  return true;
}

typedef struct {
  IAudioClient *client;
  IAudioRenderClient *render;
  UINT32 capacity;
  float gain;
} Monitor;

static void stop_monitor(Monitor *m) {
  if (m->client) IAudioClient_Stop(m->client);
  if (m->render) IAudioRenderClient_Release(m->render);
  if (m->client) IAudioClient_Release(m->client);
  memset(m, 0, sizeof(*m));
}

static HRESULT start_monitor(Monitor *m, IMMDeviceEnumerator *enumerator, const char *output, float gain, WAVEFORMATEX *format) {
  wchar_t id[1024];
  if (!isfinite(gain) || gain < 0 || gain > 1 || !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, output, -1, id, 1024)) return E_INVALIDARG;
  IMMDevice *device = NULL;
  HRESULT hr = IMMDeviceEnumerator_GetDevice(enumerator, id, &device);
  if (SUCCEEDED(hr)) hr = IMMDevice_Activate(device, &IID_IAudioClient, CLSCTX_ALL, NULL, (void **)&m->client);
  if (device) IMMDevice_Release(device);
  if (SUCCEEDED(hr)) hr = IAudioClient_Initialize(m->client, AUDCLNT_SHAREMODE_SHARED,
    AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 500000, 0, format, NULL);
  if (SUCCEEDED(hr)) hr = IAudioClient_GetBufferSize(m->client, &m->capacity);
  if (SUCCEEDED(hr)) hr = IAudioClient_GetService(m->client, &IID_IAudioRenderClient, (void **)&m->render);
  if (SUCCEEDED(hr)) hr = IAudioClient_Start(m->client);
  m->gain = gain;
  return hr;
}

// Do not stall capture when the headphone clock falls behind.
static HRESULT monitor_block(Monitor *m, BYTE *data, UINT32 frames, DWORD status) {
  UINT32 padding = 0;
  HRESULT hr = IAudioClient_GetCurrentPadding(m->client, &padding);
  if (FAILED(hr) || padding >= m->capacity) return hr;
  if (frames > m->capacity - padding) frames = m->capacity - padding;
  if (!frames) return S_OK;
  BYTE *dest = NULL;
  hr = IAudioRenderClient_GetBuffer(m->render, frames, &dest);
  if (FAILED(hr)) return hr;
  if (!(status & AUDCLNT_BUFFERFLAGS_SILENT)) {
    for (UINT32 i = 0; i < frames * 2; i++) ((float *)dest)[i] = ((const float *)data)[i] * m->gain;
  }
  return IAudioRenderClient_ReleaseBuffer(m->render, frames, status & AUDCLNT_BUFFERFLAGS_SILENT);
}

int record_audio(const char *endpoint, const char *monitor, float gain) {
  Monitor headphones = { 0 };
  bool loopback = !strcmp(endpoint, "loopback");
  wchar_t id[1024];
  if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, endpoint, -1, id, 1024)) return 2;
  _setmode(_fileno(stdout), _O_BINARY);
  HRESULT hr = CoInitializeEx(NULL, COINIT_MULTITHREADED);
  if (FAILED(hr)) return 2;
  IMMDeviceEnumerator *enumerator = NULL;
  IMMDevice *device = NULL;
  IAudioClient *client = NULL;
  IAudioCaptureClient *capture = NULL;
  hr = CoCreateInstance(&CLSID_MMDeviceEnumerator, NULL, CLSCTX_ALL, &IID_IMMDeviceEnumerator, (void **)&enumerator);
  if (SUCCEEDED(hr)) hr = loopback
    ? IMMDeviceEnumerator_GetDefaultAudioEndpoint(enumerator, eRender, eMultimedia, &device)
    : IMMDeviceEnumerator_GetDevice(enumerator, id, &device);
  if (SUCCEEDED(hr)) hr = IMMDevice_Activate(device, &IID_IAudioClient, CLSCTX_ALL, NULL, (void **)&client);
  WAVEFORMATEX format = { WAVE_FORMAT_IEEE_FLOAT, 2, 48000, 384000, 8, 32, 0 };
  DWORD flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
  if (loopback) flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
  if (SUCCEEDED(hr)) hr = IAudioClient_Initialize(client, AUDCLNT_SHAREMODE_SHARED, flags, 1000000, 0, &format, NULL);
  if (SUCCEEDED(hr)) hr = IAudioClient_GetService(client, &IID_IAudioCaptureClient, (void **)&capture);
  if (SUCCEEDED(hr) && monitor && !loopback) hr = start_monitor(&headphones, enumerator, monitor, gain, &format);
  if (SUCCEEDED(hr)) hr = IAudioClient_Start(client);
  if (SUCCEEDED(hr)) {
    LARGE_INTEGER start, frequency, now;
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&start);
    UINT64 origin = (UINT64)(start.QuadPart * (10000000.0 / frequency.QuadPart)), written = 0;
    fputs("READY\n", stderr); fflush(stderr);
    DWORD pending = 0;
    HANDLE control = GetStdHandle(STD_INPUT_HANDLE);
    while (PeekNamedPipe(control, NULL, 0, NULL, &pending, NULL)) {
      if (pending) {
        BYTE command;
        DWORD received;
        if (!ReadFile(control, &command, 1, &received, NULL) || !received) break;
        if (command == 'M') stop_monitor(&headphones);
      }
      BYTE *data = NULL;
      UINT32 frames = 0;
      DWORD status = 0;
      UINT64 stamp = 0;
      hr = IAudioCaptureClient_GetBuffer(capture, &data, &frames, &status, NULL, &stamp);
      if (FAILED(hr)) break;
      if (hr == AUDCLNT_S_BUFFER_EMPTY) { Sleep(5); continue; }
      if (headphones.client && FAILED(monitor_block(&headphones, data, frames, status))) {
        stop_monitor(&headphones);
        fputs("MONITOR_LOST\n", stderr); fflush(stderr);
      }
      UINT64 offset = stamp > origin ? (stamp - origin) * 48 / 10000 : 0;
      bool ok = true;
      if (!(status & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR) && offset > written + 480) {
        ok = write_silence(offset - written);
        written = offset;
      }
      if (ok) ok = (status & AUDCLNT_BUFFERFLAGS_SILENT) ? write_silence(frames) : fwrite(data, 8, frames, stdout) == frames;
      written += frames;
      hr = IAudioCaptureClient_ReleaseBuffer(capture, frames);
      if (!ok) hr = E_FAIL;
      if (FAILED(hr)) break;
    }
    QueryPerformanceCounter(&now);
    UINT64 total = (UINT64)((now.QuadPart - start.QuadPart) * (48000.0 / frequency.QuadPart));
    if (SUCCEEDED(hr) && total > written && !write_silence(total - written)) hr = E_FAIL;
    if (fflush(stdout)) hr = E_FAIL;
    IAudioClient_Stop(client);
  }
  stop_monitor(&headphones);
  if (capture) IAudioCaptureClient_Release(capture);
  if (client) IAudioClient_Release(client);
  if (device) IMMDevice_Release(device);
  if (enumerator) IMMDeviceEnumerator_Release(enumerator);
  CoUninitialize();
  if (FAILED(hr)) fprintf(stderr, "WASAPI %08lx\n", (unsigned long)hr);
  return FAILED(hr) ? 3 : 0;
}
