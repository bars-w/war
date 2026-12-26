"""Network contract for a cold, nested installation. No continuous rendering needed."""
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import sys
import threading
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1] / "dist"
target = sys.argv[1] if len(sys.argv) > 1 else "web"
server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(SimpleHTTPRequestHandler, directory=root))
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"), args=[
            "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-dev-shm-usage",
            "--disable-gpu-rasterization", "--disable-accelerated-2d-canvas"])
        page = browser.new_page()
        page.set_default_timeout(120000)
        page.add_init_script("window.requestAnimationFrame = () => 1")
        errors, requests, held = [], [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda r: requests.append(urlparse(r.url).path.lstrip("/")))
        def ready():
            page.wait_for_function("!document.querySelector('#preparing') && !document.querySelector('#go').disabled", polling=100)
        def click(selector):
            page.evaluate("s=>document.querySelector(s).click()",selector)
        page.goto(f"http://127.0.0.1:{server.server_port}/{target}/index.html")
        ready()
        page.evaluate("document.fonts.ready")
        page.wait_for_function("Array.from(document.images).every(i=>i.complete)",polling=100)
        assert all(path.startswith(target+"/") for path in requests),requests
        size=sum((root / path).stat().st_size for path in requests)
        print("Cold hangar bytes",size,flush=True)
        assert size<=15_000_000
        assert sum(path.endswith(".glb.gz") for path in requests)==3
        assert not any(key in path for key in ["_Distance", "/maps/", "combat-", "/textures/thalassa-"] for path in requests)
        if target=="web-test":
            assert page.evaluate("document.documentElement.dataset.ready==='true' && !localStorage.length")
        page.route("**/Noel_Lite-*.gz",lambda route: held.append(route))
        with page.expect_request("**/Noel_Lite-*.gz"):
            click("#hero1")
        click("#hero2")
        ready()
        assert len(held)==1
        held.pop().continue_()
        page.wait_for_load_state("networkidle")
        assert page.text_content("#title") == "Айра"
        click("#hero0")
        ready()
        page.route("**/thalassa-*.png",lambda route:route.abort(),times=1)
        click("#go")
        page.wait_for_function("document.querySelector('#retry')?.hidden===false",polling=100)
        assert not page.evaluate("document.querySelector('#menu').hidden")
        click("#retry")
        ready()
        assert page.evaluate("document.querySelector('#menu').hidden")
        assert sum("/textures/thalassa-" in path for path in requests)==2
        assert not any("/textures/city-" in path or "/textures/polar-" in path for path in requests)
        page.keyboard.press("Escape")
        click("#leave")
        ready()
        before=len(requests)
        click("#go")
        ready()
        assert not [path for path in requests[before:] if path.endswith(".gz") or "/textures/" in path]
        assert not errors,errors
        print(target,"loading checks passed",flush=True)
        browser.close()
finally:
    server.shutdown()
    server.server_close()
