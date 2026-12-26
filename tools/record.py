"""Set OUTPUT to record an 11 second silent game sequence at 15 fps."""
from pathlib import Path
import tempfile,threading,functools,shutil,subprocess,base64,os
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as work:
    job=Path(work)/'preview.js'
    subprocess.run([str(root/"node_modules/.bin/esbuild"), "tools/record.js", "--bundle","--loader:.png=dataurl","--minify","--outfile="+str(job)],cwd=root,check=True)
    studio=subprocess.check_output(["node","--input-type=module","-e","import {embeddedStudio} from './tools/embed-studio.js';process.stdout.write(embeddedStudio())"],cwd=root,text=True)
    (Path(work)/"index.html").write_text('<link rel="icon" href="data:,"><style>body{margin:0}canvas{position:absolute;width:100vw;height:100vh;top:0;left:0}</style><body>'+studio+'<canvas id="world"></canvas><canvas id="hud" width="1280" height="720"></canvas><select id="quality" hidden><option value="high" selected>Max</option></select><div id="turntable"></div><div id="poses"></div><div id="framing"></div><script src="preview.js"></script></body>')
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
            frames=Path(os.environ["OUTPUT"])
            frames.mkdir(exist_ok=True,parents=True)
            page.evaluate("document.getElementById('quality').innerHTML='<option value=eco selected>Eco</option>'")
            page.evaluate("document.getElementById('quality').onchange()")
            for n in range(165):
                raw,x,y,dead=page.evaluate("n=>record(n*12+63,800,false)",n)
                if errors: raise RuntimeError(str(errors)[:750])
                (frames/("%03d.jpg"%n)).write_bytes(base64.b64decode(raw.split(",")[1]))
                if n%5==0:print(n,x,y,dead,flush=True)
            b.close()
    finally:
        server.shutdown()
        server.server_close()
