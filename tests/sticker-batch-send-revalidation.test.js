const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(new URL('../index.html', `file://${__filename}`), 'utf8');
const stickerGuardSource = fs.readFileSync(new URL('../sticker-core.js', `file://${__filename}`), 'utf8');
const blockStart = html.indexOf('function isQueuedStickerIdCurrentlySendable(stickerId)');
const blockEnd = html.indexOf('window.simulateReply = function(targetConversationId)', blockStart);
assert.ok(blockStart >= 0 && blockEnd > blockStart, 'batch send runtime block must exist');
const batchSendBlock = html.slice(blockStart, blockEnd);

function runBatch({ queue, pool, resources, idMap = {}, getPoolSequence = null, resourcesAvailable = true, store: providedStore = null }) {
  const sent = [];
  const notices = [];
  const state = { updateCount: 0, saveCount: 0, replyCount: 0, isBatchMode: true };
  const store = providedStore || {
    getPool() {
      if (getPoolSequence) return getPoolSequence.shift() ?? [];
      return pool;
    },
    getMessageResources() { return resourcesAvailable ? resources : null; },
    idFor(src) { return idMap[src] || ''; },
  };
  const source = `
    let batchMessages = ${JSON.stringify(queue)};
    let isBatchMode = true;
    const DOMElements = {
      batchBtn: { classList: { remove() {} } },
      batchPreview: { style: {} },
      messageInput: { placeholder: '' }
    };
    const window = { xiaoshuStickerStore: store };
    function showNotification(message) { notices.push(String(message)); }
    function updateBatchPreview() { state.updateCount++; }
    function addMessage(message) { sent.push(message); }
    function playSound() {}
    function xsQueueChatMessagesSave() { state.saveCount++; }
    function simulateReply() { state.replyCount++; }
    ${batchSendBlock}
    sendBatchMessages();
    JSON.stringify({ batchMessages, isBatchMode, sent, notices, state });
  `;
  const result = JSON.parse(vm.runInNewContext(source, { store, sent, notices, state }, { timeout: 1000 }));
  return result;
}

const deletedId = 'stk_deleted_01';
const validId = 'stk_valid_02';
const deletedSrc = 'https://cdn.example/stickers/deleted.gif';
const validSrc = 'https://cdn.example/stickers/valid.gif';

function storeOptions(extra = {}) {
  return {
    pool: [validSrc],
    resources: { [deletedId]: deletedSrc, [validId]: validSrc },
    idMap: { [deletedSrc]: deletedId, [validSrc]: validId },
    ...extra,
  };
}

test('a sticker deleted after queue selection is removed before batch send', () => {
  const result = runBatch({
    queue: [{ text: '', stickerId: deletedId, messageKind: 'sticker' }],
    ...storeOptions({ pool: [] }),
  });
  assert.equal(result.sent.length, 0);
  assert.equal(result.batchMessages.length, 0);
  assert.equal(result.state.replyCount, 0);
  assert.ok(result.notices.some(message => message.includes('已删除或隐藏')));
});

test('mixed batch sends text and live stickers but skips deleted sticker IDs', () => {
  const result = runBatch({
    queue: [
      { text: 'still valid text', stickerId: '' },
      { text: '', stickerId: deletedId, messageKind: 'sticker' },
      { text: '', stickerId: validId, messageKind: 'sticker' },
    ],
    ...storeOptions(),
  });
  assert.equal(result.sent.length, 2);
  assert.deepEqual(result.sent.map(message => message.text || message.stickerId), ['still valid text', validId]);
  assert.ok(result.notices.some(message => message.includes('跳过 1 个')));
  assert.equal(result.state.replyCount, 1);
});

test('batch sticker send fails closed when the live shared pool or message-resource map is unavailable', () => {
  const missingStoreData = runBatch({
    queue: [{ text: '', stickerId: validId, messageKind: 'sticker' }],
    ...storeOptions({ resourcesAvailable: false }),
  });
  assert.equal(missingStoreData.sent.length, 0);
  assert.equal(missingStoreData.state.replyCount, 0);
});

test('batch sticker is checked again immediately before addMessage to close a stale-pool race', () => {
  const result = runBatch({
    queue: [{ text: '', stickerId: deletedId, messageKind: 'sticker' }],
    ...storeOptions({
      pool: [deletedSrc],
      getPoolSequence: [[deletedSrc], []],
    }),
  });
  assert.equal(result.sent.length, 0);
  assert.ok(result.notices.some(message => message.includes('发送前又跳过')));
  assert.equal(result.state.replyCount, 0);
});

test('batch sender uses the guarded shared store and revalidates stickerId against both live pool and resource map', () => {
  assert.match(batchSendBlock, /store\.getPool\(\)/);
  assert.match(batchSendBlock, /store\.getMessageResources\(\)/);
  assert.match(batchSendBlock, /pool\.includes\(src\)/);
  assert.match(batchSendBlock, /store\.idFor\(src\)/);
  assert.match(batchSendBlock, /isQueuedStickerIdCurrentlySendable\(msg\.stickerId\)/);
});


test('the actual sticker-core deletion tombstone blocks an already-queued sticker even while its old resource mapping remains', () => {
  const listeners = Object.create(null);
  const localStorageValues = new Map();
  const localStorage = {
    getItem(key) { return localStorageValues.has(key) ? localStorageValues.get(key) : null; },
    setItem(key, value) { localStorageValues.set(key, String(value)); },
    removeItem(key) { localStorageValues.delete(key); },
  };
  const root = {
    SESSION_ID: 'batch-delete-session',
    localStorage,
    document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; } },
    console: { warn() {} },
    confirm() { return true; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    dispatchEvent(event) { (listeners[event && event.type] || []).forEach(fn => fn(event)); },
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout() { return 1; },
    clearTimeout() {},
    Event: function Event(type) { this.type = type; },
  };
  vm.runInNewContext(stickerGuardSource, { window: root }, { filename: 'sticker-core.js' });

  const id = root.XiaoshuStickerCore.stickerId(deletedSrc);
  let uploads = [deletedSrc];
  let pool = [deletedSrc];
  const store = {
    getUploads() { return uploads.slice(); },
    getPool() { return pool.slice(); },
    removeUpload(src) {
      const before = uploads.length;
      uploads = uploads.filter(item => item !== src);
      pool = pool.filter(item => item !== src);
      return uploads.length !== before;
    },
    clearUploads() { uploads = []; pool = []; return true; },
    hide() { return true; },
    send() { return true; },
    hydrate() { return Promise.resolve(true); },
    sync() { return pool.slice(); },
    openAdmin() {},
    addFiles() { return Promise.resolve(0); },
    register(src) { return src === deletedSrc ? id : ''; },
    resolve(resourceId) { return resourceId === id ? deletedSrc : ''; },
    idFor(src) { return root.XiaoshuStickerCore.stickerId(src); },
    getMigrationState() { return { hydrated: true }; },
    // Historical message resources remain readable so old messages can render;
    // they must not authorize a new outgoing message after deletion.
    getMessageResources() { return { [id]: deletedSrc }; },
  };
  root.xiaoshuStickerStore = store;
  assert.equal(store.removeUpload(deletedSrc, false), true);
  assert.deepEqual(store.getPool(), []);

  const result = runBatch({
    queue: [{ text: '', stickerId: id, messageKind: 'sticker' }],
    store,
  });
  assert.equal(result.sent.length, 0);
  assert.equal(result.batchMessages.length, 0);
  assert.ok(result.notices.some(message => message.includes('已删除或隐藏')));
});
