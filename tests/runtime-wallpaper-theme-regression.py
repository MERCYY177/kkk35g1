#!/usr/bin/env python3
"""Runtime browser regression for wallpaper file-provider fallback and theme editor startup.

Requires Python Playwright and a Chromium binary. This intentionally simulates Android's
problematic File objects: provider MIME is application/octet-stream and both prefix APIs
return zero bytes, while FileReader.readAsDataURL still returns the real image.
"""
from pathlib import Path
import json
import shutil
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
CHROMIUM = shutil.which("chromium") or shutil.which("chromium-browser") or shutil.which("google-chrome")
if not CHROMIUM:
    raise SystemExit("Chromium not found; install Chromium to run this browser regression")

for filename in ["sticker-core.js", "media-core.js", "custom-font-manager.js", "user-image-pipeline.js"]:
    script = (ROOT / filename).read_text(encoding="utf-8")
    tag = f'<script src="{filename}"></script>'
    if tag not in HTML:
        raise SystemExit(f"Missing external script tag for {filename}")
    HTML = HTML.replace(tag, f'<script data-inlined-for-test="{filename}">\n{script}\n</script>', 1)

SHIM = r"""<script>
(() => {
  const makeStore = () => {
    const values = new Map();
    return {
      getItem: key => values.has(String(key)) ? values.get(String(key)) : null,
      setItem: (key, value) => values.set(String(key), String(value)),
      removeItem: key => values.delete(String(key)),
      clear: () => values.clear(),
      key: index => Array.from(values.keys())[index] || null,
      get length() { return values.size; }
    };
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, value: makeStore() });
  Object.defineProperty(window, 'sessionStorage', { configurable: true, value: makeStore() });
  window.__forceEmptyPrefixRead = false;
  const nativeReadAsArrayBuffer = FileReader.prototype.readAsArrayBuffer;
  FileReader.prototype.readAsArrayBuffer = function(blob) {
    if (window.__forceEmptyPrefixRead) {
      Object.defineProperty(this, 'result', { configurable: true, value: new ArrayBuffer(0) });
      queueMicrotask(() => this.onload && this.onload({ target: this }));
      return;
    }
    return nativeReadAsArrayBuffer.call(this, blob);
  };
})();
</script>"""
HTML = HTML.replace("<head>", "<head>" + SHIM, 1)

FIXTURES = [
    ("small.jpg", "image/jpeg"),
    ("alpha.png", "image/png"),
    ("animated.gif", "image/gif"),
    ("image.webp", "image/webp"),
]

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        headless=True,
        executable_path=CHROMIUM,
        args=["--no-sandbox", "--disable-dev-shm-usage"],
    )
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page_errors = []
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    page.set_content(HTML, wait_until="domcontentloaded", timeout=120000)
    page.wait_for_timeout(6500)

    # The real Settings hub must open Theme Editor without an initialization toast/error.
    page.evaluate("document.getElementById('settings-btn')?.click()")
    page.wait_for_timeout(350)
    page.locator('[data-settings-action="theme"]').click(timeout=8000)
    page.wait_for_timeout(300)
    theme_state = page.evaluate("""() => {
      const modal = document.getElementById('theme-editor-modal');
      const rect = modal && modal.getBoundingClientRect();
      return {
        visible: !!(modal && getComputedStyle(modal).display !== 'none' && rect.width > 0 && rect.height > 0),
        controls: document.getElementById('theme-editor-grid')?.children.length || 0,
        presets: document.querySelectorAll('#theme-color-presets [data-theme]').length,
        failedToast: Array.from(document.querySelectorAll('.toast')).some(node => /初始化失败/.test(node.textContent || ''))
      };
    }""")
    assert theme_state["visible"], f"Theme editor did not become visible: {theme_state}"
    assert theme_state["controls"] >= 20, f"Theme editor controls not initialized: {theme_state}"
    assert theme_state["presets"] == 9, f"Theme presets missing: {theme_state}"
    assert not theme_state["failedToast"], f"Theme editor displayed initialization failure: {theme_state}"
    page.locator('#theme-color-presets [data-theme="purple"]').click(timeout=4000)
    page.wait_for_timeout(250)
    theme_after_click = page.evaluate("document.documentElement.getAttribute('data-color-theme')")
    assert theme_after_click == "purple", f"Theme preset click did not apply: {theme_after_click}"

    # Both wallpaper controllers must be registered; the old TA script called an undefined
    # applyStoredWallpaper() during startup and aborted before registering either function.
    ta_state = page.evaluate("""() => ({
      render: typeof window.TaPhoneApp?.renderCameraWallpaper,
      apply: typeof window.TaPhoneApp?.applyStoredWallpaper
    })""")
    assert ta_state == {"render": "function", "apply": "function"}, f"TA phone wallpaper controller not registered: {ta_state}"

    # Exercise the actual chat-background input with a generic MIME and zero-byte prefix reads.
    upload_results = []
    page.evaluate("window.__forceEmptyPrefixRead = true")
    for filename, mime in FIXTURES:
        blob = (ROOT / "tests" / "fixtures" / "real-images" / filename).read_bytes()
        page.locator("#bg-gallery-input").set_input_files({
            "name": filename,
            "mimeType": "application/octet-stream",
            "buffer": blob,
        })
        page.wait_for_timeout(1000)
        state = page.evaluate("""() => ({
          active: typeof currentChatBackgroundValue === 'string' && currentChatBackgroundValue.startsWith('data:image/'),
          bodyImageClass: document.body.classList.contains('with-background-image'),
          mime: (typeof currentChatBackgroundValue === 'string' && currentChatBackgroundValue.match(/^data:([^;,]+)/)?.[1]) || '',
          count: Array.isArray(savedBackgrounds) ? savedBackgrounds.length : 0,
          latestToast: Array.from(document.querySelectorAll('.toast')).map(node => node.textContent).filter(Boolean).slice(-1)[0] || ''
        })""")
        assert state["active"], f"Chat background upload failed for {filename}: {state}"
        assert state["bodyImageClass"], f"Image background class was not applied for {filename}: {state}"
        upload_results.append({"file": filename, "mime": state["mime"], "count": state["count"]})
    page.evaluate("window.__forceEmptyPrefixRead = false")

    # Exercise the shared lockscreen/TA pipeline with the same failure pattern and generic MIME.
    pipeline_results = []
    for filename, mime in FIXTURES:
        blob = (ROOT / "tests" / "fixtures" / "real-images" / filename).read_bytes()
        encoded = json.dumps(list(blob))
        result = page.evaluate("""async ({bytes, filename}) => {
          const source = new Uint8Array(bytes);
          const file = new File([source], filename, { type: 'application/octet-stream' });
          const nativeSlice = file.slice.bind(file);
          file.slice = function(start, end) {
            const part = nativeSlice(start, end);
            Object.defineProperty(part, 'arrayBuffer', { configurable: true, value: () => Promise.resolve(new ArrayBuffer(0)) });
            return part;
          };
          window.__forceEmptyPrefixRead = true;
          try {
            const prepared = await window.XiaoshuUserImagePipeline.prepareFile(file, { kind: 'wallpaper' });
            return { ok: true, mime: prepared.mime, animated: prepared.animated, width: prepared.width, height: prepared.height };
          } catch (error) {
            return { ok: false, message: error && error.message, code: error && error.code };
          } finally {
            window.__forceEmptyPrefixRead = false;
          }
        }""", {"bytes": json.loads(encoded), "filename": filename})
        assert result.get("ok"), f"Shared wallpaper pipeline failed for {filename}: {result}"
        pipeline_results.append({"file": filename, **result})

    relevant_errors = [error for error in page_errors if "escapeHtml is not defined" in error or "applyStoredWallpaper is not defined" in error]
    assert not relevant_errors, f"Previously observed startup errors still present: {relevant_errors}"
    browser.close()

print(json.dumps({
    "theme_editor": theme_state,
    "theme_after_preset_click": theme_after_click,
    "ta_phone_wallpaper_controller": ta_state,
    "chat_background_uploads": upload_results,
    "shared_wallpaper_pipeline": pipeline_results,
    "relevant_page_errors": relevant_errors,
}, ensure_ascii=False, indent=2))
