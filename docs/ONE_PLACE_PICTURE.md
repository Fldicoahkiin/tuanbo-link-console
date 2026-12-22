# 只有一处实现 · 画面（OBS）

> 这是 [AGENTS.md](../AGENTS.md)「同一件事只有一处实现」表的细节，2026-11-12 从表里原样挪过来。每一节对应表里的一行：这件事在哪决定、规矩是什么、哪个测试守着。新功能复用这些地方，不另开一条路。
>
> 带日期的是用户定过的或当时定下的，不要悄悄改回去。改了哪一节对应的代码，在同一次提交里把这一节改过来；加了新的“只有一处”，在这里加一节，并在 AGENTS.md 的表里加一行（写明在哪、哪个测试守着）。

## 实时画布多久取一帧

2026-12-13 联动台启动本机 OBS 前按文件指纹部署预览和兼容的视频组件，自动更新不关闭运行中的 OBS。连接时读回滤镜列表，手动更新组件要核实预览和慢门均可用。检查 OBS 更新只读官方稳定版，确认安装后再检查本机版本与运行状态，核对文件大小、摘要与官方签名后打开安装向导。见 `obs-bridge-setup.test.ts`、`obs-websocket-adapter.test.ts` 和 `obs-studio-update.test.ts`。

2026-12-13。预览状态只认当前连接收到的有效画面，组件检查成功也必须实际取帧。切换连接后丢弃迟到的帧与错误。使用 OBS 自带的视频来源不要求安装可选解码器。常规预览维护只检查预览组件，取消维护单独告知，不覆盖画面读回。只有已经确认需要升级场景集合时才在维护中处理集合副本。见 `obs-preview-session.test.ts`、`obs-bridge-setup.test.ts` 和 `status-center.test.ts`。

2026-12-12 可见的实时画布在静止、播放、滚动和时间线拖动时都按 60 Hz 目标调度，原生流按 OBS 实际出帧。慢帧不排队，来源拖动跟随显示刷新。窗口隐藏、低功耗和预览中断时仍按下面的规则处理。见 obs-live-frames.test.ts。

实时画布和设备检查共用一个帧读取会话。原始像素通过页面自己的 MessagePort 转移，每次读取仍由主进程核对窗口和授权。一次只读取一帧，最后一个使用者关闭或页面退出时释放端口。

2026-12-03：读帧直接连接正在运行的 OBS，并校验它返回的帧。已加载的组件能提供画面时，即使更新组件需要管理员权限，画布也能继续实时预览。安装和更换组件走启动或设备设置的修复流程。

可见的编辑器画布跟随 OBS 原生出帧。节目暂停时，仍按同一节奏显示正在变化的机位画面。取帧由 `apps/desktop/src/renderer/src/link/components/obs-live-frames.ts` 负责。它在显示器刷新期间读取下一帧，每次最多保留一帧待画。主进程与 OBS 同样只预取一帧。新版预览组件按画布实际大小和屏幕缩放比例选取传输尺寸，长边上限沿用 960 像素。旧组件仍可按原尺寸供图。窗口隐藏或启用低功耗模式时释放预览。时间线是否在动由 `timeline-motion.ts` 记录。

实时预览中断时保留最后一帧，能读到当前 OBS 场景时用低频快照更新。按 `output-recovery.ts` 的 `OBS_PREVIEW_REOPEN_MS` 有限次重连，收到真实帧后恢复。故障原因和修复入口在设备连接设置里。回归测试见 `obs-live-frames.test.ts`、`obs-live-preview.test.ts`。

可见画布直接请求第一帧。后续原生帧如果早于下一次屏幕刷新到达，最多等一个 60 Hz 帧的时间就交给画布并继续取帧。这样窗口刷新回调意外停滞时，已经到达的 OBS 画面也能继续更新。

## 某一帧该显示什么

2026-12-15 多层同时改特效时，如果前一层的回执迟到，未发出的图层按声卡最新确认的位置重新查 `pictureAt` 和 `mediaAt`。已过期的特效不补发，还在播放的动画直接取当前进度。定位和暂停保留指定帧。见 obs-program-session.test.ts 的多层慢回执检查。

2026-12-15 预备和正式播放共用同一份已核对的节目画面计划（CompiledPicturePlan）。只复用这一版的素材事件和时间线，解码器、进度和执行记录各自管理。改动生效时重编一次。特效机位从同一条时间线取，隐藏轨道不参加。长底图跨过很多短片段时，IntervalIndex 按一组片段里最晚的结束位置跳过整组已结束的片段，保留同起点顺序、播放右端不包含和编辑器两端都包含的规则。见 interval-index.test.ts、content-timeline.test.ts、native-obs-host.test.ts。

2026-12-15 机位特效只在生效区间将机位作为叠加画面中的一层。SceneOutputTimeline.pictureAt 用 compileClipLooks 计算同一帧的样子，停播预览和正式播放共用 compositionCue。动画帧只更新变换和滤镜，机位被上层覆盖时不出画。结束、隐藏或删除色块后继续按当前图层出画。见 content-timeline.test.ts 与 obs-program-session.test.ts。

2026-12-14，播放中连续定位，只保留尚未执行的最后一次定位。声卡确认后废弃旧位置的预热结果，按当前位置重新检查下一段。复用同一来源要等过期的预热退出，机位和别的素材可以先切。改机位长度后，底下的视频要按新露出的帧预热。预热只检查仍占着解码器的片段。回归见 obs-program-session.test.ts 和 obs-media-preload.test.ts。

2026-12-13，OBS 33 的视频在末帧仍可能报播放中，随后位置回到 0 或 45 毫秒才报结束。在这段时间暂停定位会卡在片头。编辑器和节目定位、正在显示的同一来源换段时，OBS 自带的视频来源在片尾等旧一遍结束，按新的播放位置定位。已经跟上音乐的片段保持播放。定位超时仍停在片头时，此次明确失败，不重发。下次独立定位才重新打开该解码器，正常暂停在片头不重开。见 obs-media-scenes.test.ts。

2026-12-13，OBS 回报空位置或负数时，不能按片头已就绪处理，也不能确认播放已对齐。联动台生成的逐帧定位缓存等待暂停位置读回，不播放旧位置到目标之间的内容。只有 OBS 自带来源直接使用原视频时才保留原有静音解码到目标的处理。回归见 obs-media-scenes.test.ts。

2026-12-13，正式输出、预读、编辑器和 P1 用 `frameAtMilliseconds` 取已开始的那一帧。时间比较按原生时钟报告的六位毫秒小数，视频定位保留帧内进度。画面资源交接期间的停止、定位和暂停属于正在交接的节目。准备完成时重新核对节目位置，等待接入播放的画面不能先切到旧机位。回归见 timeline-state.test.ts、obs-program-session-retarget.test.ts、native-obs-host.test.ts 和 p1-picture-output.test.ts。

编辑器播放只取当前片段，加上离线预览接下来两秒的预载素材。被机位覆盖的片段保留在本地画布里。拖动吸附等操作需要完整列表时，按原顺序展开这一次的快照。播放时不再每过一个切点复制整首歌的片段和机位。回归见 timeline-state.test.ts。

2026-12-13 新增开合、运镜、调色、分屏和切点转场。持续分屏和调色只在色块边界更新，动画和切点两侧仍由 `compileClipLooks` 计算。`obsMaterialPresentation` 按素材原尺寸计算分屏，双屏和三分屏取中心横条或竖条，四宫格和九宫格缩小完整画面。编辑器离线预览平铺同一帧。OBS 在联动台自己的素材来源上先取景或缩放，再平铺回原尺寸，之后应用场景项裁剪、镜像和旋转。结束时停用分屏滤镜，预备来源不复制它们。没有额外的解码器或音频。见 `content-timeline.test.ts` 和 `obs-media-preload.test.ts`。

2026-12-13 播放中移动或修剪震屏时，仍用当前素材和歌曲时钟。震幅逐渐减小，持续到色块的最后一帧，结束帧恢复原样。冲击、闪光、旋转等带衰减的特效保留后段变化。停在片段中间预热、迟到后准备、机位让出时都按这一帧对应的文件位置和外观准备。OBS 确认隐藏编辑器预览后才释放它占用的来源，节目临时被遮住时继续保留解码器。见 obs-program-session.test.ts 和 obs-media-preload.test.ts。

2026-12-12 素材转场记在切入片段上。时间线和输出共用 `clipTransitionPlan`，同轨前后相接时前段退出、后段入场，前段最多用自身时长的一半。没有相接素材时只做入场。换转场保留原色块编号，分割不复制转场到右半段。直接切换和隐藏轨道时两边都不播转场。OBS 仍在切点换来源，转场只修改联动台自己的素材外观，不改机位、音乐和解码顺序。见 `content-timeline.test.ts`。

2026-12-12 动态特效的进度只由 `compileClipLooks` 按节目帧和色块时间计算。时间线只索引生效区间，不把每一帧加入预载和画面切点。素材预览和 OBS 定位、播放都用同一帧的样子，播放中通过已有的画面更新通道送到 OBS。OBS 忙时只处理最新位置，特效结束恢复原设置。见 `content-timeline.test.ts`、`obs-program-session.test.ts` 和 `editor-adjustment.browser.spec.ts`。

2026-12-12 机位动作与画面共用独显规则。切换和预热按时间及来源查找，定位开始即为编辑器保留解码器，避免旧节目清理或预热抢走画面。见 cue-runtime.test.ts、managed-media-timeline.test.ts 和 obs-media-preload.test.ts。

2026-12-12 编辑器和正式画面使用相同的图层独显、特效轨隐藏和转场停用状态。隐藏特效保留单个效果原来的启用状态。编辑器定位成功接管的素材不再由过期预热停止，新准备优先使用预备来源。见 editor-track-layout.test.ts 和 obs-media-preload.test.ts。

2026-12-12 更新。`SceneOutputTimeline` 编译片段特效的起止帧，停用的特效不参与。按添加顺序叠加，在边界之间复用计算结果。定位、预览和播放都从同一处取这一帧的变换。边界只更新仍在播放的原素材外观，不重启解码、不重发机位或 MIDI。见 `content-timeline.test.ts`、`obs-program-session.test.ts`。

2026-12-12 编辑器在同一版节目中复用未激活的片段记录。跨段跳转时同时查询片段有效区间和 `pictureAt` 的显示、遮挡结果，保留旧帧快照。`IntervalIndex.at` 的播放区间含起点、不含终点，`between` 用于编辑窗口，包含两端。离线预览只预读接下来两秒的画面。回归见 `timeline-state.test.ts`、`scene-output-timeline.test.ts` 和 `picture-on-air.test.ts`。

播放中拖到片尾附近时，声卡可能在 OBS 交付目标帧前就走到下一个片段。画面会话按最新的声卡帧查询 `pictureAt`。视频已离开时间线时，撤回旧定位，随后处理到期的机位和素材动作。视频仍在机位下方时继续对准音乐。已发生的设备故障照常记录。回归见 `obs-program-session.test.ts`。

2026-12-03 原视频仍是默认，定位缓存只随操作员在本机的明确选择启用。兼容的 OBS 加载联动台的媒体来源后，它在 OBS 内从原视频的关键帧解码至目标帧，并在该帧交给 OBS 后报告位置。旧工程只在场景集合副本中升级已核实身份的联动台视频，机位、用户来源和原集合保留。播放中移动或修剪片段沿用节目的画面更新入口。播放中移动片段、校正位置或让单个原片接回正在播放的音乐时，在解码过程中按当前音乐位置推进目标，读到实际视频帧才确认。暂停定位保持固定目标。

2026-12-03：快速拖过多个位置时，编辑器只向 OBS 送指针短暂停留处或松手处的位置。上一处定位在此期间失败，仍会继续处理最新位置。同一视频可以直接点到另一处重新定位。冷启动到视频中间时，当前画面由定位准备一次；被机位盖住、稍后才露出的素材仍可提前准备。

离线预览按当前节目修订索引接下来两秒开始的可见画面素材。窗口内的素材相同就沿用上次的结果，拖动回之前的位置也按同一规则查询。
2026-12-13，初次计算时间线上的播出区间时，`pictureAt` 只返回正在播出的机位、素材和音效编号，沿用正式输出的遮挡判断。最后停留的机位不会延长时间线上的片段。回归见 timeline-state.test.ts，逐个切点与完整画面比较。
2026-12-13，正式输出、P1、预热和编辑器以 `frameAtMilliseconds` 取已经开始的那一帧，比较时采用原生时钟的毫秒小数点后六位。机位到切点才换，视频定位保留帧内进度。播放中改编排沿用上一条时钟的整数帧，不再人为前移半帧。编辑器保留整首歌的轨道，离线预览只查询当前区间和预读窗口，画面仍由 `pictureAt` 裁定。开播前检查只在本次检查内复用 OBS 场景和来源清单。回归见 obs-program-session-retarget.test.ts、timeline-state.test.ts、CueWorkspace.render-count.test.ts 和 link-preflight.test.ts。
2026-12-13：同一连接内复用已核对的场景清单，场景新增、删除、改名、列表变化或切换集合后失效。素材的文件设置仍逐个核对。完整图层清单中的场景项编号必须唯一，层序必须从零连续且不重复。换序只计算本次需要的来源，回执只更新位置变化的范围，收到 OBS 的完整重排通知时以通知为准。回归见 obs-media-scenes.test.ts 和 obs-websocket-adapter.test.ts。
2026-12-13：主来源和预备来源都通过同一份输出图层清单核对场景项。清单稳定时复用名称索引，新增、移除或改名后作废，重复使用预备来源仍逐次读取主、备文件与播放设置。发现激活重播、隐藏卸载或循环播放被打开时，在准备阶段恢复自有预备来源的播放设置。场景集合切换后旧请求的回执也不再算成功。回归见 obs-media-scenes.test.ts 和 obs-websocket-adapter.test.ts。
2026-12-13 准备已有素材时，结构不变的输出列表只读一次。并行请求共用这次读回，每个素材仍核对文件、类型和场景项编号，遇到同名的多个场景项就停止准备该素材。来源建完后、开播前读好图层。OBS 重排事件给出了全部编号和位置时按读回更新顺序，缺项、重复、越界、未知编号都会让下次操作重新读取。输出场景删除或改名后清除原来的归属记录。
WebSocket 预热复用已暂停而且有有效画面的来源。重新启动后只有播放状态、没有首帧时，等画面出来后才暂停定位。隐藏视频始终没有画面时，提示检查 OBS 预览组件，不能算准备完成。冷启动确认重播时已得到对齐的进度就直接使用，显示后仍核对一次进度。回归见 obs-media-scenes.test.ts。
2026-12-13：使用 WebSocket 预热已停止或播完的隐藏素材时，OBS 可能收到重播命令后报告正在播放，实际没有解出画面。此时先核对来源和场景项编号、自有记录、静音、隐藏、未被使用和当前播放文件，再按来源 UUID 只改同一盘符路径的分隔符，让 OBS 重新打开同一个文件。仍要核对首帧和定位结果。不能确认归属、路径或可见状态就报错，不换文件、不试播、不重发。主来源和预备来源遇到同名重复项都停止准备。切换场景集合时作废旧清单和排队中的旧画面请求，切换完成前不发送素材操作。回归见 obs-media-paths.test.ts、obs-media-scenes.test.ts 和 obs-websocket-adapter.test.ts。
2026-12-13 大量素材时，开播检查共用本次工程的素材索引。时间线只为本节目用到的素材计算 OBS 来源名，与准备来源共用同一套分轨规则。同一素材按工程里的第一条轨道分配主来源，隐藏轨仍参与分配。不同素材照常并行，同一素材的多轨按顺序准备，避免同时创建主来源。接手预备画面前，文件身份每批最多核对四个，文件被替换或换歌时不继续下一批。回归见 managed-media-timeline.test.ts、obs-media-scenes.test.ts 和 obs-media-preload.test.ts。
画面会话核对当前画面时只取仍需跟踪的来源和本帧需要的来源。已确认停止、隐藏的历史记录仍可查询，失败或没收到回应的停止和隐藏继续按原规则处理。OBS 的显隐事件按场景项编号更新，批量操作返回时保留期间收到的更新。场景项新增、删除、改名、未知编号或批量操作失败后重新读取。只对编号、名称均与自有记录相符的来源安排显隐。回归见 obs-picture-ledger.test.ts 和 obs-media-scenes.test.ts。
2026-12-13 联动台播放时，如果主进程阻塞导致同一轮收到一批过时的声卡位置，只把最新位置交给画面会话。没有更新位置时仍处理最后一次采样。判断中断和恢复画面继续使用设备原始采样时间。起播、恢复、曲尾和 P1 跟随不合并。见 native-obs-host.test.ts 的积压采样与真实 WASAPI 测试。

2026-12-02：低功耗模式隐藏联动台画布，本地试听继续向 OBS 发送节目画面。编辑器复用当前节目的画面索引，在播标记按区间查询。原视频默认直接播放，已明确选择生成定位缓存的电脑保留设置。本机 OBS 没有加载定位组件时，在发送素材动作之前选定 OBS WebSocket 媒体控制，日志记录选择，定位和预热仍核对解码器。原视频停在较早的关键帧时，短距离静音解码到所选位置并核对，再交还原静音状态。

2026-11-29：时间线仍用各自的素材和叠加标识。联动台在 OBS 里只增加「团播联动台输出」。素材、预备来源和叠加机位按这一帧的顺序显示，跟随读回核对同一场景中已显示的图层。机位片段直接切到已有机位场景。

同日实机日志确认的根因：`ManagedMediaEvent.transform` 原本允许省略（保留 OBS 中的样子），但 `packages/schema/src/link-ipc.ts` 的 `linkManagedMediaEventSchema` 错误地要求它必填，导致普通素材定位被拒绝并冻结后续预览。契约已改成可选，不填默认变换去覆盖用户样子；`packages/schema/src/link-ipc.test.ts` 和使用真实 IPC 校验的 `editor-scene-preview.test.ts` 守着。未播放的 P1 工程也使用同一定位入口，演出已经占用画面时问 `showGate('editor.preview')`，旧准备完成后再次检查，不抢画面。

2026-11-16 编辑器点击与定位（用户要求未播放时同样跟随）：点击场景或素材片段，把播放头定位到点击处并显示该位置按上下层规则应有的画面；锁定轨道仍能定位，拖动、修剪和右键菜单不触发定位。一次定位失败会挡住同一片段连续拖动时的重复请求，手动选到另一段视频或机位可以继续定位。停止时经 `runtime/editor-scene-preview.ts` 使用同一个 `SceneOutputTimeline`，已有 OBS 场景不要求先保存工程，涉及本地素材才需要工程路径。暂停和播放中的歌仍交给原来的播放器定位。快速连续定位由 `runtime/latest-position.ts` 只保留最后目标，取消或新目标到来后，旧定位在准备完成时不得继续切画面；已经发给 OBS 的请求仍等待返回，不并行抢写。重复的按下/松手位置不重复排队，完成后再次点击同一位置仍会重新定位。回归：`apps/desktop/src/renderer/src/link/runtime/editor-scene-preview.test.ts`、`apps/desktop/src/renderer/src/link/runtime/latest-position.test.ts`、`apps/desktop/src/renderer/src/link/runtime/link-runtime-coordinator.test.ts`、`apps/desktop/test-e2e/editor-picture.browser.spec.ts`。浏览器回归通过，尚未在真实 OBS 测量切换延迟。

`packages/core/src/scene-output-timeline.ts` 的 `pictureAt`（2026-11-11）：上层盖住下层，机位是整个画面，音效不算画面，没有画面时留着最后结束的机位；显示来源按自己的区间开着。正式播出（`at`）、离线预览（`picture`）、时间线变暗（`airtime`）、预载和编辑器舞台（`TimelineStateIndex`）都从它读，类型在 `on-air-picture.ts`。别处不再自己判断哪段素材在画面里（`output-rules.test.ts` 规则 1 守着）。输出放不了的片段（没分轨道、素材不存在）由 `collectManagedMediaTimeline` 列出原因：编辑器照常打开，开播前检查和正式播放照旧挡住

## 素材在 OBS 里的样子

2026-12-18，用户允许本机 GPU 实时人物分割与追踪。新增[舞台特效与编舞](./PICTURE_CHOREOGRAPHY.md)。节目应用顺序仍由 clip-effects.ts 和 obsMaterialPresentation 决定。滤镜只放在既有自有机位引用和自有素材上。同一画面同时最多四层，超过时明确报错并撤下这组效果。新组件缺失时保留原画并提示更新。正式画面由 OBS 完成，编辑器里的示例只读本机模拟舞者或已打开的当前素材。见 obs-media-preload.test.ts 和 content-timeline.test.ts。

## 舞台特效的节拍与关键帧

2026-12-22，四角卡点的每张卡片用画面宽高百分比定位。编辑器与 OBS 共用同一组位置，OBS 每次绘制都写齐四组坐标，避免切换预设时着色器缺参。编辑器在设置素材地址前启用匿名跨域读取，本机素材的分段响应也要允许读取。见 `picture-choreography.test.ts`、`editor-picture.browser.spec.ts` 和 `asset-response.test.ts`。

packages/core/src/picture-choreography.ts 计算拍点、爆发位置、预设和关键帧。沿用 songBeats、画面时间线和 OBS 既有调度。跨片段时延续进度。用户已有的灯光、VJ、P1 和正式播放时间码规则不变。新增的关键帧和拍点映射用工程格式 25。测试见 packages/core/src/picture-choreography.test.ts 和 apps/desktop/src/main/link/link-project-service.test.ts。

2026-12-22，悬浮卡片沿用同一套节拍和关键帧，使用工程格式 26。卡片采样当前滤镜输入，透视、圆角、进出场和主画面推近都在 tools/obs/media-source/dance-shader.ts 计算。编辑器和 OBS 共用这份算法。OBS 使用独立注册的 tblink_floating_cards，只处理自有来源和机位引用。四层上限与已有舞台效果共用。测试见 apps/desktop/src/main/link/obs-media-scenes.test.ts、apps/desktop/src/main/link/obs-media-preload.test.ts 和 apps/desktop/test-e2e/editor-picture.browser.spec.ts。

2026-12-15，粒子效果的形状、运动和密度由 media-obs-transform.ts 给出。时间线只更新区间边界和修改后的参数，OBS 视频组件在自己的画面时钟上绘制雪花等粒子。机位仍只处理自有引用场景，图片和视频只处理自有来源。颜色恢复早于创建新滤镜，组件缺失也不能保留转场的色相。编辑器离线只近似预览。见 content-timeline.test.ts、obs-media-preload.test.ts 和 editor-effects.browser.spec.ts。

2026-12-15，本机启动 OBS 时如已准备原片定位集合副本，在通知编辑器连接完成前先切换、读回核对来源。已经在播、推流或录制时不切换。安装组件后同时核对慢门和粒子滤镜。见 obs-websocket-adapter.test.ts。

2026-12-14，最近一次确认的 OBS 基础画布由设备状态保留。离线时在节目单和编辑器之间切换，仍使用该工程刚才看到的尺寸。断线后换工程、改 OBS 地址或程序路径会清除记录。重连期间等待新连接读回尺寸。正式输出不使用离线记录。见 integration-store.test.ts 和 editor-adjustment.browser.spec.ts。

2026-12-14，工程的离线画布和手动摆放的片段一起保存。用属性栏或右键菜单适应画布、改位置和大小时，`placeClipPictureCommand` 记录编辑时使用的基础画布，和片段一起撤销。即使缩放没变，再点一次适应画布也能校正旧工程记录的尺寸。仅打开、连接、断开或改颜色和透明度不会改写画布。离线重新打开时沿用工程中保存的尺寸，连接后仍以 OBS 最新读回的基础画布为准。未选中的素材超出边界时裁掉外部画面，选中时仍能拖动外面的控制点。见 `workspace-actions.test.ts` 和 `editor-adjustment.browser.spec.ts`。

2026-12-14 裁幅在 `obsMaterialPresentation` 内按当前素材可见尺寸、缩放、镜像、旋转和基础画布计算，保留位置、已有裁剪和原来的像素比例。只在色块期间裁掉边缘，下面有素材时会露出下层。静态裁幅只更新边界，动态裁幅和其他特效共用 `compileClipLooks` 的时间进度。画面参数随特效或转场保存在格式 21，素材转场的两侧使用同一组设置。见 `content-timeline.test.ts`、`media-obs-transform.test.ts`、`obs-media-preload.test.ts`。

2026-12-13 慢门只改机位或视频的画面。在 `obsMaterialPresentation` 中确定每秒曝光次数和方式。OBS 视频组件的 `tblink_slow_shutter` 在显存中分段累积，每次曝光结束才更新画面。慢门每秒 8 次，抽帧慢门 4 次，后帘同步 6 次且加重收尾帧，舞台光轨 5 次且只保留高光。暂停、定位跳变、撤下特效时不沿用旧曝光。旧组件缺少该滤镜时提示「安装或更新组件」，素材正常播放。见 `content-timeline.test.ts` 和 `obs-media-preload.test.ts`。

2026-12-13 旧工程中的模糊、像素化和方向拖影在 OBS 用两次缩放取样后还原尺寸。动作残影和长曝光拖尾在配套 OBS 视频组件（`tools/obs/media-source/motion-trail.c`）中使用两张交替的显存纹理，按帧间隔衰减，暂停静止后回到原帧。它们依赖实际播放过的画面，仅在 OBS 中播放时可见。旧组件无法添加滤镜时明确提示更新，素材照播。见 `obs-media-preload.test.ts` 和 `content-timeline.test.ts`。

2026-12-13 舞台光影和质感沿用同一个素材来源。离线预览和 OBS 共用 `apps/desktop/src/renderer/public/effect-textures/` 的全幅纹理，随软件安装，无需手工导入。`obsMaterialPresentation` 决定叠光或正片叠底。`apps/desktop/src/main/link/obs-picture-layout.ts` 先分屏再对整幅画面叠纹理，结束时停用；纹理只在切换时更新。工程里仅保存效果种类和时段。见 `obs-media-preload.test.ts`、`editor-adjustment.browser.spec.ts` 和 `content-timeline.test.ts`。

2026-12-12 属性栏、右键适应画布和预览统一按 OBS 基础画布及裁剪后的可见尺寸等比居中。连接期间等待实际画布读回。2026-12-13 起，同一工程、同一 OBS 地址和程序的编辑器断线时沿用最近读到的基础画布，避免已适应大画布的素材突然放大。新开工程离线时用工程尺寸。上次的画布只用于编辑，不替代重连后的读回。输出分辨率不参与适应比例计算。720 × 1280 原片适应 2160 × 3840 基础画布时为 300%。属性栏移除会清空工程画面设置的按钮，保留旧工程主动送到 OBS 的入口。见 editor-adjustment.browser.spec.ts 和 media-canvas-transform.test.ts。

2026-12-12 更新。素材位置和颜色共用 `obsMaterialPresentation`，`color_filter_v2` 中的色温和色调通过 RGB 乘色实现，亮度、对比度、饱和度、色相、伽马用同名参数，混合强度按比例缩放。转到只有不透明度的片段时主动还原调色参数，避免串色。素材未在输出或来源、文件、片段不对应时不写。停播状态下拖动参数，`useLookPreview` 只更新临时值，松手提交一次，按撤销也刷新。OBS 预览每次只发一个请求，忙时保留最后值，主进程在队列内再次确认节目未占用。正在播放和原生播放器暂停时沿用原工程版本更新及历史合并，P1 不接收额外指令。

停播选中当前单个可见素材时允许用既有素材预览查看，此时可点「素材预览」切换为「OBS 画面」。素材预览在本机近似显示颜色，正式画面以 OBS 为准。只解出音轨、视频宽高为零时也生成预览副本。摄像机、叠加画面与在播节目继续看 OBS。见 `editor-adjustment.browser.spec.ts`、`look-preview.test.ts`、`obs-media-preload.test.ts`。

2026-12-12 更新。特效仅在有效时段内提供变换。区间结束时沿用片段或 OBS 原来的设置。仍由 `obsMaterialPresentation` 换算。OBS 机位转场在实际切换场景时使用，固定时长听 OBS。同一输出场景内的素材显隐不构成场景切换。

换算只在 `packages/core/src/media-obs-transform.ts` 的 `obsMaterialPresentation`（2026-11-12）：编辑器舞台、开播前检查的放大提醒和主进程准备素材都用它。只有带 `obsTransform: 'project'` 的片段才把工程里的位置、大小和旋转送到 OBS：在编辑器里改样子就带上，要 schema 3；旧工程里调过、没送过的片段不自动改，检查面板允许逐段选择「送到 OBS」。没设的片段显示联动台第一次改这个素材之前它在 OBS 里的样子，记在这台电脑（`apps/desktop/src/main/link/obs-material-own-looks.ts`）：第一次写变换之前读一次，存好了才写，素材场景由联动台新建时作废。样子在素材准备时设好，来不及的和显示放在同一批（`obs-media-scenes.ts` 的 `prime`、`lookFor`）。样子设不成不挡画面：片段照常显示，开始那一步标红写明原因，定位时记一行运行日志（`native-obs-outputs.ts` 的 `pictureSeekStep`）；本机记录读写出错时，这个素材这次运行不再写联动台的样子。实时画布上拖联动台自己的素材先认是哪一段（`managed-media-timeline.ts` 的 `clipOfMaterialSource`），轨道锁着不让拖，松手记成一条工程命令。只写联动台自己素材场景里的那一个场景项，别处不自己给素材发 `SetSceneItemTransform`。镜像、转 90°、裁剪和不透明度（2026-11-12）也在 `obsMaterialPresentation` 换算：镜像是缩放取负，转 90° 用原来的旋转，裁剪按素材原始像素写进同一个场景项，不透明度是解码器自己来源上的联动台滤镜「联动台·画面调节」（`color_filter_v2`），用到才建、不用就关、从不删。这个滤镜现在什么样只问 OBS，不记在本机：每次连接每个解码器准备时读一次（`obs-media-scenes.ts` 的 `readFilter`），联动台的写入失败以后下一次算样子时再读一次，只发要的；同名但不是联动台建的滤镜从不改、不删，片段要不透明度时标红。滤镜单独一批、在显示前发，设不成照常显示、开始那一步标红；没设不透明度的片段不为读滤镜等；不碰用户的来源和滤镜，不写停着上一首画面的解码器。播放中改样子：在画面上的那一段按同一条路再写一次，见 `docs/ONE_PLACE_PLAYBACK.md`「拿着歌时改工程」（0.5.9 R9）。见 `docs/OBS_SCENE_WORKFLOW.md`（`media-obs-transform.test.ts` 和 `obs-media-preload.test.ts` 的「E16 规则」「E17 规则」守着）

## OBS 请求谁先发

2026-12-15 一批特效机位共用场景清单，引用全部就绪后一次读取输出来源。每个引用仍分别核对归属和原场景编号。引用被隐藏、移除、加入其他来源或机位被替换后丢弃旧结果。自有引用按来源编号和场景项编号确认，即使同一机位再加一次也需重新检查。发现多余来源后保留原画面和新增内容，下一次使用前重新核对。见 obs-media-scenes.test.ts、obs-websocket-adapter.test.ts。

2026-12-14，已预热且在入点暂停的素材，显示来源、设置原声、播放、选择输出场景依次在同一批执行。OBS 切到来源多的场景时，即使回执晚到，视频也能继续走。未预热且需重播的素材仍先激活场景再重播。播放请求被拒绝时不继续切场景。播放请求已受理但切换失败时，提示检查 OBS 当前画面，不把它记作成功或停在第一帧。已显示的来源仍参与停止清理。见 obs-media-scenes.test.ts、obs-media-preload.test.ts 和 native-obs-host-hold.test.ts。

2026-12-14，批量新建隐藏来源时，准备阶段只沿用已核实的来源身份。创建事件和回执谁先到都要对上场景、来源和编号，冲突就停止这次准备。新建后旧的顺序与显隐立即作废，切画面前读回完整清单。普通单层交接在同一批隐藏旧图，不挪动来源。上首保留的画面仍会遮住新画面时才将新来源移到它上面。多层叠加保留相对顺序已经正确的最长一组图层，只移动其余自有图层。见 `obs-media-scenes.test.ts` 的 512 张图准备、保留旧画面和 64 组换序检查。

本机连续换图、预热就绪、继续同一片段或播放中仅更新时间线叠加的内部图层时，在切点读取 OBS 正式画面的名称和编号。两项都与自有输出相同且读取期间节目场景没有改变，才省去这次重复选择输出场景。显隐、素材声音、播放和位置核对照常执行。首次入场、明确切场景、显式选择叠加、转场、定位及远程 OBS 仍发送场景选择请求。此处只核对这一步是否需要选择场景，手动接管仍由 `picture-follow.ts` 判断。见 `obs-media-scenes.test.ts` 和 `obs-websocket-adapter.test.ts`。

2026-12-14，准备素材时共用本次连接读到的输出来源清单。逐项核对来源身份、文件和设置，遇到同名素材或无效的图层顺序就停止这次操作。切换时只处理需要显示或已经显示的自有图层。显隐和完整的重排事件更新清单，旧回执不能盖过新事件。外部增删、改名、读到不完整的顺序和批量操作失败时作废清单。切场景集合时，旧请求不再往下发，迟到的读回和回执不能确认新画面。正式画面仍独立读回核对。见 obs-media-scenes.test.ts 和 obs-websocket-adapter.test.ts。

`apps/desktop/src/main/link/obs-request-scheduler.ts` 的档位和 `pump`：切画面的请求单独一档，始终有位置；截图等画面发完再发

## VJ 大屏输出

2026-12-16，VJ 与编辑器共用节目时间尺。拖动期间按最新位置更新已开启的画面，停止时由 editor-vj-preview.ts 提交，播放或暂停时由当前节目会话处理。「设置 → 外接大屏」和 VJ 内的显示器面板通过 PhosphorColumns.screens 读写同一个原生工程的输出。应用尺寸、分屏或读取配置都不开窗，只有手动开启时才把选中的输出送往目标显示器。主进程校验工程会话，原生端重新核对屏幕位置与分辨率。回归见 phosphor-drop.test.ts 和 settings-redesign.spec.ts。播放和拖动走 PhosphorColumns.locate，不要求 OBS、OSC 或额外投影。参见 [内置 VJ 跟歌触发](./ONE_PLACE_PLAYBACK.md#内置-vj-跟歌触发)。

「编辑器 → 机位 → OBS 混合」保留旧工程的独立混合与 OBS 投影。这里的本地画布读取 OBS 自有独立混合场景，显示它最终渲染的画面。显示器连接和编号确认只决定能否投影。识别编号使用独立的编号场景，确认后由操作员点输出才投影节目画面。画布沿用实时画布的帧调度，前一张画面解码完再取下一张，切到后台停止取帧。鼠标按 OBS 的可见叠放顺序命中图层，拖动中一直使用按下时命中的图层。手动放入素材会暂停混合中的视频，新视频定位到首帧；「播放预览」和「暂停预览」控制 OBS 中的素材播放，跟歌触发沿用节目时钟。移动和缩放作用在独立混合场景里的图层，透明度沿用该层的调色滤镜。工程用到分层混合或画布变换时使用 schema 14。覆盖测试见 `obs-vj-engine.test.ts` 和 `stage-workspace.browser.spec.ts`。

`apps/desktop/src/main/link/obs-vj-engine.ts` 管 OBS 混合投影的图层、素材触发和逐屏映射，只在验证过归属的 VJ 场景中写来源和滤镜。演出台中央显示独立混合画布。素材卡或系统文件可拖入当前图层，播放头上的片段由 VJ 时间线编排。读回旧 OBS 集合时，按图层来源编号和混合场景编号两种历史命名识别片槽，并核实自有场景项记录。内容编辑器的实时画布继续显示直播输出。屏幕设置可选择映射或分区监看。画布和监看共用最多 768 像素长边的取帧尺寸，窗口隐藏时暂停读取。监看用预览档，控制操作用控制档。切换场景集合或断开连接后，已知场景和来源作废。

在「LED 输出」选屏后，左侧拖画面、缩放柄、旋转柄或取景框，右侧整屏画面直接拖分区和边框。素材库可拖入右侧区域绑定素材。已应用的区域在拖动期间跟随，控制队列只保留最新坐标，一次只发一个请求。开始时核对显示器和自有场景项，移动中只更新变换，松手记录映射并保存一条工程命令，取消恢复原位置。首次新增的区域用「应用映射」接入大屏。区域位置和取景可以吸附画布边缘、中心以及相邻区域，按住 Ctrl 临时取消吸附，按住 Shift 限定移动方向。现有视频在调整画布、取景、屏上位置和校正时继续播放。

效果按属性栏顺序串联。每个区域可使用完整混合、保留图层效果的推子前信号，或独立播放的静音素材。位置、缩放、旋转、双轴镜像与不透明度先作用于区域源画布，再取景，随后由 `tools/obs/native-preview/vj-mesh.h` 校正网格和多边形遮罩，最后按屏上位置与层序摆放。坐标换算由 `packages/core/src/vj-engine.ts` 负责。只应用源画布参数时保留区域视频的播放位置。重连后读回显示器匹配、归属已核对的映射。

独立混合场景支持 A 到 H 八层。A/B 由交叉推子控制，其他层按各自不透明度参与混合。现场矩阵和跟歌触发共用 OBS 混合入口。整组换场把素材与各屏区域先备到隐藏来源，一个请求批次切换，未指定的旧层清空，现场黑场继续有效。校正测试图使用同一套区域变换。工程保存各逻辑屏的布局及换场中的屏幕快照，OBS 保存当前显示器映射。回归见 `apps/desktop/src/main/link/obs-vj-engine.test.ts` 与 `apps/desktop/test-e2e/vj-resource.browser.spec.ts`。

2026-12-05，屏幕设置将编号和向上箭头投到操作员指定的物理显示器。只有现场点「就是这块屏」才记为已确认。工程保存逻辑屏编号和布局，本机 OBS 保存编号对应的显示器身份；换显示器后需要重新核对。投影请求、OBS 监看、实体屏目视确认分别显示。已确认的屏幕发生变化时，后续换片等待重新确认。切换部分失败时读回涉及的来源显隐，保留「无法确认」提示。桌面自动化不等于实体屏延迟验收。

## 画面失败怎么分级、补不补

2026-12-15 OBS 明确拒绝机位特效时，在同一切点显示原机位和其余图层，同时报告特效失败。没有确认归属或场景结构变化时不切到未经核对的引用。动画每帧按实际变换更新，同一机位同一特效区间的失败共用一次恢复额度，画面层次改变或进入下一段时再按新目标判断。见 obs-media-scenes.test.ts 和 obs-program-session.test.ts。

2026-12-14，obs-picture-ledger.ts 保留历史记录。核对下一帧时只复制仍可能在播、等待确认、出错的来源，以及目标画面需要的来源。确认已停止或隐藏的来源不再随每个切点复制。重新定位、撤回请求和断线后继续沿用原有确认与恢复规则。见 obs-picture-ledger.test.ts 和 output-rules.test.ts。

2026-12-13，成功接入和恢复记录为成功，只清除对应的恢复故障。已出现但位置未对齐的片段仍按漂移规则核对，实际执行失败照常提示。日志写入失败单独记录、提示，不能改变 OBS 动作结果。回归见 native-obs-host-media.test.ts、obs-program-session.test.ts 和 run-logger-buffered.test.ts。

2026-12-13 音乐先播、预览、P1 跟随、OBS 重连和暂停后继续，统一由 `ObsProgramSession.reportRecovery` 判断重建结果。整次成功只记运行日志，部分失败写清未完成项和原因，下一次成功只撤回对应的故障。播放位置更新有间隔时先记恢复请求，执行结果由每一项单独报告。素材已显示而位置偏离时列出未对齐，校正后等读回，超过校正上限仍标红。故障和画面列表的变化立即交给播放器，暂停时也不依赖下一帧。回归见 `obs-program-session.test.ts`、`native-obs-host-media.test.ts` 和 `native-program-picture.test.ts`。

播放前准备画面和原生播放器都可能上报同一次 OBS 断开。两条通知用同一个原因生成播放提示，一首歌只显示一次。音乐、时间码和灯光各自保留自己的结果。回归见 `native-program-player.test.ts` 和 `lighting-timecode-notice.spec.ts`。

2026-11-17 用户要求恢复后不再留下无从处理的报错：素材晚准备后的补播成功，清除这一项的故障，迟到时长留在运行日志，不再把成功写回 `fault`；其他未恢复的项目照常显示。`ObsMediaPreload.initialEntries` 沿用同一条 `SceneOutputTimeline` 和十秒预备范围，开播前准备每个素材最先会显示的片段，包括被开头机位暂时盖住的视频；不提前显示、不改 Cue 时间。回归见 `obs-program-session.test.ts`、`obs-media-preload.test.ts`。

分级只在 `packages/core/src/obs-program-session.ts` 的 `verdictOf`（2026-11-11）：做到了、撤回了、OBS 拒绝了、不确定（没回应，或发出去以后失败）。补不补只由 `packages/core/src/picture-reconcile.ts` 的 `judge` 定：失败的和不确定的都按此刻该有的画面补一次，排练时不补，OBS 断着时不补、不花次数；次数照上一行那张表，发出去那一刻才计数。每一项的状态列在 `NativeObsStatus.items`，状态面板「这首歌的画面」照着显示（`view-models/status-center.ts` 的 `pictureStatus`）。别处不自己重发画面动作（`output-rules.test.ts` 规则 2–4 守着）

## OBS 断了怎么重连、回来以后怎么恢复画面

2026-12-14，连接本机 OBS 时，在认证和能力检查后、允许创建场景前，`confirmObsWindow` 按监听端口确认进程和启动时间，向匹配的 OBS 主窗口发一次无操作消息，等它响应。不激活窗口、不输入操作、不提权。未能确认时返回原因，断开期间迟到的检查结果作废。远程连接不检查本机窗口。只在建立连接时检查，不在播放过程中轮询。窗口此时能响应不能证明后续一定正常。见 `obs-startup.test.ts` 和 `obs-websocket-adapter.test.ts`。

2026-12-13，连接再次中断、换歌或停止后，过期的恢复和资源交接结果不能再切画面。重连后重新注册成功的素材清除旧的不可用记录，视频仍需完成预热。恢复上限照旧。回归见 native-obs-host.test.ts、native-obs-host-reconnect.test.ts 和 obs-media-preload.test.ts。

2026-12-13。自动识别保留已选的有效安装位置，跳过联动台测试副本和已退出进程。认证前的临时连接参数不写回设置。重连使用上次成功的目标，本机自动连接还要核实进程和监听端口。主进程给每次状态变更编号，迟到的连接结果不能覆盖断开。顶栏、设置、预览和视频定位使用实际连接地址。自动连接必须具备基本场景读取能力，分组、显示器和应用音频按实际功能分别检查。见 `windows-integration-detector.test.ts`、`local-obs-installation.test.ts`、`obs-websocket-adapter.test.ts`、`startup-obs-connection.test.ts`。

2026-12-13，Windows 可能仍列出已经退出的 OBS 进程。程序检测和连接前的进程核对共用 `windows-powershell.ts` 的 `Get-TbRunningProcess`，排除已确认退出的进程。无权读取退出状态时仍需核对身份，端口归属检查不变。见 `windows-integration-detector.test.ts` 和 `obs-startup.test.ts`。

2026-12-13，重连后重新注册成功的素材清除旧的不可用记录。视频仍须预热完成才能报就绪，未增加重试。回归见 obs-media-preload.test.ts。
2026-12-13 从接到画面准备请求开始，停止、定位、暂停和关闭就按本次播放的身份处理。上一首的关闭只清理上一首。交接中断线先等 OBS 回来，旧连接的准备即使成功也不能切画面。资源准备结束后再读位置，暂停时显示暂停帧，音乐已经在走时由这一次的时钟接入，避免先切到过期机位或重复切换。P1 只用本次跟随的位置。回归见 `native-obs-host.test.ts` 的资源交接、准备中断线、跨切点和 P1 接入测试。
2026-12-13 连续断线时，排队中和正在准备的旧恢复任务都失效，不能拿走新连接的恢复请求。重新准备场景时再次断线，未发出的动作先等重新连接。已发出的动作如果失败，仍然提示具体是哪一项没有完成。次数到上限时取消待恢复的任务，继续播放也不再执行旧任务。换歌或再次断线后才拿到的旧资源单独释放，同一首歌等上次清理结束再重新准备。见 `obs-program-session.test.ts` 和 `native-obs-host.test.ts`。
运行日志入队或写入失败由 `native-obs-outputs.ts` 的 `pictureLogWriter` 单独报告。只对当前画面提示一次，不触发 OBS 断线、动作失败或重发。连接、读取场景和预备下一首的日志写入失败单独提示，不改变操作结果。日志查询和导出保留已入队但未保存的记录，真正的 OBS 失败仍按原规则处理。见 `run-logger-buffered.test.ts` 和 `native-obs-host.test.ts`。
2026-12-13 断线等待记在 `obs.connection`，等待和重建途中按暂停都不写成输出失败。画面准备好但还没收到第一帧时，保持待命。继续时用声卡当前位置接入，避免把准备时的旧位置当作暂停位置。回归见 `native-obs-host.test.ts`、`native-obs-host-reconnect.test.ts`、`obs-websocket-adapter.test.ts`。

退出与普通断开共用 `ObsReconnector.disarm` 取消后续重连。确认退出后无需等待在途的连接完成。选择正常关闭自有 OBS 时仍用可用的连接检查推流和录像，无法确认就保留 OBS。退出期间，迟到的组件安装结果不能启动新的 OBS。

首次连接时，`ObsWebSocketAdapter.connect` 在同一个已认证连接里等待 OBS 完成初始化。只有启动检查返回 207（尚未就绪）才继续查询，到启动时限就停。控制接口及来源类型均已读回后才公布连接成功。此过程只读，不再次登录，也不重放节目动作。详见 [连接记录](./OBS_CONNECTION_20261006.md)。

重连只在 `apps/desktop/src/main/link/obs-reconnector.ts`（2026-11-12）：操作员手动连上过、又不是自己断开的才重连（从联动台关 OBS、修复组件、退出都算自己断开），等多久和几次照 `output-recovery.ts` 的 `obs.reconnect`，到上限标红等人点连接；手动连接和自动重连共用 `link-main.ts` 的同一个连接函数（`connectWith`，密码只读 `safeStorage`），操作员的连接和断开优先，不启动 OBS、不提权。恢复画面只在 `native-obs-host.ts` 的 `reconnected()`：先补回自有场景，再按当前位置重建（暂停时素材对好位置、保持暂停），断线时没准备好的歌不取消、照常开播，OBS 回来后重新准备再接上，一首歌最多 `obs.restore` 5 次；OBS 断着时画面算等待（`obs.connection`），不补、不花次数。别处不再自己重连 OBS，也不因为重连去定位节目（`output-rules.test.ts` 规则 5 守着）

## 停歌以后画面留在哪

2026-12-22，`ObsMediaScenes` 在准备和播放前通过 `beginMaterialUse` 取消旧的闲置清理，交接后用 `finishMaterialUse` 保留仍需显示的主备来源。闲置清理只处理确认属于本会话且已不用的素材，在发给 OBS 前再次核对。连续切分同一文件且画面设置与文件进度都衔接时，`ObsMediaPreload` 沿用正在播放的解码器。见 `obs-media-scenes.test.ts` 和 `obs-media-preload.test.ts`。

2026-12-15，回到零秒暂停时，第一次修改素材大小或特效可能先于播放时钟显示新画面。画面会话在这一轮定位成功后用 `picturePlaced` 通知当前宿主，仍由 `NativeObsHost` 撤下此前保留的末帧。定位失败、只有声音、断线或会话已失效时不走这条交接。回归见 `native-obs-host-hold.test.ts`「回到零秒暂停后点击原始大小」。

2026-12-13：释放自有图片时去重，每批最多 32 张。每批发送前核对场景项，跳过期间被下一首重新准备的图片，包括保留在画面上的图片。回归见 obs-media-scenes.test.ts。

`packages/core/src/obs-program-session.ts` 的 `stop`（2026-11-12）：在画面上的素材原地暂停、照常显示，节目场景不动，只隐藏这首歌显示的来源；`release` 才停掉、隐藏留下的那一帧。什么时候撤只在 `apps/desktop/src/main/link/native-obs-host.ts` 的 `holds`：下一首的画面上了以后（先上后撤，中间不黑），下一首没有自己的画面（只有音乐、画面准备被放弃或失败）时音乐一开始，关闭节目，停着时 OBS 断了又连上（不恢复，只清掉）。下一首用哪个解码器、要不要让出只在 `obs-media-preload.ts` 的 `free`、`claim`；留着的那一帧占着的解码器不写下一首的样子（样子按解码器写，见「素材在 OBS 里的样子」）。播放器的停止不等画面清理。别处不在停止时自己停素材、藏机位（`output-rules.test.ts` 规则 8 守着）

## 画面在不在跟

2026-12-15 手动接管按原机位、片段与图层识别同一画面。机位特效进出或动画更新不抢回画面，下一次画面切换才恢复。读回的来源层次不符时，只对上输出场景名不能确认补发成功。见 obs-program-session.test.ts。

2026-12-13，在 OBS 33.0.3 上验证。联动台自有的 FFmpeg 视频在预热时保持无缓冲，避免恢复播放后重复显示暂停期间的积压帧。停止后立即重播时，预览组件先核实解码器完成回到开头的动作，等待有上限。自有 FFmpeg 来源刚收到停止命令时，状态可能仍是播放中。只有立即复用这个来源才等 OBS 处理完之前的动作，再读实际状态。音频和时间码不等画面。同一文件连续分割、下段没有额外定位要求时，开播先准备一次，下段沿用当前解码器，按时间线应用转场。选歌预热、直接播放和中途定位都核对两个片段在工程里的基础变换，缩放、裁剪等设置相同就能沿用。不同构图、原片位置不连续或附近还有下一次交接时保留独立准备。测试见 `obs-media-preload.test.ts`。

首帧已核对的位置在恢复播放后可能暂时报出一个超前且不动的数值。只对这个来源本次起播的同一读数显示等待，读数改变、经过这段时间或满两秒后照常判断。期间仍检查场景、图层和其他素材。测试见 `picture-follow.test.ts` 和 `obs-media-preload.test.ts`。

2026-12-13：OBS 更换场景集合期间不开始新的画面核对。上个集合的读回结果作废，不把旧场景和新素材的读数合在一起判断是否在跟。见 obs-websocket-adapter.test.ts。
播放和编辑器持有同一份工程时，时间线复用已经算出的画面区间。跨版本仍逐项核对修改和轨道顺序。

`packages/core/src/picture-follow.ts`（2026-11-12，用户 2026-11-10 定根因报告第 5 题按推荐做）：联动台播放、音乐在走时，画面会话（`obs-program-session.ts` 的 `readBack`）每秒读回一次节目场景和在画面上的素材（适配器 `readPicture`，走 `control` 档，只发读请求，不排在切画面前面）。漂移检查是它的一部分，校正仍在 `picture.drift` 的次数内。连续 2 次对不上才算没在跟；刚切完和素材开始后 1 秒内不比；转场中不判；工作室模式只看正式输出；暂停时不读；读不到是“无法确认”加原因；OBS 断着不读、不花次数；停了的歌不读回。手动接管只在 `programSceneChanged` 认：OBS 报的节目场景既不是时间线要的、也不是联动台刚切的，就不切回去，标黄，素材和显示的来源照常对齐，到下一段画面照常切，切了就结束；操作员自己切回去也结束；别的插件切的也算。节目场景里没有联动台的音频项时标红并写明怎么办，只检查、不往场景里加东西。显示用 `view-models/status-center.ts` 的 `pictureFollowStatus`，写法照“控台在不在跟”。别处不自己判断手动切换，也不另起读回循环（`picture-follow.test.ts` 和 `output-rules.test.ts` 规则 10 守着）
