"""Career UI regression: fixed layout, real controls, persistence and reward claims."""
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import functools, threading, shutil
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass
server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=root/"dist/web"))
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"), args=[
            "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-dev-shm-usage"])
        page = browser.new_page(viewport={"width":1440,"height":900})
        page.add_init_script("window.requestAnimationFrame = () => 1")
        errors=[]
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{server.server_port}/", timeout=140000)
        page.wait_for_selector("#preparing", state="detached", timeout=120000)
        # Simulate the persisted outcome of prior eligible matches. Domain tests
        # separately execute settlement, time accumulation and duplicate rejection.
        key="sector07.career.v14"
        page.evaluate("""key=>{
            const p=JSON.parse(localStorage.getItem(key));
            p.meta.seconds=1080;p.meta.components=160;p.meta.crystals=50;
            p.meta.season.xp=500;p.meta.daily.progress[0]=1;
            localStorage.setItem(key,JSON.stringify(p));
        }""",key)
        page.reload()
        page.wait_for_selector("#preparing",state="detached",timeout=120000)
        def click(s): page.locator(s).click(timeout=15000)
        def tab(n): click(f"#nav button:nth-child({n})")
        def profile(): return page.evaluate("k=>JSON.parse(localStorage.getItem(k))",key)
        tab(6);click("#openCrate");assert page.locator("#dropDone").is_visible()
        click("#dropDone")
        assert profile()["meta"]["seconds"]==0 and len(profile()["meta"]["owned"])==11
        tab(5)
        assert page.locator('#weaponFamily option[value="1"]').is_disabled()
        tab(1);click("#roleChange")
        assert page.locator("#roleGrid button").count()==5
        assert page.locator("#roleFree").count()==0
        click("#role1");tab(5)
        page.select_option("#weaponFamily","1");click('[data-craft="299111"]')
        click('[data-equip="299111"]')
        assert profile()["kit"]["models"][1]==299111 and profile()["meta"]["components"]==0
        tab(1);click("#roleChange");click("#role0");click("#wristId")
        assert page.locator("#family1").is_disabled() and page.locator("#family0").is_enabled()
        click("#close");tab(5)
        assert page.locator('#weaponFamily option[value="1"]').is_disabled()
        assert profile()["kit"]["models"][1]==299111 and profile()["role"]==0
        tab(7);click('[data-tier="1"]');assert 1 in profile()["meta"]["season"]["claimed"]
        tab(4);click('[data-contract="0"]');assert profile()["meta"]["daily"]["claimed"][0]
        tab(3);click('[data-buy="12"]');assert 12 in profile()["owned"] and profile()["meta"]["crystals"]==0
        page.reload()
        page.wait_for_selector("#preparing",state="detached",timeout=120000)
        assert profile()["kit"]["models"][1]==299111
        for w,h in [(1440,900),(844,390),(390,844),(360,640)]:
            page.set_viewport_size({"width":w,"height":h})
            for n in range(1,9):
                tab(n)
                if n==3: click('[data-shop="1"]')
                if n==5: click('[data-slot="3"]')
                bad=page.evaluate("""()=>{
                    const board=document.querySelector('#base > article:not([hidden])'),r=board.getBoundingClientRect();
                    const errors=[];
                    if(board.scrollHeight>board.clientHeight+1||board.scrollWidth>board.clientWidth+1)errors.push('scroll: '+board.id);
                    for(const e of board.querySelectorAll('button,h2,h3,.meta-card')){
                      if(!e.getClientRects().length)continue;
                      const b=e.getBoundingClientRect();
                      if(b.bottom>r.bottom+2||b.top<r.top-2||b.right>r.right+2||b.left<r.left-2)errors.push(e.textContent.slice(0,30));
                    }
                    if(document.body.scrollHeight>innerHeight+1||document.body.scrollWidth>innerWidth+1)errors.push('body scroll');
                    return errors;
                }""")
                assert not bad,(w,h,n,bad)
            print("Career layout",w,h,"OK",flush=True)
        assert not errors,errors
        browser.close()
finally:
    server.shutdown()
    server.server_close()
