const origin = 'https://tuanbo-link.jinhefilm.com';
function guideVisual(index) {
  const content = [
    '<div class="guide-diagram"><span class="guide-box active">节目单</span><b>→</b><span class="guide-box">音乐</span><b>→</b><span class="guide-box">保存工程</span></div>',
    '<div class="guide-diagram vertical"><span class="guide-box">导入音乐</span><span class="guide-line"></span><span class="guide-box active">波形定位</span><span class="guide-line"></span><span class="guide-box">放置素材</span></div>',
    '<div class="guide-diagram"><span class="guide-box active">OBS</span><b>↔</b><span class="guide-box">场景</span><b>↔</b><span class="guide-box">联动台</span></div>',
    '<div class="guide-diagram"><span class="guide-track">机位 A</span><span class="guide-track active">素材 B</span><span class="guide-track">背景</span></div>',
    '<div class="guide-diagram"><span class="guide-box">Cue</span><b>+</b><span class="guide-box active">时间线</span><b>→</b><span class="guide-box">预演</span></div>',
    '<div class="guide-diagram checks"><span>✓ OBS</span><span>✓ MIDI</span><span>✓ 音频</span><span>✓ 灯光</span></div>'
  ];
  return `<div class="guide-step-visual" aria-hidden="true">${content[index] ?? content[0]}</div>`;
}

export function layout(title, path, body, purchase = false) {
  const description = 'Luma：把节目单、音乐、画面、机位和灯光放在同一条时间线，面向 Windows 团播现场的节目编排与设备联动软件。';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><meta name="theme-color" content="#080b10"><meta name="referrer" content="no-referrer"><title>${title} · Luma</title><meta name="description" content="${description}"><link rel="canonical" href="${origin}${path}"><meta property="og:title" content="${title} · Luma"><meta property="og:description" content="${description}"><meta property="og:type" content="website"><meta property="og:url" content="${origin}${path}"><link rel="stylesheet" href="/site.css">${purchase ? '<link rel="stylesheet" href="/purchase.css">' : ''}<script type="module" src="/${purchase ? 'purchase' : 'site'}.js"></script></head>
<body class="${path === '/' ? 'home-page' : ''}"><a class="skip-link" href="#main">跳到正文</a><header class="site-header"><div class="header-inner"><a class="brand" href="/" aria-label="Luma首页"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>Luma</a><nav aria-label="页面导航"><a href="/#modules">功能</a><a href="/#workflow">怎么用</a><a href="/guide/" ${path === '/guide/' ? 'aria-current="page"' : ''}>指南</a><a href="/download/" ${path === '/download/' ? 'aria-current="page"' : ''}>下载</a></nav><a class="button small" href="/purchase/">购买授权</a></div></header>
<main id="main">${body}</main><footer><a class="brand" href="/">Luma</a><div><a href="/guide/">使用指南</a><a href="/purchase/#receipt">恢复订单</a><a href="mailto:info@jinhefilm.com">联系支持</a><a href="/terms/">服务条款</a><a href="/refund/">退款政策</a><a href="/privacy/">隐私政策</a></div><p>Windows 节目编排与设备联动软件</p><a class="filing" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">蜀ICP备2026056101号-2</a></footer></body></html>`;
}

export function homepage(releaseVersion = '当前正式版') {
  const panels = [
    ['节目单', '安排整场节目', '从一场演出的节目顺序开始，把每首歌的播放参数、素材数量和灯光状态放在一个可检查的列表里。', '/assets/20261010-programs.webp', ['节目与分组排序，拖动调整出场顺序', '保存音频、音量、起止范围和 MTC 起始码', '一眼查看画面、动作 MIDI、灯光与 VJ 是否已准备', '选择联动台内部主控或 P1 跟随后再进入播放']],
    ['编辑器', '像剪辑一样编辑', '音乐是主轴，机位、视频、图片、音效、灯光点和 VJ 片段都在同一条时间线上完成编排。', '/assets/20261010-timeline.webp', ['拖动、分割、修剪、复制、替换、锁定、吸附和撤销重做', 'Ctrl+B 分割，Q / W 修剪到播放头，↑↓ 跳剪辑点', '设置素材位置、大小、裁剪、镜像、不透明度和持续时长', '播放头定位后预览 OBS 画面与各轨道的实际衔接']],
    ['VJ', '预设跟着音乐走', '把预设、图片和视频放进 VJ 轨道，配置图层、区域和输出屏，让大屏效果跟着真实播放位置触发。', '/assets/20261010-rehearsal.webp', ['从效果库拖入预设或视频素材', '编辑图层顺序、区域变换、透明度和混合方式', '按播放头触发片段，支持外接大屏和多区域输出', '独立预演 VJ，确认后再接入正式输出']],
    ['灯光工作台', '排练后再出灯', 'Cue 网格、节拍波形和共用时间线放在一起，先完成编排与试听，再由操作员决定是否出实灯。', '/assets/20261010-lighting.webp', ['Cue 网格中选择、查看属性并单 Cue 试听', '按歌曲波形、BPM 和标记放置灯光点', '与 grandMA2 双向同步，或使用软件控台离线预演', '播放正式只发 MTC，工作台可选择试听触发模式和实灯输出']]
  ];
  const panelMarkup = panels.map(([title, heading, text, src, points], index) => `<article class="product-proof-row"><div class="product-proof-shot"><div class="product-shot-bar"><span class="window-dot"></span><span class="window-dot"></span><span class="window-dot"></span><b>Luma / ${title}</b><em>当前版本 · 真实工作区</em></div><button type="button" class="product-enlarge" data-image aria-label="放大${title}工作区截图"><img loading="lazy" src="${src}" alt="Luma 当前版本 ${title} 工作区截图" /></button></div><div class="product-proof-copy"><p class="product-overline">0${index + 1} / 工作区</p><h3>${heading}</h3><p>${text}</p><ul>${points.map(point => `<li>${point}</li>`).join('')}</ul><span class="product-tag">${title}</span></div></article>`).join('');
  return layout('现场节目编排工作台', '/', `<section class="product-hero"><div class="wrap product-hero-grid"><div class="product-hero-copy"><p class="product-overline">现场节目编排工作台 / ${releaseVersion}</p><h1>一条时间线，控制整场现场。</h1><p class="product-lead">节目、画面、灯光和 VJ 共用一个播放头。编辑时像剪辑，演出时按一次 GO。</p><div class="product-actions"><a class="button" href="#purchase">购买授权</a><a class="button secondary" href="#showcase">查看真实工作区</a></div><div class="product-facts"><span><b>4</b> 个核心工作区</span><span><b>1</b> 条共享时间线</span><span><b>3</b> 路现场输出</span></div></div><div class="product-hero-media"><div class="product-shot-bar"><span class="window-dot"></span><span class="window-dot"></span><span class="window-dot"></span><b>Luma / 编辑器</b><em>${releaseVersion} · 当前版本</em></div><img src="/assets/20261010-timeline.webp" alt="Luma 当前版本编辑器与 VJ 编排工作区" /></div></div></section>
  <section class="product-nav"><div class="wrap product-nav-grid"><a href="#modules"><span>01</span><strong>节目单</strong><small>多节目排序与播放</small></a><a href="#modules"><span>02</span><strong>编辑器</strong><small>素材、机位和时间线</small></a><a href="#modules"><span>03</span><strong>VJ</strong><small>预设、图层和大屏</small></a><a href="#modules"><span>04</span><strong>灯光</strong><small>Cue、节拍和预演</small></a></div></section>
  <section id="modules" class="product-modules"><div class="wrap"><div class="product-section-head"><div><p class="product-overline">功能地图</p><h2>四个板块，各自把一件事做好。</h2></div><p>从整场节目管理，到逐帧编辑、VJ 编排和灯光预演。每个工作区都围绕同一条时间线协作。</p></div><div class="product-module-grid"><article><header><span>01</span><div><h3>节目单</h3><p>管理整场演出</p></div></header><ul><li>节目、分组与出场顺序</li><li>音频、音量、起止范围与 MTC</li><li>素材、动作 MIDI、灯光和 VJ 状态</li><li>联动台主控 / P1 跟随模式</li></ul></article><article><header><span>02</span><div><h3>编辑器</h3><p>像剪辑一样编排</p></div></header><ul><li>音乐、机位、视频、图片和音效轨道</li><li>拖动、分割、修剪、复制、替换</li><li>位置、大小、裁剪、镜像与不透明度</li><li>播放头定位与 OBS 画面预览</li></ul></article><article><header><span>03</span><div><h3>VJ</h3><p>把效果放进节奏</p></div></header><ul><li>预设、视频素材和效果库</li><li>图层顺序、区域和多屏输出</li><li>跟随播放头触发 VJ 片段</li><li>独立预演后再接正式输出</li></ul></article><article><header><span>04</span><div><h3>灯光工作台</h3><p>编排、试听、再出灯</p></div></header><ul><li>Cue 网格、属性查看与单 Cue 试听</li><li>按 BPM、波形和标记放置灯光点</li><li>grandMA2 双向同步 / 软件控台预演</li><li>正式播放发 MTC，实灯由操作员开启</li></ul></article></div></div></section>
  <section id="programs" class="product-programs"><div class="wrap product-programs-grid"><div><p class="product-overline">节目单工作区</p><h2>先把整场节目排顺。</h2><p>开场、主节目、PK、返场都放在同一套工程里。选中节目后，右侧能看到当前歌曲的时长、音频、素材、灯光点和同步状态。</p><ul class="product-checks"><li>拖动调整节目顺序与分组</li><li>每首节目独立编辑和保存</li><li>播放前查看动作、灯光和素材</li></ul></div><div class="product-program-list"><div class="product-list-head"><b>全部节目 <i>04</i></b><span>已排序 · 12:39</span></div><div class="product-program-item active"><b>01</b><div><strong>开场舞 · Neon Intro</strong><small>1 个灯光点 · 4 个素材 · MTC 00:00:00</small></div><time>01:18</time></div><div class="product-program-item"><b>02</b><div><strong>互动串烧 · Main Set</strong><small>6 个灯光点 · 8 个素材 · VJ 片段 3</small></div><time>03:42</time></div><div class="product-program-item"><b>03</b><div><strong>PK 高潮 · Battle Peak</strong><small>9 个灯光点 · 12 个素材 · 软件控台场景</small></div><time>05:08</time></div><div class="product-program-item"><b>04</b><div><strong>返场收尾 · After Glow</strong><small>3 个灯光点 · 5 个素材 · P1 跟随可用</small></div><time>02:31</time></div><div class="product-list-foot"><span>总时长 12:39</span><span>开场 / 主节目 / 返场</span></div></div></div></section>
  <section id="showcase" class="product-showcase"><div class="wrap"><div class="product-section-head"><div><p class="product-overline">完整功能演示</p><h2>四个工作区，功能看得见。</h2></div><p>下面的截图来自当前版本桌面端，每张图都展示完整工作区。右侧列出现场真正会用到的操作。</p></div><div class="product-proof-stack">${panelMarkup}</div></div></section>
  <dialog id="image-viewer" aria-label="工作区截图"><form method="dialog"><button class="button secondary">关闭</button></form><img alt="工作区截图" /></dialog>
  <section class="product-recording wrap" aria-label="操作录像"><div><p class="product-overline">操作录像 / 90 秒</p><h2>从编排到切换机位</h2><p>录像使用早期版本，当前界面请看上方截图。</p>
  <div class="product-actions"><button class="button" data-time="0">从头播放</button><button class="button secondary" data-time="40">看机位切换</button><button class="button secondary" data-time="60">看灯光编排</button><button class="button secondary" data-clip="lighting">灯光工作台短片</button></div><p role="status" id="video-message"></p></div>
  <video controls preload="none" muted playsinline poster="/assets/20261010-timeline.webp" aria-label="节目编排录像"><track kind="captions" srclang="zh" label="中文" default /></video></section>
  <section id="features" class="product-timeline"><div class="wrap"><div class="product-section-head"><div><p class="product-overline">共享时间线</p><h2>剪辑一次，现场三路一起执行。</h2></div><p>音乐波形是主轴。机位、画面素材、灯光 Cue 和 VJ 片段都贴在同一个播放头上。</p></div><div class="product-timeline-board"><div class="product-timeline-head"><div><span class="timeline-status-dot"></span><b>节目 01 · 开场串烧</b><small>00:53 · 130.43 BPM · 已保存</small></div><button type="button">GO 播放</button></div><div class="product-ruler"><span>00:00</span><span>00:05</span><span>00:10</span><span>00:15</span><span>00:20</span><span>00:25</span><span>00:30</span><span>00:35</span><span>00:40</span><span>00:45</span><span>00:53</span></div><div class="product-timeline-grid"><div class="product-timeline-labels"><span>音乐</span><span>机位</span><span>画面</span><span>灯光</span><span>VJ</span><span>标记</span></div><div class="product-timeline-canvas"><i class="product-playhead"></i><div class="product-lane product-audio"><div class="product-wave"></div></div><div class="product-lane"><b class="clip blue w1">场景 4 · 开场</b><b class="clip blue w2">机位 A</b><b class="clip blue w3">机位 B</b><b class="clip blue w4">全景收束</b></div><div class="product-lane"><b class="clip cyan w1">开场片头</b><b class="clip cyan w5">舞蹈主画面</b><b class="clip cyan w3">互动贴纸</b><b class="clip cyan w4">品牌收尾</b></div><div class="product-lane"><b class="clip amber w1">Cue 01</b><b class="clip amber w5">Cue 02 · 追光</b><b class="clip amber w6">Cue 03 · 高潮</b><b class="clip amber w2">Cue 04</b></div><div class="product-lane"><b class="clip purple w4">VJ / 粒子</b><b class="clip purple w5">VJ / 几何</b><b class="clip purple w3">VJ / 闪白</b></div><div class="product-lane product-markers"><em>进场</em><em>第一次高潮</em><em>收尾</em></div></div></div><div class="product-timeline-legend"><span><i class="blue-dot"></i>画面 / 机位</span><span><i class="amber-dot"></i>灯光 Cue</span><span><i class="purple-dot"></i>VJ 片段</span><span><i class="green-dot"></i>播放头同步触发</span></div></div></div></section>
  <section id="workflow" class="product-outputs"><div class="wrap"><div class="product-section-head"><div><p class="product-overline">播放时发生什么</p><h2>一个播放头，三路输出。</h2></div><p>联动台负责时序，OBS、MA2 和外接大屏继续负责各自的专业输出。</p></div><div class="product-output-grid"><article><span>01</span><h3>OBS 直播画面</h3><p>按时间线切场景、切机位、上素材和显示来源，正式合成仍由 OBS 完成。</p><b>场景 · 素材 · 来源</b></article><article><span>02</span><h3>VJ 舞台大屏</h3><p>预设、图片、视频和图层拖到波形上，外接大屏跟着实际播放位置运行。</p><b>预设 · 图层 · 多屏</b></article><article><span>03</span><h3>MA2 / 软件控台</h3><p>先按节拍编排和离线预演，由操作员确认同步或开启实灯输出。</p><b>Cue · 节拍 · 预演</b></article></div></div></section>
  <section id="purchase" class="product-buy"><div class="wrap"><div class="product-section-head"><div><p class="product-overline">授权方案</p><h2>从一台主控电脑开始。</h2></div><p>按月或按年使用，购买前先确认 OBS、P1、MIDI 和 grandMA2 的设备组合。</p></div><div id="catalog-plans" class="catalog-plans" aria-live="polite"><p>正在读取可售套餐…</p></div><button id="catalog-reload" class="text-button" type="button" hidden>重新读取套餐</button><p class="fine">每份授权绑定一台电脑，不自动扣款。</p><a class="text-link" href="/purchase/#receipt">已有订单？恢复激活码</a></div></section>
  <section class="product-faq"><div class="wrap"><div class="product-section-head"><div><p class="product-overline">购买前</p><h2>先确认三个问题。</h2></div><a class="button secondary" href="mailto:info@jinhefilm.com?subject=Luma设备适配确认">咨询设备适配</a></div><div class="product-faq-grid"><details><summary>能像剪映一样剪辑吗？</summary><p>支持拖动、分割、修剪、多选、复制、替换、锁定、吸附、撤销重做，以及 Ctrl+B、Q/W 等快捷键。</p></details><details><summary>一键触发包括哪些输出？</summary><p>同一条时间线可以编排 OBS 画面、灯光 Cue、软件控台场景和 VJ 大屏片段。</p></details><details><summary>需要换掉 OBS、P1 或 MA2 吗？</summary><p>不需要。联动台负责节目和时序，专业软件继续负责各自的输出。</p></details></div></div></section>`);
}

/** Release notes from release-notes/X.Y.Z.md (parsed by scripts/release-notes.mjs), newest first. */
export function downloadPage(release, notes) {
  return layout('下载 Windows 正式版', '/download/', `<section class="wrap page-intro"><p class="eyebrow">下载</p><h1>Luma · Windows 正式版</h1><p class="lead">先确认设备环境，再下载、安装并激活。</p></section><section class="wrap download-layout"><div class="download-panel"><span class="eyebrow">正式发行</span><h2>${release.version}</h2><p>Windows x64 · ${release.date} 发布 · ${(release.size / 1048576).toFixed(1)} MiB</p><p>用于节目编排、画面联动、灯光时间线和现场排练。</p><a class="button" href="${release.url}">下载安装包</a><p class="fine">使用需购买授权，无免费版或试用。</p><details><summary>安装包打不开？检查下载文件</summary><p class="fine">选择下载好的安装包，在本机核对大小和内容。文件不会上传。</p><input aria-label="选择安装包" type="file" accept=".exe" id="installer-file" data-size="${release.size}" data-sha512="${release.sha512}" data-version="${release.version}"><p id="installer-result" class="fine" role="status"></p></details><a href="/purchase/">查看授权与购买</a></div><div><h2>安装前</h2><ol class="steps"><li><strong>保存工程并退出软件</strong><p>已有安装可覆盖原目录升级，先保存当前节目。</p></li><li><strong>运行安装包</strong><p>下载完成后双击安装包。解压需要一些时间，请勿重复打开。如果 Windows 阻止运行，请先核对文件并联系技术支持。</p></li><li><strong>联网激活</strong><p>输入购买后领取的激活码。每份授权绑定一台电脑，每次启动需要联网验证。</p></li><li><strong>按设备排练</strong><p>把 OBS、P1、MIDI 和 grandMA2 接好，先跑通一首节目，再用于正式现场。</p></li></ol></div></section><section class="wrap release-notes" id="changelog"><h2>更新日志</h2><p>当前正式下载：${release.version}，${release.date} 发布。已经安装的电脑在软件的「设置 › 外观与更新 › 软件更新」里检查和安装新版本。</p>${notes.map((entry, index) => index === 0 ? `<article class="release-entry"><h3>${entry.version}</h3>${releaseNoteBlocks(entry)}</article>` : `<details class="release-entry"><summary>${entry.version}</summary>${releaseNoteBlocks(entry)}</details>`).join('')}<p>官网主视觉使用当前工作流示意图，不把早期截图或旧录屏当作正式版界面。正式版本的功能和限制以本页更新日志为准。灯光、OBS 和时间码接入需按实际设备环境排练确认。升级及设备接入问题请联系 <a href="mailto:info@jinhefilm.com">info@jinhefilm.com</a>。</p><a class="text-link" href="/guide/">阅读首次使用指南</a></section>`);
}

function releaseNoteBlocks(entry) {
  return entry.blocks.map(block => {
    switch (block.kind) {
      case 'heading': return `<h4>${escapeHtml(block.text)}</h4>`;
      case 'paragraph': return `<p>${releaseNoteInline(block.content)}</p>`;
      case 'list': return `<ul>${block.items.map(item => `<li>${releaseNoteInline(item)}</li>`).join('')}</ul>`;
      default: throw new Error(`未知的更新日志内容：${JSON.stringify(block)}`);
    }
  }).join('');
}

function releaseNoteInline(content) {
  return content.map(part => part.strong ? `<strong>${escapeHtml(part.text)}</strong>` : escapeHtml(part.text)).join('');
}

function escapeHtml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export function guidePage(releaseVersion = '当前正式版') {
  const steps = [
    ['建立节目', '新建并保存工程，把开场、主节目和返场按顺序放进节目单。每首节目保留自己的编排。'],
    ['导入素材', '导入音乐以及需要使用的视频和图片。对照波形调整素材的开始位置与时长。'],
    ['接入 OBS', '在设置的设备连接中配置 OBS，并检查预览组件。每个机位使用一个已有 OBS 场景。'],
    ['编排机位', '将机位场景安排到对应时间位置，核对机位片段结束后的下层素材接续。'],
    ['添加灯光', '从灯光素材库选择 Cue，放入灯光轨道并调整位置。联动台编排调用和时间，灯具参数仍在控台中编辑。'],
    ['排练检查', '明确选择内部音乐主控或 P1 跟随，检查设备与时间码状态，再播放测试节目。确认画面、音乐和灯光对应后再用于现场。']
  ];
  return layout('首次使用指南', '/guide/', `<section class="wrap page-intro"><p class="eyebrow">使用指南 / ${releaseVersion}</p><h1>从第一首节目开始。</h1><p class="lead">先完成编排，再连接设备排练。正式上场前，建议把整首节目完整跑一遍。</p><p class="notice"><strong>当前版本提示</strong> 官网图示已按当前正式版工作流重做，实际按钮名称和设备状态以你安装的版本为准。</p></section><div class="wrap guide-layout"><nav class="guide-nav" aria-label="指南章节">${steps.map(([title], i) => `<a href="#step-${i + 1}">${String(i + 1).padStart(2, '0')} ${title}</a>`).join('')}</nav><div>${steps.map(([title, text], i) => `<section class="guide-step" id="step-${i + 1}"><div><p class="eyebrow">${String(i + 1).padStart(2, '0')} / 首次使用</p><h2>${title}</h2><p>${text}</p></div>${guideVisual(i)}</section>`).join('')}<section class="guide-step guide-final"><div><p class="eyebrow">现场前</p><h2>两种音乐主控方式</h2><p><strong>内部音乐主控</strong> 联动台播放音乐，以实际播放位置驱动编排。</p><p><strong>P1 跟随</strong> P1 播放音乐，联动台接收 MTC 跟随。时间码异常时冻结自动 Cue，不自动切换主控。</p><h3>关于灯光同步</h3><p>播放期间的灯光编辑暂存于本地。停止后，按同步设置核对并写入。存在冲突或连接错误时，需要先处理提示再继续。</p><a class="text-link" href="mailto:info@jinhefilm.com?subject=Luma现场适配咨询">联系接入支持</a></div><div class="guide-final-card"><strong>排练清单</strong><span>工程已保存</span><span>音频已连接</span><span>OBS 已连接</span><span>MTC / 灯光已确认</span></div></section></div></div>`);
}

const support = '<a href="mailto:info@jinhefilm.com">info@jinhefilm.com</a>';
const legal = {
  terms: ['服务条款', 'Luma 软件授权与使用条款。购买、激活或使用本软件前，请阅读并确认以下内容。', [
    ['适用范围', `<p>本条款适用于 Luma Windows 桌面软件（以下简称“本软件”）的购买、激活、更新与使用，以及本网站提供的购买和订单服务。勾选同意并提交订单、激活或使用本软件，即表示你已阅读并接受本条款、<a href="/refund/">退款政策</a>和<a href="/privacy/">隐私政策</a>。代表公司购买的，你应已获得该公司授权。</p>`],
    ['授权内容', `<ul><li>本软件按授权周期销售：月付授权 30 天，年付授权 365 天，价格以下单时页面显示为准。全部功能包含在授权内，没有免费版或试用。</li><li>每份授权只绑定一台电脑。一台电脑需要一份授权，备用电脑也需单独购买。</li><li>授权期限自付款经服务端核实并交付激活码时起算，不从安装或首次激活起算。期限内可获得本软件的更新版本。</li><li>授权为非独占、不可转让、不可再许可的使用许可。购买授权不转移本软件的任何知识产权。</li><li>本软件每次启动需要联网验证授权。验证失败时无法进入工作区，可在网络恢复后重试。演出运行期间不会因授权到期或断网而被强制停止。</li></ul>`],
    ['购买与交付', `<ul><li>下单无需注册账号。订单凭据用于恢复订单和领取激活码，相当于领取密码，请自行妥善保存，不要转发。</li><li>付款通过支付宝完成。是否付款成功以服务端核实支付渠道结果为准，未核实到账前不会交付激活码。</li><li>领取权限自订单创建起 7 天内有效，请及时领取激活码。付款后未收到激活码的，请提供订单号联系 ${support}。</li></ul>`],
    ['续费与换机', `<ul><li>续费需主动办理，不自动扣款。续费在已激活的电脑上通过软件内购买入口办理，沿用原授权并延长期限。</li><li>更换电脑或重装系统需要迁移授权，请联系支持办理，不能在另一台电脑上直接重复激活。</li></ul>`],
    ['使用要求', `<p>使用本软件时，你不得：</p><ul><li>破解、绕过或篡改授权验证，或对本软件进行反向工程、反编译、反汇编（法律明确允许的除外）；</li><li>出租、出借、转售、分享激活码或订单凭据，或让多台电脑共用同一份授权；</li><li>将本软件用于违反法律法规或侵犯他人合法权益的活动。</li></ul><p>你对直播内容及其使用的音乐、视频、图片等素材的合法性自行负责，并应确保已取得相应授权。</p>`],
    ['第三方软件与设备', `<p>本软件可与 OBS Studio、P1、grandMA2 等第三方软件和设备联动。这些软件、设备及其许可由你自行取得，并受其各自条款约束。本软件不负责账号登录、开播、关播、推流或录像。设备型号、版本和网络环境可能影响联动效果，正式使用前请按实际环境排练验证。</p>`],
    ['现场使用与风险', `<p>本软件用于直播现场的节目编排与设备联动。我们会尽力保证软件稳定，但不承诺软件在任何环境下都不中断、不出错。请在正式演出前完成排练，保留工程备份，并为关键环节准备人工处理方案。时间码丢失或异常时，软件会暂停自动执行，不会猜测或补执行。</p>`],
    ['责任限制', `<p>在法律允许的范围内，对于因使用或无法使用本软件造成的间接损失、利润损失、直播中断或数据丢失，我们不承担赔偿责任。我们就本软件承担的全部责任，以你为相关授权最近一期实际支付的费用为限。法律另有强制规定的，从其规定。</p>`],
    ['授权终止', `<p>授权期限届满且未续费时，授权自动终止。你违反本条款（例如破解授权或分享激活码）的，我们可以撤销相应授权，已付费用不予退还。退款完成的订单，对应授权同时撤销。</p>`],
    ['条款更新', `<p>我们可能根据产品和法律要求更新本条款，更新后在本页公布并注明更新日期。更新涉及你重大权益的，会在网站显著位置提示。更新后继续使用本软件，视为接受更新后的条款。</p>`],
    ['法律适用与争议解决', `<p>本条款适用中华人民共和国法律（不含港澳台地区法律）。发生争议的，双方应先友好协商；协商不成的，任何一方均可向有管辖权的人民法院提起诉讼。</p>`],
    ['联系我们', `<p>对本条款有任何疑问，请联系 ${support}。</p>`]
  ]],
  refund: ['退款政策', '说明可以退款的情形、办理方式和处理时间。', [
    ['可以全额退款的情形', `<ul><li><strong>未激活：</strong>付款后 7 天内，激活码尚未在任何电脑上激活的，可申请全额退款。</li><li><strong>重复付款：</strong>同一订单重复付款，或实付金额高于订单金额的，退还多付部分。</li><li><strong>续费未生效：</strong>续费订单在新增期限开始前申请的，可全额退款。</li></ul>`],
    ['已激活的授权', `<p>本软件为在线交付的计算机软件，激活后依法不适用七日无理由退货。已激活的授权原则上不予退款，但以下情形除外：</p><ul><li>因本软件自身缺陷，导致授权期内无法使用主要功能，我们在收到你的反馈后 15 个工作日内仍未修复、也未提供可行替代方案的，按授权剩余天数比例退款；</li><li>法律法规规定应当退款的其他情形。</li></ul><p>以下情形不属于本软件缺陷：电脑、网络或第三方软件和设备不符合<a href="/guide/">使用指南</a>中的要求；你违反<a href="/terms/">服务条款</a>导致授权被撤销。</p>`],
    ['如何申请', `<ol><li>发送邮件至 ${support}，写明订单号和退款原因。请不要发送订单凭据或完整激活码。</li><li>我们会在 3 个工作日内回复审核结果。需要排查软件问题的，可能请你提供运行日志。</li><li>审核通过后，退款原路退回付款账户，到账时间以支付渠道为准。</li></ol>`],
    ['退款后的处理', `<ul><li>退款完成后，对应激活码和授权同时撤销，软件下次启动时将无法通过验证。部分退款的，按退款金额相应缩短或撤销授权。</li><li>已开具发票的，需先按规定办理发票退回或冲红，再完成退款。</li></ul>`],
    ['联系我们', `<p>对退款有任何疑问，请联系 ${support}。</p>`]
  ]],
  privacy: ['隐私政策', '说明我们在官网、购买服务和桌面软件授权、问题反馈功能中处理哪些个人信息，以及你的权利。', [
    ['适用范围', `<p>本政策适用于本网站（tuanbo-link.jinhefilm.com）、购买与订单服务，以及Luma 桌面软件中的授权验证、购买、更新和问题反馈功能。</p>`],
    ['我们收集的信息', `<ul><li><strong>下单：</strong>购买人或公司名称、个人或公司类型、套餐、电脑数量、金额、订单号和下单时间。用于生成订单、交付激活码、售后服务和财务记录。</li><li><strong>付款：</strong>支付宝返回的交易号、付款状态、金额和时间，用于核实付款。我们不会接触你的支付宝账号、密码或银行卡信息。</li><li><strong>激活与启动验证：</strong>机器标识、授权编号和请求时间，用于把授权绑定到一台电脑并验证授权。机器标识由 Windows 安装标识经不可逆摘要算法生成，软件不会上传原始标识。</li><li><strong>开票：</strong>你申请发票时提供的发票抬头、纳税人识别号和接收方式，仅用于开具发票。</li><li><strong>联系支持：</strong>你的邮箱地址和来往邮件内容，以及你主动提供的运行日志，用于答复和排查问题。</li><li><strong>软件内问题反馈：</strong>你提交反馈时填写的问题类型、现象说明、发生时间和选填的联系方式（如手机号或微信），以及软件版本、机器标识、授权状态和系统与设备连接摘要。勾选附带诊断包时，还包括运行日志、设备连接状态和工程概要（名称、节目和素材数量），密码会隐藏，不含工程文件、媒体素材或直播内容。提交来源只保存网络地址经加密摘要后的结果，用于防止滥用。这些信息只用于排查问题和回访，只有运营人员可以查看。</li><li><strong>访问与安全：</strong>服务器访问日志中的 IP 地址、访问时间、请求地址和浏览器信息，用于安全防护、限制异常请求和故障排查。IP 地址不会写入订单记录。</li></ul>`],
    ['我们不收集的信息', `<ul><li>购买和使用都不需要注册账号，我们不收集身份证件信息；只有你在问题反馈中主动填写联系方式时，我们才会收到手机号码。</li><li>桌面软件不会上传你的工程文件、媒体素材、直播内容或设备密码。OBS 等设备密码只用 Windows 安全存储保存在你的电脑上。</li><li>本网站和桌面软件不包含广告、第三方统计工具或第三方追踪代码，网站不使用 Cookie。</li></ul>`],
    ['浏览器中的订单凭据', `<p>购买页使用浏览器的会话存储，在当前标签页内暂存订单领取凭据，关闭标签页后自动清除。你下载的订单凭据文件由你自行保管。</p>`],
    ['信息共享与委托处理', `<ul><li><strong>支付宝：</strong>为完成收款，我们向支付宝提交订单号、金额和商品名称，不提交你的购买人名称、激活码或订单凭据。支付宝对付款信息的处理适用其隐私政策。</li><li><strong>云服务器：</strong>网站、订单和授权服务部署在中国境内的云服务器上。</li><li>我们不会出售你的个人信息。除上述情形外，只有在取得你的同意，或法律法规、司法和行政机关依法要求时，才会对外提供。</li></ul>`],
    ['存储地点与期限', `<ul><li>你的个人信息存储在中华人民共和国境内，不向境外传输。</li><li>订单、付款和发票记录按会计与税务法规要求的期限保存。</li><li>授权记录在授权有效期内，以及到期后处理售后和争议所需的期间内保存。</li><li>问题反馈的诊断包保存 180 天，反馈记录保存两年，到期自动删除。</li><li>服务器访问日志按周期自动轮转删除。超出保存期限的信息，我们会删除或匿名化处理。</li></ul>`],
    ['安全措施', `<p>网站和接口全程使用 HTTPS 加密传输。激活码在服务器上加密存储，订单领取凭据只保存校验摘要。运营后台实行账号权限控制和二次验证，所有操作留有审计记录。数据备份加密保存。</p>`],
    ['你的权利', `<p>你可以联系 ${support}，查阅、复制、更正或删除你的个人信息，也可以撤回同意。我们会在核实你与订单的关系后，在 15 个工作日内处理。依法必须保存的财务记录，在保存期限届满前无法删除，但我们会停止除保存以外的其他处理。</p>`],
    ['未成年人', `<p>本软件面向直播团队和企业用户。未满 14 周岁的未成年人不应购买本软件或提交个人信息。</p>`],
    ['政策更新', `<p>我们可能更新本政策，更新后在本页公布并注明更新日期。涉及处理目的、方式或信息种类等重大变化的，会在网站显著位置提示。</p>`],
    ['联系我们', `<p>对本政策或个人信息处理有任何疑问、意见或投诉，请联系 ${support}。</p>`]
  ]]
};

export const LEGAL_PAGES = Object.keys(legal);

// 每页单独记更新日期：只改了哪一页，就只改那一页的日期。
const legalUpdated = { terms: '2026 年 10 月 14 日', refund: '2026 年 10 月 14 日', privacy: '2026 年 10 月 25 日' };

export function legalPage(slug) {
  const [title, lead, sections] = legal[slug];
  return layout(title, `/${slug}/`, `<section class="wrap page-intro legal-intro"><h1>${title}</h1><p class="lead">${lead}</p><p class="fine">更新日期：${legalUpdated[slug]}</p></section><article class="wrap legal">${sections.map(([heading, html]) => `<section><h2>${heading}</h2>${html}</section>`).join('')}</article>`);
}
