type Subscription = { ready: (url: string) => void; failed: (message: string) => void };
type Read = (signal: AbortSignal) => Promise<string>;
type Sheet = { subscribers: Set<Subscription>; url?: string; cancel: () => void };

// Split clips can share a sheet. Keep its URL only while it is visible in this project.
const visible = new Map<string, Sheet>();
const waiting = new Set<() => Promise<void>>();
let running = false;
function pump() {
  const next = waiting.values().next().value;
  if (running || !next) return;
  waiting.delete(next);
  running = true;
  void next().finally(() => { running = false; pump(); });
}

function schedule(read: Read): Sheet {
  const controller = new AbortController();
  const load = async () => {
    try {
      sheet.url = await read(controller.signal);
      for (const subscriber of sheet.subscribers) subscriber.ready(sheet.url);
    } catch (reason) {
      if (controller.signal.aborted) return;
      const message = reason instanceof Error ? reason.message : String(reason);
      for (const subscriber of sheet.subscribers) subscriber.failed(message);
    }
  };
  const timer = setTimeout(() => { waiting.add(load); pump(); }, 120);
  const sheet: Sheet = { subscribers: new Set(), cancel: () => {
    clearTimeout(timer);
    waiting.delete(load);
    controller.abort();
  } };
  return sheet;
}

export function watchFilmstrip(key: string, read: Read, subscriber: Subscription, paused = false) {
  const existing = visible.get(key);
  if (paused && !existing?.url) return;
  const sheet = existing ?? schedule(read);
  visible.set(key, sheet);
  sheet.subscribers.add(subscriber);
  if (sheet.url) subscriber.ready(sheet.url);
  return () => {
    sheet.subscribers.delete(subscriber);
    if (sheet.subscribers.size === 0 && visible.get(key) === sheet) {
      sheet.cancel();
      visible.delete(key);
    }
  };
}
