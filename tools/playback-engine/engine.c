#include "engine.h"
#include <fcntl.h>
#include <io.h>
#include <string.h>

Engine engine;
#define TELEMETRY_CAPACITY 512u
#define TELEMETRY_BYTES 8192u
typedef struct { size_t length; char bytes[TELEMETRY_BYTES]; } TelemetryMessage;
static SRWLOCK telemetry_lock = SRWLOCK_INIT;
static TelemetryMessage telemetry_queue[TELEMETRY_CAPACITY];
static UINT32 telemetry_head, telemetry_count;

// Clock messages are snapshots with cumulative fault counters. Keep the freshest
// observations when the host falls behind. Command acknowledgements use their own path.
static void submit_telemetry(const TelemetryMessage *message) {
  AcquireSRWLockExclusive(&telemetry_lock);
  if (telemetry_count == TELEMETRY_CAPACITY) {
    telemetry_head = (telemetry_head + 1) % TELEMETRY_CAPACITY;
    telemetry_count--;
  }
  telemetry_queue[(telemetry_head + telemetry_count) % TELEMETRY_CAPACITY] = *message;
  telemetry_count++;
  ReleaseSRWLockExclusive(&telemetry_lock);
  SetEvent(engine.telemetry_wake);
}
static DWORD WINAPI telemetry_output_worker(void *unused) {
  (void)unused;
  HANDLE events[] = { engine.quit, engine.telemetry_wake };
  while (WaitForMultipleObjects(2, events, FALSE, INFINITE) == WAIT_OBJECT_0 + 1) {
    for (;;) {
      TelemetryMessage message;
      AcquireSRWLockExclusive(&telemetry_lock);
      BOOL available = telemetry_count > 0;
      if (available) { message = telemetry_queue[telemetry_head]; telemetry_head = (telemetry_head + 1) % TELEMETRY_CAPACITY; telemetry_count--; }
      ReleaseSRWLockExclusive(&telemetry_lock);
      if (!available || WaitForSingleObject(engine.quit, 0) == WAIT_OBJECT_0) break;
      // Only this delivery thread may wait for a blocked pipe. Device sampling
      // continues with original QPC values in a fixed, bounded queue.
      EnterCriticalSection(&engine.output_lock);
      BOOL written = fwrite(message.bytes, 1, message.length, stdout) == message.length && fflush(stdout) == 0;
      LeaveCriticalSection(&engine.output_lock);
      if (!written) { SetEvent(engine.quit); return 1; }
    }
  }
  return 0;
}
static UINT32 read_u32(const unsigned char *bytes) { UINT32 value; memcpy(&value, bytes, 4); return value; }
static double read_f64(const unsigned char *bytes) { double value; memcpy(&value, bytes, 8); return value; }
void acknowledge(UINT32 request, UINT32 generation, int32_t code) {
  EnterCriticalSection(&engine.output_lock);
  printf("{\"protocol\":4,\"kind\":\"ack\",\"requestId\":%u,\"generation\":%u,\"ok\":%s,\"code\":%d}\n", request, generation, code >= 0 ? "true" : "false", code);
  fflush(stdout); LeaveCriticalSection(&engine.output_lock);
}
// Each bin fits in three decimal digits, plus a separator or the final terminator.
static BOOL format_bins(char *text, const unsigned char *bins, UINT32 count) {
  char *next = text;
  for (UINT32 i = 0; i < count; i++) {
    if (i) *next++ = ',';
    int digits = snprintf(next, 4, "%u", (unsigned)bins[i]);
    if (digits < 1 || digits > 3) return FALSE;
    next += digits;
  }
  return TRUE;
}
DWORD WINAPI telemetry_worker(void *unused) {
  (void)unused; CoInitializeEx(NULL, COINIT_MULTITHREADED);
  const char *states[] = { "empty", "ready", "playing", "paused", "stopped", "ended", "error" };
  double previous[ANALYSIS_BINS] = {0}, peaks[2] = {0}; unsigned char bins[ANALYSIS_BINS] = {0};
  int16_t samples[ANALYSIS_FRAMES * 2]; UINT32 monitor_epoch = 0;
  unsigned char scope[SCOPE_POINTS], levels[HISTORY_POINTS] = {0};
  memset(scope, 128, sizeof(scope));
  char spectrum[4 * ANALYSIS_BINS], scope_text[4 * SCOPE_POINTS], level_text[4 * HISTORY_POINTS];
  BOOL spectrum_valid = format_bins(spectrum, bins, ANALYSIS_BINS) && format_bins(scope_text, scope, SCOPE_POINTS) && format_bins(level_text, levels, HISTORY_POINTS), monitor_playing = FALSE;
  ULONGLONG last_analysis = 0;
  UINT32 sent = 0, interruptions = 0, reopens = 0, transient = 0; int32_t midi_error = 0, interruption = 0, reopen_result = 0, transient_code = 0;
  double late = 0, wake_gap = 0, midi_lock_wait = 0, audio_lock_wait = 0, midi_send = 0;
  // Formal output consumes device observations at 100 Hz. UI/spectrum updates
  // stay at 20 Hz; a 50 ms telemetry period consumed half the output deadline.
  HANDLE events[] = { engine.quit, engine.status_wake };
  while (WaitForMultipleObjects(2, events, FALSE, 10) != WAIT_OBJECT_0) {
    ULONGLONG now = GetTickCount64();
    EnterCriticalSection(&engine.lock);
    UINT32 generation = engine.generation, state = engine.state, rate = engine.rate, underruns = engine.underruns;
    UINT64 frequency = engine.clock_frequency, qpc = engine.clock_qpc, buffered = engine.loaded - engine.consumed;
    double position = engine.position_ms; int32_t audio_error = engine.audio_error;
    double gain = playback_gain(&engine.envelope, (UINT64)llround(position * rate / 1000.0));
    UINT32 epoch = engine.epoch;
    BOOL playing = state == PLAYING;
    BOOL analyze = playing && (!monitor_playing || epoch != monitor_epoch || now - last_analysis >= 50);
    if (analyze) {
      UINT32 tail = (ANALYSIS_FRAMES - engine.monitor_at) * 2;
      memcpy(samples, engine.monitor + engine.monitor_at * 2, tail * sizeof(*samples));
      memcpy(samples + tail, engine.monitor, engine.monitor_at * 2 * sizeof(*samples));
    }
    LeaveCriticalSection(&engine.lock);
    if (analyze) {
      if (epoch != monitor_epoch) memset(previous, 0, sizeof(previous));
      playback_analyze(samples, previous, bins, peaks);
      // Summarize only sampled programme audio. A seek starts a fresh level history.
      playback_wave(samples, peaks, epoch != monitor_epoch || !monitor_playing, scope, levels);
      last_analysis = now;
    } else if (monitor_playing && !playing) {
      memset(previous, 0, sizeof(previous));
      memset(bins, 0, sizeof(bins));
      memset(peaks, 0, sizeof(peaks));
      memset(scope, 128, sizeof(scope)); memset(levels, 0, sizeof(levels));
    }
    if (analyze || (monitor_playing && !playing)) spectrum_valid = format_bins(spectrum, bins, ANALYSIS_BINS) && format_bins(scope_text, scope, SCOPE_POINTS) && format_bins(level_text, levels, HISTORY_POINTS);
    monitor_playing = playing; monitor_epoch = epoch;
    // A WinMM send can block for a second while Windows is still creating a port, and the MIDI worker
    // holds midi_lock while it sends. Position telemetry never waits for it: busy means the last values.
    if (TryEnterCriticalSection(&engine.midi_lock)) {
      sent = engine.midi_sent; interruptions = engine.midi_interruptions; midi_error = engine.midi_error; interruption = engine.midi_interruption; transient = engine.midi_transient; transient_code = engine.midi_transient_code; late = engine.max_late;
      reopens = engine.midi_reopens; reopen_result = engine.midi_reopen_result;
      wake_gap = engine.midi_wake_gap_ms; midi_lock_wait = engine.midi_lock_wait_ms; audio_lock_wait = engine.midi_audio_lock_wait_ms; midi_send = engine.midi_send_ms;
      LeaveCriticalSection(&engine.midi_lock);
    }
    TelemetryMessage message;
    int size = snprintf(message.bytes, TELEMETRY_BYTES, "{\"protocol\":4,\"kind\":\"clock\",\"generation\":%u,\"state\":\"%s\",\"positionMs\":%.6f,\"qpc100ns\":\"%llu\",\"clockFrequency\":%llu,\"sampleRate\":%u,\"underruns\":%u,\"midiSent\":%u,\"midiError\":%d,\"midiInterruptions\":%u,\"midiInterruption\":%d,\"midiTransient\":%u,\"midiTransientCode\":%d,\"midiReopens\":%u,\"midiReopenResult\":%d,\"audioError\":%d,\"maxMidiLatenessMs\":%.6f,\"bufferedFrames\":%llu,\"gain\":%.8f,\"analysis\":{\"fftSize\":2048,\"peaks\":[%.8f,%.8f],\"spectrum\":[",
      generation, states[state], position, (unsigned long long)qpc, (unsigned long long)frequency, rate, underruns, sent, midi_error, interruptions, interruption, transient, transient_code, reopens, reopen_result, audio_error, late, (unsigned long long)buffered, gain, peaks[0], peaks[1]);
    BOOL valid = spectrum_valid && size > 0 && size < (int)TELEMETRY_BYTES;
    if (valid) {
      int written = snprintf(message.bytes + size, TELEMETRY_BYTES - (size_t)size,
        "%s],\"waveLine\":[%s],\"envelope\":[%s]},\"midiTiming\":{\"wakeGapMs\":%.6f,\"midiLockWaitMs\":%.6f,\"audioLockWaitMs\":%.6f,\"sendMs\":%.6f}}\n", spectrum, scope_text, level_text, wake_gap, midi_lock_wait, audio_lock_wait, midi_send);
      valid = written > 0 && written < (int)TELEMETRY_BYTES - size; size += written;
    }
    message.length = valid ? (size_t)size : 0;
    if (valid) submit_telemetry(&message);
  }
  CoUninitialize(); return 0;
}
static DWORD WINAPI commands(void *unused) {
  (void)unused; CoInitializeEx(NULL, COINIT_MULTITHREADED);
  unsigned char header[96], path[PATH_BYTES + 1], device_id[DEVICE_BYTES + 1], port_name[PORT_NAME_BYTES + 1];
  while (fread(header, 1, 96, stdin) == 96) {
    UINT32 length = read_u32(header + 4), request = read_u32(header + 8), generation = read_u32(header + 12);
    UINT32 op = read_u32(header + 16), bytes = read_u32(header + 72);
    UINT32 device_bytes = read_u32(header + 76), name_bytes = read_u32(header + 92);
    if (read_u32(header) != 0x34504254 || bytes > PATH_BYTES || device_bytes > DEVICE_BYTES || name_bytes > PORT_NAME_BYTES || length != 96 + bytes + device_bytes + name_bytes || !request || !generation || op < 1 || op > 15 || (op != 1 && op != 11 && bytes) || (op != 1 && op != 9 && op != 10 && op != 12 && device_bytes) || (op != 1 && name_bytes)) break;
    if (bytes && fread(path, 1, bytes, stdin) != bytes) break;
    path[bytes] = 0;
    if (device_bytes && fread(device_id, 1, device_bytes, stdin) != device_bytes) break;
    device_id[device_bytes] = 0;
    // Prepare names the timecode port after the audio device: the opened port must carry this name.
    if (name_bytes && fread(port_name, 1, name_bytes, stdin) != name_bytes) break;
    port_name[name_bytes] = 0;
    UINT32 rate = read_u32(header + 20), device = read_u32(header + 24), fps = read_u32(header + 28);
    double start = read_f64(header + 32), end = read_f64(header + 40), offset = read_f64(header + 48), volume = read_f64(header + 56);
    wchar_t wide[4096], device_wide[1024], name_wide[32]; int count = 0, device_count = 0, name_count = 0;
    double duration = read_f64(header + 64);
    // Prepare flags: bit 0 the PCM is still being decoded, bit 1 timecode without Full Frame messages.
    double base = read_f64(header + 80); UINT32 flags = read_u32(header + 88);
    BOOL valid = op == 6 ? isfinite(duration) && duration >= 0 && duration <= 30000 : duration == 0;
    if (op == 15) {
      acknowledge(request, generation, valid ? midi_locate_current() : (int32_t)E_INVALIDARG);
      continue;
    }
    if (op == 13 || op == 14) {
      valid = valid && base == 0 && flags == 0 && isfinite(volume) && volume >= 0 && volume <= (op == 14 ? 9 : 1);
      if (valid) {
        EnterCriticalSection(&engine.lock);
        engine.master_gain = volume;
        LeaveCriticalSection(&engine.lock);
      }
      acknowledge(request, generation, valid ? S_OK : (int32_t)E_INVALIDARG);
      continue;
    }
    if (op == 12) {
      device_count = device_bytes ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (LPCCH)device_id, (int)device_bytes, device_wide, 31) : 0;
      valid = valid && base == 0 && flags == 0 && (device == 0xffffffffu ? device_bytes == 0 :
        device <= 65535 && device_count > 0 && !memchr(device_id, 0, device_bytes));
      device_wide[device_count] = 0;
      MMRESULT status = valid ? midi_standby(device, device_wide) : MMSYSERR_INVALPARAM;
      acknowledge(request, generation, valid ? (int32_t)HRESULT_FROM_WIN32(status) : (int32_t)E_INVALIDARG);
      continue;
    }
    if (op == 11) {
      count = bytes ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (LPCCH)path, (int)bytes, wide, 4095) : 0;
      valid = valid && count > 0 && !memchr(path, 0, bytes) && flags == 0 && (rate == 44100 || rate == 48000) &&
        isfinite(base) && isfinite(start) && isfinite(end) && base >= 0 && base <= start && start < end && end < 86400000;
      wide[count] = 0;
      acknowledge(request, generation, valid ? (int32_t)audio_standby_pcm(wide, rate, base, start, end) : (int32_t)E_INVALIDARG);
      continue;
    }
    valid = valid && (op == 1 ? isfinite(base) && base >= 0 && base <= start && flags <= 3 : base == 0 && flags == 0);
    if (op == 1) {
      count = bytes ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (LPCCH)path, (int)bytes, wide, 4095) : 0;
      device_count = device_bytes ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (LPCCH)device_id, (int)device_bytes, device_wide, 1023) : 0;
      name_count = name_bytes ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (LPCCH)port_name, (int)name_bytes, name_wide, 31) : 0;
      valid = valid && bytes && !memchr(path, 0, bytes) && count > 0 && device_count > 0 && !memchr(device_id, 0, device_bytes) && (device == 0xffffffffu || device <= 65535) &&
        (device == 0xffffffffu ? name_bytes == 0 : name_count > 0 && !memchr(port_name, 0, name_bytes)) &&
        (rate == 44100 || rate == 48000) && (fps == 24 || fps == 25 || fps == 30 || fps == 2997) &&
        isfinite(start) && isfinite(end) && isfinite(offset) && isfinite(volume) && start >= 0 && end > start &&
        offset >= 0 && end + offset < 86400000 && volume >= 0 && volume <= 1;
    }
    if (op == 10) {
      // A silent spare endpoint belongs to the command thread, outside transport and MIDI generations.
      device_count = device_bytes ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (LPCCH)device_id, (int)device_bytes, device_wide, 1023) : 0;
      valid = valid && (rate == 44100 || rate == 48000) && (!device_bytes || (device_count > 0 && !memchr(device_id, 0, device_bytes)));
      device_wide[device_count] = 0;
      acknowledge(request, generation, valid ? (int32_t)audio_standby(device_wide, rate) : (int32_t)E_INVALIDARG);
      continue;
    }
    if (op == 9) {
      // Reopen the timecode port: the device index and the name the opened handle must carry.
      device_count = device_bytes ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (LPCCH)device_id, (int)device_bytes, device_wide, 1023) : 0;
      valid = valid && device_count > 0 && device_count < 32 && !memchr(device_id, 0, device_bytes) && device <= 65535;
    }
    if (op == 4) valid = valid && isfinite(start) && start >= 0 && start < 86400000;
    if (op == 6) valid = valid && isfinite(volume) && volume >= 0 && volume <= 1;
    if (!valid) { acknowledge(request, generation, (int32_t)E_INVALIDARG); continue; }
    // Finish any in-flight MIDI send before accepting a control boundary. The MIDI
    // worker snapshots state under this same gate, so it cannot send an old snapshot
    // after pause/seek/stop has been acknowledged.
    EnterCriticalSection(&engine.midi_lock);
    EnterCriticalSection(&engine.lock);
    BOOL stale = generation < engine.generation;
    BOOL bad_state = op == 6 && generation != engine.generation;
    if (op == 4) {
      UINT64 frame = (UINT64)llround(start * engine.rate / 1000.0);
      bad_state = !engine.client || frame < engine.start || frame >= engine.end;
    }
    LeaveCriticalSection(&engine.lock);
    if (!stale && !bad_state) engine.midi_suspended = TRUE;
    LeaveCriticalSection(&engine.midi_lock);
    if (stale) { acknowledge(request, generation, (int32_t)E_ABORT); continue; }
    if (bad_state) { acknowledge(request, generation, (int32_t)E_INVALIDARG); continue; }
    HRESULT result = E_INVALIDARG;
    if (op == 1) {
      wide[count] = 0; device_wide[device_count] = 0; name_wide[name_count] = 0;
      result = audio_prepare(wide, rate, start, end, device_wide, base, (flags & 1) != 0);
      if (SUCCEEDED(result)) {
        EnterCriticalSection(&engine.lock); engine.offset_ms = offset; LeaveCriticalSection(&engine.lock);
        audio_volume(volume, 0);
        // MIDI is optional. Its independent failure is reported in health, never an audio failure.
        // 2997 asks for 29.97 drop-frame: 30 nominal frames a second.
        midi_prepare(device, fps == 2997 ? 30 : fps, fps == 2997, (flags & 2) != 0, name_wide);
      }
    } else if (op == 2) result = audio_play();
    else if (op == 3) result = audio_pause();
    else if (op == 4) { double position = read_f64(header + 32); if (isfinite(position) && position >= 0 && position < 86400000) result = audio_seek(position); }
    else if (op == 5) result = audio_stop();
    else if (op == 6) {
      double volume = read_f64(header + 56);
      if (isfinite(volume) && volume >= 0 && volume <= 1) { audio_volume(volume, duration); result = S_OK; }
    } else if (op == 7) result = S_OK;
    else if (op == 8) { midi_release(); result = S_OK; }
    else if (op == 9) { device_wide[device_count] = 0; result = midi_request_reopen(device, device_wide); }
    // Volume and a timecode reopen are optional: their failure never stops the audio.
    if (FAILED(result) && op != 6 && op != 9) {
      EnterCriticalSection(&engine.lock);
      if (engine.client) IAudioClient_Stop(engine.client);
      engine.state = FAILED; engine.audio_error = (int32_t)result; engine.clock_qpc = 0;
      LeaveCriticalSection(&engine.lock);
    }
    // Telemetry carries the new generation only from here on, so a clock with it always shows
    // this operation's outcome. Until now it kept the previous one: a song switch that read
    // the stopped state of the song before it looked like a failed preparation.
    EnterCriticalSection(&engine.midi_lock);
    EnterCriticalSection(&engine.lock); engine.generation = generation; LeaveCriticalSection(&engine.lock);
    engine.midi_suspended = op == 7;
    LeaveCriticalSection(&engine.midi_lock);
    acknowledge(request, generation, (int32_t)result);
    if (op != 6) SetEvent(engine.status_wake);
    if (op == 7) break;
  }
  SetEvent(engine.quit); CoUninitialize(); return 0;
}
int main(int argc, char **argv) {
  if (argc == 2 && strcmp(argv[1], "--microphones") == 0) return print_microphones();
  if ((argc == 3 || argc == 5) && strcmp(argv[1], "--record") == 0)
    return record_audio(argv[2], argc == 5 ? argv[3] : NULL, argc == 5 ? (float)atof(argv[4]) : 0);
  if (argc == 2 && strcmp(argv[1], "--devices") == 0) return print_devices();
  if (argc == 2 && strcmp(argv[1], "--device-service") == 0) return serve_devices(true);
  if (argc == 2 && strcmp(argv[1], "--audio-device-service") == 0) return serve_devices(false);
  if (argc == 2 && strcmp(argv[1], "--midi-output") == 0) return serve_midi_output();
  if (argc == 2 && strcmp(argv[1], "--midi-input") == 0) return serve_midi_input();
  if (argc != 1) return 2;
  _setmode(_fileno(stdin), _O_BINARY);
  engine.master_gain = 1;
  InitializeCriticalSection(&engine.lock); InitializeCriticalSection(&engine.output_lock); InitializeCriticalSection(&engine.midi_lock);
  engine.quit = CreateEventW(NULL, TRUE, FALSE, NULL); engine.data_wake = CreateEventW(NULL, FALSE, FALSE, NULL); engine.audio_wake = CreateEventW(NULL, FALSE, FALSE, NULL);
  engine.prefill_wake = CreateEventW(NULL, FALSE, FALSE, NULL);
  engine.status_wake = CreateEventW(NULL, FALSE, FALSE, NULL);
  engine.telemetry_wake = CreateEventW(NULL, FALSE, FALSE, NULL);
  if (!engine.quit || !engine.data_wake || !engine.prefill_wake || !engine.audio_wake || !engine.telemetry_wake || !engine.status_wake) return 2;
  wchar_t title[80]; swprintf_s(title, 80, L"TBLINK Audio %lu", GetCurrentProcessId());
  // OBS excludes WS_EX_TOOLWINDOW. An invisible owner keeps the non-activating,
  // offscreen capture identity out of the taskbar without excluding it from OBS.
  HWND owner = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"STATIC", L"TBLINK Audio Owner", WS_POPUP, -32000, -32000, 1, 1, NULL, NULL, GetModuleHandleW(NULL), NULL);
  if (!owner) return 3;
  HWND window = CreateWindowExW(WS_EX_NOACTIVATE, L"STATIC", title, WS_POPUP, -32000, -32000, 1, 1, owner, NULL, GetModuleHandleW(NULL), NULL);
  if (!window) return 3;
  char window_class[64];
  if (!GetClassNameA(window, window_class, 64) || strcmp(window_class, "Static") != 0) { DestroyWindow(window); DestroyWindow(owner); return 3; }
  ShowWindow(window, SW_SHOWNOACTIVATE);
  printf("{\"protocol\":4,\"kind\":\"ready\",\"pid\":%lu,\"title\":\"TBLINK Audio %lu\",\"windowClass\":\"Static\"}\n", GetCurrentProcessId(), GetCurrentProcessId()); fflush(stdout);
  HANDLE threads[] = { CreateThread(NULL, 0, commands, NULL, 0, NULL), CreateThread(NULL, 0, audio_worker, NULL, 0, NULL),
    CreateThread(NULL, 0, reader_worker, NULL, 0, NULL), CreateThread(NULL, 0, midi_worker, NULL, 0, NULL), CreateThread(NULL, 0, telemetry_worker, NULL, 0, NULL),
    CreateThread(NULL, 0, telemetry_output_worker, NULL, 0, NULL) };
  for (unsigned i = 0; i < 6; i++) if (!threads[i]) SetEvent(engine.quit);
  while (MsgWaitForMultipleObjects(1, &engine.quit, FALSE, INFINITE, QS_ALLINPUT) != WAIT_OBJECT_0) {
    MSG message; while (PeekMessageW(&message, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&message); DispatchMessageW(&message); }
  }
  for (unsigned i = 0; i < 6; i++) if (threads[i]) { WaitForSingleObject(threads[i], INFINITE); CloseHandle(threads[i]); }
  CoInitializeEx(NULL, COINIT_MULTITHREADED); audio_release(); MMRESULT released = midi_release();
  MMRESULT spare_released = midi_standby(0xffffffffu, L""); CoUninitialize();
  DestroyWindow(window); DestroyWindow(owner); CloseHandle(engine.audio_wake); CloseHandle(engine.data_wake); CloseHandle(engine.prefill_wake); CloseHandle(engine.telemetry_wake); CloseHandle(engine.status_wake); CloseHandle(engine.quit);
  DeleteCriticalSection(&engine.lock); DeleteCriticalSection(&engine.output_lock); DeleteCriticalSection(&engine.midi_lock);
  return released == MMSYSERR_NOERROR && spare_released == MMSYSERR_NOERROR ? 0 : 6;
}
