# 只有一处实现 · 界面、时间线和按键

> 这是 [AGENTS.md](../AGENTS.md)「同一件事只有一处实现」表的细节，2026-11-12 从表里原样挪过来。每一节对应表里的一行：这件事在哪决定、规矩是什么、哪个测试守着。新功能复用这些地方，不另开一条路。
>
> 带日期的是用户定过的或当时定下的，不要悄悄改回去。改了哪一节对应的代码，在同一次提交里把这一节改过来；加了新的“只有一处”，在这里加一节，并在 AGENTS.md 的表里加一行（写明在哪、哪个测试守着）。

## 顶栏和各处显示的状态

0.5.34 起，临时提示和报错经 useAppNotices 汇集到 TitlebarNotices，显示在保存和一键连接的左侧。最新一条显示 5 秒，展开可阅读最近 30 条、逐条关闭或操作。状态栏、需要决定的对话框和表单校验仍保留原位。见 editor-ruler-notices.browser.spec.ts。

2026-12-16，带软件控台的工程在顶栏和开播前检查共用 `status-center.ts` 的 `deskOutputStatus`。窗口只用 `apps/desktop/src/renderer/src/link/stores/desk-status-store.ts` 的命令结果和运行读数，不另开接口或轮询。本机已发送不代表灯具已响应。回归见 `apps/desktop/src/renderer/src/link/stores/desk-status-store.test.ts`。

2026-12-03：工程有视频时，原片定位组件或已有场景集合需要升级，顶栏「视频」和设备连接页显示原因及「检查并修复组件」入口。画面已经在播时优先显示实际跟随状态。

2026-12-16，0.5.31 恢复 VJ。旧工程保留灯箱数据，正式版关闭灯箱入口、设备检查和输出。

2026-12-24 顶栏按播放主控显示 MIDI 状态。P1 以所选输入实际收到的时间码为准。联动台正式播放已取得发送位置、暂时读不到控台时显示「时间码已发出」，原因留在运行日志。实际发送失败、断线或控台连续两次未按节目触发照常报错。见 `status-center.test.ts`。

各主页面的标题栏沿侧栏右边线划分名称和编辑操作。四项连接状态完整显示名称和状态，空间较窄时分两行排列。

2026-12-16，设置页左上角只显示「工程」菜单和工程名，点菜单可打开工程，点名称可改名。未打开工程时显示「未打开工程」。回归见 `project-save-model.spec.ts` 和 `link-console-smoke.spec.ts`。

2026-11-28 顶栏「MIDI 触发」和工作台时间码旁的红点共用状态中心。缺少时间码输出时显示原因，网络编辑连接和上次读取的接口清单都不能证明此刻 MIDI 正在发送。

`view-models/status-center.ts`

## 本地媒体导入

2026-12-13 转场和特效沿用机位的单行列表。84 种特效和 30 种素材转场支持分类筛选，搜索名称、分类或效果说明。特效包含舞台镜头、卡点、进出场、分屏、光影、质感和调色。选择「新增」可筛选第二批 44 种。慢门排在最前，可放到机位或视频上，连续视频接到图片时默认在切点结束。模糊、像素和残影三组不再列出，旧工程里的色块保留原名、时长和效果。卡点按色块时长等分，不自动识别节拍。分屏重复同一素材，只有一份声音。用到新增的特效或转场（包括已停用的）才需要工程格式 21。首次覆盖更早的文件先确认并留备份，0.5.28 和更早的版本打不开新格式。已有特效和转场仍可用格式 20 保存。

素材转场可从列表拖到同轨图片或视频的接缝，靠近时显示落点。也可选后一段点击添加。拖动接缝上的转场可换到其他切点，松手提交一次，按 Delete 只移除选中的转场，选机位则列出 OBS 返回的转场。可选 150、300、600、1000 毫秒或手动填写，固定时长由 OBS 决定。特效可点击添加，也可拖入。分割或修剪素材保留原动画进度，调整特效色块的时长则重新按整段播放。已有工程的静态色块继续生效。见 `editor-resource-sidebar.browser.spec.ts` 和 `content-timeline.test.ts`。

2026-12-13 更新。修剪或分割后，片段显示宽度不足 64 像素也按原素材位置显示缩略图。同一工程可见片段用到同一组帧时共用一次读取，最后一段离开视口时取消排队并释放引用。见 `TimelineItems.test.ts`、`filmstrip.test.ts`、`filmstrip-reader.test.ts`。

2026-12-12 更新。左侧主菜单沿用节目单的单列布局。编辑器的素材页包括视频、音频、图片和文件夹。转场、特效和机位与素材并列。片段内按原素材时间取连续缩略图。只给可见范围排任务，等待期间滚走的任务取消，播放时暂停发起新的视频帧条请求。主进程按文件摘要、采样间隔和起点缓存每组 8 帧。低倍缩放和图片复用单张缩略图。见 `filmstrip.test.ts`、`obs-seek-encoding.test.ts`。正在显示的画面与声音仍由原播放链路处理。见 `editor-resource-sidebar.browser.spec.ts`。

2026-12-12 选择文件、拖入、读取媒体、提取原声和工程迁移共用 `packages/core/src/project-asset-files.ts` 的本地文件类型。范围以 OBS 自带的 [媒体源](https://github.com/obsproject/obs-studio/blob/master/plugins/obs-ffmpeg/obs-ffmpeg-source.c) 和 [图片源](https://github.com/obsproject/obs-studio/blob/master/plugins/image-source/image-source.c) 的文件筛选项为起点，另含常用封装。直播流、播放列表、依赖 VLC 或其他插件的来源不走本地文件导入。

主进程 `editor-media-import.ts` 调用 `media-metadata-probe.ts` 检查真实流和首帧。视频检查首个非封面画面，原声走独立提取路径。纯音频 MP4 归入音频。部分缺少时长的录屏只扫描数据包时间戳，仍读不到有效时长就不进工程。TGA、PSD、JXR、TIFF、JFIF、AVIF 用单张 PNG 副本进入工程，保留原文件。PSD 使用合成画面，JXR 需要 Windows 图像组件。GIF 走图片源。检测不能证明整段媒体无坏帧或现场显卡能实时解码。

素材库批量导入保留成功项，报告失败项。直接拖到时间线先串行准备，任何一项失败就不提交这组片段，以免后面的动作错位。已复制的文件可以在下次导入时校验复用。播放、切换工程或节目、修改工程期间不提交过期的拖入结果。OBS 准备失败保留工程并显示原因。回归见 `project-asset-files.test.ts`、`editor-media-import.test.ts`、`media-metadata-probe.test.ts`、`workspace-action-helpers.test.ts` 和 `media-audio-preparation.test.ts`。

## 内容时间线的放置、移动、修剪

2026-12-25，编辑器和 VJ 可从任意轨道空白处或轨道下方开始框选。拖到视口边缘会继续滚动，之前选中的内容仍留在框内。按住 Ctrl 或 Shift 可加选，锁定的片段不参与。框选覆盖机位、素材、动作、音频片段、特效、转场、时间线标记、灯光点和软件控台场景。右击选中项保留整组，可以定位起止、取消选择或删除。单项沿用自己的菜单。删除混选内容只执行一条工程命令，音频处理失败时整组保留，Ctrl+Z 一步撤销。播放时音频只读，软件控台直出时不能删除软件控台场景。

机位、素材和动作可成组复制、剪切、粘贴、创建副本或移到播放头。`placeClipBundleCommand` 按同一帧数整体平移，保留每条轨道内的间隔，复制时为 Cue 和动作分配新编号。框选与菜单见 `timeline-marquee.ts`、`useTimelineSelection.tsx`，回归见 `editor-selection.browser.spec.ts`、`editor-effects.browser.spec.ts` 和 `content-timeline.test.ts`。

2026-12-24 播放中机位和素材仍可编辑。音频源被占用时，分割、修剪等操作置灰，悬停说明原因。菜单、工具栏和快捷键按 `insideAudioSegment` 取整到毫秒，播放头位于片段边缘时不重复切割。见 `timeline-commands.test.ts` 和 `useAudioEditor.test.ts`。

2026-12-18，新增[舞台特效与编舞](./PICTURE_CHOREOGRAPHY.md)。自由放置时，新效果用推荐拍数按每拍半秒给初始时长，片尾不够就截短。旧效果沿用原时长。选择按拍放置时，只使用歌曲已有拍点，按最近一拍定位起点或爆发点，前后时长不足则提示。放置时将节拍位置随色块保存，之后不会自行改动已编排的节目。调时长会清掉旧的拍点映射。预设只保存效果层和时长，跨歌使用时重新选拍。右侧属性栏用原来的命令修改参数或关键帧。编辑器浏览器测试见 editor-picture.browser.spec.ts。

2026-12-15 用户要求特效支持所有画面。机位和其他 OBS 场景片段由 cameraPictures 提供时间范围，同图片、视频共用 effectLayout 和 editClipPicturesCommand。点击优先使用播放头所在的选中画面，没有时按 pictureAt 取最上方可见画面。明确拖到某轨只落在那一轨。慢门可用于机位和视频。修剪、分割、隐藏、锁定、删除和撤销对机位上的色块同样生效。机位特效和图片、视频上的粒子特效需要格式 22。覆盖旧工程先确认和备份。见 content-timeline.test.ts、editor-effects.browser.spec.ts、editor-picture.browser.spec.ts 和 link-project-service.test.ts。

2026-12-14 选中特效或转场时，属性栏可原位修改类型、时长和参数。素材属性由 `editClipPicturesCommand` 按色块编号修改，跨切点的所有部分一并更新。一趟滑杆拖动共用一个撤销分组。机位转场只选已读到的 OBS 名称，仍通过机位原有动作更改。见 `editor-effects.browser.spec.ts`、`editor-picture.browser.spec.ts`。

2026-12-13 从特效轨空白或下方新轨区拖动可跨行框选。Ctrl 或 Shift 可加选，锁定的不参与。删除时 `editClipPicturesCommand` 一次核对所有片段和特效，再删除跨切点的全部选中部分。原素材、转场和未选中的特效不动。删除后继续预览同一素材，选中其他内容前，再按 Delete 不会删除素材。见 `content-timeline.test.ts` 和 `editor-effects.browser.spec.ts`。

2026-12-12 编辑器把音频、灯光、画面、机位、特效和转场统一为紧凑轨道头。拖类型图标换行，靠近上下边缘自动滚动。useLayerReorder 只在按下时量行，松手由 trackLayoutCommand 提交一次。行序和分组记在节目 editorTracks，画面上下关系仍以 visualLayers 为准。编辑锁连同关联的特效和转场由编辑命令检查，锁定不等于静音。使用新轨道数据时按工程格式 20 保存。见 editor-track-layout.test.ts 和 editor-effects.browser.spec.ts。

2026-12-12 界面更新。编辑器沿用原有深色背景、蓝色强调和轨道颜色，保留左侧单列主菜单。剪映作为布局、尺寸与操作参考。素材列表每项高 56 像素，导入和搜索控件高 24 像素。素材区默认显示列表，可切换到缩略图。两种视图共用 `VirtualResourceList`，只挂载可见区域、前后各三行和带焦点的条目，低功耗模式仍只显示图标。放大和还原播放器时保持原播放位置，构图线和编辑框只控制编辑器的显示。属性栏和画布菜单沿用同一画布尺寸，对齐按 `stagePlacement` 取裁剪后的大小，再计算旋转后的边界。见 `editor-library.browser.spec.ts`、`editor-adjustment.browser.spec.ts` 和 `media-canvas-transform.test.ts`。

2026-12-12 更新。点击添加画面或机位默认新建轨道，明确拖到已有轨道时仍按该轨道的放置规则。批量移动、复制和粘贴用 `placeClipBundleCommand` 保留时间间隔及上下关系，分割和修剪用 `cutClipsAtCommand`。批量替换从新文件开头取画面，保留片段长度和已有独立音频。新文件太短或有锁定片段时整组拒绝。

2026-12-12 更新。预览下方显示播放控制和当前及总时间码。编辑器标尺高 28 像素，灯光工作台继续使用 44 像素。放大和缩小、滑杆与滚轮都从 `useTimelineViewport` 缩放。右侧调整页按色彩、明度分组，强度可以整体减弱调色。本机可保存一份预设。「应用全部」使用同一条 `editClipPicturesCommand`，只处理本节目未锁定的图片和视频，保留各自工程里的变换和声音。调色和特效轨都需要格式 20，首次覆盖旧版本工程先确认并留备份。

2026-12-13 特效以所在素材为起点记录偏移和时长。点击从播放头添加，选中的画面不在此处时取当前最上方的可见素材。也可拖到指定画面轨或特效轨。多选时仍逐段添加。单个特效默认 3 秒，可以跨过同轨相接的多个图片和视频，连续画面不足时新建到最后一段片尾。拖动色块中间或输入开始位置保持原时长，连续画面不够则提示并留在原位。只有拖两端或输入持续时间才调整长度。跨切点仍是一个色块，沿用分割素材时保存动画进度的方式。分段共用特效编号和连续的动画进度，按轨道相接关系合并显示，移动、停用、删除和撤销一次处理全部分段。见 `content-timeline.test.ts`、`editor-picture.browser.spec.ts` 和 `editor-effects.browser.spec.ts`。

移动素材带着特效移动，修剪、分割保留两者重合的部分。机位转场沿用机位的切换动作，开始位置跟随机位，时长可调。特效和机位转场显示在专用行。素材转场居中显示在切点，已锁定或隐藏的旧转场行仍可解锁或恢复。点色块后右侧属性栏和删除键只改这个色块。见 `content-timeline.test.ts` 和 `editor-effects.browser.spec.ts`。

2026-12-12 文件可直接拖入现有轨道和新轨道。多个文件按系统提供的顺序首尾相接，整组占用同一轨，碰到已有内容时整组放到上方新轨。视频原声按每个片段的起点添加到独立音轨，整组只混音一次。按住 Shift 拖视频或在素材菜单选“只添加视频画面”不添加原声。素材菜单的“追加到内容末尾”取 `contentTimeRange` 的结束位置，不移动已有节目动作。回归见 `workspace-actions.test.ts`、`editor-picture.browser.spec.ts`、`editor-resource-sidebar.browser.spec.ts`。

2026-12-16，VJ 主页面下方固定显示当前节目的时间线，节目名、音轨、已有画面和 VJ 片段共用编辑器的时间尺、播放头和工程历史。预设、单格和整列拖到波形或画面轨时都按松手的位置添加，默认选中本次放入的片段并露出所在轨。拖中间移动，拖两端修剪，片段长度和冲突处理沿用 content-timeline.ts。MIDI 触发仍是单个时间点。无灯光内容时不显示临时的空灯光行。高级工具里的 OBS 大屏工具复用这条节目时间线。Phosphor 媒体卡落到时间线后，主进程按本次拖入登记源文件，再走通用素材导入命令，按松手处放入静音画面。不同用途的片段分轨放置。回归见 vj-editor-layout.spec.ts。旧工程如把机位与 VJ 动作放在同一 Cue 或同一层，打开后按用途分轨，保留原时间和轨道显隐。VJ 素材栏和监看区支持从资源管理器拖入多个视频或图片；在 OBS 大屏工具中拖入节目时间线则按落点放入片段，多文件按文件顺序排列，视频之间按时长间隔，图片默认间隔 5 秒。导入工程素材库与手动上屏分别操作。回归见 `content-timeline.test.ts`、`stage-workspace.browser.spec.ts`。
整理旧工程时按轨道归集片段，在同一轨道内按开始时间处理。开始时间相同仍沿用原先的覆盖顺序，结束后空出的轨道可以复用。
VJ 视频循环用同一条内容时间线命令放置。按帧算每次开始位置，整组放在同一条轨道，冲突时把整组放到上方新轨。每次从同一个素材位置开始，整组可一步撤销。

`packages/core/src/content-timeline.ts`

## 拖动、修剪时落在哪

0.5.34 起，编辑器的 BPM 条和标尺共用拖动定位。工具栏和 M 在播放头加标记，右键标尺在点击处加标记，播放中都用播放时钟。TimelineMarkers 的 editorMarkerActions 统一时间和去重，机位、素材和播放头吸附沿用 markerSnapPoints。见 editor-ruler-notices.browser.spec.ts。

转场库只按搜索和分类筛选素材转场。选中机位时另列 OBS 场景转场，避免选中机位或 OBS 断开后素材列表消失。见 editor-resource-sidebar.browser.spec.ts。

2026-12-12 更新。特效色块使用同一时间线吸附和拖动会话。拖动时最多一帧更新一次本地预览，松手执行一次工程命令，取消时清除预览。机位转场的右端调整时长。素材转场在属性栏调整时长。所属轨道锁定时均不能改。

2026-12-12 拖动预览按当前节目版本建立轨道占用索引，松手仍由内容命令检查最终位置。吸附只查询首尾附近的候选，距离一样时保持原有的优先顺序。回归见 `content-timeline.test.ts`、`drag-preview.test.ts`。

2026-12-03：在内容编辑器拖动时间标尺时，播放头逐帧跟手；停止或暂停时，指针停留 80 毫秒才准备该处的 OBS 画面，松手立即提交最终位置。正在播放时，按住标尺继续放歌，松手只定位一次并从落点续播，取消拖动则回到正在播放的位置。已完成的同一落点只处理一次。回归见 `latest-position.test.ts`。

2026-11-16：场景和素材片段单击时定位到点击处；只有松手时确认没有移动才作为点击定位，拖动、修剪、取消拖动和右键菜单不触发画面。锁定轨道只限制编辑，仍可点击定位；键盘激活定位到片段开头。位置限制在片段内部，不吸到片段结束后的下一帧。实现仍在 `components/ContentTracks.tsx` 和 `components/useTimelineItemDrag.ts`，浏览器回归见 `apps/desktop/test-e2e/editor-picture.browser.spec.ts`。

`apps/desktop/src/renderer/src/link/components/drag-preview.ts`（2026-11-11）：按下时拍一份快照（时间线在屏幕上的位置、每条轨道的位置、吸附点），之后每帧用 `dragTarget`、`trimTarget` 算一次，直接写到页面上，松手才发一条命令；放置和修剪的规则仍只在 `content-timeline.ts`。音频片段、灯光点的拖动和框选用 `useFramedDrag` 每帧算一次。拖着的时候给人看的提示也在这里每帧算、直接写到页面上：吸附线和它的颜色（`snapGuideAt`）、修剪时的时长和碰到边界（`trimFrame`）、要不要提示「放到新轨道」（`showsNewTrackAbove`）、拖到左右边上自己滚（`EdgeScroll`，经 `useTimelineViewport` 的 `scrollLeftTo` 滚）。按住 Alt 不吸附从指针事件的 `altKey` 读，不听按键；播放中不吸播放头；吸附关着或按住 Alt 时仍落在整帧上。编辑器的吸附开关记在这台电脑（`stores/timeline-view-store.ts`），以后时间线的界面偏好也放这里。不再用 `elementFromPoint` 找轨道，不在每次鼠标移动时更新 React 状态（`drag-preview.test.ts` 和 `editor-rules.test.ts` 规则 10 守着）

## 时间线滚动到哪

2026-12-17，共用时间线在原轨道区显示编排草稿。点场景格或草稿块通过 `DeskTrackEditor` 定位，拖动原播放头也可预览。工具栏原位切换到采用、取消和选材。草稿期间按 M 提醒先采用或取消，避免误改原轨。回归见 `apps/desktop/test-e2e/lighting-desk.browser.spec.ts`。

2026-12-16，软件控台和灯光工作台共用 `ReferenceTimeline.tsx`，切换时保留同一个播放头和 `useTimelineViewport`。两页都能修改 MA2 Cue 和场景点，内容编辑器保留只读场景轨。三处共用 `DeskCueLane.tsx`，只显示窗口内和跨过窗口左边缘的软件控台场景。按 `packages/core/src/desk.ts` 中的 `deskCueTime` 和 `deskPoint` 计算含延迟的位置，不额外推动节目时钟。见 `apps/desktop/src/renderer/src/link/components/desk-cue-lane.test.ts`、`apps/desktop/test-e2e/lighting-desk-timeline.browser.spec.ts` 和 `apps/desktop/test-e2e/lighting-desk.browser.spec.ts`。

2026-12-13 内容编辑器内，轨道和轨道头的滚轮默认左右移动，Shift 上下滚动，Ctrl 缩放。灯光工作台原有的滚轮定位不变。自动排列的特效行和轨道头以行位保留界面节点，删除首块不重建整行。见 `editor-effects.browser.spec.ts`。

播放头用屏幕刷新回调移动，时间码读数变化时才换文字。无音频且没有外部播放会话时，编辑器游标按已过时间更新。声卡、P1 和 MIDI 时间码仍用各自原来的时钟。播放头靠近左右边界时，视口已到头便不再排滚动。

2026-12-12 更新。新增特效或转场行在可见范围下方时，由 `useTimelineViewport` 显示这一行。时间线刻度与各行仍使用同一个时间比例。

2026-12-12 机位、素材、灯光片段和波形标记根据窗口范围取出，保留窗口边缘和正在拖动的对象。灯光点保留文档顺序，重叠标签仍放到最靠上的空行。素材库按文件夹建立索引，搜索保留命中项的上级目录。回归见 `track-window.test.ts`、`lighting-event-index.test.ts`、`cue-marker-layout.test.ts` 和 `editor-picture.browser.spec.ts`。

2026-12-13，轨道第一次进入视口时由 `timeline-geometry.ts` 的 `trackWindow` 建立片段区间索引。滚动时保留窗口两端的点动作、长背景和屏外正在选中、拖动或修剪的片段。高亮切换只查当前帧和待更新的交集，轨道内容或帧率改变才重建索引。回归见 timeline-geometry.test.ts、timeline-air.test.ts 和 ContentTracks.test.ts。

`apps/desktop/src/renderer/src/link/components/timeline-scroll.ts`（2026-11-11）：滚动位置在 React 外（`TimelineScroll`），只由 `useTimelineViewport` 写；React 只在滚过 512 px 时知道，按那一格的窗口（`view`）决定画哪些。要精确跟着滚动的东西（播放头上的时间、贴在左边的名字、拖着的片段）用 `useScrollPaint` 直接写到页面上；页面上的部件都按 `timeline-geometry.ts` 的 `timeToX` 定位，标尺上的节拍刻度只画窗口里的、相邻至少 8 px（`beatMarksInView`）。不再把滚动位置放进 React 状态

## 按键谁来处理

2026-12-16，`useTimelineKeySeek.ts` 每帧合并连续的定位键。按下播放时先应用尚未画出的最后一次定位，切换节目时取消待处理的位置。方向键后立即按空格的回归见 `apps/desktop/test-e2e/lighting-desk.browser.spec.ts`。

2026-12-12 更新。内容编辑器按 B 切到分割工具，按鼠标位置逐帧对齐，可连续点击视频或图片分割。按 A 返回选择，Ctrl+B 仍按播放头分割。见 editor-picture.browser.spec.ts。编辑器内容轨的多选、分割、复制、剪切和删除沿用 `timeline-commands.ts`、`keymap.ts`。工具栏调用相同处理。选中特效或转场时删除仅针对所选色块。编辑框中的 Ctrl+A 仍选择文字。

`apps/desktop/src/renderer/src/link/keys/`（2026-11-11）：窗口上只有 `key-router.ts` 一个按键监听，一次按键归谁由 `key-route.ts` 的 `routeKey` 按“输入框、弹窗、拖动、页面、全局”的顺序定，键位在 `keymap.ts` 一张表。组件自己用的键用 `ownKeys` 声明；Esc 能关的面板、菜单和列表用 `useKeyOverlay` 登记，由路由关最上面那一个，自己不听 Esc；拖动用 `useDragSession`（Esc 能取消）或 `useCapturedDrag`（边拖边写、取消不了）登记，拖动中的 Esc 和会改工程的键由路由拦，拖动自己不听按键（都由 `key-routing-scan.test.ts` 守着）。键位和规则见 `docs/KEYBOARD_SHORTCUTS.md`：Esc 照旧停止，Shift+Esc 在哪儿都能停，按住 Enter 只算一次，编辑器和灯光工作台照剪映（`key-routing-rules.test.ts` 守着这几条）。不再往 window 或 document 上新加 keydown 监听：`eslint.config.mjs` 的 `KEY_LISTENER_RESTRICTIONS` 在 `link/keys/` 以外拦 `addEventListener('keydown'|'keyup')`、`onkeydown =` 和 `onKeyDownCapture`，`key-routing-scan.test.ts` 用同一份规则扫源码，并要求有 `onKeyDown`、`onKeyUp` 的文件用 `ownKeys` 声明自己的键；组件的按键处理里不用 `stopPropagation`，只有祖先元素也处理同一个键时才留（比如菜单经 portal 冒泡）。时间线的按键也在路由上（2026-11-11）：编辑器和灯光工作台的时间线键用 `useKeyCommands` 登记到各自的范围；编辑键作用在哪一样东西、剪辑点和修剪到播放头在 `components/timeline-commands.ts`；用户改的键见下一行

## 用户改的键

`apps/desktop/src/renderer/src/link/keys/key-settings.ts`（2026-11-11）：哪些键能改、撞键怎么算、随时停止的键能是什么、歌曲快捷键的检查都在这里。只存改过的，在这台电脑 `localStorage` 的 `tblink.key-overrides`；0.5.8 的 `tblink.timeline-shortcuts` 只读一次来搬，不再写，退回 0.5.8 时它还在。状态在 `stores/shortcut-store.ts`，由 `keymap.ts` 的 `resolveKeymap` 放进键位表，路由和界面上的键名都读 `currentKeymap`。新加一个能改的操作只要在键位表里标 `rebindable: true`；剪映没有键的操作（上一个 / 下一个节拍）不给默认键（`keys: []`），由用户自己设
