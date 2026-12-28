"""Local UI and simulated OAuth tests. Never send drafts to a real service."""
import base64
import re
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
origin = "https://marvelim.github.io"
with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport={"width": 1150, "height": 850}, service_workers="block")
    page.set_default_timeout(5000)
    errors, posts = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    def intercept(route):
        req = route.request
        url = urlparse(req.url)
        if url.netloc == "marvelim.github.io":
            path = root / (url.path.strip("/") or "index.html")
            return route.fulfill(path=path) if path.is_file() else route.fulfill(status=404)
        if url.netloc == "github.com":
            state = parse_qs(url.query)["state"][0]
            assert "code_challenge_method=S256" in url.query
            return route.fulfill(content_type="text/html", body=f'<script>location.replace("{origin}/write.html?code=fake-code&state={state}")</script>')
        if url.netloc == "marvelim-notes.marvelim.workers.dev":
            headers = {"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"content-type,authorization"}
            if url.path == "/config":
                return route.fulfill(headers=headers,json={"clientId":"test"})
            if url.path == "/login":
                assert len(req.post_data_json["verifier"]) == 43
                return route.fulfill(headers=headers,json={"ticket":"test-session"})
            assert req.headers.get("authorization") == "Bearer test-session"
            posts.append(req.post_data_json)
            if len(posts)>1:
                return route.fulfill(status=409,headers=headers,json={"error":"Conflict"})
            return route.fulfill(headers=headers,json={"sha":"a"*40,"commit":"https://github.com/test"})
        route.abort()
    page.route("**/*",intercept)
    page.goto(origin + "/#/notes/2026-12-14")
    page.locator(".write-note").click()
    expect(page.locator("#post")).to_be_enabled()
    expect(page.locator("#date")).to_have_value("2026-12-14")
    page.locator("#title").fill("数学 · A test")
    page.locator("#category").fill("Reinforcement Learning")
    page.locator("#summary").fill("A short preview.")
    page.locator("#instant .vditor-ir pre[contenteditable=true]").click()
    page.keyboard.insert_text("**你好** $x^2$ 中文")
    page.keyboard.press("Enter")
    expect(page.locator("#instant .katex").first).to_be_visible()
    page.locator('[data-mode=split]').click()
    expect(page.locator("#source")).to_have_value(re.compile(r"你好.*\$x\^2\$"))
    page.locator("#source").fill("**你好** $x^2$\n\n$$\n\\frac{a}{b}\n$$\n\n<img src=x onerror='window.attack=true'>")
    expect(page.locator("#preview .katex")).to_have_count(2)
    expect(page.locator("#preview [onerror]")).to_have_count(0)
    expect(page.locator("#saved")).to_have_text("Saved locally")
    page.reload()
    expect(page.locator("#instant .katex")).to_have_count(2)
    expect(page.locator("#title")).to_have_value("数学 · A test")
    expect(page.locator("#category")).to_have_value("Reinforcement Learning")
    expect(page.locator("#summary")).to_have_value("A short preview.")
    page.locator("#new").click()
    expect(page.locator("#title")).to_have_value("")
    page.locator("#title").fill("Second draft")
    page.locator("#drafts").click()
    page.get_by_text("数学 · A test").click()
    page.locator("#post").click()
    page.get_by_text("Sign in with GitHub").click()
    page.wait_for_url("**/write.html?code=**",wait_until="commit")
    page.get_by_text("Post to GitHub").click()
    expect(page.locator("#saved")).to_have_text("Committed")
    assert len(posts)==1 and posts[0]["date"]=="2026-12-14" and "sha" not in posts[0]
    assert posts[0]["category"] == "Reinforcement Learning" and posts[0]["summary"] == "A short preview."
    page.locator("#title").fill("More")
    page.locator("#post").click()
    page.get_by_text("Update on GitHub").click()
    expect(page.locator("#message")).to_have_text("Conflict")
    assert posts[-1]["sha"]=="a"*40
    page.locator("#tools").click()
    with page.expect_download() as result:
        page.get_by_text("Export Markdown").click()
    assert "title: More" in result.value.path().read_text()
    assert "category: Reinforcement Learning" in result.value.path().read_text()
    page.locator("#import").set_input_files({
        "name": "sample.md", "mimeType": "text/markdown",
        "buffer": b"---\ntitle: Boltzmann distribution\ncategory: Statistical Mechanics\n---\n\n$x^2$"
    })
    expect(page.locator("#title")).to_have_value("Boltzmann distribution")
    expect(page.locator("#category")).to_have_value("Statistical Mechanics")
    expect(page.locator("#instant .katex")).to_have_count(1)
    page.locator("#image").set_input_files({"name":"test.png","mimeType":"image/png","buffer":base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZSLsAAAAASUVORK5CYII=")})
    expect(page.locator("#instant img[src^='data:image']")).to_have_count(1)
    page.locator('[data-mode=preview]').click()
    expect(page.locator("#preview img[src^='data:image']")).to_have_count(1)
    expect(page.locator("#preview .katex")).to_have_count(1)
    expect(page.locator("#preview .katex-error")).to_have_count(0)
    for width in (390,320):
        page.set_viewport_size({"width":width,"height":844})
        for mode in ["instant","source","split","preview"]:
            page.locator("[data-mode="+mode+"]").click()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),(width,mode)
        page.screenshot(path=f"/tmp/notes-writer-{width}.png")
    assert not errors,errors
    browser.close()
print("PASS: writing, formulas, preview, multiple drafts, OAuth, create, conflict, import, export, images, mobile")
