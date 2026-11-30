'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'sticker-core.js'), 'utf8');
function loadCore() {
  const context = { Map, Set, String, Math, Object, Array, RegExp, decodeURIComponent, console };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'sticker-core.js' });
  return context.XiaoshuStickerCore;
}

test('40/80/100 large sticker Data URLs are hashed once and cached for repeated pool checks', () => {
  for (const count of [40, 80, 100]) {
    const core = loadCore();
    const pool = Array.from({ length: count }, (_, i) => 'data:image/gif;base64,' + String(i).padStart(3, '0') + 'A'.repeat(96 * 1024));
    const first = pool.map(src => core.stickerId(src));
    assert.equal(core.getStickerIdCacheSize(), count);
    for (let pass = 0; pass < 4; pass++) {
      assert.deepEqual(pool.map(src => core.stickerId(src)), first);
      assert.equal(core.getStickerIdCacheSize(), count, 'repeated lookups must reuse the cached IDs');
    }
  }
});

test('sticker ID cache is bounded and stable IDs remain compatible with historical format', () => {
  const core = loadCore();
  const source = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP';
  const id = core.stickerId(source);
  assert.match(id, /^stk_[a-z0-9]+_[a-z0-9]+_[a-z0-9]+$/);
  assert.equal(core.stickerId(source), id);
  for (let i = 0; i < 5100; i++) core.stickerId('data:image/png;base64,' + i + 'X'.repeat(32));
  assert.ok(core.getStickerIdCacheSize() <= 5000);
  assert.equal(core.stickerId(source), id);
});
