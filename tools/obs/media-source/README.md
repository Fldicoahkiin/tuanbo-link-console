# 团播联动台 OBS 视频来源

在 Windows x64 安装 Node.js 和 Git，解压对应源码包，在解压目录运行以下命令。首次构建会按锁定的 SHA-256 下载 Zig 0.14.1。从项目仓库构建时还会下载并校验 OBS 源码和 Windows 开发包。源码包自带实际使用的上游源码、头文件和 FFmpeg 导入库。

```powershell
node tools/obs/media-source/build.mjs
```

生成的 `tblink-media-source.dll` 与 `tblink-media-ffmpeg62.tbdll` 同目录部署，另生成 `tblink-media-source-sources.zip`。前置模块在带有对应 FFmpeg 62 运行库的 OBS 32 或更新版本注册 `tblink_media_source`。每个自有视频输入只打开自己的本地文件。加载与解码依靠 OBS 自带的 libobs 和 FFmpeg。

暂停定位从视频关键帧向前解码，选到目标帧时交给 libobs。解码中媒体游标为 −1，交付后读回已提交视频帧的时间戳。音轨的预读位置不参与画面回执。

本模块以 GNU GPL v2 或更新版本分发，完整文本见同目录的 COPYING。上游媒体来源和播放代码保留原作者的 ISC 许可和版权声明。具体上游版本、地址和校验值见 source-lock.json。源码包中的 upstream/obs/AUTHORS、源文件头和 upstream/deps/licenses/FFmpeg 保留上游署名与许可证。

上游项目见 [OBS Studio](https://github.com/obsproject/obs-studio/tree/ba2f32bdf791005443988a4955e963663e16b1ed) 和 [OBS Windows 开发包](https://github.com/obsproject/obs-deps/releases/tag/2026-07-15)。
