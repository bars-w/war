"""Check the production web build over local HTTP."""
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import functools
import shutil
import threading
import os
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
handler = functools.partial(SimpleHTTPRequestHandler, directory=root / "dist/web")
server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"), args=[
            "--disable-gpu-rasterization","--disable-accelerated-2d-canvas","--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-dev-shm-usage"])
        page = browser.new_page(viewport={"width":1366,"height":768})
        page.set_default_timeout(120000)
        errors = []
        def catch(error):
            print(str(error)[:350],flush=True)
            errors.append(str(error))
        page.on("pageerror",catch)
        page.on("console",lambda msg: catch(msg.text) if msg.type=="error" else None)
        page.add_init_script("""{
         const real=requestAnimationFrame.bind(window);
         let next;
         window.requestAnimationFrame=f=>{next=f};
         window.draw=()=>new Promise(resolve=>real(t=>{next(t);real(()=>resolve(true))}));
         const NativeAudio=window.AudioContext;
         window.songs=[];
         window.audible=key=>songs.some(el=>!el.paused && el.currentTime>0 && el.src.includes("/"+key+"-"));
         window.AudioContext=class extends NativeAudio {constructor(...a){super(...a);window.audioTest=this;}
           createMediaElementSource(el){songs.push(el);return super.createMediaElementSource(el)}
           createBufferSource(){const node=super.createBufferSource();const start=node.start.bind(node);
             node.start=(...args)=>{
               if(node.buffer?.duration>65&&node.buffer.numberOfChannels===1)window.spritePlayed=true;
               if(node.loop && node.buffer?.numberOfChannels===2) window.scenes=(window.scenes||0)+1;return start(...args)};return node}
         };
        }""")
        page.goto("http://127.0.0.1:%s/index.html" % server.server_port,timeout=140000)
        page.wait_for_selector("#preparing",state="detached")
        assert [page.text_content("#hero"+str(h)+" b") for h in range(4)]==["Селин","Ноэль","Айра","Рен"]
        def draw():
            page.wait_for_function("!document.querySelector('#go').disabled",polling=100)
            page.evaluate("draw()")
            assert not errors, errors
        def click(css):
            page.locator(css).click(timeout=60000)
            page.wait_for_function("!document.querySelector('#go').disabled",polling=100)
        def shot(name):
            if os.environ.get("SECTOR_SHOTS"):
                page.wait_for_timeout(500)
                page.screenshot(path=str(Path(os.environ["SECTOR_SHOTS"])/(name+".jpg")),quality=94,animations="disabled")
            print(name,flush=True)
        def modal():
            assert page.evaluate("()=>{const box=document.querySelector('#box');return box.scrollHeight<=box.clientHeight+1}")
        draw()
        assert page.evaluate("document.querySelector('#go').disabled===false")
        assert not page.evaluate("performance.getEntriesByType('resource').some(e=>e.name.endsWith('.mp3'))")
        shot("main")
        assert "небесный рубеж" in page.inner_text("#rules").lower()
        for h in [1,3]:
            click("#hero"+str(h))
            draw()
            shot("hero"+str(h))
        click("#hero2")
        assert not page.locator("#basic").is_checked()
        previous=page.locator("#sidearms img").first.get_attribute("src")
        draw()
        shot("base-finish")
        click("#basic")
        assert page.locator("#basic").is_checked()
        assert page.locator("#sidearms img").first.get_attribute("src")!=previous
        draw()
        shot("hangar")
        click("#inspect")
        click("#framing button:nth-child(3)")
        draw()
        shot("inspect")
        click("#inspect")
        click("#trial")
        modal()
        shot("course")
        click("#startRun")
        page.keyboard.down("d")
        draw()
        page.keyboard.up("d")
        shot("run")
        page.keyboard.press("t")
        draw()
        page.keyboard.press("Escape")
        assert "ЗАБЕГ" in page.inner_text("#modalTitle").upper()
        click("#leave")
        assert page.locator("#go").is_visible()
        click("#sidearms button:nth-child(2)")
        assert page.locator("#family").input_value()=="4"
        click("#close")
        click("#sidearms button:nth-child(4)")
        page.locator("#findItem").fill("260000")
        modal()
        shot("compare")
        click("#equip")
        assert "пулемёт" in page.inner_text("#sidearms button:nth-child(4)").lower()
        click("#arsenal")
        assert page.inner_text("#found")=="385 из 1984"
        page.select_option("#group",label="Все предметы")
        assert page.inner_text("#found")=="1984 из 1984"
        click("#close")
        click("#locker")
        for item in ["140001","120016","130006","150001","180001","190001","510000"]:
            socket=item[:2] if item=="510000" else item[:3]
            click("#socket-s"+socket)
            page.locator("#findItem").fill(item)
            if item=="140001":
                shot("armor")
            click("#equip")
        assert "Кобра" in page.inner_text("#worn")
        shot("locker")
        modal()
        click("#socket-s50")
        page.keyboard.press("Escape")
        assert page.locator("#worn").is_visible()
        click("#finishLocker")
        click("#wristId")
        click("#models")
        click("#backDialog")
        click("#close")
        click("#editName")
        page.locator("#callsign").fill("Орион")
        click("#finishKit")
        assert page.inner_text("#editName")=="Орион"
        draw()
        shot("equipped")
        click("#medals")
        assert page.locator("#badges section").count()==10
        click("#aw1")
        assert page.locator("#badges section").count()==25
        click("#close")
        click("#presets")
        click("#save0")
        click("#close")
        click("#nav button:nth-child(2)")
        click("#schoolButton")
        click("#classSkill0")
        shot("skills")
        click("#doneClass")
        click("#brand")
        click("#nav button:nth-child(3)")
        draw()
        page.locator("#item1").focus()
        assert "Щит" in page.inner_text(".fitTip")
        page.locator("#item0").hover()
        assert "Здоровье" in page.inner_text(".fitTip")
        page.locator("#item1").blur()
        assert "Здоровье" in page.inner_text(".fitTip")
        assert page.evaluate("""() => document.querySelector(".fitTip").getBoundingClientRect().bottom
            <= document.querySelector("#rotate").getBoundingClientRect().top""")
        shot("shop")
        click("#nav button:nth-child(4)")
        shot("jobs")
        click("#brand")
        click("#settings")
        modal()
        assert page.locator("#track option").count()==6
        page.wait_for_function("window.spritePlayed && audible('aurora')",polling=100,timeout=14000)
        page.select_option("#track","parallax")
        page.wait_for_function("audible('parallax')",polling=100,timeout=9000)
        click("#sound")
        page.wait_for_function("songs.every(el=>el.paused)",polling=100,timeout=9000)
        click("#sound")
        page.wait_for_function("audible('parallax')",polling=100,timeout=9000)
        shot("sound")
        click("#showHelp")
        modal()
        shot("help")
        click("#backDialog")
        assert page.locator("#quality").is_visible()
        assert page.evaluate("Boolean(window.audioTest)")
        click("#close")
        click("#modePicker")
        click("#stage0")
        shot("modes")
        modal()
        click("#mode-survival")
        click("#rules")
        page.mouse.move(10,10)
        assert page.locator("#maps img").count()==1
        assert page.locator("#maps .tactics").is_visible()
        assert page.locator("#maps .tactics").evaluate("el=>getComputedStyle(el).opacity==='1'")
        page.wait_for_function("Array.from(document.querySelectorAll('#maps img')).every(img=>img.naturalWidth>=1000)",polling=100)
        shot("maps")
        modal()
        click("#map-ridge")
        profile='JSON.parse(localStorage.getItem("sector07.career.v13"))'
        before=page.evaluate(profile)
        page.reload()
        page.wait_for_selector("#preparing",state="detached")
        after=page.evaluate(profile)
        assert before==after and after["training"][0][0]==1
        for mode in ["survival","crystal3","team3","annihilation","duel","artifact","team","crystal","domination"]:
            level="ridge"
            click("#modePicker")
            click("#mode-"+mode)
            click("#rules")
            click("#map-"+level)
            click("#go")
            page.keyboard.down("z")
            page.keyboard.press("4")
            draw()
            page.keyboard.up("z")
            assert page.evaluate("document.querySelector('#menu').hidden")
            if mode=="survival":
                page.wait_for_function("audible('slipstream')",polling=100,timeout=9000)
                shot("survival")
                page.keyboard.down("Tab")
                draw()
                shot("score")
                page.keyboard.up("Tab")
            if mode=="crystal3":
                page.keyboard.down("m")
                draw()
                page.mouse.click(310,492)
                draw()
                shot("raid")
                page.keyboard.up("m")
            if mode=="domination":shot(level)
            print("Passed",mode,level,flush=True)
            page.keyboard.press("Escape")
            click("#leave")
        assert page.evaluate("window.scenes===9")
        page.add_init_script('Object.defineProperty(window,"localStorage",{get(){throw new Error("storage disabled")}})')
        page.reload()
        page.wait_for_selector("#preparing",state="detached")
        assert "ЗАХВАТ" in page.inner_text("#modePicker").upper()
        assert "ШТУРМОВИК" in page.inner_text("#roleChange").upper()
        assert not errors,errors
        print("Browser checks passed",flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
