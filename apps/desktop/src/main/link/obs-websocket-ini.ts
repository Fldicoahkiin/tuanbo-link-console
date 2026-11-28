// obs-websocket through 5.4 stores its settings in the OBSWebSocket section of global.ini.
// Preserve unrelated sections, comments, the BOM and existing line endings when enabling it.
export function obsWebSocketIni(text: string) {
  const section = /^(?:\uFEFF)?[ \t]*\[OBSWebSocket\][ \t]*\r?$/im.exec(text);
  const start = section ? section.index + section[0].length : text.length;
  const rest = text.slice(start);
  const next = /^[ \t]*\[/m.exec(rest);
  const body = rest.slice(0, next?.index);
  const field = (key: string) => new RegExp('^([ \\t]*' + key + '=)([^\\r\\n]*)', 'im');
  const get = (key: string) => field(key).exec(body)?.[2];
  const bool = (key: string) => {
    const value = get(key);
    if (value === undefined) return undefined;
    if (/^(true|1)$/i.test(value)) return true;
    if (/^(false|0)$/i.test(value)) return false;
    throw new Error('OBS 连接设置中的开关无效，请在 OBS 的 WebSocket 设置里检查。');
  };
  const rawPassword = get('ServerPassword') ?? '';
  const password = rawPassword.replace(/\\([\\nr])/g, (_, c: string) => c === 'n' ? '\n' : c === 'r' ? '\r' : c);
  return {
    present: Boolean(section),
    settings: { server_enabled: bool('ServerEnabled'), auth_required: bool('AuthRequired'),
      server_port: get('ServerPort') === undefined ? undefined : Number(get('ServerPort')), server_password: password },
    enable(newPassword: string): string {
      const newline = text.includes('\r\n') ? '\r\n' : '\n';
      let updated = body;
      const set = (key: string, value: string): void => {
        const pattern = field(key);
        if (pattern.test(updated)) updated = updated.replace(pattern, (_match, prefix: string) => prefix + value);
        else updated += (updated.endsWith('\n') ? '' : newline) + key + '=' + value + newline;
      };
      set('ServerEnabled', 'true');
      if (newPassword !== password) set('ServerPassword', newPassword);
      if (section) return text.slice(0, start) + updated + rest.slice(body.length);
      return text + (text.endsWith('\n') || !text ? '' : newline) + '[OBSWebSocket]' + updated;
    }
  };
}
