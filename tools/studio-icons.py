"""Regenerate transparent character and equipment thumbnails with the game's shader."""
import base64
import functools, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import pathlib
import shutil
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

script = """
import { build } from 'esbuild';
import { embeddedStudio } from './tools/embed-studio.js';
const code = await build({entryPoints:['tools/studio-icons.js'],bundle:true,format:'iife',write:false,minify:true});
process.stdout.write('<!doctype html><body>'+embeddedStudio()+'<script>'+code.outputFiles[0].text+'</script>');
"""
with tempfile.TemporaryDirectory(dir=".") as temp, sync_playwright() as pw:
    path=pathlib.Path(temp).resolve()/"icons.html"
    with path.open('wb') as f:
        subprocess.run(["node","--input-type=module","-e",script],stdout=f,check=True)
    browser=pw.chromium.launch(executable_path=shutil.which("chromium"),args=[
        "--enable-unsafe-swiftshader","--use-angle=swiftshader","--disable-dev-shm-usage"])
    page=browser.new_page()
    page.on("pageerror", lambda e: print(e))
    page.on("console", lambda m: print(m.text[:400]) if m.type=="error" else None)
    server=ThreadingHTTPServer(("127.0.0.1",0),functools.partial(SimpleHTTPRequestHandler,directory=temp))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    page.goto(f"http://127.0.0.1:{server.server_port}/icons.html")
    server.shutdown()
    page.evaluate("window.iconsReady")
    for key in page.evaluate("iconIds"):
        png=page.evaluate("id=>iconFor(id)",key).split(",")[1]
        pathlib.Path("art/studio",key+".png").write_bytes(base64.b64decode(png))
    browser.close()
