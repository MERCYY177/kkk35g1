'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const pipeline = fs.readFileSync(path.join(root, 'user-image-pipeline.js'), 'utf8');

test('shared image pipeline is loaded before any avatar and wallpaper controllers', () => {
  const pipelineTag = html.indexOf('<script src="user-image-pipeline.js"></script>');
  const avatarController = html.indexOf('script id="xiaoshu-avatar-background-controller-v1"');
  const lockscreenController = html.indexOf('script id="xiaoshu-lockscreen-wallpaper-controller-v2-js"');
  const taPhoneController = html.indexOf('script id="xiaoshu-ta-phone-camera-and-sms-v1-js"');
  assert.ok(pipelineTag > 0 && pipelineTag < avatarController);
  assert.ok(pipelineTag < lockscreenController);
  assert.ok(pipelineTag < taPhoneController);
  assert.match(pipeline, /prepareFile/);
  assert.match(pipeline, /validateDataUrl/);
  assert.match(pipeline, /visuallyEquivalent/);
  assert.match(pipeline, /putVerified/);
  assert.match(pipeline, /global\.XiaoshuMediaStorage\.repositoryFor/);
  assert.doesNotMatch(pipeline, /global\.XiaoshuImageStorage/);
});

test('avatar file upload uses prepareFile and requires verified durable storage before UI update', () => {
  const start = html.indexOf('async function saveUrl(which, url, options)', html.indexOf('script id="xiaoshu-avatar-background-controller-v1"'));
  const end = html.indexOf('function setPreviewShape', start);
  assert.ok(start >= 0 && end > start);
  const code = html.slice(start, end);
  assert.match(code, /pipeline\.prepareDataUrl\(url, 'avatar'\)/);
  assert.match(code, /pipeline\.putVerified\(keys\[i\], url/);
  const avatarControllerStart = html.indexOf('script id="xiaoshu-avatar-background-controller-v1"');
  const mirrorStart = html.indexOf('async function writeAvatarMirrors(which, url, options)', avatarControllerStart);
  const mirrorEnd = html.indexOf('async function rollbackAvatarMirrors', mirrorStart);
  const mirrorCode = html.slice(mirrorStart, mirrorEnd);
  assert.match(mirrorCode, /localStorage\.getItem\(pairs\[i\]\[0\]\) !== pairs\[i\]\[1\]/);
  assert.ok(code.indexOf('await saveOnce()') < code.indexOf('window.updateHomeAvatar'));
  assert.match(code, /rollbackAvatarMirrors/);
  assert.match(code, /notify\(error && error\.message/);
});

test('lockscreen wallpaper upload validates, compresses and verifies IndexedDB before applying', () => {
  const start = html.indexOf('window.handlePageBgUpload = async function(event)', html.indexOf('script id="xiaoshu-lockscreen-wallpaper-controller-v2-js"'));
  const end = html.indexOf('window.clearLockscreenWallpaper', start);
  assert.ok(start >= 0 && end > start);
  const code = html.slice(start, end);
  assert.match(code, /pipeline\.prepareFile\(file, \{kind:'wallpaper'\}\)/);
  assert.match(code, /pipeline\.putVerified\(IMAGE_KEY/);
  assert.ok(code.indexOf('await pipeline.putVerified') < code.indexOf('applyImage(prepared.dataUrl'));
  assert.match(code, /catch\(error\)/);
});

test('TA phone wallpaper stores image bytes in verified IndexedDB and does not mirror them into local/session storage', () => {
  const start = html.indexOf('async function saveWallpaper(val,cb)', html.indexOf('script id="xiaoshu-ta-phone-camera-and-sms-v1-js"'));
  const end = html.indexOf('function renderCamera()', start);
  assert.ok(start >= 0 && end > start);
  const code = html.slice(start, end);
  assert.match(code, /pipeline\.putVerified\(WALLPAPER_KEY/);
  assert.match(code, /localStorage\.removeItem\(WALLPAPER_KEY\)/);
  assert.match(code, /sessionStorage\.removeItem\(RUNTIME_KEY\)/);
  const imageBranch = code.slice(code.indexOf("if(/^data:image\\//i.test(val))"), code.indexOf("else if(/^linear-gradient\\(/i.test(val))"));
  assert.match(imageBranch, /pipeline\.putVerified\(WALLPAPER_KEY,val/);
  assert.doesNotMatch(imageBranch, /localStorage\.setItem/);
  const loadStart = html.indexOf('function wallpaperValueSync()', html.indexOf('script id="xiaoshu-ta-phone-camera-and-sms-v1-js"'));
  const loadEnd = html.indexOf('function drawToDataURL', loadStart);
  const loadCode = html.slice(loadStart, loadEnd);
  assert.match(loadCode, /pipeline\.putVerified\(WALLPAPER_KEY/);
  assert.match(loadCode, /legacy-storage/);
  assert.match(loadCode, /localStorage\.removeItem\(WALLPAPER_KEY\)/);
});

test('all image upload paths fail visibly instead of silently reporting success on storage errors', () => {
  const avatarStart = html.indexOf('async function saveUrl(which, url, options)', html.indexOf('script id="xiaoshu-avatar-background-controller-v1"'));
  const avatarEnd = html.indexOf('function setPreviewShape', avatarStart);
  const avatarCode = html.slice(avatarStart, avatarEnd);
  const lockStart = html.indexOf('window.handlePageBgUpload = async function(event)', html.indexOf('script id="xiaoshu-lockscreen-wallpaper-controller-v2-js"'));
  const lockEnd = html.indexOf('window.clearLockscreenWallpaper', lockStart);
  const lockCode = html.slice(lockStart, lockEnd);
  const taStart = html.indexOf('async function saveWallpaper(val,cb)', html.indexOf('script id="xiaoshu-ta-phone-camera-and-sms-v1-js"'));
  const taEnd = html.indexOf('function renderCamera()', taStart);
  const taCode = html.slice(taStart, taEnd);
  assert.match(avatarCode, /notify\(error && error\.message/);
  assert.match(lockCode, /showNotification\(error && error\.message/);
  assert.match(taCode, /if\(cb\)cb\(error&&error\.message/);
});
