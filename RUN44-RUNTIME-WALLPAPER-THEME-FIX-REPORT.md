# Run44 壁纸格式识别与主题编辑器运行时故障修复报告

## 修复基准

- 目标版本：GitHub Actions 第 44 次三 APK 构建（`48318068088`）。
- 构建提交：`6b708c3fb52fecaca1226de74a950adcc0562c4b`。
- APK：Run44 的 `传讯1.apk`、`传讯2.apk`、`传讯3.apk`。
- 本次先从 Run44 的 `assets/site/index.html` 提取实际 APK 内网页源码，确认错误代码确实存在于已构建 APK 中，再在对应的完整项目源代码上修复。

## 一、壁纸图片格式被误判为损坏

### Run44 中的实际缺陷

1. `XiaoshuImageFormat.readPrefix()` 在 `File.slice().arrayBuffer()` 成功返回但字节数为 0 时，直接把空字节交给格式识别；只有 Promise reject 才会回退到 FileReader。
2. Android/WebView 的部分文件提供器会出现“文件实际有内容，但前缀 `arrayBuffer()` 返回空”的情况。
3. 聊天背景上传入口先依赖 `inspectFile(file)` 的 MIME 结果，之后才读取完整 DataURL；当系统选择器返回 `application/octet-stream` 或空 MIME 时，真实图片被误判为无法识别。
4. 锁屏与 TA 手机壁纸共用的 `prepareFile()` 也先检查文件前缀，要求 `detected === true`，未利用完整 FileReader 数据进行第二次签名识别。

### 修复

- `readPrefix()` 对非空文件的零字节结果增加 FileReader 回退。
- 新增 `XiaoshuImageFormat.inspectDataUrl()`：在完整 DataURL 已由 FileReader 读取后，只解码有限前缀来识别真实文件签名，不复制或重编码整张图片。
- 聊天背景上传改为先读取原文件 DataURL，再结合文件前缀与 DataURL 实际字节识别格式；MIME 只是回退提示，图片仍需通过 Image 解码验证。
- `XiaoshuUserImagePipeline.prepareFile()` 同样先读取原文件，再按真实字节识别格式；即使文件提供器报告 `application/octet-stream` 或前缀 API 返回空，只要实际数据是可解码的受支持图片，就继续处理。
- 新增 DataURL 实际字节数与文件 `size` 的一致性检查，防止保存一个被系统文件提供器截断的内容。
- 不放宽最终图片解码校验。无效/截断/浏览器不支持解码的文件仍会被拒绝，并给出明确原因。
- 聊天背景仍保持原图 Base64 payload，不经过 Canvas、不缩放、不重新编码。锁屏/TA 手机原有压缩策略未在本次改变。

## 二、主题编辑器打开时报初始化失败

### Run44 中的实际缺陷

- `theme-editor.js` 是一个独立的内联 `<script>`。
- `populateThemeEditor()` 在该脚本中直接调用 `escapeHtml(o)` 生成消息粗细选项。
- 工程中的 `escapeHtml` 定义位于其他独立脚本/闭包中，并非该脚本可保证访问的全局函数。
- 因此编辑器首次初始化会抛出 `ReferenceError`，设置中心捕获后显示“主题编辑器初始化失败”。

### 修复

- 消息粗细选项限定为代码中已有的 `300/400/500/600/700` 数值白名单，直接用安全数字字符串生成 `<option>`，不再依赖跨脚本 `escapeHtml`。
- 自定义主题列表读取增加 Array/对象结构保护，避免旧数据形状异常导致 `forEach` 或 `startsWith` 崩溃。
- 保留九种预设、完整自定义颜色编辑、实时预览和保存逻辑。

## 三、TA 手机壁纸控制器初始化中断

Run44 的 `xiaoshu-ta-phone-camera-and-sms-v1-js` 在 IIFE 内没有定义 `applyStoredWallpaper()`，但脚本结尾直接调用它，并在注册时把它赋给 `api.applyStoredWallpaper`。这会在脚本启动时抛出 `ReferenceError`，使 `renderCameraWallpaper` 与恢复方法无法注册。

现改为先完成 API 注册，`api.applyStoredWallpaper()` 调用本模块已有的 `loadWallpaperAsync()` 并同步到已经创建的 TA 手机外壳。不会删除旧壁纸或重置用户数据。

## 四、针对性验证

- Node 自动化测试：**106/106 通过**。
- 主页面、Moments、Chat 2 内联 JavaScript 语法：**77/77 段通过**。
- Android/字体静态审计：**22/22 通过**。
- 核心 JS `node --check`：通过。
- Android 构建脚本 `bash -n`：通过。
- 既有真实图片 Chromium 回归：通过。
- 既有 IndexedDB/图片管线 Chromium 回归：通过。
- 新增 `tests/runtime-wallpaper-theme-regression.py` 实际运行完整页面脚本：
  - 主题编辑器成功显示，生成 33 个设置控件与 9 个预设按钮。
  - 点击紫色预设后，实际 `data-color-theme` 变为 `purple`。
  - TA 手机壁纸 API 的两个入口都成功注册。
  - 模拟 MIME 为 `application/octet-stream` 且 `FileReader.readAsArrayBuffer` 返回空字节时，聊天背景 JPG、PNG、GIF、WebP 均成功读取并应用。
  - 同一异常模拟下，共享壁纸处理管线对 JPG、PNG、GIF、WebP 均成功完成实际图片解码；GIF 仍保留动画格式。
  - 没有出现 `escapeHtml is not defined` 或 `applyStoredWallpaper is not defined` 页面错误。

## 五、验收边界

上述页面交互是在 Chromium 中执行完整项目脚本，并通过模拟文件提供器异常完成的自动化回归；它不是用户当前 GitHub Pages 服务器的在线访问测试，也不是华为 Android 真机验收。真实设备的系统相册/文档选择器、IndexedDB 持久化、App 重启恢复仍需在目标手机验证。

## 六、GitHub 与 APK 状态

- 本次修复只在本地完整源码副本上完成。
- 没有推送 GitHub、没有修改 `main`、没有创建 PR、没有部署 GitHub Pages。
- 没有触发新的 GitHub Actions，也没有重新构建 APK。
- Run44 原 APK 仍然包含已确认的旧错误，不应继续拿 Run44 作为修复后的验收版本。

## 补充：上传表情删除后仍可从批量队列发送

进一步核查 Run44 代码后确认，删除 tombstone 和共享 pool 的实时 guard 原本仍然存在；漏洞位于主聊天 `sendBatchMessages()`：表情加入 `batchMessages` 时检查了一次，但发送全部时旧代码直接使用队列里的 `stickerId` 调用 `addMessage()`，没有再次验证它是否仍在当前有效 pool。新增发送前验证、逐条最终验证和 6 项时序回归测试；其中一项直接组合真实 `sticker-core.js` 删除 tombstone 与批量发送函数进行集成验证。详见 `STICKER-BATCH-SEND-REVALIDATION.md`。
