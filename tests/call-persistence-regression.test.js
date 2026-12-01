'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const tag = '<script id="kkk35g-v118-chat-integrated-calls-js">';
const scriptStart = html.indexOf(tag);
const bodyStart = scriptStart < 0 ? -1 : scriptStart + tag.length;
const scriptEnd = bodyStart < 0 ? -1 : html.indexOf('</script>', bodyStart);
assert.ok(scriptStart >= 0 && scriptEnd > bodyStart, 'integrated calls module must exist');
let moduleSource = html.slice(bodyStart, scriptEnd);
const injection = `window.__callPersistenceHarness = {
  setActive(value) { active = value; },
  getActive() { return clone(active); },
  persist: persistActiveCall,
  restore: restoreActiveCall,
  clear: clearPersistedActiveCall,
  key: activeCallKey,
  records: recordsFor
};
})();`;
assert.match(moduleSource, /\}\)\(\);\s*$/);
moduleSource = moduleSource.replace(/\}\)\(\);\s*$/, injection);

function createStorage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return {
    getItem(key) { return map.has(String(key)) ? map.get(String(key)) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(String(key)); },
    has(key) { return map.has(String(key)); },
    readJSON(key) { const raw = map.get(String(key)); return raw ? JSON.parse(raw) : null; },
    dump() { return Object.fromEntries(map.entries()); }
  };
}

function loadHarness(storage, sessionId = 'session-a') {
  const listeners = Object.create(null);
  const settingsObject = {
    myName: '我', partnerName: '对方', myAvatar: '', partnerAvatar: ''
  };
  const windowObject = {
    __kkk35g1V118ChatCalls: false,
    __xiaoshuSessionDataReady: sessionId,
    SESSION_ID: sessionId,
    APP_PREFIX: 'CHAT_APP_V3_',
    settings: settingsObject,
    localforage: null,
    dispatchEvent() { return true; },
    addEventListener(type, callback) { (listeners[type] ||= []).push(callback); }
  };
  const documentObject = {
    readyState: 'loading',
    body: { classList: { add() {}, remove() {}, contains() { return false; } } },
    addEventListener(type, callback) { (listeners[`document:${type}`] ||= []).push(callback); },
    getElementById() { return null; },
    querySelector() { return null; },
    createElement() { return { classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {} }; }
  };
  const context = {
    window: windowObject,
    document: documentObject,
    localStorage: storage,
    settings: settingsObject,
    SESSION_ID: sessionId,
    APP_PREFIX: 'CHAT_APP_V3_',
    sessionList: [],
    CustomEvent: function CustomEvent(type, options) { this.type = type; this.detail = options && options.detail; },
    setTimeout() { return 1; },
    clearTimeout() {},
    setInterval() { return 1; },
    clearInterval() {},
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Object,
    Array,
    RegExp,
    Error,
    Promise
  };
  vm.createContext(context);
  vm.runInContext(moduleSource, context, { filename: 'integrated-calls-persistence.js' });
  return windowObject.__callPersistenceHarness;
}

function activeCall(overrides = {}) {
  const now = Date.now();
  return Object.assign({
    id: 'call-persist-001', sessionId: 'session-a', kind: 'video', type: '视频通话',
    direction: 'outgoing', startedAt: now - 30 * 60 * 1000,
    time: now - 30 * 60 * 1000, status: '通话中', duration: 0,
    profile: { myName: '我', partnerName: '对方', myAvatar: '', partnerAvatar: '' },
    eventWritten: false, connectedAt: now - 30 * 60 * 1000, minimized: true
  }, overrides);
}

test('active call snapshot survives a JavaScript/WebView runtime restart and preserves elapsed time', () => {
  const storage = createStorage();
  const first = loadHarness(storage);
  first.setActive(activeCall());
  assert.equal(first.persist('connected'), true);
  const stored = storage.readJSON('CHAT_APP_V3_session-a_callActiveV1');
  assert.equal(stored.version, 1);
  assert.equal(stored.sessionId, 'session-a');
  assert.equal(stored.kind, 'video');
  assert.equal(stored.minimized, true);
  assert.equal(stored.connectedAt, stored.startedAt);

  // A fresh VM simulates a completely recreated WebView/renderer.
  const second = loadHarness(storage);
  assert.equal(second.getActive(), null);
  assert.equal(second.restore('session-a', true), true);
  const restored = second.getActive();
  assert.equal(restored.id, 'call-persist-001');
  assert.equal(restored.kind, 'video');
  assert.equal(restored.minimized, true);
  assert.equal(restored.status, '通话中');
  assert.ok(Date.now() - restored.connectedAt >= 30 * 60 * 1000 - 5000);
});

test('incoming voice calls restore in expanded mode with the original connected timestamp', () => {
  const storage = createStorage();
  const first = loadHarness(storage);
  first.setActive(activeCall({
    id: 'call-incoming-voice', kind: 'voice', type: '语音通话', direction: 'incoming',
    minimized: false, startedAt: Date.now() - 12 * 60 * 1000,
    connectedAt: Date.now() - 11 * 60 * 1000
  }));
  assert.equal(first.persist('incoming-accepted'), true);
  const second = loadHarness(storage);
  assert.equal(second.restore('session-a', true), true);
  const restored = second.getActive();
  assert.equal(restored.kind, 'voice');
  assert.equal(restored.direction, 'incoming');
  assert.equal(restored.minimized, false);
  assert.ok(Date.now() - restored.connectedAt >= 11 * 60 * 1000 - 5000);
});

test('active call snapshots are isolated by chat session', () => {
  const storage = createStorage();
  const first = loadHarness(storage, 'session-a');
  first.setActive(activeCall());
  assert.equal(first.persist('connected'), true);

  const otherSession = loadHarness(storage, 'session-b');
  assert.equal(otherSession.restore('session-b', true), false);
  assert.equal(otherSession.getActive(), null);
  assert.ok(storage.has('CHAT_APP_V3_session-a_callActiveV1'));
});

test('expired or malformed active call snapshots are discarded instead of creating ghost calls', () => {
  const storage = createStorage();
  const harness = loadHarness(storage);
  const stale = activeCall({ savedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 });
  harness.setActive(stale);
  assert.equal(harness.persist('stale-seed'), true);
  const key = 'CHAT_APP_V3_session-a_callActiveV1';
  const snapshot = storage.readJSON(key);
  snapshot.savedAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
  storage.setItem(key, JSON.stringify(snapshot));
  const afterRestart = loadHarness(storage);
  assert.equal(afterRestart.restore('session-a', true), false);
  assert.equal(afterRestart.getActive(), null);
  assert.equal(storage.has(key), false);
});

test('explicit hang-up and failed outgoing calls clear persisted call state', () => {
  const start = moduleSource.indexOf('function completeCall(reason)');
  const end = moduleSource.indexOf('function tick()', start);
  assert.ok(start >= 0 && end > start);
  const ending = moduleSource.slice(start, end);
  assert.match(ending, /clearPersistedActiveCall\(callSessionId\)/);
  assert.match(ending, /function failOutgoing\(code\)[\s\S]*?clearPersistedActiveCall\(callSessionId\)/);
});

test('page visibility and Android host lifecycle trigger persistence and restore', () => {
  assert.match(moduleSource, /document\.addEventListener\('visibilitychange',[\s\S]*?persistActiveCall\('visibility-hidden'\)/);
  assert.match(moduleSource, /window\.addEventListener\('pagehide',[\s\S]*?persistActiveCall\('pagehide'\)/);
  assert.match(moduleSource, /window\.addEventListener\('pageshow',[\s\S]*?resumeActiveCall\('pageshow'\)/);
  assert.match(moduleSource, /function ensureActiveCallTimer\(\)\{if\(!active\)return false;if\(!tickTimer\)tickTimer=setInterval\(tick,500\);tick\(\);return true\}/);
  const java = fs.readFileSync(path.join(__dirname, '..', 'android-apps/app/src/main/java/com/mercyy/transmission/MainActivity.java'), 'utf8');
  assert.match(java, /notifyCallLifecycle\("xiaoshuPersistActiveCall", "android-onPause"\)/);
  assert.match(java, /notifyCallLifecycle\("xiaoshuResumeActiveCall", "android-onResume"\)/);
});
