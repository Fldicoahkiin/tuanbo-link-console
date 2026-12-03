import { findLocalObsPid } from './obs-editor-preview';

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
