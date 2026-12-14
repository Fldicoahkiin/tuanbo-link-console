import { findLocalObsPid, findLocalObsProcess } from './obs-editor-preview';
import { readObsWindow } from './process-identity';

/** OBS may accept authenticated reads before its UI has finished connecting
 * signal handlers. CreateScene during that window can deadlock OBS itself.
 * Do this once per local connection, never on the audio clock or on a cut. */
export async function confirmObsWindow(address: string, helper: string, timeoutMs: number,
  locate = findLocalObsProcess, read = readObsWindow): Promise<void> {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname)) return;
  const identity = await locate(address, helper);
  if (!identity) throw new Error('无法确认本机 OBS 的连接，请核对端口后重新连接');
  const status = await read(helper, identity, timeoutMs);
  switch (status) {
    case 'ready': return;
    case 'changed': throw new Error('本机 OBS 已关闭或更换，请重新连接');
    case 'missing': throw new Error('还没找到 OBS 主窗口，请等 OBS 打开后重新连接');
    case 'denied': throw new Error('Windows 拒绝检查 OBS 窗口，请检查两个程序的运行权限');
    case 'unavailable': throw new Error('无法确认本机 OBS 是否仍在运行，请检查 OBS 后再连接');
    case 'timeout': throw new Error('OBS 主窗口没有响应。请检查 OBS 是否卡住或有启动提示，恢复后重新连接');
  }
}

/** Wait for the owned process to listen before the single WebSocket connect attempt. */
export async function waitForObsEndpoint(address: string, pid: number, timeoutMs: number, locate = findLocalObsPid, stillRunning?: () => Promise<boolean>): Promise<void> {
  const url = new URL(address);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('OBS 组件只能用于本机的 OBS');
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const listeningPid = await locate(address);
    if (listeningPid === pid) return;
    if (listeningPid !== null) throw new Error(`OBS 的 ${obsPort(url)} 端口被另一个程序占用了，请在「设备连接」里检查端口`);
    await new Promise<void>((resolve) => setTimeout(resolve, 250));
  }
  if (stillRunning && !await stillRunning()) throw new Error('刚才准备连接的 OBS 已退出，请打开 OBS 后重新连接。');
  throw new Error(obsEndpointNotListening(url));
}

function obsPort(url: URL): string {
  return url.port || (url.protocol === 'wss:' ? '443' : '80');
}

function obsEndpointNotListening(url: URL): string {
  return `本机 OBS 的 ${obsPort(url)} 端口没有响应。如果 OBS 窗口停在“安全模式”询问框，请先选择正常模式。在 OBS 的“工具 → WebSocket 服务器设置”中取消勾选“开启 WebSocket 服务器”，点“确定”，再勾选并点“确定”，然后回到联动台重新连接。`;
}

/** A failed handshake is not proof OBS is closed, nor that it owns the local port. */
export async function localObsConnectFailure(address: string, error: unknown, running: () => Promise<boolean>, locate = findLocalObsPid): Promise<string | null> {
  const url = URL.parse(address);
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !(error instanceof Error)) return null;
  const code = 'code' in error ? error.code : undefined;
  // obs-websocket-js drops the individual socket errors when Node tries both localhost addresses.
  const refused = code === 'ECONNREFUSED' || /\bconnect ECONNREFUSED\b/.test(error.message) || (code === 1006 && !error.message);
  if (!refused && !/server sent (?:no|an invalid) subprotocol|Unexpected server response|OBS WebSocket 连接超时|socket hang up/i.test(error.message)) return null;
  try {
    if (await locate(address) === null && refused && await running()) return obsEndpointNotListening(url);
  } catch (inspectionError) {
    return inspectionError instanceof Error ? inspectionError.message : String(inspectionError);
  }
  return null;
}
