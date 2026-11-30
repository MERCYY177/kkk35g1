'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function between(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `missing source region: ${start}`);
  return html.slice(a, b);
}

test('TA phone collection parses image and text content once per item and reuses the projection', () => {
  const module = between('<script id="xiaoshu-ta-phone-collections-v2-js">', '</script>');
  assert.match(module, /function inspectCollectionItem\(item\)/);
  assert.match(module, /prepared=raw\.map\(inspectCollectionItem\)/);
  assert.match(module, /collectItemHTML\(entry,type\)/);
  assert.doesNotMatch(module, /function hasVisibleContent\(/);
});

test('TA phone moments precomputes post projections and yields DOM rendering in bounded batches', () => {
  const module = between('<script id="xiaoshu-ta-phone-moments-v1-js">', '</script>');
  assert.match(module, /function inspectMoment\(p\)/);
  assert.match(module, /prepared=raw\.map\(inspectMoment\)/);
  assert.match(module, /cursor\+20/);
  assert.match(module, /setTimeout\(appendBatch,16\)/);
  assert.match(module, /xiaoshu-ta-phone-page-change/);
});

test('TA phone album uses lazy image decode and yields DOM creation in batches', () => {
  const module = between('<script id="xiaoshu-ta-phone-controller-v3-js">', '</script>');
  assert.match(module, /img\.loading='lazy'/);
  assert.match(module, /img\.decoding='async'/);
  assert.match(module, /cursor\+24/);
  assert.match(module, /albumRenderGeneration/);
});

test('SMS entry has a single refresh owner when mounted into the TA phone', () => {
  const module = between('window.xiaoshuOpenStatsInTaPhone=async function(host){', 'window.xiaoshuOpenStatsThroughTaPhone=function(){');
  assert.equal((module.match(/refreshData\(/g) || []).length, 0);
  assert.match(module, /await window\.switchStatsTab\('stats'\)/);
});

test('call records remain normalized, de-duplicated, cached and capped at 100', () => {
  const module = between('function normalizeRecords(raw)', 'function saveRecords(sessionId,list)');
  assert.match(module, /seen\[x\.id\]/);
  assert.match(module, /slice\(0,100\)/);
  assert.match(module, /function recordsFor\(sessionId\)/);
  assert.match(module, /recordCache\[sessionId\]/);
});


test('Chat 2 sticker renderer yields batches and invalidates queued/in-flight work on close', () => {
  const start = html.indexOf('function startSharedStickerLoad(img){');
  const end = html.indexOf('function scheduleHisStickerReply', start);
  assert.ok(start >= 0 && end > start);
  const module = html.slice(start, end);
  assert.match(module, /sharedStickerRenderTimer=setTimeout/);
  assert.match(module, /generation!==sharedStickerLoadGeneration/);
  assert.match(module, /sharedStickerLoadQueue=\[\]/);
  assert.match(module, /sharedStickerActiveLoads=0/);
  assert.match(module, /function resumeSharedStickerLoads\(\)/);
  assert.ok(module.includes('if(generation===sharedStickerLoadGeneration&&img.isConnected)'));
});
