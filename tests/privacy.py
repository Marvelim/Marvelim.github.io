"""Use simulated GitHub login and private storage, never real writing or accounts."""
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
origin = "https://marvelim.github.io"
requests, removals, errors, editions = [], [], [], {}
secret = "Notebook sample 938"
body = "中文 **示例** $x^2$"
english = "English **sample** $x^2$"
def serve(route, allowed):
    req = route.request
    url = urlsplit(req.url)
    requests.append((req.url,req.post_data))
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
            if not allowed:
                return route.fulfill(headers=headers,status=403,json={"error":"Only the blog owner can sign in."})
            return route.fulfill(headers=headers,json={"ticket":"demo","reader":"read-only"})
        data = req.post_data_json
        assert allowed
        if url.path in ("/private/list","/private/read"):
            assert req.headers["authorization"] == "Bearer read-only"
            if url.path == "/private/list":
                result = [{k:v for k,v in p.items() if k!="rows"} for p in editions.values()]
            else:
                result = editions[data["id"]]
            return route.fulfill(headers=headers,json=result)
        assert req.headers["authorization"]=="Bearer demo"
        if url.path == "/private/publish":
            if data["revision"] != editions.get(data["id"],{"revision":0})["revision"]:
                return route.fulfill(status=409,headers=headers,json={"error":"A newer private version exists."})
            data["revision"] += 1
            editions[data["id"]] = data
            return route.fulfill(headers=headers,json={"revision":data["revision"]})
        if url.path == "/unpublish":
            removals.append(data)
            if len(removals) < 3:
                sha = ("a" if len(removals) == 1 else "b") * 40
                return route.fulfill(status=409,headers=headers,json={"error":"Conflict","currentSha":sha})
            if len(removals) == 3:
                return route.fulfill(status=401,headers=headers,json={"error":"Sign in again to unpublish."})
            return route.fulfill(headers=headers,json={"alreadyRemoved":True})
        raise AssertionError(url.path)
    route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    def profile(allowed=True):
        page = browser.new_page(service_workers="block")
        page.set_default_timeout(6000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/*",lambda route:serve(route,allowed))
        return page
    owner = profile()
    owner.goto(origin + "/#/notes")
    owner.evaluate("""([title, body, translated]) => new Promise((resolve,reject) => {
      const req = indexedDB.open('notes-writer',1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore('drafts',{keyPath:'id'});
        const row = (zh,en) => ({zh,en,original:zh,manual:true});
        store.put({id:'sample-id',title,body,date:'2026-11-12',category:'Topic & math',updated:1,
          parallel:{title:row(title,'An English title'),rows:[row(body,translated)]}});
      };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    })""",[secret,body,english])
    owner.goto(origin + "/write.html#draft=sample-id")
    expect(owner.locator("#visibility")).to_have_text("Local draft")
    owner.locator("#private").click()
    expect(owner.locator("#options")).to_contain_text("中文 + English")
    assert not any(data for url,data in requests)
    owner.get_by_text("Sign in with GitHub",exact=True).click()
    owner.locator("#options").get_by_text("Publish privately",exact=True).click()
    expect(owner.locator(".journal-entry h1")).to_have_text(secret)
    expect(owner.locator(".entry-body .katex")).to_have_count(1)
    private_url = owner.url
    owner.get_by_role("button",name="English").click()
    expect(owner.locator(".journal-entry h1")).to_have_text("An English title")
    expect(owner.locator(".entry-body")).to_contain_text("English sample")
    expect(owner.locator(".entry-body .katex")).to_have_count(1)
    owner.get_by_role("button",name="中文").click()
    expect(owner.locator(".entry-body")).to_contain_text("中文")
    owner.set_viewport_size({"width":320,"height":760})
    assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")
    owner.screenshot(path="/tmp/private-reader.png")
    owner.locator(".site-nav").get_by_text("Notes").click()
    expect(owner.locator(".post-preview")).not_to_have_count(0)
    expect(owner.get_by_text(secret)).to_be_visible()
    owner.get_by_text("Public",exact=True).click()
    expect(owner.locator(".note-visibility [aria-current]")).to_have_text("Public")
    assert secret not in owner.content()
    owner.locator(".note-visibility").get_by_text("Private").click()
    expect(owner.locator(".post-preview")).to_have_count(1)
    owner.locator(".entry-category").click()
    expect(owner.locator(".filtered-heading")).to_contain_text("Topic & math")
    owner.get_by_role("searchbox").fill("English title")
    owner.get_by_text("Calendar",exact=True).click()
    owner.locator('[data-day="2026-11-12"]').click()
    expect(owner.locator(".post-preview")).to_contain_text(secret)
    # Use the selected date and topic, without sending private names to Pages.
    expect(owner.locator(".write-note")).to_have_attribute("href", "write.html?date=2026-11-12&new#category=Topic+%26+math&private=1")
    archive = owner.url
    owner.locator(".write-note").click()
    expect(owner.locator("#visibility")).to_have_text("Private draft")
    expect(owner.locator("#date")).to_have_value("2026-11-12")
    expect(owner.locator("#category")).to_have_value("Topic & math")
    expect(owner.locator("#title")).to_have_value("")
    expect(owner.locator("#private")).to_be_visible()
    expect(owner.locator("#post")).to_be_hidden()
    owner.reload()
    expect(owner.locator("#category")).to_have_value("Topic & math")
    owner.locator("#title").fill("Next private note")
    owner.locator("[data-mode=source]").click()
    owner.locator("#source").fill("Second note body")
    expect(owner.locator("#saved")).to_have_text("Saved locally")
    assert "#draft=" in owner.url
    owner.reload()
    expect(owner.locator("#visibility")).to_have_text("Private draft")
    expect(owner.locator("#category")).to_have_value("Topic & math")
    owner.locator("#tools").click()
    expect(owner.locator("#options")).to_contain_text("Publish publicly")
    owner.locator("#close").click()
    owner.locator("#private").click()
    expect(owner.locator("#options")).to_contain_text("Only your GitHub account")
    owner.locator("#close").click()
    assert len(editions) == 1
    assert not any("Topic" in url for url, _ in requests)
    owner.goto(archive)
    expect(owner.locator(".post-preview")).to_contain_text(secret)
    owner.get_by_text("Clear all").click()
    expect(owner.locator(".filtered-heading")).to_have_count(0)
    owner.get_by_text("Sign out",exact=True).click()
    expect(owner.locator(".private-label")).to_have_count(0)
    owner.locator(".write-note").click()
    expect(owner.locator("#visibility")).to_have_text("Local draft")
    expect(owner.locator("#post")).to_be_visible()
    expect(owner.locator("#category")).to_have_value("")
    owner.locator("#drafts").click()
    expect(owner.locator("#options")).not_to_contain_text("Next private note")
    owner.goto(private_url)
    expect(owner.get_by_text("Sign in with GitHub ↗")).to_be_visible()
    assert secret not in owner.content()
    other = profile(False)
    other.goto(private_url)
    other.get_by_text("Sign in with GitHub ↗").click()
    expect(other.locator("#message")).to_contain_text("Only the blog owner")
    assert secret not in other.content()
    second = profile()
    second.goto(private_url)
    second.get_by_text("Sign in with GitHub ↗").click()
    expect(second.locator(".journal-entry h1")).to_have_text(secret)
    second.locator(".edit-note").click()
    expect(second.locator(".cell[lang=en] textarea").last).to_have_value(english)
    second.locator(".cell[lang=en] .rendered").last.click()
    second.locator(".cell[lang=en] textarea").last.fill("Unpublished changes")
    expect(second.locator("#saved")).to_have_text("Saved locally")
    second.goto(private_url)
    second.get_by_role("button",name="English").click()
    expect(second.locator(".entry-body")).to_contain_text("English sample")
    assert all("sample-id" not in url and secret not in url for url,_ in requests)
    assert len(editions)==1
    # Another device saves while this browser has local bilingual edits.
    online = editions["sample-id"]
    online["revision"] += 1
    second.locator(".edit-note").click()
    expect(second.locator("#visibility")).to_have_text("Private edition")
    second.locator("#category").click()
    expect(second.locator('#categories option[value="Topic & math"]')).to_have_count(1)
    second.locator("#category").fill("New topic")
    second.locator("#private").click()
    second.get_by_text("Sign in with GitHub",exact=True).click()
    second.locator("#options").get_by_text("Update private edition",exact=True).click()
    category_only = second.get_by_text("Update only the category",exact=True)
    expect(category_only).to_be_visible()
    assert online == editions["sample-id"]
    # A further update must invalidate even the owner's reviewed version.
    online["revision"] += 1
    online["summary"] = "Changed since review"
    category_only.click()
    expect(second.locator("#options")).to_contain_text("Online version 3")
    category_only.click()
    expect(second.locator(".entry-category")).to_have_text("New topic")
    assert editions["sample-id"] == {**online,"revision":4,"category":"New topic"}
    second.locator(".edit-note").click()
    expect(second.locator(".cell[lang=en] textarea").last).to_have_value("Unpublished changes")
    second.locator("#private").click()
    second.get_by_text("Sign in with GitHub",exact=True).click()
    second.locator("#options").get_by_text("Update private edition",exact=True).click()
    second.get_by_text("Replace private edition with this draft",exact=True).click()
    second.get_by_role("button",name="English",exact=True).click()
    expect(second.locator(".entry-body")).to_contain_text("Unpublished changes")
    assert editions["sample-id"]["revision"] == 5
    assert len(editions) == 1 and not removals
    owner.goto(origin + "/write.html?edit=test")
    expect(owner.locator("#visibility")).to_have_text("Public")
    owner.locator("#private").click()
    owner.get_by_text("Sign in with GitHub",exact=True).click()
    confirm = owner.get_by_text("Publish privately and withdraw")
    confirm.click()
    expect(owner.locator("#heading")).to_have_text("Public version changed")
    expect(owner.locator("#visibility")).to_have_text("Private saved · Check public")
    expect(owner.locator("#options a")).to_have_attribute("href", "https://github.com/Marvelim/Marvelim.github.io/blob/main/content/posts/test.md")
    assert len(removals) == 1
    owner.get_by_text("Withdraw changed version",exact=True).click()
    # A second concurrent edit requires a new confirmation.
    expect(owner.locator("#panel")).to_be_visible()
    assert removals[1] == {"slug":"test","sha":"a"*40}
    owner.get_by_text("Withdraw changed version",exact=True).click()
    expect(owner.locator("#options")).to_contain_text("Sign in again")
    assert removals[2] == {"slug":"test","sha":"b"*40}
    owner.get_by_text("Keep editing",exact=True).click()
    owner.locator("[data-mode=source]").click()
    owner.locator("#source").fill("Unsynced edits")
    owner.locator("#private").click()
    owner.get_by_text("Sign in to withdraw",exact=True).click()
    owner.get_by_text("Withdraw public only",exact=True).click()
    expect(owner.locator(".journal-entry h1")).to_have_text("Public test")
    assert len(removals)==4 and removals[-1]==removals[0]
    saved = next(p for p in editions.values() if p["title"]=="Public test")
    assert saved["revision"] == 1 and saved["rows"][0]["zh"].strip() == "Public text"
    owner.goto(origin + "/write.html#edition=" + saved["id"])
    expect(owner.locator("#visibility")).to_have_text("Private edition")
    owner.locator("[data-mode=source]").click()
    expect(owner.locator("#source")).to_have_value("Unsynced edits")
    assert not errors, errors
    browser.close()
print("PASS: private bilingual publish, anonymous/other-owner isolation, second device, filters, drafts, withdrawal")
