"""Recreate the nine arena thumbnails, optionally save in-game frames in SCENES."""
from pathlib import Path
import tempfile,threading,functools,shutil,subprocess,base64,os
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as work:
    job=Path(work)/'preview.js'
    subprocess.run([str(root/"node_modules/.bin/esbuild"), "tools/scout.js", "--bundle","--loader:.png=dataurl","--minify","--outfile="+str(job)],cwd=root,check=True)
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
            for name in sorted(page.evaluate("levels"),key=lambda k:k not in ['garden','orbit']):
                if os.environ.get("ONLY") and name not in os.environ["ONLY"].split(","):continue
                encoded=page.evaluate('id=>scout(id)',name)
                assert not errors,str(errors)[:1100]
                (root/'art'/('map-'+name+'.jpg')).write_bytes(base64.b64decode(encoded.split(',')[1]))
                print(name,len(encoded),flush=True)
            if os.environ.get("FRAMES"):
                import json
                for view in json.loads(os.environ["FRAMES"]):
                    tag,*coords=view
                    encoded=page.evaluate("params=>scout('tide',0,params)",coords)
                    assert not errors,str(errors)[:1100]
                    (Path(os.environ["FRAMEDIR"])/(tag+".jpg")).write_bytes(base64.b64decode(encoded.split(',')[1]))
                    print(tag,flush=True)
            if os.environ.get('SCENES'):
                for name,steps in [('garden',118),('orbit',172),('garden',589),('orbit',656),('garden',871),('orbit',931)]:
                    page.evaluate('([id,n])=>scout(id,n)',[name,steps])
                    assert not errors,str(errors)[:1100]
                    page.screenshot(path=str(Path(os.environ["SCENES"])/(name+str(steps)+".jpg")),quality=96)
                    print(name,steps,flush=True)
            b.close()
    finally:
        server.shutdown()
        server.server_close()
