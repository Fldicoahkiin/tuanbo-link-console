# 团播联动台 OBS 视频来源

在 Windows x64 安装 Node.js 和 Git，解压对应源码包，在解压目录运行以下命令。首次构建会按锁定的 SHA-256 下载 Zig 0.14.1。从项目仓库构建时还会下载并校验 OBS 源码和 Windows 开发包。源码包自带实际使用的上游源码、头文件和 FFmpeg 导入库。

```powershell
node tools/obs/media-source/build.mjs
```

生成的 `tblink-media-source.dll` 与 `tblink-media-ffmpeg62.tbdll` 同目录部署，另生成 `tblink-media-source-sources.zip`。前置模块在带有对应 FFmpeg 62 运行库的 OBS 32 或更新版本注册 `tblink_media_source`。每个自有视频输入只打开自己的本地文件。加载与解码依靠 OBS 自带的 libobs 和 FFmpeg。

定位时按照原片索引找到目标前的关键帧。如果解码器已经从这里往前解到了中途，而且视频和音频都还在目标之前，就从当前帧继续。向后跳转、片尾或上次定位被打断时，重新从关键帧解码。暂停时只交付请求位置的画面。播放中会追上本次请求发出后经过的播放时间。两种定位都只将最终选中的硬件解码帧从显存传回。解码中媒体游标为 −1，交付后读回已提交视频帧的时间戳。

暂停后再次选择完全相同的位置，如果解码器仍持有上次在此位置交给 OBS 的那一帧，就再次交付该帧。正常播放输出了新帧、开始另一次定位或重开素材时，这项记录立即失效。

对于每秒至少 24 帧、由硬件解码的 H.264 视频，定位时允许解码器跳过距离目标至少半秒的非参考帧。进入目标附近即恢复完整解码，取消定位、到达片尾或恢复播放也会恢复原解码设置。

本模块以 GNU GPL v2 或更新版本分发，完整文本见同目录的 COPYING。上游媒体来源和播放代码保留原作者的 ISC 许可和版权声明。具体上游版本、地址和校验值见 source-lock.json。源码包中的 upstream/obs/AUTHORS、源文件头和 upstream/deps/licenses/FFmpeg 保留上游署名与许可证。

上游项目见 [OBS Studio](https://github.com/obsproject/obs-studio/tree/ba2f32bdf791005443988a4955e963663e16b1ed) 和 [OBS Windows 开发包](https://github.com/obsproject/obs-deps/releases/tag/2026-07-15)。

本模块还注册自有的动作残影滤镜 `tblink_motion_trail`，供素材视频使用。短残影和长曝光使用同一对交替更新的 GPU 纹理，同一帧的重复绘制只计算一次。停用、长时间不绘制或移除滤镜时释放缓存，尺寸变化、回退和跳转时不沿用旧画面。滤镜不处理音频。

慢门滤镜 `tblink_slow_shutter` 与旧残影共用渲染代码，使用独立的滤镜名称和编号。每个来源只保留上次完成的曝光和两张交替写入的工作纹理。同一 OBS 帧的多次绘制只累积一次，按帧间隔加权并保留不足一帧的计时余量。后帘同步加重末帧，舞台光轨保留曝光期间最亮的高光。每次曝光都从新画面开始，暂停时显示原视频帧。

粒子滤镜 `tblink_particles` 在 OBS 画面线程上绘制。编译脚本将 `particles.effect` 嵌入视频组件，只有显卡成功编译着色器后，组件才注册该滤镜。所有来源共用一份着色器，各来源分别保存时间和参数。源码包包含构建时使用的着色器。

## 舞台特效和本机人物识别

tblink_floating_cards 和 tblink_choreography 共用舞台着色器。悬浮卡片单独注册，只有发现这个滤镜后才能确认当前 OBS 支持卡片。模式 34 至 37 直接采样已有画面，无需人物模型或额外解码。内部遮罩与定格复制使用负数模式。

tblink_choreography 是独立滤镜。dance-shader.ts 的绘制函数在构建时也会编译到 OBS，编辑器示例和正式图像共用。舞台滤镜和粒子滤镜分开注册，加载失败不会冒充旧粒子。人物检测和姿态估计模型嵌入媒体模块的 Windows 资源，运行时只从本模块读取。配套 tblink-vision.tbdll 来自 ONNX Runtime DirectML 的 Windows x64 库，安装工具按原有流程核对与部署。工作线程只在第一次使用人物效果时启动。程序不调用摄像头和云服务。GPU 需要支持 DirectML，图形设备不可用时记录错误，保留原画。

构建时按 source-lock.json 固定 SHA-256。源码包的 upstream/vision 目录包含原始模型、模型许可、ONNX Runtime 的 NuGet 包、许可证和第三方声明。源码包可离线复用这些输入。模型来自 OpenCV Zoo 的 [人体检测](https://huggingface.co/opencv/person_detection_mediapipe) 和 [姿态估计](https://huggingface.co/opencv/pose_estimation_mediapipe)。推理接口见 [ONNX Runtime DirectML](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html)。

使用原生测试入口时，编译 vision.c 并定义 VISION_TEST，包含同一份资源和 ONNX Runtime 头文件。将测试程序与 tblink-vision.tbdll 放在同一目录，传入 320 × 320 RGBA 原始图像，或无参数测试空图。只打印人数、遮罩与手腕像素数、推理耗时。
