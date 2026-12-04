"""Real-browser end-to-end test. A WAV file is the fake microphone, so the whole path is exercised:
mic -> getUserMedia -> AudioWorklet -> WebSocket -> server -> (stub) STT -> transcript -> notes page.
Needs: web on :3000, server (directly on :8080, or on :8081 behind test/dropproxy.mjs for --drop)
and test/stubs.mjs on :9999 (see README).
usage: python3 test/e2e.py <wav> [--drop]    --drop cuts the WebSocket mid-recording (3 s outage)"""
import json, re, sys, time, urllib.request
from playwright.sync_api import sync_playwright

wav = sys.argv[1]
drop = "--drop" in sys.argv
out = "test/out"
stats = lambda: json.load(urllib.request.urlopen("http://localhost:9999/_stats"))
before = stats()["connections"]
logs = []

with sync_playwright() as p:
    b = p.chromium.launch(args=[
        "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
        f"--use-file-for-fake-audio-capture={wav}",
    ])
    ctx = b.new_context(permissions=["microphone"], viewport={"width": 900, "height": 900})
    page = ctx.new_page(); page.set_default_timeout(15000)
    page.on("console", lambda m: logs.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: logs.append(f"pageerror: {e}"))

    page.goto("http://localhost:3000")
    page.get_by_role("button", name="Start").click()
    page.wait_for_selector(".conn.open", timeout=15000)
    t0 = time.time()
    print("recording, connection open")

    page.wait_for_selector(".meter-fill", timeout=5000)
    page.wait_for_timeout(2500)
    w = page.eval_on_selector(".meter-fill", "e => parseFloat(e.style.width)")
    print(f"mic meter width after 2.5 s: {w:.0f}%  (0% would mean no audio is captured)")

    if drop:
        page.wait_for_timeout(1500)
        print("cutting the network for 3 s")
        urllib.request.urlopen("http://localhost:8082/drop?ms=3000")
        page.wait_for_timeout(500)
        print("conn state during outage:", page.inner_text(".conn"))

    page.wait_for_timeout(2000)
    page.get_by_role("button", name="Highlight").click()
    hl_at = time.time() - t0
    page.wait_for_timeout(4000 if not drop else 6000)
    page.screenshot(path=f"{out}/recording.png")
    live = page.inner_text(".transcript")
    print("--- live transcript ---\n" + live)

    page.get_by_role("button", name="Stop").click()
    page.wait_for_url(re.compile(r".*/n/.+"), timeout=30000)
    page.wait_for_selector("article.notes", timeout=10000)
    print("notes page:", page.url)
    print("title:", page.inner_text("h1"))
    print("summary:", page.inner_text("article section:nth-of-type(1) p"))
    print("action rows:", page.locator("tbody tr").count(), "| highlight chips:", [c.inner_text() for c in page.locator(".chip").all()])
    print("transcript lines:", [l.inner_text().replace("\n", " ") for l in page.locator(".transcript .line").all()])
    page.screenshot(path=f"{out}/notes.png", full_page=True)
    print("highlight clicked ~%.1f s after the connection opened" % hl_at)
    b.close()

s = stats()
conn_ids = list(range(before, s["connections"]))
for c in conn_ids:
    ws_ = [(w["k"], w["rms"]) for w in s["windows"] if w["conn"] == c]
    print(f"STT connection {c}: {s['bytes'][c]} bytes, windows (k, rms):", ws_)
print("console problems:", [l for l in logs if "favicon" not in l] or "none")
