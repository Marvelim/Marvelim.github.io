"""Exercise slow startup, draft migration and the writer's real HTTP cache locally."""
from collections import Counter
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Event, Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
versions = json.loads((root / "scripts/vendor/package.json").read_text())["dependencies"]
requests = Counter()
lute = "/assets/lib/vditor/dist/js/lute/lute.min.js"
release = Event()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=root)

    def log_message(self, *args):
        pass

    def end_headers(self):
        # Expire ordinary HTTP entries immediately to exercise the scoped worker.
        self.send_header("Cache-Control", "max-age=0")
        super().end_headers()

    def do_GET(self):
        path = urlsplit(self.path).path
        requests[path] += 1
        if path == lute and not release.wait(10):
            return self.send_error(503)
        if path in ("/write.html", "/writer-sw.js") or path.startswith(("/assets/", "/content/posts/")):
            return super().do_GET()
        self.send_error(404)


with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    browser = pw.chromium.launch()
    page = browser.new_page()
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    # Start with a v1 database, including an unpublished revision.
    page.goto(origin + "/assets/markdown.js")
    page.evaluate("""() => new Promise((resolve, reject) => {
      const req = indexedDB.open('notes-writer', 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore('drafts', {keyPath:'id'});
        store.put({id:'local', slug:'example', sha:'abc', date:'2026-12-14',
                   title:'Local revision', body:'Original', updated:1});
      };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    })""")
    page.goto(origin + "/write.html?edit=example", wait_until="domcontentloaded")
    source = page.locator("#source")
    expect(source).to_have_value("Original")
    expect(page.locator("#title")).to_have_value("Local revision")
    assert not requests["/content/posts/example.md"]
    source.fill("中文 $x^2$ draft")
    source.press("ArrowLeft")
    caret = source.evaluate("s => s.selectionStart")
    expect(page.locator("#saved")).to_have_text("Saved locally")
    release.set()
    expect(page.locator('[data-mode=instant]')).to_be_enabled()
    expect(source).to_be_focused()
    assert source.evaluate("s => s.selectionStart") == caret
    expect(source).to_have_value("中文 $x^2$ draft")
    page.locator('[data-mode=instant]').click()
    expect(page.locator("#instant .katex")).to_have_count(1)
    for url in page.evaluate("performance.getEntriesByType('resource').map(e => e.name)"):
        asset = urlsplit(url)
        if asset.path.startswith("/assets/lib/") and asset.path.endswith(".js"):
            assert asset.query == "v=" + versions[asset.path.split("/")[3]], url
    page.wait_for_function("async () => !!(await navigator.serviceWorker.getRegistration())?.active")
    page.goto(origin + "/write.html?edit=example")
    expect(page.locator("#instant .katex")).to_have_count(1)
    assert page.evaluate("!!navigator.serviceWorker.controller")
    assert requests[lute] == 1
    page.locator('[data-mode=bilingual]').click()
    page.locator("#add-pair").click()
    page.keyboard.insert_text("第二段")
    expect(page.locator("#saved")).to_have_text("Saved locally")
    page.reload()
    expect(page.locator("#parallel")).to_be_visible()
    expect(page.locator("#pairs")).to_contain_text("第二段")
    assert not page.evaluate("performance.getEntriesByType('resource').some(e => e.name.includes('/vditor/'))")
    # Posts remain revalidated, even with the worker active.
    for _ in range(2):
        page.goto(origin + "/write.html?edit=some-unforgettable-lessons")
        expect(page.locator("#title")).to_have_value("Some Unforgettable Lessons")
    assert requests["/content/posts/some-unforgettable-lessons.md"] == 2
    # Failed optional assets must not block writing, mode changes or autosave.
    other = browser.new_page(service_workers="block")
    other.route("**/lute.min.js*", lambda route: route.abort())
    other.goto(origin + "/write.html")
    expect(other.locator("#message")).to_contain_text("Instant mode unavailable")
    other.locator("#source").fill("**first**")
    other.locator("[data-mode=split]").click()
    other.locator("#source").fill("**final**")
    expect(other.locator("#preview strong")).to_have_text("final")
    expect(other.locator("#saved")).to_have_text("Saved locally")
    assert not errors, errors
    browser.close()
    server.shutdown()
print("PASS: v1 drafts, early typing, caret, cache reuse, bilingual startup, failed Instant, preview")
