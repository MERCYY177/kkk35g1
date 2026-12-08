# KKK35G1 修复执行记录

## 输入核验

- 外层输入：`新建文件夹.zip`，SHA-256：`52b42f13bd1f72aaebbc0b7509886d020831e1b8016e549ae25df3b5b2fc8664`。
- 原始源码：`kkk35g1-main.zip`，SHA-256：`d866d443fe7f94c9badda983ae6b9504b55e73b15ef3331e53cd29e1f70a8008`。
- 源码归档基准提交：`3ffbbf7a18b04193f001d77208d464feaa88b2e5`。
- 原始 APK：`base.apk`，SHA-256：`0b459605086a946fadf1b4174047d9cecc800083c4c119dbef0748fb39cd20c9`。
- APK 二进制 Manifest 解析结果：`applicationId=com.mercyy.transmission`、`versionCode=6`、`versionName=6.0`、`compileSdk=35`。
- APK 中 `assets/site/index.html` 与源码归档基准版 SHA-256 完全一致；APK 的 400/402 个待打包网页资源与源码基准一致。差异仅来自本次有意修改的 `index.html` 与 `sticker-core.js`。APK 包含 `com.mercyy.transmission.MainActivity` 类。
- 原始源码文件 SHA-256 清单已在工作过程中生成，最终包保留原有项目结构和资源；未将原始 APK 或源码 ZIP 放入交付包。

## 实际修改

| 文件 | 修改 |
|---|---|
| `index.html` | JPEG Canvas 压缩输出增加真实解码及 16×16 像素抽样；异常回退原图。Chat 2 哈希缓存；表情 DOM 真正分批让出主线程并在关闭时取消；收藏/朋友圈预解析复用；相册图片懒加载及分批 DOM；短信入口避免重复刷新；手机页面切换取消过期渲染。 |
| `sticker-core.js` | `stickerId` 增加有界 LRU 缓存，保持既有 ID 算法和字符串格式。 |
| `android-apps/app/src/main/java/com/mercyy/transmission/MainActivity.java` | 抽出 WebView 配置方法；增加 renderer 退出检测和 WebView 重建；文件选择器增加 `ACTION_OPEN_DOCUMENT` MIME/多选回退；保护 Activity Result 回调；记录 WebView JS 错误；pause/resume 时通知网页保存/恢复活动通话状态。 |
| `tests/image-upload-regression.test.js` | 保留原有测试，增加 Canvas 黑图回退用例并扩展像素采样模拟。 |
| `tests/sticker-performance-regression.test.js` | 新增 40/80/100 张大 Data URL 的哈希缓存复用与容量上限测试。 |
| `tests/ta-phone-performance-regression.test.js` | 新增收藏/朋友圈/相册/SMS/电话代码路径的重复解析、分批渲染和缓存约束回归检查。 |
| `tests/call-persistence-regression.test.js` | 新增活动通话状态本地快照、WebView 重启恢复、计时续算、会话隔离、过期快照清理、挂断清除及 Android 生命周期接入测试。 |
| `tests/real-image-browser-regression.py` + `tests/fixtures/real-images/*` | 新增 Chromium 真解码测试图片与测试脚本。 |
| `tests/audit_local_android_project.py` | 增加 Android picker fallback、callback、renderer recovery 和 lifecycle 静态检查。 |
| `README.md` | 新增构建、部署和验收边界说明。 |

## 测试结果

| 测试 | 结果 | 备注 |
|---|---|---|
| 原有 + 新增 Node 自动化测试 | 87/87 通过 | `node --test tests/*.test.js`；新增 6 项通话状态持久化测试 |
| HTML 内联 JS 语法 | 77 个脚本块通过 | main 68、Moments 4、Chat 2 5 |
| 外部 JS 语法 | 4 个文件通过 | `sticker-core.js`、`media-core.js`、`behavior-core.js`、`custom-font-manager.js` |
| Android 项目静态审计 | 通过 | 22 项检查全部通过；另有通话恢复回归检查覆盖 MainActivity pause/resume 钩子 |
| 原始 APK 包体资源检查 | 通过 | 378 个表情资源、18 个内置主题、必需 JS 均存在 |
| Chromium 真实图片解码 | 通过 | 大小 JPEG、透明 PNG、GIF 动图、WebP、原图截图、二次截图；模拟黑色 Canvas 输出回退原图 |
| Android Gradle 构建 | 未执行 | 环境缺少 Gradle、Android SDK、Build Tools |
| Android 安装/真机六入口验收 | 未执行 | 环境无 ADB 和实体设备 |
| 40/80/100 面板真实滚动/内存曲线 | 未完成 | 已完成哈希缓存压力测试，但完整 Chat 2 页面因浏览器访问策略无法在当前环境启动 |
| 图片发送到接收端、持久化后重新打开的完整端到端 | 未完成 | 已测真实浏览器图像解码/压缩/黑图回退，未完成完整 App 消息往返真机验收 |

## 本次补充：后台模拟通话状态恢复

- `index.html` 的集成通话模块新增会话隔离的 `callActiveV1` 本地快照。拨出通话、接通、接听、切换全屏/悬浮小窗时写入状态；网页隐藏、`pagehide` 时再次落盘。
- WebView/页面重新创建且当前聊天会话数据就绪后，恢复原通话 ID、类型、接通时间和全屏/小窗模式。计时通过原 `connectedAt` 重新计算，不从 00:00 重置。
- 用户主动挂断、拨出失败或关闭模拟通话功能时删除快照；超过 7 天或结构无效的快照会被丢弃，避免长期遗留幽灵通话。
- `MainActivity.onPause()` 请求网页做最后一次快照保存，`onResume()` 请求恢复；如果 WebView renderer 已重建，网页的 `pageshow` / session-ready 路径负责恢复。
- 新增 6 项 Node 回归测试，使用独立 VM 模拟全新的 JavaScript/WebView 运行环境验证恢复流程。

**重要边界：**项目当前的“语音通话/视频通话”本身仍然是模拟通话 UI，页面明确不调用真实麦克风/摄像头，也没有 WebRTC 媒体轨道和远端信令。因此本次修复能让模拟通话状态在后台挂起、renderer 重建或重新打开后恢复，不能让真实音频/视频在后台持续传输。若要实现真正的后台音视频，需要另行实现 WebRTC/信令和 Android 通话前台服务，不能仅靠本次状态持久化补丁完成。

## 当前结论

本次已完成可在当前环境中执行的源码修复和自动化验证，但尚不满足“可宣布最终完成”的全部条件。特别是 Android APK 尚未重建、未进行设备安装/半小时后台真机测试和六入口测试，且没有原设备日志，无法确认具体设备的后台进程回收时序。请将此 ZIP 视为**修复候选源码**，不是已经完成真机验收的最终发布版。

## 本次补充：头像与壁纸图片可靠性修复

- 新增 `user-image-pipeline.js`，作为头像、锁屏壁纸和 TA 手机壁纸共用的图片处理入口。按文件真实签名识别格式，不只相信扩展名或 MIME；拒绝损坏/伪装文件；限制原图 16 MiB、像素总量和目标尺寸。
- 图片进入界面前先用 WebView `Image` 实际解码。静态图按头像/壁纸不同尺寸与字节上限压缩，Canvas 输出再次解码并抽样比较原图；明显黑图、空图或异常输出不会覆盖原图。遇到 Canvas 不可用时，仅在原图仍在大小限制内且可解码时才安全回退。
- GIF/APNG/动画 WebP 不经过 Canvas，避免静默变成单帧；透明 PNG/WebP 只在压缩输出经过有效性/视觉校验后才保存。动态图片超过限制时明确提示，不会假装保存成功。
- 头像和锁屏壁纸在显示/更新设置前先写入严格 IndexedDB 并回读校验；头像同步镜像和设置保存失败时执行回滚并向用户显示错误，不再吞掉异常后提示成功。
- 锁屏壁纸与 TA 手机壁纸不再把多 MB 图片重复写入 localStorage/sessionStorage；旧版本遗留图片会在读取时重新解码、迁移到 IndexedDB，成功后清理旧副本。渐变预设仍保留原有存储方式。
- 新增 `tests/user-image-persistence-regression.test.js` 与 `tests/user-image-browser-regression.py`，覆盖三个上传入口、真实 Chromium 解码/压缩、透明图、动图、壁纸存储回读、损坏写入拒绝及黑 Canvas 回退。

## 更新后的完整测试结果

- `node --test tests/*.test.js`：92/92 通过。
- `python3 tests/check_html_scripts.py`：77 个内联脚本块语法通过。
- `python3 tests/audit_local_android_project.py`：22/22 通过。
- `python3 tests/real-image-browser-regression.py`：通过。
- `python3 tests/user-image-browser-regression.py`：通过，包含 Chromium 真实解码、IndexedDB round-trip、损坏写入拒绝及壁纸压缩。

**图片功能验收边界：**上述浏览器测试不等同于目标手机的 Android WebView 真机测试；尚未在用户手机上验证图库/相机选图、头像主页与聊天多处同步、壁纸重启后读取、低存储空间/IndexedDB 被系统清理等场景。Android 构建环境仍缺 Gradle、SDK、Build Tools 和 ADB，因此没有生成新 APK。此交付仍是已通过自动化测试的修复候选源码包，不宣称真机最终验收完成。
