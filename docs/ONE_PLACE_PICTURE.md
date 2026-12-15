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

2026-12-02：低功耗模式隐藏联动台画布，本地试听继续向 OBS 发送节目画面。编辑器复用当前节目的画面索引，在播标记按区间查询。原视频默认直接播放，已明确选择生成定位缓存的电脑保留设置。本机 OBS 没有加载定位组件时，在发送素材动作之前选定 OBS WebSocket 媒体控制，日志记录选择，定位和预热仍核对解码器。原视频停在较早的关键帧时，短距离静音解码到所选位置并核对，再交还原静音状态。

2026-11-29：时间线仍用各自的素材和叠加标识。联动台在 OBS 里只增加「团播联动台输出」。素材、预备来源和叠加机位按这一帧的顺序显示，跟随读回核对同一场景中已显示的图层。机位片段直接切到已有机位场景。

同日实机日志确认的根因：`ManagedMediaEvent.transform` 原本允许省略（保留 OBS 中的样子），但 `packages/schema/src/link-ipc.ts` 的 `linkManagedMediaEventSchema` 错误地要求它必填，导致普通素材定位被拒绝并冻结后续预览。契约已改成可选，不填默认变换去覆盖用户样子；`packages/schema/src/link-ipc.test.ts` 和使用真实 IPC 校验的 `editor-scene-preview.test.ts` 守着。未播放的 P1 工程也使用同一定位入口，演出已经占用画面时问 `showGate('editor.preview')`，旧准备完成后再次检查，不抢画面。

2026-11-16 编辑器点击与定位（用户要求未播放时同样跟随）：点击场景或素材片段，把播放头定位到点击处并显示该位置按上下层规则应有的画面；锁定轨道仍能定位，拖动、修剪和右键菜单不触发定位。一次定位失败会挡住同一片段连续拖动时的重复请求，手动选到另一段视频或机位可以继续定位。停止时经 `runtime/editor-scene-preview.ts` 使用同一个 `SceneOutputTimeline`，已有 OBS 场景不要求先保存工程，涉及本地素材才需要工程路径。暂停和播放中的歌仍交给原来的播放器定位。快速连续定位由 `runtime/latest-position.ts` 只保留最后目标，取消或新目标到来后，旧定位在准备完成时不得继续切画面；已经发给 OBS 的请求仍等待返回，不并行抢写。重复的按下/松手位置不重复排队，完成后再次点击同一位置仍会重新定位。回归：`apps/desktop/src/renderer/src/link/runtime/editor-scene-preview.test.ts`、`apps/desktop/src/renderer/src/link/runtime/latest-position.test.ts`、`apps/desktop/src/renderer/src/link/runtime/link-runtime-coordinator.test.ts`、`apps/desktop/test-e2e/editor-picture.browser.spec.ts`。浏览器回归通过，尚未在真实 OBS 测量切换延迟。

`packages/core/src/scene-output-timeline.ts` 的 `pictureAt`（2026-11-11）：上层盖住下层，机位是整个画面，音效不算画面，没有画面时留着最后结束的机位；显示来源按自己的区间开着。正式播出（`at`）、离线预览（`picture`）、时间线变暗（`airtime`）、预载和编辑器舞台（`TimelineStateIndex`）都从它读，类型在 `on-air-picture.ts`。别处不再自己判断哪段素材在画面里（`output-rules.test.ts` 规则 1 守着）。输出放不了的片段（没分轨道、素材不存在）由 `collectManagedMediaTimeline` 列出原因：编辑器照常打开，开播前检查和正式播放照旧挡住

## 素材在 OBS 里的样子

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

## 画面失败怎么分级、补不补

2026-12-15 OBS 明确拒绝机位特效时，在同一切点显示原机位和其余图层，同时报告特效失败。没有确认归属或场景结构变化时不切到未经核对的引用。动画每帧按实际变换更新，同一机位同一特效区间的失败共用一次恢复额度，画面层次改变或进入下一段时再按新目标判断。见 obs-media-scenes.test.ts 和 obs-program-session.test.ts。

2026-12-14，obs-picture-ledger.ts 保留历史记录。核对下一帧时只复制仍可能在播、等待确认、出错的来源，以及目标画面需要的来源。确认已停止或隐藏的来源不再随每个切点复制。重新定位、撤回请求和断线后继续沿用原有确认与恢复规则。见 obs-picture-ledger.test.ts 和 output-rules.test.ts。

2026-12-13，成功接入和恢复记录为成功，只清除对应的恢复故障。已出现但位置未对齐的片段仍按漂移规则核对，实际执行失败照常提示。日志写入失败单独记录、提示，不能改变 OBS 动作结果。回归见 native-obs-host-media.test.ts、obs-program-session.test.ts 和 run-logger-buffered.test.ts。

播放前准备画面和原生播放器都可能上报同一次 OBS 断开。两条通知用同一个原因生成播放提示，一首歌只显示一次。音乐、时间码和灯光各自保留自己的结果。回归见 `native-program-player.test.ts` 和 `lighting-timecode-notice.spec.ts`。

2026-11-17 用户要求恢复后不再留下无从处理的报错：素材晚准备后的补播成功，清除这一项的故障，迟到时长留在运行日志，不再把成功写回 `fault`；其他未恢复的项目照常显示。`ObsMediaPreload.initialEntries` 沿用同一条 `SceneOutputTimeline` 和十秒预备范围，开播前准备每个素材最先会显示的片段，包括被开头机位暂时盖住的视频；不提前显示、不改 Cue 时间。回归见 `obs-program-session.test.ts`、`obs-media-preload.test.ts`。

分级只在 `packages/core/src/obs-program-session.ts` 的 `verdictOf`（2026-11-11）：做到了、撤回了、OBS 拒绝了、不确定（没回应，或发出去以后失败）。补不补只由 `packages/core/src/picture-reconcile.ts` 的 `judge` 定：失败的和不确定的都按此刻该有的画面补一次，排练时不补，OBS 断着时不补、不花次数；次数照上一行那张表，发出去那一刻才计数。每一项的状态列在 `NativeObsStatus.items`，状态面板「这首歌的画面」照着显示（`view-models/status-center.ts` 的 `pictureStatus`）。别处不自己重发画面动作（`output-rules.test.ts` 规则 2–4 守着）

## OBS 断了怎么重连、回来以后怎么恢复画面

2026-12-14，连接本机 OBS 时，在认证和能力检查后、允许创建场景前，`confirmObsWindow` 按监听端口确认进程和启动时间，向匹配的 OBS 主窗口发一次无操作消息，等它响应。不激活窗口、不输入操作、不提权。未能确认时返回原因，断开期间迟到的检查结果作废。远程连接不检查本机窗口。只在建立连接时检查，不在播放过程中轮询。窗口此时能响应不能证明后续一定正常。见 `obs-startup.test.ts` 和 `obs-websocket-adapter.test.ts`。

2026-12-13，连接再次中断、换歌或停止后，过期的恢复和资源交接结果不能再切画面。重连后重新注册成功的素材清除旧的不可用记录，视频仍需完成预热。恢复上限照旧。回归见 native-obs-host.test.ts、native-obs-host-reconnect.test.ts 和 obs-media-preload.test.ts。

2026-12-13。自动识别保留已选的有效安装位置，跳过联动台测试副本和已退出进程。认证前的临时连接参数不写回设置。重连使用上次成功的目标，本机自动连接还要核实进程和监听端口。主进程给每次状态变更编号，迟到的连接结果不能覆盖断开。顶栏、设置、预览和视频定位使用实际连接地址。自动连接必须具备基本场景读取能力，分组、显示器和应用音频按实际功能分别检查。见 `windows-integration-detector.test.ts`、`local-obs-installation.test.ts`、`obs-websocket-adapter.test.ts`、`startup-obs-connection.test.ts`。

2026-12-13，Windows 可能仍列出已经退出的 OBS 进程。程序检测和连接前的进程核对共用 `windows-powershell.ts` 的 `Get-TbRunningProcess`，排除已确认退出的进程。无权读取退出状态时仍需核对身份，端口归属检查不变。见 `windows-integration-detector.test.ts` 和 `obs-startup.test.ts`。

退出与普通断开共用 `ObsReconnector.disarm` 取消后续重连。确认退出后无需等待在途的连接完成。选择正常关闭自有 OBS 时仍用可用的连接检查推流和录像，无法确认就保留 OBS。退出期间，迟到的组件安装结果不能启动新的 OBS。

首次连接时，`ObsWebSocketAdapter.connect` 在同一个已认证连接里等待 OBS 完成初始化。只有启动检查返回 207（尚未就绪）才继续查询，到启动时限就停。控制接口及来源类型均已读回后才公布连接成功。此过程只读，不再次登录，也不重放节目动作。详见 [连接记录](./OBS_CONNECTION_20261006.md)。

重连只在 `apps/desktop/src/main/link/obs-reconnector.ts`（2026-11-12）：操作员手动连上过、又不是自己断开的才重连（从联动台关 OBS、修复组件、退出都算自己断开），等多久和几次照 `output-recovery.ts` 的 `obs.reconnect`，到上限标红等人点连接；手动连接和自动重连共用 `link-main.ts` 的同一个连接函数（`connectWith`，密码只读 `safeStorage`），操作员的连接和断开优先，不启动 OBS、不提权。恢复画面只在 `native-obs-host.ts` 的 `reconnected()`：先补回自有场景，再按当前位置重建（暂停时素材对好位置、保持暂停），断线时没准备好的歌不取消、照常开播，OBS 回来后重新准备再接上，一首歌最多 `obs.restore` 5 次；OBS 断着时画面算等待（`obs.connection`），不补、不花次数。别处不再自己重连 OBS，也不因为重连去定位节目（`output-rules.test.ts` 规则 5 守着）

## 停歌以后画面留在哪

2026-12-15，回到零秒暂停时，第一次修改素材大小或特效可能先于播放时钟显示新画面。画面会话在这一轮定位成功后用 `picturePlaced` 通知当前宿主，仍由 `NativeObsHost` 撤下此前保留的末帧。定位失败、只有声音、断线或会话已失效时不走这条交接。回归见 `native-obs-host-hold.test.ts`「回到零秒暂停后点击原始大小」。

`packages/core/src/obs-program-session.ts` 的 `stop`（2026-11-12）：在画面上的素材原地暂停、照常显示，节目场景不动，只隐藏这首歌显示的来源；`release` 才停掉、隐藏留下的那一帧。什么时候撤只在 `apps/desktop/src/main/link/native-obs-host.ts` 的 `holds`：下一首的画面上了以后（先上后撤，中间不黑），下一首没有自己的画面（只有音乐、画面准备被放弃或失败）时音乐一开始，关闭节目，停着时 OBS 断了又连上（不恢复，只清掉）。下一首用哪个解码器、要不要让出只在 `obs-media-preload.ts` 的 `free`、`claim`；留着的那一帧占着的解码器不写下一首的样子（样子按解码器写，见「素材在 OBS 里的样子」）。播放器的停止不等画面清理。别处不在停止时自己停素材、藏机位（`output-rules.test.ts` 规则 8 守着）

## 画面在不在跟

2026-12-15 手动接管按原机位、片段与图层识别同一画面。机位特效进出或动画更新不抢回画面，下一次画面切换才恢复。读回的来源层次不符时，只对上输出场景名不能确认补发成功。见 obs-program-session.test.ts。

2026-12-13，在 OBS 33.0.3 上验证。联动台自有的 FFmpeg 视频在预热时保持无缓冲，避免恢复播放后重复显示暂停期间的积压帧。停止后立即重播时，预览组件先核实解码器完成回到开头的动作，等待有上限。自有 FFmpeg 来源刚收到停止命令时，状态可能仍是播放中。只有立即复用这个来源才等 OBS 处理完之前的动作，再读实际状态。音频和时间码不等画面。同一文件连续分割、下段没有额外定位要求时，开播先准备一次，下段沿用当前解码器，按时间线应用转场。选歌预热、直接播放和中途定位都核对两个片段在工程里的基础变换，缩放、裁剪等设置相同就能沿用。不同构图、原片位置不连续或附近还有下一次交接时保留独立准备。测试见 `obs-media-preload.test.ts`。

首帧已核对的位置在恢复播放后可能暂时报出一个超前且不动的数值。只对这个来源本次起播的同一读数显示等待，读数改变、经过这段时间或满两秒后照常判断。期间仍检查场景、图层和其他素材。测试见 `picture-follow.test.ts` 和 `obs-media-preload.test.ts`。

`packages/core/src/picture-follow.ts`（2026-11-12，用户 2026-11-10 定根因报告第 5 题按推荐做）：联动台播放、音乐在走时，画面会话（`obs-program-session.ts` 的 `readBack`）每秒读回一次节目场景和在画面上的素材（适配器 `readPicture`，走 `control` 档，只发读请求，不排在切画面前面）。漂移检查是它的一部分，校正仍在 `picture.drift` 的次数内。连续 2 次对不上才算没在跟；刚切完和素材开始后 1 秒内不比；转场中不判；工作室模式只看正式输出；暂停时不读；读不到是“无法确认”加原因；OBS 断着不读、不花次数；停了的歌不读回。手动接管只在 `programSceneChanged` 认：OBS 报的节目场景既不是时间线要的、也不是联动台刚切的，就不切回去，标黄，素材和显示的来源照常对齐，到下一段画面照常切，切了就结束；操作员自己切回去也结束；别的插件切的也算。节目场景里没有联动台的音频项时标红并写明怎么办，只检查、不往场景里加东西。显示用 `view-models/status-center.ts` 的 `pictureFollowStatus`，写法照“控台在不在跟”。别处不自己判断手动切换，也不另起读回循环（`picture-follow.test.ts` 和 `output-rules.test.ts` 规则 10 守着）
