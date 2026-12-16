# 只有一处实现 · 界面、时间线和按键

> 这是 [AGENTS.md](../AGENTS.md)「同一件事只有一处实现」表的细节，2026-11-12 从表里原样挪过来。每一节对应表里的一行：这件事在哪决定、规矩是什么、哪个测试守着。新功能复用这些地方，不另开一条路。
>
> 带日期的是用户定过的或当时定下的，不要悄悄改回去。改了哪一节对应的代码，在同一次提交里把这一节改过来；加了新的“只有一处”，在这里加一节，并在 AGENTS.md 的表里加一行（写明在哪、哪个测试守着）。

## 顶栏和各处显示的状态

2026-12-13 灯箱和 VJ 暂不开放。隐藏工作区、状态中心、设备设置和导入菜单中的相关入口，保留已有工程字段。

2026-11-29 顶栏按播放主控显示 MIDI 状态。P1 以所选输入实际收到的时间码为准；联动台正式播放以控台读回区分灯光未按节目触发和无法确认。

各主页面的标题栏沿侧栏右边线划分名称和编辑操作。设置页左上角把当前节目和所在工程放在一起，点名称可改名，点左边的菜单可换节目或打开工程。四项连接状态完整显示名称和状态，空间较窄时分两行排列。

2026-11-28 顶栏「MIDI 触发」和工作台时间码旁的红点共用状态中心。缺少时间码输出时显示原因，网络编辑连接和上次读取的接口清单都不能证明此刻 MIDI 正在发送。

`view-models/status-center.ts`

## 内容时间线的放置、移动、修剪

2026-12-05，VJ 和灯箱各有独立的编排时间线，共用所选歌曲的时钟和只读音频参考。VJ 时间线只接受 VJ 素材、换场和 VJ MIDI 触发点。灯箱时间线只显示该节目的灯箱片段。编辑器继续编排机位和直播素材。旧工程如把机位与 VJ 动作放在同一 Cue 或同一层，打开后按用途分轨，保留原时间和轨道显隐。VJ 素材栏和监看区支持从资源管理器拖入多个视频或图片；拖入 VJ 时间线则按落点写入触发点，多文件按文件顺序排列，视频之间按时长间隔，图片默认间隔 5 秒。导入工程素材库与手动上屏分别操作。回归见 `content-timeline.test.ts`、`stage-workspace.browser.spec.ts`。

整理旧工程时按轨道归集片段，在同一轨道内按开始时间处理。开始时间相同仍沿用原先的覆盖顺序，结束后空出的轨道可以复用。

VJ 视频循环用同一条内容时间线命令放置。按帧算每次开始位置，整组放在同一条轨道，冲突时把整组放到上方新轨。每次从同一个素材位置开始，整组可一步撤销。

`packages/core/src/content-timeline.ts`

## 拖动、修剪时落在哪

2026-11-16：场景和素材片段单击时定位到点击处；只有松手时确认没有移动才作为点击定位，拖动、修剪、取消拖动和右键菜单不触发画面。锁定轨道只限制编辑，仍可点击定位；键盘激活定位到片段开头。位置限制在片段内部，不吸到片段结束后的下一帧。实现仍在 `components/ContentTracks.tsx` 和 `components/useTimelineItemDrag.ts`，浏览器回归见 `apps/desktop/test-e2e/editor-picture.browser.spec.ts`。

`apps/desktop/src/renderer/src/link/components/drag-preview.ts`（2026-11-11）：按下时拍一份快照（时间线在屏幕上的位置、每条轨道的位置、吸附点），之后每帧用 `dragTarget`、`trimTarget` 算一次，直接写到页面上，松手才发一条命令；放置和修剪的规则仍只在 `content-timeline.ts`。音频片段、灯光点的拖动和框选用 `useFramedDrag` 每帧算一次。拖着的时候给人看的提示也在这里每帧算、直接写到页面上：吸附线和它的颜色（`snapGuideAt`）、修剪时的时长和碰到边界（`trimFrame`）、要不要提示「放到新轨道」（`showsNewTrackAbove`）、拖到左右边上自己滚（`EdgeScroll`，经 `useTimelineViewport` 的 `scrollLeftTo` 滚）。按住 Alt 不吸附从指针事件的 `altKey` 读，不听按键；播放中不吸播放头；吸附关着或按住 Alt 时仍落在整帧上。编辑器的吸附开关记在这台电脑（`stores/timeline-view-store.ts`），以后时间线的界面偏好也放这里。不再用 `elementFromPoint` 找轨道，不在每次鼠标移动时更新 React 状态（`drag-preview.test.ts` 和 `editor-rules.test.ts` 规则 10 守着）

## 时间线滚动到哪

2026-12-13，轨道第一次进入视口时由 `timeline-geometry.ts` 的 `trackWindow` 建立片段区间索引。滚动时保留窗口两端的点动作、长背景和屏外正在选中、拖动或修剪的片段。高亮切换只查当前帧和待更新的交集，轨道内容或帧率改变才重建索引。回归见 timeline-geometry.test.ts、timeline-air.test.ts 和 ContentTracks.test.ts。

`apps/desktop/src/renderer/src/link/components/timeline-scroll.ts`（2026-11-11）：滚动位置在 React 外（`TimelineScroll`），只由 `useTimelineViewport` 写；React 只在滚过 512 px 时知道，按那一格的窗口（`view`）决定画哪些。要精确跟着滚动的东西（播放头上的时间、贴在左边的名字、拖着的片段）用 `useScrollPaint` 直接写到页面上；页面上的部件都按 `timeline-geometry.ts` 的 `timeToX` 定位，标尺上的节拍刻度只画窗口里的、相邻至少 8 px（`beatMarksInView`）。不再把滚动位置放进 React 状态

## 按键谁来处理

`apps/desktop/src/renderer/src/link/keys/`（2026-11-11）：窗口上只有 `key-router.ts` 一个按键监听，一次按键归谁由 `key-route.ts` 的 `routeKey` 按“输入框、弹窗、拖动、页面、全局”的顺序定，键位在 `keymap.ts` 一张表。组件自己用的键用 `ownKeys` 声明；Esc 能关的面板、菜单和列表用 `useKeyOverlay` 登记，由路由关最上面那一个，自己不听 Esc；拖动用 `useDragSession`（Esc 能取消）或 `useCapturedDrag`（边拖边写、取消不了）登记，拖动中的 Esc 和会改工程的键由路由拦，拖动自己不听按键（都由 `key-routing-scan.test.ts` 守着）。键位和规则见 `docs/KEYBOARD_SHORTCUTS.md`：Esc 照旧停止，Shift+Esc 在哪儿都能停，按住 Enter 只算一次，编辑器和灯光工作台照剪映（`key-routing-rules.test.ts` 守着这几条）。不再往 window 或 document 上新加 keydown 监听：`eslint.config.mjs` 的 `KEY_LISTENER_RESTRICTIONS` 在 `link/keys/` 以外拦 `addEventListener('keydown'|'keyup')`、`onkeydown =` 和 `onKeyDownCapture`，`key-routing-scan.test.ts` 用同一份规则扫源码，并要求有 `onKeyDown`、`onKeyUp` 的文件用 `ownKeys` 声明自己的键；组件的按键处理里不用 `stopPropagation`，只有祖先元素也处理同一个键时才留（比如菜单经 portal 冒泡）。时间线的按键也在路由上（2026-11-11）：编辑器和灯光工作台的时间线键用 `useKeyCommands` 登记到各自的范围；编辑键作用在哪一样东西、剪辑点和修剪到播放头在 `components/timeline-commands.ts`；用户改的键见下一行

## 用户改的键

`apps/desktop/src/renderer/src/link/keys/key-settings.ts`（2026-11-11）：哪些键能改、撞键怎么算、随时停止的键能是什么、歌曲快捷键的检查都在这里。只存改过的，在这台电脑 `localStorage` 的 `tblink.key-overrides`；0.5.8 的 `tblink.timeline-shortcuts` 只读一次来搬，不再写，退回 0.5.8 时它还在。状态在 `stores/shortcut-store.ts`，由 `keymap.ts` 的 `resolveKeymap` 放进键位表，路由和界面上的键名都读 `currentKeymap`。新加一个能改的操作只要在键位表里标 `rebindable: true`；剪映没有键的操作（上一个 / 下一个节拍）不给默认键（`keys: []`），由用户自己设
