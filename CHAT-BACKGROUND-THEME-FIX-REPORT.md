# KKK35G1 聊天背景原图保真与应用主题颜色入口修复报告

## 修复基准

本修复以用户于 2026-12-09 重新上传的 `kkk35g1-fixed-with-image-call-resume.zip` 为唯一底稿。原包 SHA-256：`f2a9533a8c7b5e1b585bd5b63f39ac8a8f8301694d4b8f971c51937c904dc7c2`。本次不修改 GitHub 仓库、不部署 Pages、不触发 Actions。

## 一、聊天背景图片

### 原始问题

- 原有聊天背景入口 `bg-gallery-input` 并未使用 `user-image-pipeline.js` 的 Canvas 压缩函数；此前将聊天背景说成经过头像/壁纸压缩管线处理是不准确的。
- 但是背景显示 CSS 使用 `background-size: cover`，会为填满屏幕而放大并裁掉一部分图片。
- `body::after` 还在图片上方叠加了两层轻微主题色渐变和暗色渐变。
- 选择图库背景时，Base64 图片同时写入 IndexedDB 和 localStorage；图片较大时 localStorage 可能无法容纳，且错误被静默忽略。
- 背景图库保存没有等待写入结果或读回校验，界面可能先应用图片、后发现保存失败。
- GIF 上传项的 `type` 是 `gif`，但原图库预览只处理 `image` 类型，导致 GIF 缩略图不显示。

### 修改

- 使用 `FileReader.readAsDataURL()` 读取源文件；不调用 Canvas、不缩放、不重编码。
- MIME 规范化只改 Data URL 的 MIME 标识，额外比较规范化前后的 Base64 payload，并校验解码字节数等于源文件 `file.size`。
- 使用 `Image` 解码验证图片可读，但不把解码结果重新输出。
- 写入 IndexedDB 后立即读回并逐字符比较；图库数组也进行序列化读回校验。
- 只有持久化成功后才应用新背景；失败时恢复先前背景与图库。
- 图片原始 Base64 不再重复写入 localStorage；旧 localStorage 数据只在迁移到 IndexedDB 并验证成功后清理。
- GIF 以 GIF 类型预览，保存的仍是原始 GIF 字节。
- 图片背景默认改为 `contain`，显示完整图片；提供“铺满屏幕（可能裁切）”选项，用户可自行切换。
- 对实际图片背景禁用 body 伪元素的颜色/暗色渐变叠层；渐变色背景行为保持原样。

## 二、真正的应用主题颜色

### 原始问题

- 旧版 `theme-editor-modal`、`initThemeEditor()` 和 `.theme-color-btn` 监听逻辑存在。
- 但新版统一设置中心 `kkk35g-unified-settings-v13-js` 只提供字卡、表情包、聊天设置、数据管理入口，没有“头像与背景”或“主题颜色”入口。
- `.theme-color-btn` 在页面 HTML 中没有任何实际按钮，因此监听器没有对象可绑定。
- `updateUI()` 还会在迁移标记不存在时把有效的 `black-white` 主题强制改回蓝色。

### 修改

- 在当前实际使用的统一设置中心增加独立的“头像与背景”入口和“应用主题颜色”入口。
- “头像与背景”打开旧的背景/头像面板；“应用主题颜色”打开真正的主题编辑器，两者不再混淆。
- 给主题编辑器补上九种可见预设：蓝色、紫色、绿色、粉色、黑白、马卡龙、日落、森林、海洋。
- 保留现有完整颜色编辑、实时预览、自定义方案保存/覆盖/重命名/删除。
- 选择内置主题时清除当前自定义颜色覆盖，避免预设切换后强调色仍被旧自定义值盖住。
- 删除将 `black-white` 强制回退到蓝色的旧迁移分支；`gold` 旧值映射逻辑保持不变。
- 主题编辑器说明明确注明它改变的是应用页面、气泡、按钮和图标，不改变锁屏壁纸或聊天背景图片。

## 三、改动范围

- 修改：`index.html`（聊天背景原图读取、主题颜色入口与编辑器、TA 手机壁纸注册）。
- 修改：`user-image-pipeline.js`（壁纸格式识别回退）。
- 新增：`tests/chat-background-theme-regression.test.js`、`tests/runtime-wallpaper-theme-regression.py`、`RUN44-RUNTIME-WALLPAPER-THEME-FIX-REPORT.md`。
- 不修改消息数据结构、字体资源、表情包资源、Android 原生桥接与备份格式；不变更聊天背景原图保存策略。

## 四、自动化测试结果与验收边界

- `node --test tests/*.test.js`：106/106 通过（含本次文件提供器与主题编辑器回归测试）。
- `python3 tests/check_html_scripts.py`：主页面 68 段、Moments 4 段、Chat 2 5 段，共 77 段内联 JavaScript 语法通过。
- `python3 tests/audit_local_android_project.py`：22/22 项 Android/字体静态审计通过。
- `python3 tests/runtime-wallpaper-theme-regression.py`：通过；实际运行完整页面脚本，验证主题编辑器点击和 JPG/PNG/GIF/WebP 上传。
- `node --check`：`sticker-core.js`、`media-core.js`、`behavior-core.js`、`custom-font-manager.js` 均通过。
- `bash -n android-apps/build-three-apks.sh`：通过。
- `python3 tests/real-image-browser-regression.py`：通过。
- `python3 tests/user-image-browser-regression.py`：通过。

**验收边界：** 新增 Chromium 页面级回归用 `page.set_content` 执行完整页面脚本，并通过文件提供器异常模拟验证主题入口与聊天背景上传；它不代表用户当前 Pages 服务器已更新，也不代表 Android 真机验收。当前仍未在华为手机上验证系统文件选择器、IndexedDB 重启恢复、主题设置重启持久化。聊天背景上传代码会核对 Base64 payload、源文件字节数和 IndexedDB 读回值；真机验收仍需确认文件选择器是否在提供文件前就转换了内容。

## 五、交付限制

- 本次只生成修复后的完整项目源代码 ZIP。
- 没有修改 GitHub 仓库、没有推送分支、没有创建 PR、没有触发 GitHub Actions。
- 没有部署 GitHub Pages，也没有生成 APK。
- 以 Run44 所用完整源代码为基础保留现有模块/资源，另新增运行时回归脚本和本次错误修复报告。
