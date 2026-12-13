const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function blockBetween(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0, `missing start anchor: ${start}`);
  assert.ok(b > a, `missing end anchor: ${end}`);
  return source.slice(a, b);
}

test('chat background upload reads and preserves original file bytes without Canvas/image-pipeline compression', () => {
  const upload = blockBetween(
    html,
    "const bgInput = document.getElementById('bg-gallery-input');",
    'const autoSendToggle = document.getElementById(\'auto-send-toggle\');'
  );
  assert.match(upload, /reader\.readAsDataURL\(file\)/);
  assert.match(upload, /originalPayload !== storedPayload/);
  assert.match(upload, /sourceByteLength !== Number\(file\.size\)/);
  assert.match(upload, /image\.onload/);
  assert.match(upload, /await saveBackgroundGallery\(\)/);
  assert.match(upload, /await persistChatBackground\(base64\)/);
  assert.doesNotMatch(upload, /prepareFile|prepareDataUrl|drawImage|toDataURL|canvas\.getContext/);
});

test('chat background IndexedDB write is read-back verified and avoids full data URL localStorage mirrors', () => {
  const persist = blockBetween(html, 'async function persistChatBackground(value)', 'function updateChatBackgroundFitUI()');
  assert.match(persist, /await localforage\.setItem\(key, value\)/);
  assert.match(persist, /const stored = await localforage\.getItem\(key\)/);
  assert.match(persist, /if \(stored !== value\)/);
  assert.match(persist, /safeRemoveItem\(key\)/);
  assert.doesNotMatch(persist, /safeSetItem\(key/);
});

test('background gallery serialization is awaited and verified before reporting success', () => {
  const save = blockBetween(html, 'async function saveBackgroundGallery()', 'async function persistChatBackground(value)');
  assert.match(save, /await localforage\.setItem\(key, savedBackgrounds\)/);
  assert.match(save, /await localforage\.getItem\(key\)/);
  assert.match(save, /JSON\.stringify\(stored\) !== expected/);
  const select = blockBetween(html, 'item.onclick = async (e) => {', "if (bg.id.startsWith('user-'))");
  assert.ok(select.indexOf('await persistChatBackground(bg.value)') < select.indexOf('applyBackground(bg.value)'));
});

test('uploaded GIF backgrounds use image previews and retain their animated source format', () => {
  assert.match(html, /if \(bg\.type === 'image' \|\| bg\.type === 'gif'\)/);
  assert.match(html, /type: info\.mime === 'image\/gif' \|\| info\.animated \? 'gif' : 'image'/);
});

test('chat background defaults to full-image display and disables the tint overlay only for image backgrounds', () => {
  assert.match(html, /chatBackgroundFit: 'contain'/);
  assert.match(html, /body\.with-background-image::before\{background-size:var\(--chat-background-fit,contain\)!important/);
  assert.match(html, /body\.with-background-image::after\{background-image:none!important/);
  assert.match(html, /完整显示（不裁切）/);
  assert.match(html, /铺满屏幕（可能裁切）/);
  const fitHandlers = blockBetween(html, 'const chatBgFitContain =', 'const autoSendSlider =');
  assert.match(fitHandlers, /settings\.chatBackgroundFit = 'contain'/);
  assert.match(fitHandlers, /settings\.chatBackgroundFit = 'cover'/);
  assert.match(fitHandlers, /throttledSaveData\(\{ onlyKeys: \['chatSettings'\] \}\)/);
});

test('active chat background is restored from IndexedDB and legacy localStorage is migrated only after read-back verification', () => {
  const restore = blockBetween(html, 'if (savedChatBg) {', 'displayedMessageCount = HISTORY_BATCH_SIZE;');
  assert.match(restore, /if \(applyBackground\(savedChatBg\)\)/);
  assert.match(restore, /await persistChatBackground\(savedChatBg\)/);
  assert.match(restore, /await persistChatBackground\(lsBg\)/);
});

test('the active settings hub exposes separate Avatar & Background and App Theme Color destinations', () => {
  const hub = blockBetween(html, "function ensureSettingsModal()", 'function showSettings()');
  assert.match(hub, /row\('appearance','fas fa-images','头像与背景'/);
  assert.match(hub, /row\('theme','fas fa-palette','应用主题颜色'/);
  const actions = blockBetween(html, 'function openSettingsAction(action)', 'document.addEventListener(\'click\',function(e)');
  assert.match(actions, /if\(action==='appearance'\)/);
  assert.match(actions, /compatShowModal\(appearanceModal\)/);
  assert.match(actions, /if\(action==='theme'\)/);
  assert.match(actions, /populateThemeEditor\(\)/);
  assert.match(actions, /compatShowModal\(themeModal\)/);
});

test('nine built-in app themes are selectable and the theme editor remains available', () => {
  const palette = blockBetween(html, 'id="theme-color-presets"', '<div class="theme-editor-toolbar">');
  const themes = ['blue', 'purple', 'green', 'pink', 'black-white', 'pastel', 'sunset', 'forest', 'ocean'];
  for (const theme of themes) assert.match(palette, new RegExp(`data-theme="${theme}"`));
  assert.match(html, /populateThemeSelector\(\)/);
  assert.match(html, /populateThemeEditor\(\)/);
  assert.match(html, /settings\.customThemeColors = \{\}/);
});


test('chat background upload reads DataURL bytes before trusting Android file-provider MIME metadata', () => {
  const upload = blockBetween(html, "const bgInput = document.getElementById('bg-gallery-input');", 'const autoSendToggle = document.getElementById(\'auto-send-toggle\');');
  assert.ok(upload.indexOf('reader.readAsDataURL(file)') < upload.indexOf('formatCore.inspectFile(file)'));
  assert.match(upload, /formatCore\.inspectDataUrl\(originalDataUrl, file\.name, file\.type\)/);
  assert.match(html, /if\(bytes\.length\)\{resolve\(bytes\);return;\}\s*fallbackRead\(\);/);
});

test('theme editor does not call an escape helper from a different inline-script scope', () => {
  const editor = blockBetween(html, 'function populateThemeEditor(currentColors = null)', 'function sanitizeThemeValue(variable, value)');
  assert.match(editor, /safeOptions =/);
  assert.match(editor, /300\|400\|500\|600\|700/);
  assert.doesNotMatch(editor, /escapeHtml\(/);
});

test('TA phone camera wallpaper module registers a real async restore callback and no longer calls an undefined function', () => {
  const phone = blockBetween(html, '<script id="xiaoshu-ta-phone-camera-and-sms-v1-js">', '</script>');
  assert.match(phone, /api\.applyStoredWallpaper=function\(\)\{/);
  assert.match(phone, /loadWallpaperAsync\(function\(value\)\{ syncWallpaperVariable\(value\); \}\)/);
  assert.doesNotMatch(phone, /\n\s*applyStoredWallpaper\(\);/);
});

test('black-white remains a valid application theme instead of being forcibly reset to blue on first launch', () => {
  const update = blockBetween(html, 'const updateUI = () => {', 'const _pillSyncMap = {');
  assert.match(update, /settings\.colorTheme === 'gold'/);
  assert.doesNotMatch(update, /settings\.colorTheme === 'black-white'/);
  assert.doesNotMatch(update, /xiaoshu_v80_color_migrated/);
});

