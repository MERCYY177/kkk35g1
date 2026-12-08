# KKK35G1 修复候选源码包

本项目以本次提供的 `kkk35g1-main.zip`（归档内基准提交 `3ffbbf7a18b04193f001d77208d464feaa88b2e5`）为唯一源码基准。原始 `base.apk` 只用于核对；不会覆盖它，也不会把用户设备数据迁移到源码包中。

## 本次变更范围

- 普通聊天 JPEG 压缩输出在发送前会重新解码，并通过 16×16 像素采样检测明显的黑屏/空白输出；验证异常时回退原始文件。GIF、PNG、WebP 等非 JPEG 保持原始数据路径。
- Chat 2 与共享表情资源的 ID 哈希增加有界缓存；Chat 2 表情网格按 25 个一批分时创建 DOM，面板关闭后取消未完成批次，图片加载并发限制仍为 5。
- TA 手机收藏与朋友圈预先提取内容，避免过滤和正式渲染阶段重复解析；相册图片改为懒加载并分批建 DOM；短信嵌入统计入口避免在 `switchStatsTab()` 前重复刷新；通话记录继续沿用既有 100 条上限与缓存。
- Android WebView 增加渲染进程退出检测与重建、文件选择器文档选择回退、MIME/多选处理、回调异常隔离，以及 WebView pause/resume 生命周期处理。
- 集成通话模块为当前会话的模拟通话保存活动状态快照；后台隐藏/pagehide/Android onPause 时落盘，页面或 WebView 恢复并且会话数据就绪后还原通话 UI 和计时，挂断/失败时清除。快照按聊天会话隔离，超过 7 天会清理。

未修改消息对象字段、应用 applicationId、versionCode/versionName、既有存储键或页面导航结构。没有删除原项目功能和资源。

## 自动化验证

在项目根目录执行：

```bash
node --test tests/*.test.js
python3 tests/check_html_scripts.py
python3 tests/audit_local_android_project.py
python3 tests/verify_apk_bundle.py path/to/base.apk
```

使用真实浏览器和测试图片执行额外图像验证（需要 Python Playwright 与 Chromium）：

```bash
python3 tests/real-image-browser-regression.py
```

该真实浏览器测试覆盖大/小 JPEG、透明 PNG、GIF、WebP、原始聊天截图、二次截图，以及模拟黑色 Canvas 输出时回退原图。它验证的是图像读取、解码、压缩和回退，不等同于完整 Android WebView 真机消息往返测试。

表情哈希缓存和 TA 手机渲染的回归测试分别在 `tests/sticker-performance-regression.test.js` 与 `tests/ta-phone-performance-regression.test.js`。

后台模拟通话状态恢复由 `tests/call-persistence-regression.test.js` 的 6 项测试覆盖：测试用新的 VM 模拟 WebView/renderer 重启，验证原通话 ID、全屏/悬浮模式、接通时间、半小时计时续算、会话隔离、过期数据清理和挂断清理。

## 构建三个 Android APK

需要 JDK 17、Android SDK Platform 35、Build Tools 35.0.0、Gradle 8.9。设置 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT` 后，在项目根目录执行：

```bash
./android-apps/build-three-apks.sh
```

脚本会构建并检查：

| APK | applicationId |
|---|---|
| 传讯1.apk | `com.mercyy.transmission` |
| 传讯2.apk | `com.mercyy.transmission.new` |
| 传讯3.apk | `com.mercyy177.chuanxun.three` |

输出目录为 `release-apks/`。本次执行环境未安装 Android SDK、Build Tools、Gradle 或 ADB，因此本次没有构建新 APK，也没有进行实体设备安装测试。

## 部署网页版本

将 ZIP 解压后，把项目根目录作为静态站点根目录部署；入口为 `index.html`。必须同时保留根级 JS 文件、`assets/` 下的全部主题/表情资源和其他静态资源。不要只上传 HTML 文件。

## 通话功能边界

目前项目中标注为“语音通话/视频通话”的入口是**模拟通话 UI**：没有调用 Android 麦克风或摄像头，也没有 WebRTC 媒体传输和远端信令。本次后台补丁解决的是模拟通话界面状态被 WebView/应用进程重建后丢失的问题，不会使真实语音/视频媒体在后台持续传输。要支持真正音视频后台通话，需要单独开发 WebRTC/信令和 Android 通话前台服务。

## 重要验收边界

本包是经过源码与自动化测试的修复候选，不应误认为已经通过华为/Android 真机验收。当前尚未完成：真实设备半小时后台/进程回收后恢复验证、六个 TA 手机入口的压力/稳定性验收、Android 三 APK 构建和安装验证，以及在实际接收设备上对原图发送—接收—持久化—重新打开的端到端验收。由于没有原设备崩溃日志，Android 退出问题的设备侧最终触发原因仍不能宣称已完全定案。

## 头像与壁纸图片存储

头像、锁屏壁纸和 TA 手机壁纸统一经过 `user-image-pipeline.js`：识别文件实际格式、限制原图大小/像素、实际解码、压缩后再次解码并抽样校验，再写入 IndexedDB 并回读验证。GIF/APNG/动画 WebP 不经过 Canvas，避免动画丢失；透明图片只有在压缩输出验证通过后才采用。锁屏壁纸和 TA 手机壁纸的图片数据不再重复写入 localStorage/sessionStorage，旧版副本会在成功迁移到 IndexedDB 后清理。头像同步或设置保存失败会回滚并显示错误。

额外测试：

```bash
python3 tests/user-image-browser-regression.py
```

该测试需要 Python Playwright 与 Chromium，覆盖 JPEG、PNG 透明通道、GIF 动画、WebP、IndexedDB 写入回读和损坏数据拒绝；仍不能替代目标 Android 手机上的选图与重启验收。
