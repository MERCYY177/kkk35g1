from pathlib import Path
import base64, json, re
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FIX = Path(__file__).resolve().parent / 'fixtures' / 'real-images'
html = (ROOT / 'index.html').read_text(encoding='utf-8')
fmt = re.search(r'<script id="xiaoshu-image-format-core-v1">([\s\S]*?)</script>', html).group(1)
strict = re.search(r'<script id="xiaoshu-strict-media-runtime-v1">([\s\S]*?)</script>', html).group(1)
media_core = (ROOT / 'media-core.js').read_text(encoding='utf-8')
pipeline = (ROOT / 'user-image-pipeline.js').read_text(encoding='utf-8')
files = {p.name: base64.b64encode(p.read_bytes()).decode() for p in FIX.iterdir() if p.is_file()}

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox', '--disable-dev-shm-usage'])
    page = browser.new_page()
    page.set_content('<html><body></body></html>')
    page.add_script_tag(content='''window.__mediaStore = new Map(); window.__tamperNextImageWrite = false;
      window.localforage = { __xsStrict: {
        getItem: async key => window.__mediaStore.has(String(key)) ? window.__mediaStore.get(String(key)) : null,
        setItem: async (key,value) => { if(window.__tamperNextImageWrite){window.__tamperNextImageWrite=false;window.__mediaStore.set(String(key),String(value)+'-tampered');}else window.__mediaStore.set(String(key),value); return value; },
        removeItem: async key => {window.__mediaStore.delete(String(key));},
        keys: async () => Array.from(window.__mediaStore.keys())
      }};''')
    page.add_script_tag(content=fmt)
    page.add_script_tag(content=media_core)
    page.add_script_tag(content=strict)
    page.add_script_tag(content=pipeline)

    results = page.evaluate('''async files => {
      const bytesFor = name => Uint8Array.from(atob(files[name]), c => c.charCodeAt(0));
      const typeFor = name => ({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp'})[name.split('.').pop().toLowerCase()] || 'application/octet-stream';
      const make = name => new File([bytesFor(name)], name, {type:typeFor(name)});
      const report = {};
      for (const name of ['small.jpg','large.jpg','alpha.png','animated.gif','image.webp']) {
        const prepared = await window.XiaoshuUserImagePipeline.prepareFile(make(name), {kind:'avatar'});
        const img = new Image(); img.src = prepared.dataUrl; await img.decode();
        const canvas = document.createElement('canvas'); canvas.width=16; canvas.height=16;
        const ctx=canvas.getContext('2d'); ctx.drawImage(img,0,0,16,16);
        const pixels=ctx.getImageData(0,0,16,16).data;
        let visible=0, alphaMin=255, alphaMax=0;
        for(let i=0;i<pixels.length;i+=4){if(pixels[i]+pixels[i+1]+pixels[i+2]>36)visible++;alphaMin=Math.min(alphaMin,pixels[i+3]);alphaMax=Math.max(alphaMax,pixels[i+3]);}
        report[name]={bytes:prepared.bytes, mime:prepared.mime, animated:prepared.animated, sameSource:prepared.dataUrl===await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(make(name));}), visible, alphaMin, alphaMax, width:img.naturalWidth,height:img.naturalHeight};
      }
      const largeWallpaper=await window.XiaoshuUserImagePipeline.prepareFile(make('large.jpg'),{kind:'wallpaper'});
      report.wallpaper={bytes:largeWallpaper.bytes,mime:largeWallpaper.mime};
      const avatar=await window.XiaoshuUserImagePipeline.prepareFile(make('small.jpg'),{kind:'avatar'});
      await window.XiaoshuUserImagePipeline.putVerified('CHAT_APP_V3_test_myAvatar',avatar.dataUrl,{kind:'avatar',maxBytes:420*1024});
      const stored=await window.XiaoshuUserImagePipeline.getVerified('CHAT_APP_V3_test_myAvatar',{kind:'avatar',maxBytes:420*1024});
      report.storage={roundTrip:stored===avatar.dataUrl,keys:Array.from(window.__mediaStore.keys())};
      window.__tamperNextImageWrite=true;
      let verifyRejected=false, verifyCode='';
      try{await window.XiaoshuUserImagePipeline.putVerified('CHAT_APP_V3_tamper_myAvatar',avatar.dataUrl,{kind:'avatar',maxBytes:420*1024});}catch(e){verifyRejected=true;verifyCode=e.code||'';}
      report.corruptWrite={verifyRejected,verifyCode};
      const invalid=new File([new TextEncoder().encode('not an image')],'bad.png',{type:'image/png'});
      let invalidRejected=false;
      try{await window.XiaoshuUserImagePipeline.prepareFile(invalid,{kind:'avatar'});}catch(e){invalidRejected=true;}
      report.invalidFileRejected=invalidRejected;
      const blackOriginal=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(make('small.jpg'));});
      const originalToDataURL=HTMLCanvasElement.prototype.toDataURL;
      const blackCanvas=document.createElement('canvas');blackCanvas.width=8;blackCanvas.height=8;const bctx=blackCanvas.getContext('2d');bctx.fillStyle='#000';bctx.fillRect(0,0,8,8);const blackUrl=originalToDataURL.call(blackCanvas,'image/jpeg',.8);
      HTMLCanvasElement.prototype.toDataURL=function(){return blackUrl;};
      try{const safe=await window.XiaoshuUserImagePipeline.prepareFile(make('small.jpg'),{kind:'avatar'});report.blackCanvas={sourcePreserved:safe.dataUrl===blackOriginal,bytes:safe.bytes};}
      finally{HTMLCanvasElement.prototype.toDataURL=originalToDataURL;}
      return report;
    }''', files)
    browser.close()

print(json.dumps({'browser':'Chromium real Image.decode + Canvas + IndexedDB adapter verification','results':results}, ensure_ascii=False, indent=2))
assert all(results[name]['bytes'] > 0 for name in ['small.jpg','large.jpg','alpha.png','animated.gif','image.webp'])
assert all(results[name]['visible'] > 0 for name in ['small.jpg','large.jpg','alpha.png','animated.gif','image.webp'])
assert results['large.jpg']['bytes'] <= 420 * 1024
assert results['animated.gif']['animated'] is True and results['animated.gif']['sameSource'] is True
assert results['alpha.png']['alphaMin'] < 255 and results['alpha.png']['alphaMax'] > 0
assert results['wallpaper']['bytes'] <= 2600 * 1024
assert results['storage']['roundTrip'] is True
assert results['corruptWrite']['verifyRejected'] is True and results['corruptWrite']['verifyCode'] == 'VERIFY_FAILED'
assert results['invalidFileRejected'] is True
assert results['blackCanvas']['sourcePreserved'] is True
print('USER IMAGE BROWSER REGRESSION: PASS')
