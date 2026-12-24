"""Phase 12A.3-H1-P2P test harness: independent Chromium processes.

Each peer is a separate Chromium process with its own user-data directory
(its own IndexedDB, identity and Web Locks), driven over the DevTools
protocol. A peer can be closed gracefully, killed (SIGKILL: a browser crash),
restarted on the same profile (browser restart), or cut off the network
(DevTools offline emulation for the page and its workers: WebRTC data
channels and the relay both stop).
"""
import json
import os
import shutil
import signal
import socket
import subprocess
import tempfile
import time

from playwright.sync_api import sync_playwright


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class Peer:
    def __init__(self, harness, name, render=False, storage=None):
        self.h = harness
        self.name = name
        self.render = render
        self.storage = storage
        self.profile = os.path.join(harness.root, name)
        os.makedirs(self.profile, exist_ok=True)
        self.proc = None
        self.browser = None
        self.page = None
        self.console = []

    def start(self, extra=""):
        port = free_port()
        args = [
            self.h.chromium,
            f"--remote-debugging-port={port}",
            f"--user-data-dir={self.profile}",
            "--headless=new",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-features=WebRtcHideLocalIpsWithMdns",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--window-size=1280,800",
            "about:blank",
        ]
        log_path = os.path.join(self.profile, "chromium-stderr.log")
        with open(log_path, "w", encoding="utf-8") as log:
            self.proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=log, start_new_session=True)
        deadline = time.monotonic() + 20
        while True:
            if self.proc.poll() is not None or time.monotonic() > deadline:
                with open(log_path, encoding="utf-8", errors="replace") as log:
                    detail = log.read()[-3000:]
                raise RuntimeError(f"Chromium peer {self.name} did not start (exit {self.proc.poll()}): {detail}")
            try:
                self.browser = self.h.pw.chromium.connect_over_cdp(f"http://127.0.0.1:{port}")
                break
            except Exception:
                time.sleep(0.3)
        ctx = self.browser.contexts[0]
        self.page = ctx.pages[0] if ctx.pages else ctx.new_page()
        self.page.on("console", lambda m: self.console.append(m.text[:300]))
        q = "?p2p" + ("" if self.render else "&render=0") + (f"&storage={self.storage}" if self.storage else "") + extra
        self.page.goto(self.h.base + q, wait_until="domcontentloaded")
        self.page.wait_for_function("() => !!globalThis.__p2p", timeout=120000)
        return self

    def js(self, expr, arg=None):
        return self.page.evaluate(expr, arg)

    def diag(self):
        return self.js("() => globalThis.__p2p.diagnostics()")

    def create(self, rules="natural9", radius=128, seed=73):
        self.page.select_option("#rules", rules)
        self.page.select_option("#radius", str(radius))
        self.page.fill("#seed", str(seed))
        self.page.click("#create")
        self.page.wait_for_function("() => !!globalThis.__p2p.rec && !!globalThis.__p2p.consensus", timeout=180000)
        return self.js("() => { const r = globalThis.__p2p.rec; return 'origins-p2p:1:' + r.world + ':' + r.invite }")

    def join(self, invite, want="voter"):
        self.page.fill("#invite", invite)
        self.page.select_option("#want", want)
        self.page.click("#join")
        self.page.wait_for_function("() => !!globalThis.__p2p.rec", timeout=60000)

    def resume(self, world):
        self.page.wait_for_selector(f'[data-resume="{world}"]', timeout=30000)
        self.page.click(f'[data-resume="{world}"]')
        self.page.wait_for_function("() => !!globalThis.__p2p.rec", timeout=60000)

    def offline(self, on):
        """Network loss for this peer: every link closes, no signaling, no new links.
        (DevTools offline emulation does not stop WebRTC, so the node's own hook is used.)"""
        self.js("(on) => globalThis.__p2p.simulateNetworkLoss(on)", on)

    def kill(self):
        """Abrupt crash: SIGKILL the whole browser process group."""
        try:
            os.killpg(self.proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        self.proc.wait(10)
        self.browser = None
        self.page = None

    def close(self):
        """Graceful close: the page gets pagehide, then the browser exits."""
        try:
            self.page.close(run_before_unload=True)
            time.sleep(0.5)
            self.browser.close()
        except Exception:
            pass
        try:
            os.killpg(self.proc.pid, signal.SIGTERM)
            self.proc.wait(10)
        except Exception:
            pass
        self.browser = None
        self.page = None


class Harness:
    def __init__(self, base="http://localhost:4173/"):
        self.base = base
        self.root = tempfile.mkdtemp(prefix="p2p-peers-")
        self.cm = sync_playwright()
        self.pw = self.cm.__enter__()
        self.chromium = os.getenv("CHROMIUM") or self.pw.chromium.executable_path
        self.peers = {}

    def peer(self, name, **kw):
        p = Peer(self, name, **kw)
        self.peers[name] = p
        return p

    def wait(self, cond, timeout=60, step=0.25, what="condition"):
        t0 = time.time()
        last = None
        while time.time() - t0 < timeout:
            try:
                last = cond()
                if last:
                    return last, time.time() - t0
            except Exception as e:  # page reloading etc.
                last = repr(e)
            time.sleep(step)
        raise TimeoutError(f"timeout waiting for {what}: {last}")

    def stop(self):
        for p in self.peers.values():
            if p.proc and p.proc.poll() is None:
                try:
                    os.killpg(p.proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        self.cm.__exit__(None, None, None)
        shutil.rmtree(self.root, ignore_errors=True)


def dump(obj):
    return json.dumps(obj, indent=1, default=str)
