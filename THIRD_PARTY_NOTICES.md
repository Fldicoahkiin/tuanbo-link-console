# 第三方组件声明

## Phosphor VJ

Windows 版随附 [Phosphor v0.5.43](https://github.com/fillinthe/phosphor/tree/v0.5.43) 和联动台的中文界面、预设搜索、节目拖放和面板定位修改。安装目录的 `resources/phosphor-host/Phosphor` 内含授权文件 `LICENSE`、原始源码 `phosphor-v0.5.43-source.zip`、改动 `timeline-v0.5.43.patch` 、补充翻译 `zh-CN-extra.json`、语言包处理脚本 `localize-editor.mjs` 和构建脚本 `build-editor.ps1`。亮度转场 `luma.glsl` 保留 gre 的 MIT 声明，改用淡出画面的亮度作为遮罩。

## Windows 打包链 ZIP 防护

开发及打包依赖 `extract-zip` 2.0.1 使用仓库补丁 `patches/extract-zip@2.0.1.patch`。
Windows 发布归档仅允许普通文件和目录，拒绝归档符号链接及目标路径中已有的链接，
防止 GHSA-jmr9-qjv8-65gv、GHSA-7pqw-9j4j-h8q3 所述的越界写入。
补丁保留普通文件覆盖，随 pnpm 锁文件应用；不用于提供跨平台通用 ZIP 解压服务。
上游尚无修复版本，依赖审计仍会报告这两条记录；不得据此宣称原版库已修复。

## FFmpeg

团播联动台使用 `ffmpeg-static` 5.3.0 提供的 FFmpeg 6.1.1 Windows x64 可执行文件，
用于把浏览器不能直接解码的 HEVC 等素材生成 H.264/AAC 编辑代理。

- FFmpeg 项目：https://ffmpeg.org/
- ffmpeg-static：https://github.com/eugeneware/ffmpeg-static
- 本次 Windows 静态构建采用 GPL-3.0-or-later；随包保留 `ffmpeg.exe.LICENSE` 与 `ffmpeg.exe.README`。

原始媒体不会被替换。生成的代理只用于团播联动台内的参考画布、时间线定位和试听。

## OBS Studio 媒体来源

用于直接读取原视频的 OBS 插件基于 OBS Studio 的 obs-ffmpeg 媒体来源和 media-playback。对应源码、许可证和构建说明随桌面软件提供，位于安装目录下的 `resources/obs/tblink-media-source-sources.zip`。插件在 OBS 内运行，使用 OBS 提供的 FFmpeg 动态库。上游项目为 [OBS Studio](https://github.com/obsproject/obs-studio)。

## IBT / Marsyas

公开源码版本 92df3ceaa94aa73a8bf03edf751a790bc87b157f，GPL-2.0-or-later。
用于离线节拍检测，与主应用通过 WAV 和文本文件交换数据。
源码：https://github.com/marsyas/marsyas
安装资源 ibt/ 内附 COPYING、marsyas-source.zip、build.mjs 和构建记录。
未使用或分发 BeatEdit 商业插件。


## grandMA2 Preset Banks

The 36 colour swatches in the effects editor are adapted from [grandma2-preset-banks](https://github.com/smartoo-dev/grandma2-preset-banks/tree/a95ebd1).

MIT License

Copyright (c) 2026 itao.dev

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
