"""Playwright exercises the real editor with local assets, simulated login and SSE."""
from pathlib import Path
from urllib.parse import parse_qs, urlparse
import json
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
origin = "https://marvelim.github.io"
available = False
requests, errors, posts, held = [], [], [], []
headers = {"Access-Control-Allow-Origin":origin, "Access-Control-Allow-Headers":"content-type,authorization"}

def respond(route, text):
    chunks = [{"delta":{"content":text}},{"delta":{},"finish_reason":"stop"}]
    data = "".join("data: "+json.dumps({"choices":[c]})+"\r\n\r\n" for c in chunks)
    route.fulfill(headers=headers,content_type="text/event-stream",body=data+"data: [DONE]\n\n")

def intercept(route):
    req = route.request
    url = urlparse(req.url)
    if url.netloc == "marvelim.github.io":
        path = root / url.path.lstrip("/")
        return route.fulfill(path=path) if path.is_file() else route.fulfill(status=404)
    if url.netloc == "github.com":
        state = parse_qs(url.query)["state"][0]
        return route.fulfill(content_type="text/html",body=f'<script>location.replace("{origin}/write.html?code=fake-code&state={state}")</script>')
    if url.netloc != "marvelim-notes.marvelim.workers.dev":
        return route.abort()
    if url.path == "/config":
        return route.fulfill(headers=headers,json={"clientId":"test","translation":available})
    if url.path == "/login":
        return route.fulfill(headers=headers,json={"ticket":"simulated"})
    assert req.headers.get("authorization")=="Bearer simulated"
    if url.path == "/post":
        posts.append(req.post_data_json)
        return route.fulfill(headers=headers,json={"sha":"a"*40,"commit":"https://github.com/example"})
    assert url.path == "/translate"
    data = req.post_data_json
    requests.append(data)
    text = data["source"]
    if text=="第二段" and data.get("segmented"):
        return route.fulfill(headers=headers,status=422,json={"error":"Incomplete translation."})
    if "慢" in text:
        held.append(route)
        return
    if "错误" in text:
        if data.get("segmented"):
            return respond(route,"Correct ⟦0⟧")
        return respond(route,"dropped placeholder")
    translations = {"关于熵":"On entropy","我们考虑 ⟦0⟧ 的分布。":"Consider the distribution of ⟦0⟧.",
                    "下面是公式。":"The equation follows.","第二段":"The second paragraph.",
                    "新的段落":"A new paragraph.","修订":"Revision."}
    respond(route, translations.get(text,"A translation."))

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    p = browser.new_page(viewport={"width":1220,"height":860})
    p.on("pageerror",lambda error:errors.append(str(error)))
    p.route("**/*",intercept)
    p.set_default_timeout(6000)
    p.goto(origin+"/write.html")
    p.locator('[data-mode=source]').click()
    p.locator('#title').fill("关于熵")
    p.locator('#source').fill("我们考虑 $p(x)$ 的分布。\n\n下面是公式。\n\n$$\nH = -\\sum p \\log p\n$$\n\n```py\n# 代码\n\nprint(5)\n```")
    p.locator('[data-mode=bilingual]').click()
    rows=p.locator('#pairs .pair')
    expect(rows).to_have_count(5)
    p.locator('#live').click()
    expect(p.locator('#heading')).to_have_text('Connect DeepSeek Flash')
    assert not requests
    p.locator('#close').click()
    available=True
    p.locator('#live').click()
    p.get_by_text('Sign in with GitHub to translate').click()
    p.wait_for_url("**/write.html?code=**",wait_until="commit")
    expect(p.locator("#live")).to_have_text("Pause translation")
    def cell(i,lang="en"): return rows.nth(i).locator(f'[lang^={lang}]')
    def edit(i,lang="en"):
        block=cell(i,lang)
        if block.locator("textarea").is_hidden(): block.locator(".rendered").click()
        return block.locator("textarea")
    expect(cell(0)).to_contain_text("On entropy")
    expect(cell(2)).to_contain_text("The equation follows.")
    expect(cell(1).locator(".katex")).to_have_count(1)
    expect(cell(3).locator(".katex")).to_have_count(1)
    assert len(requests)==3,requests
    assert all("p(x)" not in str(r) and "代码" not in str(r) for r in requests)
    for i in range(5):
        assert abs(cell(i,"zh").bounding_box()["y"]-cell(i).bounding_box()["y"]) < 1
    p.screenshot(path="/tmp/notes-bilingual.png")
    edit(2).fill("A hand-edited sentence.")
    edit(2,"zh").fill("第二段")
    p.get_by_text("Keep English").click()
    p.locator('#add-pair').click()
    field = edit(5,"zh")
    field.dispatch_event("compositionstart")
    field.fill("拼音")
    p.wait_for_timeout(950)
    assert len(requests)==3,requests
    field.dispatch_event("compositionend")
    field.fill("慢")
    p.wait_for_timeout(1000)
    assert len(held)==1
    field.fill("新的段落")
    field.press("Enter")
    expect(cell(5)).to_contain_text("A new paragraph.")
    respond(held.pop(),"outdated")
    expect(cell(5)).not_to_contain_text("outdated")
    field=edit(6,"zh")
    field.fill("错误 $x$")
    expect(cell(6)).to_contain_text("Translation skipped")
    cell(6).get_by_role("button",name="Retranslate").click()
    expect(cell(6)).to_contain_text("Correct")
    expect(cell(6).locator(".katex")).to_have_count(1)
    assert requests[-1]["segmented"] and requests[-1]["source"]=="错误 ⟦0⟧"
    edit(6,"zh").fill("修订")
    expect(cell(6)).to_contain_text("Revision.")
    assert len(requests)==8,requests
    cell(2).get_by_role("button",name="Retranslate").click()
    p.locator("#panel").get_by_role("button",name="Retranslate").click()
    expect(cell(2)).to_contain_text("Incomplete translation.")
    expect(cell(2)).to_contain_text("A hand-edited sentence.")
    expect(p.locator("#live")).to_have_text("Pause translation")
    p.locator("#live").click()
    expect(p.locator("#live")).to_have_text("Live translation")
    p.locator("#post").click()
    p.get_by_role("button",name="English",exact=True).click()
    p.get_by_text("Post to GitHub").click()
    expect(p.locator("#saved")).to_contain_text("Committed")
    assert posts[0]["title"]=="On entropy"
    assert "A hand-edited sentence." in posts[0]["body"] and "第二段" not in str(posts)
    assert "$p(x)$" in posts[0]["body"] and "# 代码" in posts[0]["body"]
    p.reload()
    expect(cell(2)).to_contain_text("A hand-edited sentence.")
    expect(cell(2,"zh")).to_contain_text("第二段")
    expect(p.locator("#live")).to_have_text("Live translation")
    for width in (390,320):
        p.set_viewport_size({"width":width,"height":850})
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert cell(1,'zh').bounding_box()['y'] < cell(1).bounding_box()['y']
    assert not errors,errors
    browser.close()
print("PASS: opt-in, missing key, OAuth, masking, streaming, alignment, IME, races, manual edits, English publication, drafts")
