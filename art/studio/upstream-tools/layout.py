"""Check the production web build over local HTTP."""
from pathlib import Path
import shutil
from playwright.sync_api import sync_playwright

from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
import functools,threading
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(("127.0.0.1",0),functools.partial(SimpleHTTPRequestHandler,directory=root/"dist/web"))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"),
        args=['--disable-gpu-rasterization','--disable-accelerated-2d-canvas','--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage'])
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("response", lambda r: errors.append(r.url) if not r.ok else None)
    page.add_init_script('window.requestAnimationFrame = () => 1')
    page.evaluate("() => {window.requestAnimationFrame = () => 1}")
    page.goto(f"http://127.0.0.1:{server.server_port}/",timeout=130000)
    page.wait_for_function("!document.getElementById('preparing')",polling=100,timeout=120000)
    page.evaluate("document.fonts.ready")
    for w,h in [(1280,720),(1366,768),(1440,900),(1920,1080),(1024,768)]:
        page.set_viewport_size({"width":w,"height":h})
        found=page.evaluate("""() => {
          const $=s=>document.querySelector(s), click=s=>$(s).click(), errors=[];
          const check=(name)=>{
            const box=$('#box');
            if(box.clientWidth+1<box.scrollWidth || box.clientHeight+1<box.scrollHeight)errors.push([name,box.clientWidth,box.scrollWidth,box.clientHeight,box.scrollHeight]);
          };
          const inside=(selector)=>{
            const r=$(selector).getBoundingClientRect(), main=$('main').getBoundingClientRect();
            if(r.left<main.left-1 || r.right>main.right+1 || r.top<main.top-1 || r.bottom>main.bottom+1 || !r.width)errors.push(selector)
          };
          click('#brand');
          for(const hero of [0,2,3,1,0]){
            click('#hero'+hero)
            for(const s of ['#title','#roster','#loadout','#roleChange','#help','#settings','#go','#trial','#modePicker','#rules'])inside(s);
            if($('#roleChange').scrollWidth>$('#roleChange').clientWidth+1)errors.push('role'+hero);
          }
          if($('#go').disabled)errors.push('WebGL');
          for(const s of ['#trial','#settings','#help','#medals','#locker','#modePicker','#rules','#roleChange','#presets','#wristId','#deviceId']){
            click(s);check(s);
            if(s==='#rules'){
               const cards=document.querySelectorAll('#maps button');
               if(cards.length!==1)errors.push('map count');
               for(const c of cards){
                const row=c.getBoundingClientRect(), image=c.querySelector('.location').getBoundingClientRect();
                const tag=c.querySelector('small'), copy=c.querySelector('span');
                if(image.height<row.height*.90||copy.scrollHeight>c.clientHeight+1)errors.push(c.id);
                if(tag.textContent && tag.getBoundingClientRect().top<row.top)errors.push('badge '+c.id);
               }
            }
            click('#close');
          }
          for(const id of [3,2,0]){
            click('#roleChange');click('#role'+id);click('#learnNow');click('#schoolButton');check('skills'+id);
            if(id===3 && !$('#schools').innerText.includes('Разряд'))errors.push('root');
            if(id===2 && !$('#schools').innerText.includes('Контузия'))errors.push('stun');
            click('#close');click('#brand');
          }
          for(let i=0;i<8;i++){
            click('#nav button:nth-child('+(i+1)+')');
            const board=$('#base > article:not([hidden])'), r=board.getBoundingClientRect();
            if(board.scrollHeight>board.clientHeight+1||board.scrollWidth>board.clientWidth+1)errors.push('scroll: '+board.id);
            for(const e of board.querySelectorAll('button,h2,h3,.meta-card')){
              const b=e.getBoundingClientRect();
              if(b.width && (b.bottom>r.bottom+2||b.top<r.top-2||b.right>r.right+2||b.left<r.left-2))errors.push('outside: '+board.id+' '+e.textContent.slice(0,20));
            }
          }
          click('#brand');
          return errors
        }""")
        print(w,h,found,flush=True)
        if found:
            errors.append((w,h,found))
    browser.close()
    assert not errors,errors

server.shutdown()
server.server_close()
