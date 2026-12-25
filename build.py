import re,shutil,os,base64
R=os.path.dirname(os.path.abspath(__file__))+'/'; import json; V=json.load(open(R+'package.json',encoding='utf8'))['version']; h=open(R+'web/page.html',encoding='utf8').read()
def rep(a,b,n=1):
    global h
    c=h.count(a); assert c==n,(a[:80],c); h=h.replace(a,b)
rep("  main.innerHTML = ({ dash: viewDash","  main.innerHTML = (window.GBX ? (v => GBX.wrap(S.view, v)) : (v => v))(({ dash: viewDash")
rep("set: viewSet, shop: viewShop })[S.view]();","set: viewSet, shop: viewShop })[S.view]());")
rep("window.__gb = { S, C };","window.__gb = { S, C, Store, esc, eur, toast, render, st, accByName, upsertTx, saveMonths, saveSettings, rebuild, goReview, closeSheet };")
# own writes are consistent with this device's store at once, so only pending ones may override it
rep("if (!r.pending && Date.now() - r.doneAt > 20000)","if (!r.pending)")
rep("settings: st(), tx: S.all }, null, 1)","settings: st(), tx: S.all, extra: window.GBX ? GBX.extra() : undefined }, null, 1)")
rep("  await saveSettings(); await saveMonths([...old, ...Object.keys(S.months)]);","  await saveSettings(); await saveMonths([...old, ...Object.keys(S.months)]); if (window.GBX && b.extra) await GBX.restoreExtra(b.extra);")
for a,b in [("'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'","'lib/xlsx.js'"),("'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'","'lib/pdf.js'"),("'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'","'lib/pdf.worker.js'")]: rep(a,b)
h=h.replace('클라우드 저장 · 모든 기기에서 동기화','이 기기에 저장 · 구글 드라이브로 맞춤')
h=h.replace('거래는 이 앱의 비공개 저장소에 보관되어 PC와 휴대폰에서 같은 내용을 봅니다.','거래는 이 기기 안에 저장되고, 구글 드라이브나 같은 와이파이를 거쳐 다른 앱과 맞춥니다.')
rep('메일을 읽을 수 없습니다. Claude 앱에서 열거나, 영수증을 직접 올려 주세요.','메일을 읽을 수 없습니다. 영수증을 직접 올려 주세요.')
for a,b in [('Claude에게 골라','AI에게 골라'),('Claude가 영수증을','AI가 영수증을'),('Claude가 사진을','AI가 사진을'),('Claude가 읽었습니다','AI가 읽었습니다'),('Claude가 고른','AI가 고른'),('Claude가 답하지','AI가 답하지')]: assert a in h,a; h=h.replace(a,b)
v=re.search(r'<footer class="ver"[\s\S]*?</footer>',h).group(0); h=h.replace(v,'<footer class="ver" id="appVer"><span class="num">우리집 가계부 앱 '+V+'</span></footer>')
# mail button: no mail access outside Claude
h=re.sub(r'<button class="btn" data-act="shopGmail"[^\n]*</button>\n','',h,1); assert 'data-act="shopGmail"' not in h
# Drive: the app has its own screen and adapter for it
a=h.index('/* ---------- Google Drive sync with the PC and phone apps'); b=h.index('render();\nStore.init();\nwindow.__gb'); h=h[:a]+h[b:]; rep('    ${gdPanel()}\n','')
css=open(R+'src/gbx.css').read(); csp='<meta http-equiv="Content-Security-Policy" content="default-src \'self\' data: blob:; script-src \'self\' \'unsafe-inline\' \'unsafe-eval\' blob:; style-src \'self\' \'unsafe-inline\'; font-src \'self\' data:; img-src \'self\' data: blob: https:; connect-src \'self\' blob: data:; worker-src \'self\' blob:; object-src \'none\'; base-uri \'none\'; form-action \'none\'">'
rep('<!doctype html><html><head><meta charset=utf8>','<!doctype html><html lang="ko"><head><meta charset=utf8>'+csp+'<script>window.GB_VERSION="'+V+'"</script><script src="lib/shim.js"></script>')
i=h.rindex('</script>')+9; h=h[:i]+'\n<style>'+css+'</style><script src="lib/jsqr.js"></script><script src="lib/qr.js"></script><script src="lib/gbx.js"></script>'+h[i:]
rep('<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.css">','<style>@font-face{font-family:"Pretendard Variable";font-weight:45 920;font-display:swap;src:url(lib/pretendard.woff2) format("woff2")}</style>')
W=R+'www/'; shutil.rmtree(W,ignore_errors=True); os.makedirs(W+'lib'); open(W+'index.html','w',encoding='utf8').write(h)
M=R+'node_modules/'
for s,d in [(R+'src/shim.js','shim.js'),(R+'src/gbx.js','gbx.js'),(M+'xlsx/dist/xlsx.full.min.js','xlsx.js'),(M+'pdfjs-dist/build/pdf.min.js','pdf.js'),(M+'pdfjs-dist/build/pdf.worker.min.js','pdf.worker.js'),(M+'jsqr/dist/jsQR.js','jsqr.js'),(M+'pretendard/dist/web/variable/woff2/PretendardVariable.woff2','pretendard.woff2')]: shutil.copy(s,W+'lib/'+d)
P=json.load(open(R+'pc/package.json',encoding='utf8')); P['version']=V; json.dump(P,open(R+'pc/package.json','w',encoding='utf8'),ensure_ascii=False,indent=2)
shutil.rmtree(R+'pc/www',ignore_errors=True); PC=R+'pc/www'
import glob; q=[p for p in glob.glob(M+'qrcode-generator/dist/*') ]
q=[p for p in q if p.endswith('qrcode.js')][0]; shutil.copy(q,W+'lib/qr.js')
m=re.search(r"I512 = 'data:image/png;base64,([^']+)'",h); open(R+'icon.png','wb').write(base64.b64decode(m.group(1)))
shutil.copytree(W,PC); print('page built, version',V)
