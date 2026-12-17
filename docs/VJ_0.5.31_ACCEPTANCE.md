# VJ 0.5.31 原版功能与预设核对

2026-12-16 · [操作方法](./VJ_STAGE_WORKFLOW.md) · [Phosphor v0.5.43 原码](https://github.com/fillinthe/phosphor/tree/f1681ed15bd02b693fe493dcb3ae7ac3c7293a0a/crates)

## 现场怎么用

- 从上方拖预设、片段格或整列到当前节目的音乐波形。拖中间移动，两端修剪。拖动时间尺，核对片段内、连续相接处和空档的画面，倒拖后松手再次核对。
- 在「媒体」把本地视频或图片拖到下方轨道，松手处就是静音 VJ 片段的起点。整列或单格可直接拖放，也可以点原版顶栏的「加入节目时间线」，按当前播放头放入。
- 在工作台打开「预设」，展开「节目预设」。中文名或原名搜索会同时匹配效果名。点名称只建一个待用片段，拖入时间线才会写入当前节目的动作。图层效果取当前图层的画面来源，不自动找另一层代替。
- 保存一次联动台工程，关闭重开后核对画面、片段格、所在图层和剪辑时长。内置跟歌免开 OSC。只有列号的旧工程需先载入原配套画面再保存。外部媒体和个人预设库需单独保留。
- 在「设置 → 外接大屏」核对显示器，输入 448 × 960，应用并保存。重新打开时宽高和选屏保留，输出仍关闭。新增两列一行的拼接，检查原输出保留，新增两路分别取左半和右半画面。
- 关闭 OBS 后进入「VJ」，点「外接大屏」，确认只打开显示器列表。现场接好屏后，在目标显示器旁点「在此屏显示输出 1」，检查节目切换和拖动。
- 「编辑器 → 机位 → OBS 混合」保留原有的混合与投影。手动接管和恢复跟歌只影响 OBS。两路片段交错时，核对进入和离开片段不会让另一路重新起播。

## 联动范围与本次排查

| 环节 | 当前行为 | 核对方法 |
| --- | --- | --- |
| 节目编排 | 预设、生成器、效果、片段格、整列按当前节目落位。普通图层效果原来拖出无反应，现沿用所选图层的来源并在空格创建片段。没有来源会说明原因 | 原生建格和参数读回，编辑器拖入、左右修剪及撤销测试 |
| 节目播放 | 曲内空档和切到无 VJ 的新歌都撤下时间线仍控制的限时画面。上一首在片段中途结束时曾残留。待命和 P1 丢码不清屏，手动接管受保护 | 内部时钟和 P1 模拟时钟回归，实体输出待验 |
| 手动演出 | 暂停定位后，手动换掉最后一个跟歌片段时释放暂停的动画时钟。输出、黑场和映射仍由操作员控制 | 原生切格测试，现场设备待验 |
| 工程 | 联动台保存时带上画面。另存为 VJ 文件只导出画面。画面关键帧、画面触发点和画面组列表在 VJ 内使用，不能代替歌曲编排或 MA2 的 Cue | 工程写入、重读及节目切换测试 |
| 外接控制器 | 双开时原版会争抢 OSC 端口。新配置默认不打开 MIDI 输入、OSC 或 OSC Query，点击连接后记住选择。原有配置照旧，端口失败时不显示可用的遥控地址 | 启动、保存选项、重开和旧配置读取测试，硬件待验 |
| 设备与扩展 | 音频分析输入、在线素材、多机、外设、输出与录制仍需各自配置。节目定位不会代替输入连接，音乐可视化需要有可用音频信号 | 仅检查面板打开。外部服务、信号和设备链路待验 |

内置版移除了 Phosphor 登录、云端项目、外部帮助、问题上报、捐赠、独立更新和单独退出等入口。菜单、搜索、快捷键、旧布局和错误提示使用相同的限制。亮度和交互设置在「视图」中，ISF 和 LUT 文件夹入口在「文件」中。保留联动台授权、更新、问题反馈和具体的操作错误。

## 原码覆盖

下表按原版的面板注册表逐项核对。联动台的 31 个入口均已让本机原版引擎打开，并收到可见面板的读回。窗口内继续使用原版控件和处理逻辑。内置模式不提供原版账号和 LED / DMX 面板。联动台自己的灯箱工作区、检查和出帧在正式构建中关闭，旧数据保留。

| 分区 | 中文入口及原名 |
| --- | --- |
| 素材与预设 | 预设库（Presets）、媒体素材（Media）、输入来源（Inputs）、在线素材（Online）、效果库（Effects）、调制器（LFOs & Modulators）、节点设计（Designer）、着色器编辑（Shader Editor） |
| 画面与混合 | 混合预览（Preview）、图层堆叠（Stack）、图层（Layers）、片段矩阵（Clips）、属性（Inspector）、混合台（Mixer）、图层窗口（Layer Windows）、示波器（Scopes） |
| 画面与控制 | 画面关键帧（Timeline）、画面触发点（Cues）、画面组列表（Set List）、音频与节拍（Audio）、MIDI 与 OSC（MIDI / OSC）、控制面板（Control Surface）、备注（Notes） |
| 舞台与映射 | 输出映射（Mapping）、映射工作台（Mapping Studio）、舞台（Stage）、设备（Devices）、激光（Lasers）、输出与统计（Output & Stats） |
| 联机与录制 | 多机联动（Session）、输出与录制（Stream & Record） |

- 原版菜单定义 63 类操作，含动态菜单、布局、近期文件、导入导出和平台专用项。其中部分只适用于独立版。面板可见的回执只能证明面板打开，具体操作需按上表区分。
- 7 种快捷画面操作包括给我惊喜(所有图层)、给所选图层惊喜、随机打乱所选图层、让它随音乐反应、用变体填充空片段、即时设置(替换图层)、停止运动(所有图层)。
- 6 种原生工程模板包括入门包、生成器、片段播放器、A / B 混合器、四台投影机、LED 墙。这些是 Phosphor 的原生模板，未新增联动台灯箱入口。
- 11 种着色器模板包括颜色 · 色调与色相旋转、扭曲 · 波浪变形、像素化 · 方块、镜像 · 万花筒、遮罩 · 柔边圆、辉光 · 亮部泛光、反馈 · 拖尾、通道 · 柔和辉光、生成器 · 脉动圆环、生成器 · 噪声云、混合模式 · 柔光。
- 个人预设有 9 类，分别是整套画面、单层、效果链、设计器组件、参数设置、场地映射、控制台页面、控制映射和调制器。保存、调用和删除仍在各自的原版面板中操作。个人文件不随安装包分发。
- 原生整套画面为「霓虹万花筒」。4 种原生调制器为随拍起伏、缓慢漂移、十六分音符频闪、双向交替摇摆。它们保留各自的载入方式，整套画面载入会改变当前特效工程。

## 123 个可放入节目片段格的预设

清单来自原版参数表、着色器注册表和 G-Drop 的预设表。98 个参数预设与 25 个音乐可视化预设都经过原版引擎建格、序列化、重读和逐项比较。测试比较来源、参数和调制值，未逐项比较输出画面的像素。

| 效果或生成器 | 原版参数预设 |
| --- | --- |
| 颜色调整（Color Adjust） | 暖色高对比（Warm and punchy）、黑白（Black and white）、色彩轮转（Color carousel） |
| RGB 偏移（RGB Shift） | 轻微色边（Subtle fringe）、鼓点分色（Kick split） |
| 万花筒（Kaleidoscope） | 曼陀罗慢旋（Slow mandala）、钻石（Diamond）、随拍缩放（Beat zoom） |
| 像素化（Pixelate） | 鼓点像素（Kick pixels） |
| 色调分离（Posterize） | 波普艺术（Pop art） |
| 波形扭曲（Wave Warp） | 水下（Underwater） |
| 缩放模糊（Zoom Blur） | 鼓点冲刺（Kick rush） |
| 辉光（Glow） | 梦境（Dreamy） |
| 拖尾 / 反馈（Trails / Feedback） | 残影（Ghosts） |
| 显像管（CRT） | 老电视（Worn television） |
| 模拟信号故障（Analog Glitch） | 抖动（Nervous）、熔化（Meltdown）、重拍闪动（Hits on the kick） |
| 半色调（Halftone） | 报纸网点（Newspaper）、漫画（Comic） |
| 浮雕（Emboss） | 石纹（Stone） |
| 平铺（Tile） | 九宫格（Wall of nine）、镜像人群（Mirror crowd） |
| 曝光过度（Solarize） | 扫动反相（Sweeping negative） |
| 狭缝扫描（Slit-scan） | 时间拖影（Time smear） |
| 边缘辉光（Edge Glow） | 霓虹轮廓（Neon outline）、音量轮廓（Level outline） |
| 频闪（Strobe） | 缓慢脉冲（Slow pulse） |
| 熔化（Melt） | 湿颜料（Wet paint）、水银（Mercury）、低音摇摆（Bass wobble） |
| 棱镜（Prism） | 镜头边缘（Lens edge）、水晶（Crystal）、鼓点爆发（Kick burst） |
| 等高线（Contours） | 地图线条（Map lines）、霓虹地形（Neon topography） |
| 全息投影（Hologram） | 蓝色投影（Blue projection）、信号干扰（Bad signal） |
| 玻璃拼贴（Glass Tiles） | 磨砂玻璃（Bathroom window）、旋转透镜（Turning lenses） |
| 热浪（Heat Haze） | 沙漠公路（Desert road）、火幕后方（Behind the fire） |
| 油画（Oil Paint） | 印象派（Impressionist）、炭笔（Charcoal） |
| 编织（Woven） | 画布纹理（Canvas cloth）、竹篮编织（Basket） |
| 等离子（Plasma） | 深海慢涌（Slow ocean）、糖果狂潮（Candy rush）、低音呼吸（Bass breather） |
| 圆环（Rings） | 声呐（Sonar）、催眠旋涡（Hypnosis）、鼓点光环（Kick rings） |
| 频谱条（Spectrum Bars） | 天际线（Skyline）、块状镜像（Chunky mirror） |
| 波形图（Waveform） | 霓虹细线（Neon thread）、宽幅飘带（Thick ribbon） |
| 渐变扫描（Gradient Sweep） | 落日流光（Sunset drift）、旋转彩虹（Turning rainbow） |
| 噪声场（Noise Field） | 薄雾（Fog）、沸腾（Boiling） |
| 隧道（Tunnel） | 虫洞（Wormhole）、穹顶慢旋（Slow cathedral） |
| 星空（Starfield） | 超光速（Warp speed）、静夜（Quiet night） |
| 粒子（Particles） | 喷泉（Fountain）、余烬（Embers） |
| 螺旋（Spiral） | 星河（Galaxy）、随拍旋涡（Beat swirl） |
| 泰森多边形（Voronoi Cells） | 彩绘玻璃（Stained window）、跃动细胞（Busy cells） |
| 示波器线条（Oscilloscope Lines） | 柔波（Calm waves）、低音琴弦（Bass strings） |
| 丝绸（Silk） | 皇家紫（Royal purple）、流金（Liquid gold）、水面油彩（Oil on water） |
| 北极光（Northern Lights） | 极光绿（Arctic green）、洋红风暴（Magenta storm）、声波帘幕（Sound curtains） |
| 水波焦散（Caustics） | 泳池波光（Swimming pool）、深海（Deep sea）、熔融（Molten） |
| 扇形光束（Beam Fan） | 舞池开场（Club opener）、窄束光刃（Tight blades）、鼓点耀斑（Kick flare） |
| 地平线网格（Horizon Grid） | 夜行（Night drive）、冰原（Ice plain）、低频辉光（Bass glow） |
| 熔岩（Lava） | 熔岩灯（Lava lamp）、墨滴（Ink drops）、柔焦光斑（Soft bokeh） |
| 六边形脉冲（Hex Pulse） | 反应堆（Reactor）、闪光墙（Sparkle wall）、冲击波（Shockwaves） |
| 万花筒绽放（Kaleido Bloom） | 莲花（Lotus）、雪晶（Snow crystal）、呼吸花朵（Breathing flower） |
| 声波光环（Sound Halo） | 日蚀（Eclipse）、尖角星（Spiky star） |

### G-Drop 音乐可视化

琥珀隧道（Amber Tunnel）、绿光示波漂移（Green Scope Drift）、万花筒绽放（Kaleido Bloom）、旋涡星系（Spiral Galaxy）、低频脉冲（Bass Pulse）、海浪（Ocean Waves）、升腾火焰（Fire Rise）、催眠光环（Hypno Rings）、蝴蝶（Butterfly）、霓虹网格（Neon Grid）、旋涡（Vortex）、星空（Starfield）、液态水银（Liquid Mercury）、心跳（Heartbeat）、极光（Aurora）、风车（Pinwheel）、深空（Deep Space）、等离子池（Plasma Pool）、频谱雨（Equalizer Rain）、镜厅（Mirror Hall）、太阳耀斑（Solar Flare）、摇摆示波（Wobble Scope）、夜行（Night Drive）、水晶碎片（Crystal Shards）、羊驼辉光（Llama Glow）。原版输入来源还可按节拍自动轮换。

### 其他内置效果与生成器

原版注册表共 82 项，包含 57 个效果和 25 个生成器。以下项目没有单独的内置参数预设，仍可以从效果库或来源中调用和自行调节。

反相、360 视图、Colour Match、调色板、人脸遮挡、镜像、边缘检测、缩放 / 旋转、变换、阈值、扫描线浮雕、点阵浮雕、点：浮雕、点：移动、点：粒子、点：圆点、点：线、点：网格面、点：灯光、高斯模糊、方向模糊、运动流场、特艺彩色、漂白旁路、暗角、胶片颗粒、锐化、色度键、移除背景、背景虚化、伽马 / 提升 / 增益、棋盘格、彩条、点：形状、纯色。

## 测试范围与现场待验

- 隔离的 Windows 开发窗口使用全新配置，内置 VJ 报告外接 OSC 关闭，重开后设置仍为关闭。先后在 1、4.5、7、14 秒读回三层来源，依次为开场、全空、圆环、彩虹。播放与暂停状态下再次拖回空档，三层均撤下。保存并重开后仍读到第 1、2、3 列。31 个保留面板逐一收到可见回执。
- 原版引擎的 41 项针对性测试覆盖菜单、普通效果卡、预设往返、手动接管、外接设置、提示和布局等。Windows 连接测试还核对了新旧工程隔离与保存时的原始图层编号。测试未向外部设备发送操作。

- 本机载入「霓虹万花筒」，读回 3 层，外屏打开数为 0。引擎载入 465 项外部效果及转场，跳过 0 项。原版亮度转场依赖的独立遮罩缺失，本版用淡出画面自身的亮度代替，视觉结果可能不同。
- Electron 测试验证切歌、音乐波形、两端修剪、撤销和保存。布局测试模拟接收原生拖入。另在隔离工程中使用真实 Phosphor 和本机播放器，按住鼠标来回拖动，实际读回三层来源。停止、播放和暂停时均核对了进入片段和空档。未接实体大屏，未验证跨窗口拖放到物理投影的完整链路。
- 待现场验收包括不同缩放比例下的拖放、物理外屏、P1 丢码与恢复、OBS 切换、MIDI / OSC 和多机同步。第三方付费服务、在线素材、推流、录制及硬件输出未逐项实测。未操作正式现场设备。
- 重建请使用配套的原始源码、修改文件和语言包。原生测试针对 Windows 主程序。在原版源码目录执行 `cargo test --locked --release -p phosphor --bin phosphor -- tblink_presets presets:: gdrop:: i18n:: theme:: areas:: history:: ui::notice:: app::layout:: app::menus:: app::guard:: ui::shader_presets::`。单独的 video_probe 示例依赖 Windows 不提供的系统接口，未随应用发布。
