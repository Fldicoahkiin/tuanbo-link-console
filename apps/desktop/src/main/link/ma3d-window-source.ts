import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { desktopCapturer } from 'electron';
import ffmpegPath from 'ffmpeg-static';
import { executePowerShell } from './windows-integration-detector';

const jpegEnd = Buffer.from([0xff, 0xd9]);

export class Ma3dWindowPreview {
  private capture: ReturnType<typeof spawn> | undefined;
  private latest = '';
  private failure = '';
  private idle?: NodeJS.Timeout;

  private stop() {
    clearTimeout(this.idle);
    this.capture?.kill();
    this.capture = undefined;
    this.latest = '';
  }

  async open() {
    this.stop();
    const handle = (await executePowerShell(
      "Get-Process -Name MA3D -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path -and [IO.Path]::GetFileName($_.Path) -ieq 'MA3D.exe' } | ForEach-Object { $_.MainWindowHandle.ToInt64() }",
      5000
    )).trim();
    if (!/^\d+$/.test(handle)) throw new Error('请打开当前舞台，并保留一个 MA 3D 主窗口。');
    const windows = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
    const matches = windows.filter(source => source.name === 'MA 3D');
    if (matches.length !== 1 || matches[0]?.id.split(':')[1] !== handle) throw new Error('请还原当前 MA 3D 主窗口，再打开实时舞台。');
    if (!ffmpegPath) throw new Error('缺少 FFmpeg 组件，请重新安装联动台。');
    const child = spawn(ffmpegPath.replace('app.asar', 'app.asar.unpacked'), [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'gdigrab', '-framerate', '15', '-draw_mouse', '0',
      '-i', 'title=MA 3D', '-an', '-vf', 'scale=960:-2', '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1'
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.capture = child;
    this.failure = '';
    let partial = Buffer.alloc(0);
    let diagnostic = '';
    child.stderr.on('data', (chunk: Buffer) => { diagnostic = (diagnostic + chunk.toString()).slice(-512); });
    const failed = (reason: string) => {
      if (this.capture !== child) return;
      this.failure = 'MA 3D 画面已中断。请还原舞台窗口并重新打开预览。' + reason;
      this.stop();
    };
    child.on('error', error => failed(error.message));
    child.once('close', () => failed(diagnostic));
    child.stdout.on('data', (chunk: Buffer) => {
      if (this.capture !== child) return;
      partial = Buffer.concat([partial, chunk]);
      let end: number;
      while ((end = partial.indexOf(jpegEnd)) >= 0) {
        this.latest = 'data:image/jpeg;base64,' + partial.subarray(0, end + 2).toString('base64');
        partial = partial.subarray(end + 2);
        child.stdout.emit('stage-frame');
      }
      if (partial.length > 4 * 1024 * 1024) failed('画面数据不完整。');
    });
    try {
      await Promise.race([
        once(child.stdout, 'stage-frame', { signal: AbortSignal.timeout(4000) }),
        once(child, 'close', { signal: AbortSignal.timeout(4000) }).then(() => { throw new Error(this.failure || 'MA 3D 已关闭。'); })
      ]);
      return this.frame();
    } catch (cause) {
      if (this.capture === child) this.stop();
      throw new Error(this.failure || '未收到 MA 3D 画面，请还原舞台窗口后重试。', { cause });
    }
  }

  frame() {
    if (!this.capture || !this.latest) throw new Error(this.failure || '请重新打开 MA 3D 实时舞台。');
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), 3000);
    return this.latest;
  }
}
