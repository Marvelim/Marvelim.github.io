"""Exercise local-only notes with two independent profiles and mocked network writes."""
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
origin = "https://marvelim.github.io"
requests, removals, errors = [], [], []
secret = "Notebook sample 938"
body = r"Local **body** $x^2$" + "\n\n![test](https://images.invalid/private)"
def serve(route):
    req = route.request
    url = urlsplit(req.url)
    requests.append((req.url, req.post_data))
    if url.netloc == "marvelim.github.io":
        if url.path == "/content/posts/test.md":
            return route.fulfill(body="---\ntitle: Public test\ndate: 2026-05-01\n---\nPublic text")
        path = root / (url.path.strip("/") or "index.html")
        return route.fulfill(path=path) if path.is_file() else route.fulfill(status=404)
    if url.netloc == "github.com":
        state = parse_qs(url.query)["state"][0]
        return route.fulfill(content_type="text/html",body=f'<script>location.replace("{origin}/write.html?code=demo&state={state}")</script>')
    if url.netloc == "marvelim-notes.marvelim.workers.dev":
        headers = {"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"content-type,authorization"}
        if url.path == "/config":
            return route.fulfill(headers=headers,json={"clientId":"test"})
        if url.path == "/login":
            return route.fulfill(headers=headers,json={"ticket":"demo"})
        if url.path == "/unpublish":
            removals.append(req.post_data_json)
            if len(removals) == 1:
                return route.fulfill(status=409,headers=headers,json={"error":"Conflict"})
            return route.fulfill(headers=headers,json={"commit":"https://github.com/mock"})
    return route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    def profile():
        page = browser.new_page(service_workers="block")
        page.set_default_timeout(7000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/*", serve)
        return page
    owner = profile()
    owner.goto(origin + "/#/notes")
    owner.evaluate("""([title, body]) => new Promise((resolve,reject) => {
      const req = indexedDB.open('notes-writer',1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore('drafts',{keyPath:'id'});
        store.put({id:'sample-id',title,body,date:'2026-11-12',category:'Topic & math',updated:1});
        store.put({id:'rev',title:'Local revision',body:'revision',slug:'other',sha:'abc',date:'2026-11-12',updated:1});
      };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    })""",[secret,body])
    owner.goto(origin + "/write.html?draft=sample-id&date=2026-11-12")
    expect(owner.locator("#visibility")).to_have_text("Private")
    owner.locator('[data-mode=split]').click()
    expect(owner.locator("#source")).to_have_value(body)
    owner.locator("#post").click()
    expect(owner.locator("#heading")).to_contain_text("public")
    owner.locator("#close").click()
    owner.locator("#private").click()
    expect(owner.locator(".journal-entry h1")).to_have_text(secret)
    expect(owner.locator(".entry-body .katex")).to_have_count(1)
    expect(owner.locator(".katex .vlist[style]").first).to_be_attached()
    private_url = owner.url
    owner.get_by_text("← Back to Private").click()
    expect(owner.locator(".post-preview")).to_have_count(1)
    owner.locator(".entry-category").click()
    owner.get_by_role("searchbox").fill("sample")
    owner.get_by_text("Calendar",exact=True).click()
    owner.locator('[data-day="2026-11-12"]').click()
    expect(owner.locator(".post-preview")).to_contain_text(secret)
    owner.get_by_text("Clear all").click()
    expect(owner.locator(".filtered-heading")).to_have_count(0)
    owner.set_viewport_size({"width":320,"height":760})
    assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")
    owner.screenshot(path="/tmp/notes-private-mobile.png")
    owner.get_by_text("Public",exact=True).click()
    expect(owner.locator(".note-visibility [aria-current]")).to_have_text("Public")
    assert secret not in owner.content()
    owner.goto(private_url)
    owner.locator(".edit-note").click()
    expect(owner.locator("#title")).to_have_value(secret)
    other = profile()
    other.goto(private_url)
    expect(other.locator("#content")).to_contain_text("isn’t saved")
    other.goto(origin + "/#/private")
    expect(other.locator(".notes-empty")).to_contain_text("No private notes")
    other.goto(owner.url)
    expect(other.locator("#message")).to_contain_text("isn’t saved")
    expect(other.locator("#title")).to_have_value("")
    leaks = [(url,data) for url,data in requests if data or secret in url or "images.invalid" in url or ("sample-id" in url and "write.html?draft=sample-id" not in url)]
    assert not leaks, leaks
    owner.goto(origin + "/write.html?edit=test")
    expect(owner.locator("#visibility")).to_have_text("Public")
    owner.locator("#private").click()
    owner.get_by_text("Sign in with GitHub").click()
    confirm = owner.get_by_text("Save locally and unpublish")
    confirm.click()
    expect(owner.locator("#message")).to_have_text("Conflict")
    expect(owner.locator("#visibility")).to_have_text("Public")
    owner.locator("#private").click()
    confirm.click()
    expect(owner.locator("#visibility")).to_have_text("Private")
    assert len(removals)==2 and set(removals[1])=={"slug","sha"} and removals[1]["slug"]=="test"
    owner.locator("#back").click()
    expect(owner.locator(".post-preview")).to_have_count(2)
    assert not errors, errors
    browser.close()
print("PASS: existing draft, private save/read/edit, profile isolation, filters, no upload, unpublish conflict & success")
