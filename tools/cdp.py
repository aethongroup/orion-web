import tempfile
import json, subprocess, time, urllib.request, os, signal, sys
import websocket

def _tmp_profile():
    return tempfile.mkdtemp(prefix='cdpprof-')


class Chrome:
    def __init__(self, port=9222, width=390, height=844, dpr=2, profile=None):
        # A reused profile is a returning user, and a first-run user is a different product: v277 shipped a
        # launcher that only a fresh profile was missing. So the default is a throwaway profile, and a
        # returning-user case is asked for explicitly with profile='/tmp/cdpprof'.
        self.port = port
        # ORBIT_CDP_HEADFUL=1 runs the same probe in a real browser on a real display (Xvfb counts):
        # a headless renderer answers some questions differently - fonts, backdrop-filter, and how
        # long a first paint takes - so the instrument is named in every number it produces.
        headless = [] if os.environ.get('ORBIT_CDP_HEADFUL') == '1' else ['--headless=new']
        self.proc = subprocess.Popen([
            'google-chrome'] + headless + ['--no-sandbox', '--disable-gpu',
            '--hide-scrollbars', '--allow-file-access-from-files',
            '--remote-debugging-port=%d' % port,
            '--user-data-dir=' + (profile or _tmp_profile()),
            '--window-size=%d,%d' % (width, height),
            '--force-device-scale-factor=%d' % dpr,
            '--no-first-run', '--no-default-browser-check', '--disable-dev-shm-usage',
            'about:blank'
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.ws = None
        self.mid = 0
        for _ in range(80):
            try:
                data = json.load(urllib.request.urlopen('http://127.0.0.1:%d/json' % port, timeout=1))
                page = [t for t in data if t.get('type') == 'page'][0]
                self.ws = websocket.create_connection(page['webSocketDebuggerUrl'], timeout=30)
                break
            except Exception:
                time.sleep(0.25)
        if not self.ws:
            raise SystemExit('chrome did not come up')
        self.cmd('Page.enable')
        self.cmd('Runtime.enable')
        self.cmd('Log.enable')

    def cmd(self, method, params=None):
        self.mid += 1
        self.ws.send(json.dumps({'id': self.mid, 'method': method, 'params': params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get('id') == self.mid:
                if 'error' in msg:
                    raise RuntimeError(method + ': ' + json.dumps(msg['error']))
                return msg.get('result', {})

    def viewport(self, width, height, dpr=2, mobile=True):
        self.cmd('Emulation.setDeviceMetricsOverride', {'width': width, 'height': height,
                  'deviceScaleFactor': dpr, 'mobile': mobile})
        self.cmd('Emulation.setTouchEmulationEnabled', {'enabled': mobile, 'maxTouchPoints': 5})

    def goto(self, url, wait=1.0):
        self.cmd('Page.navigate', {'url': url})
        time.sleep(wait)

    def js(self, expr, awaitp=False):
        r = self.cmd('Runtime.evaluate', {'expression': expr, 'returnByValue': True,
                                          'awaitPromise': awaitp, 'userGesture': True})
        if 'exceptionDetails' in r:
            return {'error': r['exceptionDetails'].get('text', 'exception'),
                    'detail': str(r['exceptionDetails'])[:400]}
        return r.get('result', {}).get('value')

    def shot(self, path):
        r = self.cmd('Page.captureScreenshot', {'format': 'png'})
        import base64
        open(path, 'wb').write(base64.b64decode(r['data']))
        return path

    def errors(self):
        # drain pending console/log events
        out = []
        self.ws.settimeout(0.2)
        try:
            while True:
                msg = json.loads(self.ws.recv())
                if msg.get('method') in ('Log.entryAdded',):
                    e = msg['params']['entry']
                    if e.get('level') in ('error', 'warning'):
                        out.append(e.get('text', '')[:200])
                if msg.get('method') == 'Runtime.exceptionThrown':
                    out.append(str(msg['params'])[:200])
        except Exception:
            pass
        self.ws.settimeout(30)
        return out

    def close(self):
        try:
            self.cmd('Browser.close')
        except Exception:
            pass
        try:
            self.proc.send_signal(signal.SIGTERM)
        except Exception:
            pass
        try:
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()
