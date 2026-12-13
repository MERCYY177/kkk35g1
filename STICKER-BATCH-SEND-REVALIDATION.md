# KKK35G1：已删除表情仍可从批量队列发送 — 修复记录

## 基准

- 本次基于 `kkk35g1-run44-wallpaper-theme-fixed-source.zip`（即包含壁纸读取与主题编辑器运行时修复的 Run44 源码修复包）继续修改。
- 没有修改 GitHub 仓库、没有推送、没有部署 Pages，也没有触发 GitHub Actions。
- Run44 APK 已经构建完成于本次补丁之前，因此 Run44 APK 本身仍包含下述批量发送漏洞；补丁需要纳入下一次构建才会进入 App。

## 已确认的根因

上传表情删除保护并没有整体消失：

- `sticker-core.js` 的共享表情 guard 会写入 session-scoped deletion tombstone。
- `getPool()`、`getUploads()`、`register()` 和 `send()` 会重新检查当前有效池及删除/隐藏状态。
- Chat 2 和延迟自动回复在实际创建消息前会向父页面重新注册表情。
- 主表情面板的直接点击发送也会经过 guarded `store.send()`。

遗漏发生在主聊天的批量发送队列：

1. 从表情面板选表情时，`sendSticker()` 检查当时的 pool，并把已注册的 `stickerId` 放进 `batchMessages`。
2. 用户随后删除这个表情，删除 tombstone 和有效 pool 已正确更新。
3. 点击“发送全部”时，旧版 `sendBatchMessages()` 只复制队列中保存的 `stickerId`，直接调用 `addMessage()`。
4. 该最终发送路径没有再调用 guarded store，也没有检查 `stickerId` 对应的资源是否仍在有效池中，因此已删除表情仍会发出。

所以之前的测试虽然验证了删除标记、普通发送、跨标签页、Chat 2 和延迟回复，但缺少最关键的时序用例：**先入批量队列，再删除，再点击发送全部**。这是我此前排查覆盖不完整，不是用户操作错误。

## 修改内容

仅调整 `index.html` 的批量发送路径，并新增 `tests/sticker-batch-send-revalidation.test.js`：

- 新增 `isQueuedStickerIdCurrentlySendable()`，从当前 `window.xiaoshuStickerStore` 读取受删除保护的 `getPool()` 和当前 `getMessageResources()`。
- 验证队列 `stickerId` 能解析到源图、源图仍在当前有效池，并且 `store.idFor(src)` 与排队 ID 一致。
- 点击“发送全部”时先过滤已经删除/隐藏或当前共享存储不可用的表情；不会发送无法重新验证的 sticker ID。
- 同一批中的文字、普通图片和仍然有效的表情继续发送，不会因其中一张表情失效而整批丢弃。
- 在每条消息真正调用 `addMessage()` 前再检查一次，关闭队列形成后到落消息之间的陈旧状态窗口。
- 如果全部表情都已删除，则不发送任何表情，也不触发自动回复；提示用户已跳过失效表情。

## 回归验证

新增 6 项测试：

1. 表情入队后删除，发送全部时 0 条表情消息落库。
2. 混合批次会跳过已删除表情，同时保留文字和仍有效表情。
3. 当前有效池或资源映射不可用时，对表情发送 fail-closed。
4. 有效池在第一次检查后变化时，最终 `addMessage()` 前第二次检查会阻止发送。
5. 结构检查确保批量发送路径同时验证实时 pool、资源映射和 ID 一致性。
6. 直接运行真实 `sticker-core.js` 删除 tombstone，保留历史资源映射，验证已排队表情仍会被批量发送关口拦截。

本次完整测试结果：

- `node --test tests/*.test.js`：112/112 通过。
- `python3 tests/check_html_scripts.py`：77/77 个内联脚本块通过。
- `python3 tests/audit_local_android_project.py`：22/22 项通过。
- `bash -n android-apps/build-three-apks.sh`：通过。
- `node --check`：`sticker-core.js`、`media-core.js`、`behavior-core.js`、`custom-font-manager.js` 通过。
- `python3 tests/real-image-browser-regression.py`：通过。
- `python3 tests/user-image-browser-regression.py`：通过。

## 验收边界

- Node 回归测试直接运行修改后的 `sendBatchMessages()`，模拟入队后删除、混合批次和发送前状态变化。
- 尚未在用户真实设备上复验，需要将此源码补丁构建成新 APK 后才能确认 App 中已生效。
- Run44 APK 不包含本次批量发送复核，不能用 Run44 来判断本补丁是否已生效。
