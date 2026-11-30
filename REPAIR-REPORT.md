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
| `android-apps/app/src/main/java/com/mercyy/transmission/MainActivity.java` | 抽出 WebView 配置方法；增加 renderer 退出检测和 WebView 重建；文件选择器增加 `ACTION_OPEN_DOCUMENT` MIME/多选回退；保护 Activity Result 回调；记录 WebView JS 错误；补充 pause/resume。 |
| `tests/image-upload-regression.test.js` | 保留原有测试，增加 Canvas 黑图回退用例并扩展像素采样模拟。 |
| `tests/sticker-performance-regression.test.js` | 新增 40/80/100 张大 Data URL 的哈希缓存复用与容量上限测试。 |
| `tests/ta-phone-performance-regression.test.js` | 新增收藏/朋友圈/相册/SMS/电话代码路径的重复解析、分批渲染和缓存约束回归检查。 |
| `tests/real-image-browser-regression.py` + `tests/fixtures/real-images/*` | 新增 Chromium 真解码测试图片与测试脚本。 |
| `tests/audit_local_android_project.py` | 增加 Android picker fallback、callback、renderer recovery 和 lifecycle 静态检查。 |
| `README.md` | 新增构建、部署和验收边界说明。 |

## 测试结果

| 测试 | 结果 | 备注 |
|---|---|---|
| 原有 + 新增 Node 自动化测试 | 81/81 通过 | `node --test tests/*.test.js` |
| HTML 内联 JS 语法 | 77 个脚本块通过 | main 68、Moments 4、Chat 2 5 |
| 外部 JS 语法 | 4 个文件通过 | `sticker-core.js`、`media-core.js`、`behavior-core.js`、`custom-font-manager.js` |
| Android 项目静态审计 | 通过 | 22 项检查全部通过 |
| 原始 APK 包体资源检查 | 通过 | 378 个表情资源、18 个内置主题、必需 JS 均存在 |
| Chromium 真实图片解码 | 通过 | 大小 JPEG、透明 PNG、GIF 动图、WebP、原图截图、二次截图；模拟黑色 Canvas 输出回退原图 |
| Android Gradle 构建 | 未执行 | 环境缺少 Gradle、Android SDK、Build Tools |
| Android 安装/真机六入口验收 | 未执行 | 环境无 ADB 和实体设备 |
| 40/80/100 面板真实滚动/内存曲线 | 未完成 | 已完成哈希缓存压力测试，但完整 Chat 2 页面因浏览器访问策略无法在当前环境启动 |
| 图片发送到接收端、持久化后重新打开的完整端到端 | 未完成 | 已测真实浏览器图像解码/压缩/黑图回退，未完成完整 App 消息往返真机验收 |

## 当前结论

本次已完成可在当前环境中执行的源码修复和自动化验证，但尚不满足“可宣布最终完成”的全部条件。特别是 Android APK 尚未重建、未进行设备安装/六入口测试，且没有原设备崩溃日志，无法确认 TA 手机退出问题的设备侧最终触发原因。请将此 ZIP 视为**修复候选源码**，不是已经完成真机验收的最终发布版。
