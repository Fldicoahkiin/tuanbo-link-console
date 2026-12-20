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
  const description = '团播联动台：把节目单、音乐、画面、机位和灯光放在同一条时间线，面向 Windows 团播现场的节目编排与设备联动软件。';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="theme-color" content="#ffffff"><meta name="referrer" content="no-referrer"><title>${title} · 团播联动台</title><meta name="description" content="${description}"><link rel="canonical" href="${origin}${path}"><meta property="og:title" content="${title} · 团播联动台"><meta property="og:description" content="${description}"><meta property="og:type" content="website"><meta property="og:url" content="${origin}${path}"><link rel="stylesheet" href="/site.css">${purchase ? '<link rel="stylesheet" href="/purchase.css">' : ''}<script type="module" src="/${purchase ? 'purchase' : 'site'}.js"></script></head>
<body class="${path === '/' ? 'home-page' : ''}"><a class="skip-link" href="#main">跳到正文</a><header class="site-header"><div class="header-inner"><a class="brand" href="/" aria-label="团播联动台首页"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>团播联动台</a><nav aria-label="页面导航"><a href="/#features">功能</a><a href="/#workflow">怎么用</a><a href="/guide/" ${path === '/guide/' ? 'aria-current="page"' : ''}>指南</a><a href="/download/" ${path === '/download/' ? 'aria-current="page"' : ''}>下载</a></nav><a class="button small" href="/purchase/">购买授权</a></div></header>
<main id="main">${body}</main><footer><a class="brand" href="/">团播联动台</a><div><a href="/guide/">使用指南</a><a href="/purchase/#receipt">恢复订单</a><a href="mailto:info@jinhefilm.com">联系支持</a><a href="/terms/">服务条款</a><a href="/refund/">退款政策</a><a href="/privacy/">隐私政策</a></div><p>Windows 节目编排与设备联动软件</p><a class="filing" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">蜀ICP备2026056101号-2</a></footer></body></html>`;
}

export function homepage(releaseVersion = '当前正式版') {
  const screenshots = [
    ['program', '节目单', '多节目排序、波形预览、MTC 状态和单曲参数都在一个工作区里。', '/assets/current-programs.png'],
    ['editor', '编辑器', '真实时间线示例。音乐、机位、素材、转场、灯光点和节拍标记都能直接编辑。', '/assets/current-editor.png'],
    ['vj', 'VJ', '预设、效果、图层和大屏输出跟着同一条播放头运行。', '/assets/current-vj.png'],
    ['lighting', '灯光工作台', 'Cue 网格、节拍波形、同步设置和排练状态在同一页完成。', '/assets/current-lighting.png']
  ];
  const screenshotTabs = screenshots.map(([id, title, text, src], index) => `<button class="showcase-tab${index === 1 ? ' active' : ''}" type="button" role="tab" aria-selected="${index === 1}" data-showcase-key="${id}" data-showcase-src="${src}" data-showcase-title="${title}" data-showcase-text="${text}"><span>${String(index + 1).padStart(2, '0')}</span><strong>${title}</strong><small>${text}</small></button>`).join('');
  return layout('让团播现场按计划发生', '/', `<section class="showcase-hero"><div class="wrap showcase-hero-grid"><div class="showcase-hero-copy"><p class="home-kicker">现场节目编排工作台 / ${releaseVersion}</p><h1>把节目、画面、灯光排在一条时间线上。</h1><p class="home-hero-lead">像剪辑一样拖、剪、修。编辑器、节目单、VJ 和灯光工作台都围绕同一个播放头工作。</p><div class="hero-actions"><a class="button" href="#purchase">购买授权</a><a class="button secondary" href="#showcase">查看工作区</a></div><div class="home-hero-meta"><span>当前版本真实界面</span><span>OBS / MA2 / VJ 同步</span><span>Windows x64</span></div></div><div class="showcase-hero-shot"><div class="shot-window-bar"><span class="window-dot"></span><span class="window-dot"></span><span class="window-dot"></span><b>团播联动台 / 编辑器</b><em>当前版本 · 真实截图</em></div><img src="/assets/current-editor.png" alt="团播联动台当前版本编辑器，显示音乐波形、画面片段、转场、灯光轨和节拍标记" /></div></div></section>
  <section class="showcase-proof"><div class="wrap showcase-proof-grid"><div><b>01</b><strong>节目先排好</strong><span>多首节目、播放列表和每首歌的 MTC 起点</span></div><div><b>02</b><strong>时间线排细</strong><span>波形、素材、机位、灯光点和 VJ 片段</span></div><div><b>03</b><strong>播放头触发</strong><span>画面、灯光、VJ 按实际位置一起执行</span></div></div></section>
  <section class="programs-section"><div class="wrap programs-grid"><div class="programs-copy"><p class="eyebrow">节目单</p><h2>从开场到返场，一套节目一起管理。</h2><p>节目单可以放多首歌、多个播放列表和不同版本的节目。每首歌有自己的波形、素材、灯光点和 MTC 起点。</p><ul><li>拖动节目调整顺序</li><li>每首节目独立编辑和保存</li><li>播放前一眼检查素材、动作和灯光数量</li></ul></div><div class="programs-panel"><div class="programs-panel-top"><strong>全部节目 <b>04</b></strong><span>已排序 · 12:39</span></div><div class="program-list"><article class="program-row current"><span class="program-index">01</span><div><strong>开场舞 · Neon Intro</strong><small>1 个灯光点 · 4 个素材 · MTC 00:00:00</small></div><em>01:18</em></article><article class="program-row"><span class="program-index">02</span><div><strong>互动串烧 · Main Set</strong><small>6 个灯光点 · 8 个素材 · VJ 片段 3</small></div><em>03:42</em></article><article class="program-row"><span class="program-index">03</span><div><strong>PK 高潮 · Battle Peak</strong><small>9 个灯光点 · 12 个素材 · 软件控台场景</small></div><em>05:08</em></article><article class="program-row"><span class="program-index">04</span><div><strong>返场收尾 · After Glow</strong><small>3 个灯光点 · 5 个素材 · P1 跟随可用</small></div><em>02:31</em></article></div><div class="programs-panel-foot"><span>总时长 12:39</span><span>播放列表 · 开场 / 主节目 / 返场</span></div></div></div></section>
  <section id="showcase" class="showcase-section"><div class="wrap"><div class="showcase-heading"><div><p class="eyebrow">真实软件界面</p><h2>每个模块都给你看清楚。</h2></div><p>以下图片来自当前版本桌面端工作区。不是概念图，也不是旧版宣传截图。</p></div><div class="showcase-layout"><div class="showcase-tabs" role="tablist" aria-label="工作区截图">${screenshotTabs}</div><div class="showcase-stage"><div class="showcase-stage-head"><span id="showcase-title">编辑器</span><small>当前版本 · 真实工作区</small></div><img id="showcase-image" src="/assets/current-editor.png" alt="团播联动台当前版本编辑器真实工作区" /><p id="showcase-text">真实时间线示例。音乐、机位、素材、转场、灯光点和节拍标记都能直接编辑。</p></div></div></div></section>
  <section id="features" class="timeline-section"><div class="wrap"><div class="showcase-heading"><div><p class="eyebrow">时间线工作流</p><h2>把一首节目排成可执行的现场脚本。</h2></div><p>这里展示同一首节目里的多轨关系。每条轨道都有自己的编辑对象，播放头经过时才触发对应输出。</p></div><div class="timeline-demo" aria-label="节目时间线功能演示"><div class="timeline-demo-top"><div><span class="timeline-status-dot"></span><strong>节目 01 · 开场串烧</strong><small>00:53 · 130.43 BPM · 已保存</small></div><div class="timeline-top-actions"><span>内部主控</span><button type="button">GO 播放</button></div></div><div class="timeline-ruler"><span>00:00</span><span>00:05</span><span>00:10</span><span>00:15</span><span>00:20</span><span>00:25</span><span>00:30</span><span>00:35</span><span>00:40</span><span>00:45</span><span>00:53</span></div><div class="timeline-body"><div class="timeline-labels"><span class="label-audio">音乐</span><span class="label-scene">机位</span><span class="label-visual">画面素材</span><span class="label-light">灯光 Cue</span><span class="label-vj">VJ</span><span class="label-marker">标记</span></div><div class="timeline-tracks"><div class="timeline-playhead" aria-hidden="true"><i></i></div><div class="timeline-row audio-row"><div class="waveform-art"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></i></div></div><div class="timeline-row scene-row"><span class="timeline-clip clip-scene-a">场景 4 · 开场</span><span class="timeline-clip clip-scene-b">机位 A</span><span class="timeline-clip clip-scene-c">机位 B</span><span class="timeline-clip clip-scene-d">全景收束</span></div><div class="timeline-row visual-row"><span class="timeline-clip clip-visual-a">开场片头</span><span class="timeline-clip clip-visual-b">舞蹈主画面</span><span class="timeline-clip clip-visual-c">互动贴纸</span><span class="timeline-clip clip-visual-d">品牌收尾</span></div><div class="timeline-row light-row"><span class="timeline-clip clip-light-a">Cue 01</span><span class="timeline-clip clip-light-b">Cue 02 · 追光</span><span class="timeline-clip clip-light-c">Cue 03 · 高潮</span><span class="timeline-clip clip-light-d">Cue 04</span></div><div class="timeline-row vj-row"><span class="timeline-clip clip-vj-a">VJ / 粒子</span><span class="timeline-clip clip-vj-b">VJ / 几何</span><span class="timeline-clip clip-vj-c">VJ / 闪白</span></div><div class="timeline-row marker-row"><span class="timeline-marker marker-one">进场</span><span class="timeline-marker marker-two">第一次高潮</span><span class="timeline-marker marker-three">收尾</span></div></div></div><div class="timeline-legend"><span><i class="legend-blue"></i>画面 / 机位</span><span><i class="legend-amber"></i>灯光 Cue</span><span><i class="legend-purple"></i>VJ 片段</span><span><i class="legend-green"></i>播放头同时触发</span></div></div></div></section>
  <section class="output-section"><div class="wrap"><div class="showcase-heading"><div><p class="eyebrow">一键触发什么</p><h2>一个播放头，三路输出。</h2></div><p>排练时可以逐项确认，正式播放时按实际位置执行。</p></div><div class="output-grid"><article><div class="output-number">01</div><h3>OBS 直播画面</h3><p>切场景、切机位、上素材和显示来源。正式画面仍由 OBS 合成。</p><strong>场景 · 素材 · 来源 · 特效</strong></article><article><div class="output-number">02</div><h3>VJ 舞台大屏</h3><p>把预设、图片、视频和图层拖到音乐波形上，外接大屏跟着播放头走。</p><strong>预设 · 图层 · 外屏 · 多屏</strong></article><article><div class="output-number">03</div><h3>MA2 / 软件控台</h3><p>手动打点或一键编排，先离线预演，再由操作员确认同步或开启实灯。</p><strong>Cue · 节拍 · 预演 · 输出</strong></article></div></div></section>
  <section id="workflow" class="workflow-section"><div class="wrap"><div class="showcase-heading"><div><p class="eyebrow">从节目到现场</p><h2>四步，把一首节目排到能上场。</h2></div><p>每一步都能回到时间线继续改，现场只需要按一次播放。</p></div><ol class="workflow-grid"><li><span>01</span><strong>建立节目单</strong><p>导入多首音乐，按开场、主节目和返场排序。</p></li><li><span>02</span><strong>编辑时间线</strong><p>拖入机位、素材、转场、灯光 Cue 和 VJ 片段。</p></li><li><span>03</span><strong>一键编排</strong><p>按节拍生成灯光或 VJ 草稿，预演后再采用。</p></li><li><span>04</span><strong>GO 播放</strong><p>内部主控或 P1 跟随，画面、灯光和 VJ 同步执行。</p></li></ol></div></section>
  <section class="wrap home-scope" aria-labelledby="scope-title"><div class="home-section-head"><div><p class="eyebrow">设备边界</p><h2 id="scope-title">联动台负责时序，专业软件负责输出。</h2></div><p>保留现有设备分工，不把现场变成另一套封闭系统。</p></div><div class="home-scope-grid"><div><b>团播联动台</b><span>节目、剪辑时间线、Cue、VJ、播放和预检</span></div><div><b>OBS Studio</b><span>场景、素材解码、画面合成与正式输出</span></div><div><b>grandMA2 / 软件控台</b><span>Cue、灯具参数、舞台预演与实灯输出</span></div><div><b>P1</b><span>可选音乐主控，联动台接收真实 MTC 跟随</span></div></div></section>
  <section id="purchase" class="home-purchase"><div class="wrap"><div class="home-section-head"><div><p class="eyebrow">授权方案</p><h2>先从一台主控电脑开始。</h2></div><p>月卡先跑一场，年卡长期使用。买前可先确认设备组合。</p></div><div class="home-price-reasons"><span><b>01</b>买前确认设备</span><span><b>02</b>付款后发激活码</span><span><b>03</b>支持恢复订单</span></div><div id="catalog-plans" class="catalog-plans" aria-live="polite"><p>正在读取可售套餐…</p></div><button id="catalog-reload" class="text-button" type="button" hidden>重新读取套餐</button><p class="fine">每份授权绑定一台电脑，不自动扣款。</p><a class="text-link" href="/purchase/#receipt">已有订单？恢复激活码</a></div></section>
  <section class="wrap home-faq"><div class="home-section-head"><div><p class="eyebrow">购买前</p><h2>先把三个问题问清楚。</h2></div><a class="button secondary" href="mailto:info@jinhefilm.com?subject=团播联动台设备适配确认">咨询设备适配</a></div><div class="home-faq-grid"><details><summary>能像剪映一样剪辑吗？</summary><p>可以。支持拖动、分割、修剪、多选、复制、替换、锁定、吸附、撤销重做，以及 Ctrl+B、Q/W 等剪映式快捷键。</p></details><details><summary>一键触发包括哪些输出？</summary><p>同一条时间线可以编排 OBS 画面、灯光 Cue、软件控台场景和 VJ 大屏片段，播放时按实际位置执行。</p></details><details><summary>需要换掉 OBS、P1 或 MA2 吗？</summary><p>不需要。联动台负责节目和时序，OBS、P1、grandMA2 或软件控台继续负责各自的输出。</p></details></div></section>`);
}

/** Release notes from release-notes/X.Y.Z.md (parsed by scripts/release-notes.mjs), newest first. */
export function downloadPage(release, notes) {
  return layout('下载 Windows 正式版', '/download/', `<section class="wrap page-intro"><p class="eyebrow">下载</p><h1>团播联动台 · Windows 正式版</h1><p class="lead">先确认设备环境，再下载、安装并激活。</p></section><section class="wrap download-layout"><div class="download-panel"><span class="eyebrow">正式发行</span><h2>${release.version}</h2><p>Windows x64 · ${release.date} 发布 · ${(release.size / 1048576).toFixed(1)} MiB</p><p>用于节目编排、画面联动、灯光时间线和现场排练。</p><a class="button" href="${release.url}">下载安装包</a><p class="fine">使用需购买授权，无免费版或试用。</p><details><summary>安装包打不开？检查下载文件</summary><p class="fine">选择下载好的安装包，在本机核对大小和内容。文件不会上传。</p><input aria-label="选择安装包" type="file" accept=".exe" id="installer-file" data-size="${release.size}" data-sha512="${release.sha512}" data-version="${release.version}"><p id="installer-result" class="fine" role="status"></p></details><a href="/purchase/">查看授权与购买</a></div><div><h2>安装前</h2><ol class="steps"><li><strong>保存工程并退出软件</strong><p>已有安装可覆盖原目录升级，先保存当前节目。</p></li><li><strong>运行安装包</strong><p>下载完成后双击安装包。解压需要一些时间，请勿重复打开。如果 Windows 阻止运行，请先核对文件并联系技术支持。</p></li><li><strong>联网激活</strong><p>输入购买后领取的激活码。每份授权绑定一台电脑，每次启动需要联网验证。</p></li><li><strong>按设备排练</strong><p>把 OBS、P1、MIDI 和 grandMA2 接好，先跑通一首节目，再用于正式现场。</p></li></ol></div></section><section class="wrap release-notes" id="changelog"><h2>更新日志</h2><p>当前正式下载：${release.version}，${release.date} 发布。已经安装的电脑在软件的「设置 › 外观与更新 › 软件更新」里检查和安装新版本。</p>${notes.map((entry, index) => index === 0 ? `<article class="release-entry"><h3>${entry.version}</h3>${releaseNoteBlocks(entry)}</article>` : `<details class="release-entry"><summary>${entry.version}</summary>${releaseNoteBlocks(entry)}</details>`).join('')}<p>官网主视觉使用当前工作流示意图，不把早期截图或旧录屏当作正式版界面。正式版本的功能和限制以本页更新日志为准。灯光、OBS 和时间码接入需按实际设备环境排练确认。升级及设备接入问题请联系 <a href="mailto:info@jinhefilm.com">info@jinhefilm.com</a>。</p><a class="text-link" href="/guide/">阅读首次使用指南</a></section>`);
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
  return layout('首次使用指南', '/guide/', `<section class="wrap page-intro"><p class="eyebrow">使用指南 / ${releaseVersion}</p><h1>从第一首节目开始。</h1><p class="lead">先完成编排，再连接设备排练。正式上场前，建议把整首节目完整跑一遍。</p><p class="notice"><strong>当前版本提示</strong> 官网图示已按当前正式版工作流重做，实际按钮名称和设备状态以你安装的版本为准。</p></section><div class="wrap guide-layout"><nav class="guide-nav" aria-label="指南章节">${steps.map(([title], i) => `<a href="#step-${i + 1}">${String(i + 1).padStart(2, '0')} ${title}</a>`).join('')}</nav><div>${steps.map(([title, text], i) => `<section class="guide-step" id="step-${i + 1}"><div><p class="eyebrow">${String(i + 1).padStart(2, '0')} / 首次使用</p><h2>${title}</h2><p>${text}</p></div>${guideVisual(i)}</section>`).join('')}<section class="guide-step guide-final"><div><p class="eyebrow">现场前</p><h2>两种音乐主控方式</h2><p><strong>内部音乐主控</strong> 联动台播放音乐，以实际播放位置驱动编排。</p><p><strong>P1 跟随</strong> P1 播放音乐，联动台接收 MTC 跟随。时间码异常时冻结自动 Cue，不自动切换主控。</p><h3>关于灯光同步</h3><p>播放期间的灯光编辑暂存于本地。停止后，按同步设置核对并写入。存在冲突或连接错误时，需要先处理提示再继续。</p><a class="text-link" href="mailto:info@jinhefilm.com?subject=团播联动台现场适配咨询">联系接入支持</a></div><div class="guide-final-card"><strong>排练清单</strong><span>工程已保存</span><span>音频已连接</span><span>OBS 已连接</span><span>MTC / 灯光已确认</span></div></section></div></div>`);
}

const support = '<a href="mailto:info@jinhefilm.com">info@jinhefilm.com</a>';
const legal = {
  terms: ['服务条款', '团播联动台软件授权与使用条款。购买、激活或使用本软件前，请阅读并确认以下内容。', [
    ['适用范围', `<p>本条款适用于团播联动台 Windows 桌面软件（以下简称“本软件”）的购买、激活、更新与使用，以及本网站提供的购买和订单服务。勾选同意并提交订单、激活或使用本软件，即表示你已阅读并接受本条款、<a href="/refund/">退款政策</a>和<a href="/privacy/">隐私政策</a>。代表公司购买的，你应已获得该公司授权。</p>`],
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
    ['适用范围', `<p>本政策适用于本网站（tuanbo-link.jinhefilm.com）、购买与订单服务，以及团播联动台桌面软件中的授权验证、购买、更新和问题反馈功能。</p>`],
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
