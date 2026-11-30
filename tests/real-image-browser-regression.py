from pathlib import Path
import base64, json, re
from PIL import Image
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
FIX=Path(__file__).resolve().parent/'fixtures'/'real-images'
html=(ROOT/'index.html').read_text(encoding='utf-8')
fmt=re.search(r'<script id="xiaoshu-image-format-core-v1">([\s\S]*?)</script>',html).group(1)
start=html.index('function optimizeImage(file, maxWidth = 800, quality = 0.7, knownFormatInfo = null) {')
end=html.index('window.updateReplyPreview = function()',start)
optimizer=html[start:end]
files={p.name:base64.b64encode(p.read_bytes()).decode() for p in FIX.iterdir() if p.is_file()}
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-dev-shm-usage'])
 page=browser.new_page()
 page.set_content('<html><body></body></html>')
 page.add_script_tag(content=fmt)
 page.add_script_tag(content='const MAX_IMAGE_SOURCE_SIZE=20*1024*1024; const MAX_IMAGE_SIZE=5*1024*1024;\n'+optimizer+'\nwindow.__prepare=prepareImageForLimit; window.__optimize=optimizeImage;')
 results=[]
 for name,b64 in files.items():
  result=page.evaluate('''async ({name,b64})=>{
    const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
    const mime=({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp'})[name.split('.').pop().toLowerCase()]||'application/octet-stream';
    const file=new File([bytes],name,{type:mime});
    const prepared=await window.__prepare(file,800,.7,5*1024*1024);
    if(!prepared.ok)return {ok:false,reason:prepared.error&&prepared.error.message||'oversize',sourceBytes:file.size};
    const img=new Image(); img.src=prepared.image; await img.decode();
    const c=document.createElement('canvas');c.width=16;c.height=16;const x=c.getContext('2d');x.drawImage(img,0,0,16,16);const d=x.getImageData(0,0,16,16).data;
    let nonBlack=0,alphaMin=255,alphaMax=0;for(let i=0;i<d.length;i+=4){if(d[i]+d[i+1]+d[i+2]>36)nonBlack++;alphaMin=Math.min(alphaMin,d[i+3]);alphaMax=Math.max(alphaMax,d[i+3]);}
    const same=prepared.image===await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file)});
    return {ok:true,sourceBytes:file.size,outputBytes:prepared.outputBytes,mime:prepared.image.slice(5,prepared.image.indexOf(';')),same,nonBlack,alphaMin,alphaMax,width:img.naturalWidth,height:img.naturalHeight};
  }''',{'name':name,'b64':b64})
  result['file']=name;results.append(result)
 # Explicitly simulate a black Canvas export: source should be preserved.
 black_test=page.evaluate('''async ({b64})=>{
  const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));const file=new File([bytes],'large.jpg',{type:'image/jpeg'});
  const original=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file)});
  const black=document.createElement('canvas');black.width=8;black.height=8;const ctx=black.getContext('2d');ctx.fillStyle='#000';ctx.fillRect(0,0,8,8);const blackUrl=black.toDataURL('image/jpeg',.8);
  const originalToDataURL=HTMLCanvasElement.prototype.toDataURL;HTMLCanvasElement.prototype.toDataURL=function(){return blackUrl};
  try{const out=await window.__prepare(file,800,.7,5*1024*1024);return {ok:out.ok,same:out.image===original,outputBytes:out.outputBytes,sourceBytes:file.size};}
  finally{HTMLCanvasElement.prototype.toDataURL=originalToDataURL;}
 }''',{'b64':files['large.jpg']})
 browser.close()
 print(json.dumps({'browser':'Chromium real image decode/Canvas', 'results':results,'blackCanvasFallback':black_test},ensure_ascii=False,indent=2))
 expected={'small.jpg','large.jpg','alpha.png','animated.gif','image.webp','chat-screenshot.png','chat-screenshot-rescreenshot.jpg'}
 assert {r['file'] for r in results}==expected
 assert all(r['ok'] and r['nonBlack']>0 for r in results)
 assert next(r for r in results if r['file']=='large.jpg')['outputBytes'] < next(r for r in results if r['file']=='large.jpg')['sourceBytes']
 assert next(r for r in results if r['file']=='alpha.png')['same'] is True
 assert next(r for r in results if r['file']=='alpha.png')['alphaMin'] < 255
 assert next(r for r in results if r['file']=='alpha.png')['alphaMax'] > 0
 with Image.open(FIX/'animated.gif') as gif:
  assert getattr(gif, 'n_frames', 1) > 1, 'GIF fixture must contain multiple animation frames'
 assert next(r for r in results if r['file']=='animated.gif')['same'] is True
 assert black_test['same'] is True, 'black Canvas output must fall back to original JPEG'
 print('REAL IMAGE BROWSER REGRESSION: PASS')
