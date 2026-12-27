"""Check the production web build over local HTTP."""
import os, threading, functools, shutil
from pathlib import Path
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
output=os.environ.get("SECTOR_SHOTS")
server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(SimpleHTTPRequestHandler,directory=root/'dist/web'))
threading.Thread(target=server.serve_forever,daemon=True).start()
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=shutil.which("chromium"),args=[
            "--disable-gpu-rasterization","--disable-accelerated-2d-canvas","--enable-unsafe-swiftshader","--use-angle=swiftshader","--disable-dev-shm-usage"])
        page=browser.new_page(viewport={"width":1366,"height":768})
        page.set_default_timeout(120000)
        errors=[]
        page.on("pageerror",lambda e: errors.append(str(e)))
        page.on("console",lambda msg:errors.append(msg.text) if msg.type=="error" else None)
        page.add_init_script("""{
          let tick,now;
          const frame=requestAnimationFrame.bind(window);
          window.requestAnimationFrame=f=>{tick=f};
          window.stepGame=async(count)=>{
            now??=performance.now();
            for(let i=0;i<count;i++)tick(now+=120);
            await new Promise(resolve=>frame(()=>frame(()=>resolve(true))));
          }
        }""")
        page.goto(f"http://127.0.0.1:{server.server_port}/index.html")
        page.wait_for_selector("#preparing",state="detached")

        def click(s):
            page.evaluate("s=>document.querySelector(s).click()",s)
            page.wait_for_function("!document.querySelector('#go').disabled",polling=100)
        def draw(name,count=1):
            page.wait_for_function("!document.querySelector('#go').disabled",polling=100)
            page.evaluate("stepGame("+str(count)+")")
            assert not errors,errors
            assert not page.locator('#go').is_disabled()
            if output:
                page.screenshot(path=str(Path(output)/(name+'.jpg')),quality=95)
            print(name,flush=True)
        draw("lobby")
        click("#inspect")
        click("#poses button:nth-child(5)")
        draw("wings",12)
        click("#inspect")
        click("#hero1")
        click("#inspect")
        click("#poses button:nth-child(6)")
        draw("wall",15)
        click("#inspect")
        click("#hero2")
        page.keyboard.press("2")
        draw("pistol",2)
        click("#inspect")
        click("#poses button:nth-child(5)")
        draw("dash",8)
        click("#inspect")
        page.keyboard.press("3")
        click("#inspect")
        click("#poses button:nth-child(3)")
        draw("strike",2)
        click("#inspect")
        click("#hero3")
        page.keyboard.press("4")
        click("#inspect")
        draw("rifle")
        click("#poses button:nth-child(4)")
        assert page.locator("#poses button.on").inner_text().lower()=="перезарядка"
        draw("reload",6)
        click("#poses button:nth-child(5)")
        draw("lift",14)
        click("#poses button:nth-child(2)")
        draw("run",3)
        click("#poses button:nth-child(3)")
        draw("burst",5)
        click("#inspect")
        click("#hero0")
        click("#go")
        assert page.evaluate("document.querySelector('#menu').hidden")
        page.keyboard.down("g")
        page.keyboard.down("f")
        page.mouse.move(1100,360)
        page.mouse.down()
        draw("deploy")
        page.keyboard.up("g")
        page.keyboard.up("f")
        page.keyboard.down("d")
        draw("fight",4)
        page.keyboard.down("Space")
        draw("flight",4)
        page.keyboard.up("Space")
        page.keyboard.up("d")
        page.mouse.up()
        page.keyboard.press("Escape")
        click("#leave")
        draw("return")
        assert not errors,errors
        browser.close()
finally:
    server.shutdown()
    server.server_close()
