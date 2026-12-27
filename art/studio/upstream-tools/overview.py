"""Set OUTPUT to save a single orthographic diagram of the station."""
from pathlib import Path
import tempfile,threading,functools,shutil,subprocess,base64,os
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as work:
    subprocess.run(["node","tools/prepare.js"],cwd=root,check=True)
    shutil.copytree(root/".generated/public/assets",Path(work)/"assets")
    job=Path(work)/'preview.js'
    subprocess.run([str(root/"node_modules/.bin/esbuild"), "tools/overview.js", "--bundle","--minify","--outfile="+str(job)],cwd=root,check=True)
    (Path(work)/"index.html").write_text('<link rel="icon" href="data:,"><style>body{margin:0}canvas{position:absolute;width:100vw;height:100vh;top:0;left:0}</style><body><canvas id="world"></canvas><canvas id="hud" width="1280" height="720"></canvas><select id="quality" hidden><option value="high" selected>Max</option></select><div id="turntable"></div><div id="poses"></div><div id="framing"></div><script src="preview.js"></script></body>')
    server=ThreadingHTTPServer(("127.0.0.1",0),functools.partial(SimpleHTTPRequestHandler,directory=work))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as pw:
            b=pw.chromium.launch(executable_path=shutil.which("chromium"),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage'])
            page=b.new_page(viewport={"width":1280,"height":720})
            errors=[]
            page.on('pageerror',lambda e: errors.append(str(e)))
            page.on('console',lambda msg:errors.append(msg.text) if msg.type=='error' else None)
            page.goto('http://127.0.0.1:%s/'%server.server_port,timeout=140000)
            page.evaluate("window.ready")
            encoded=page.evaluate("atlas()")
            assert not errors,str(errors)[:1100]
            Path(os.environ["OUTPUT"]).write_bytes(base64.b64decode(encoded.split(',')[1]))
            b.close()
    finally:
        server.shutdown()
        server.server_close()
