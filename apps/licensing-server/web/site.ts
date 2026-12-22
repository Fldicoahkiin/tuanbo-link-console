import { purchaseCatalogResponseSchema } from '../../../packages/schema/src/purchase';
import { checkInstaller } from './check-installer';

const installer = document.querySelector<HTMLInputElement>('#installer-file');
const result = document.getElementById('installer-result');
if (installer && result) installer.addEventListener('change', () => { void verifySelected(installer, result); });

async function verifySelected(installer: HTMLInputElement, result: HTMLElement): Promise<void> {
  const file = installer.files?.[0];
  if (!file) return;
  installer.disabled = true;
  const { size, sha512, version } = installer.dataset;
  try {
    const ok = await checkInstaller(file, Number(size), sha512, percent => {
      result.textContent = `正在本机检查文件… ${percent}%`;
    });
    result.textContent = ok ? `文件与官网 ${version} 版一致。请退出旧版后打开安装包。`
      : `文件与官网 ${version} 版不一致。请按 Ctrl+J 检查下载是否中断，或重新下载当前版本。`;
  } catch (error) {
    result.textContent = `无法检查文件，请重新选择。原因：${error instanceof Error ? error.message : String(error)}`;
  } finally { installer.disabled = false; installer.value = ''; }
}

const plans = document.getElementById('catalog-plans');
const reload = document.getElementById('catalog-reload');
async function loadCatalog(): Promise<void> {
  if (!plans) return;
  plans.textContent = '正在读取可售套餐…';
  if (reload) reload.hidden = true;
  try {
    const response = await fetch('/v1/catalog', { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error('暂时无法读取套餐。请重新读取，或联系支持。');
    const catalog = purchaseCatalogResponseSchema.parse(await response.json());
    if (!catalog.available || catalog.offers.length === 0) { plans.textContent = '暂未开放购买。已有订单仍可恢复查询。'; return; }
    plans.replaceChildren(...catalog.offers.map(offer => {
      const article = document.createElement('article');
      const label = document.createElement('h3'); label.textContent = offer.useDays === 30 ? '月付授权' : offer.useDays === 365 ? '年付授权' : `${offer.useDays} 天授权`;
      const name = document.createElement('p'); name.className = 'plan-name'; name.textContent = offer.name;
      const price = document.createElement('p'); price.className = 'price'; price.textContent = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: catalog.currency, maximumFractionDigits: 2 }).format(offer.unitAmountFen / 100);
      const duration = document.createElement('p'); duration.textContent = `${offer.useDays} 天 / 台 · 含 ${offer.updatesDays} 天更新权益`;
      const link = document.createElement('a'); link.className = 'button secondary'; link.href = '/purchase/'; link.textContent = '查看套餐并购买';
      article.append(label, name, price, duration, link); return article;
    }));
  } catch (error) {
    const panel = document.createElement('div');
    panel.className = 'catalog-unavailable';
    const title = document.createElement('strong');
    title.textContent = error instanceof Error && error.message.startsWith('暂时') ? error.message : '套餐暂时无法读取';
    const detail = document.createElement('span');
    detail.textContent = '请重新读取，或前往购买页查看当前授权方案。';
    const link = document.createElement('a');
    link.className = 'button secondary';
    link.href = '/purchase/';
    link.textContent = '前往购买页';
    panel.append(title, detail, link);
    plans.replaceChildren(panel);
    if (reload) reload.hidden = false;
  }
}
reload?.addEventListener('click', () => { void loadCatalog(); });
if (plans) void loadCatalog();

const showcaseImage = document.getElementById('showcase-image') as HTMLImageElement | null;
const showcaseTitle = document.getElementById('showcase-title');
const showcaseText = document.getElementById('showcase-text');
document.querySelectorAll<HTMLButtonElement>('[data-showcase-key]').forEach(button => button.addEventListener('click', () => {
  if (!showcaseImage || !showcaseTitle || !showcaseText) return;
  const src = button.dataset.showcaseSrc;
  const title = button.dataset.showcaseTitle;
  const text = button.dataset.showcaseText;
  if (!src || !title || !text) return;
  showcaseImage.src = src;
  showcaseImage.alt = `Luma当前版本${title}真实工作区`;
  showcaseTitle.textContent = title;
  showcaseText.textContent = text;
  document.querySelectorAll<HTMLButtonElement>('[data-showcase-key]').forEach(tab => {
    const active = tab === button;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
}));

const demoContent: Record<string, { eyebrow: string; title: string; text: string; state: string; detail: string }> = {
  prepare: {
    eyebrow: '01 / 准备节目',
    title: '先把一首节目排顺',
    text: '从节目单进入编辑器，导入音乐，按波形放置素材和机位。保存后，下一次排练可以从同一个版本继续。',
    state: '工程可保存',
    detail: '节目单 · 音乐 · 画面编排'
  },
  sync: {
    eyebrow: '02 / 对齐画面',
    title: '让画面跟着播放头走',
    text: '机位和素材片段共享一条时间线。OBS 继续负责正式合成，联动台只更新自己创建的场景项。',
    state: 'OBS 场景已配置',
    detail: '沿用已有场景 · 只更新联动台自有项'
  },
  light: {
    eyebrow: '03 / 预演灯光',
    title: '先离线确认，再决定是否出灯',
    text: '把 Cue 放到歌曲位置上，使用软件控台离线预演，或与 grandMA2 进行编排和同步。正式出灯由操作员手动开启。',
    state: '灯光预演',
    detail: 'MA2 / 软件控台 · 正式出灯由操作员开启'
  },
  play: {
    eyebrow: '04 / 现场播放',
    title: '内部主控与 P1 跟随，明确选择',
    text: '内部播放时由实际音频位置驱动时间线，P1 跟随时接收 MTC。异常跳变会冻结自动 Cue，不会偷偷换主控。',
    state: '播放模式已选择',
    detail: '内部主控或 P1 跟随 · MTC 状态可检查'
  }
};

const demoEyebrow = document.getElementById('demo-eyebrow');
const demoTitle = document.getElementById('demo-title');
const demoText = document.getElementById('demo-text');
const demoState = document.getElementById('demo-state');
document.querySelectorAll<HTMLButtonElement>('[data-demo-key]').forEach(button => button.addEventListener('click', () => {
  const key = button.dataset.demoKey;
  if (!key) return;
  const content = demoContent[key];
  if (!content || !demoEyebrow || !demoTitle || !demoText || !demoState) return;
  demoEyebrow.textContent = content.eyebrow;
  demoTitle.textContent = content.title;
  demoText.textContent = content.text;
  demoState.replaceChildren(
    Object.assign(document.createElement('span'), { className: 'state-dot' }),
    Object.assign(document.createElement('strong'), { textContent: content.state }),
    Object.assign(document.createElement('small'), { textContent: content.detail })
  );
  document.querySelectorAll<HTMLButtonElement>('[data-demo-key]').forEach(tab => {
    const active = tab === button;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
}));

const imageViewer = document.querySelector<HTMLDialogElement>('#image-viewer');
const enlarged = imageViewer?.querySelector('img');
document.querySelectorAll<HTMLButtonElement>('[data-image]').forEach(button => button.addEventListener('click', () => {
  const image = button.querySelector('img');
  if (!imageViewer || !enlarged || !image) return;
  enlarged.src = image.currentSrc || image.src;
  enlarged.alt = image.alt;
  imageViewer.showModal();
}));
imageViewer?.addEventListener('click', event => { if (event.target === imageViewer) imageViewer.close(); });

const recording = document.querySelector<HTMLVideoElement>('.product-recording video');
const videoMessage = document.getElementById('video-message');
if (recording && videoMessage) {
  const play = async (lighting: boolean, seconds: number) => {
    videoMessage.textContent = '';
    const file = lighting ? 'lighting' : 'overview';
    const url = '/media/20261010-' + file + '.mp4';
    if (recording.getAttribute('src') !== url) {
      const captions = recording.querySelector('track');
      if (captions && lighting) captions.removeAttribute('src');
      else if (captions) {
        captions.src = '/media/20261010-overview.vtt';
        captions.track.mode = 'showing';
      }
      recording.src = url;
    }
    recording.currentTime = seconds;
    try { await recording.play(); }
    catch (error) {
      if (recording.getAttribute('src') === url) videoMessage.textContent = '录像暂时无法播放，请刷新页面再试。';
      console.error(error);
    }
  };
  document.querySelectorAll<HTMLButtonElement>('.product-recording button').forEach(button =>
    button.addEventListener('click', () => void play(button.dataset.clip === 'lighting', Number(button.dataset.time ?? 0))));
  recording.addEventListener('play', () => {
    if (!recording.getAttribute('src')) void play(false,0);
  });
}
