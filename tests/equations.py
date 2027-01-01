"""Equation links in the editor and reader, using local files only."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
origin = "https://marvelim.github.io"
intro = r"""## Policy Gradient Theorem

我们从一条轨迹出发，先计算每一步的梯度。

回到[这个公式](#eq-PG)，如果只保留从当前动作开始的回报，会发生什么？

也可以看看[另一个式子](#eq-2)，或者[尚未定义的公式](#eq-missing)。
"""
equation = r"""
$$
\nabla J(\theta)=\mathbb E_{\tau}\!\left[\sum_{t=0}^{H-1}\gamma^t G_t \nabla_\theta \log\pi_\theta(A_t\mid S_t,t)\right]\tag{PG}
$$

$$x^2 + y^2 = 1 \tag{2}$$
"""
body = intro + "\nA paragraph of text.\n" * 35 + equation

def route_local(route):
    path = urlsplit(route.request.url).path
    if path == "/content/posts.json":
        return route.fulfill(json=[{"slug":"example", "title":"Policy Gradients", "date":"2026-12-20"}])
    if path == "/content/posts/example.md":
        return route.fulfill(body=body)
    f = root / (path.strip("/") or "index.html")
    if f.is_file():
        return route.fulfill(path=f)
    route.abort()

def check_preview(popup):
    tag = popup.locator(".katex-tag")
    expect(tag).to_have_text("(PG)")
    expect(tag).to_be_hidden()
    expect(popup.locator(".katex-html")).to_be_visible()

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    def new_page(**kwargs):
        tab = browser.new_page(service_workers="block", **kwargs)
        tab.route("**/*", route_local)
        tab.set_default_timeout(4500)
        tab.on("pageerror", lambda e: errors.append(str(e)))
        return tab

    errors = []
    page = new_page(viewport={"width":1260, "height":820})
    page.goto(origin + "/write.html")
    page.locator("[data-mode=split]").click()
    source = page.locator("#source")
    source.fill(body)
    link = page.locator('#preview a[href="#eq-PG"]')
    tip = page.locator("#equation-popover")
    expect(page.locator("#saved")).to_have_text("Saved locally")
    expect(page.locator("#preview .katex-tag")).to_have_count(2)
    expect(page.locator("#preview .katex-tag:visible")).to_have_count(0)
    link.hover()
    check_preview(tip)
    assert tip.bounding_box()["y"] + tip.bounding_box()["height"] < link.bounding_box()["y"]
    page.screenshot(path="/tmp/notes-equations-split.png")
    link.click()
    expect(page.locator("#preview .equation-target")).to_be_in_viewport()
    expect(source).to_have_value(body)
    assert "#eq-" not in page.url
    source.fill(body.replace("x^2 + y^2", "Z"))
    link2 = page.locator('#preview a[href="#eq-2"]')
    expect(page.locator("#preview .katex-display").last).to_contain_text("Z")
    link2.hover()
    expect(tip).to_contain_text("Z")
    page.keyboard.press("Escape")
    expect(tip).to_have_count(0)
    page.locator('#preview a[href="#eq-missing"]').hover()
    expect(tip).to_contain_text("not found")
    source.fill(body + equation)
    expect(page.locator("#preview .katex-tag")).to_have_count(4)
    link.hover()
    expect(tip).to_contain_text("Duplicate")
    source.fill(body)
    page.locator("[data-mode=preview]").click()
    link.focus()
    check_preview(tip)
    page.keyboard.press("Escape")
    page.locator("[data-mode=source]").click()
    span = page.locator('.equation-mirror span').first
    expect(span).to_be_visible()
    # Mode changes rebuild the textarea mirror on the next animation frame.
    box = span.evaluate("el => el.getBoundingClientRect().toJSON()")
    page.mouse.move(box["x"] + box["width"]/2,box["y"] + box["height"]/2)
    check_preview(tip)
    page.locator("[data-mode=instant]").click()
    instant = page.locator('#instant .vditor-ir__link[data-equation="PG"]')
    expect(page.locator("#instant .vditor-ir .katex-tag")).to_have_count(2)
    expect(page.locator("#instant .vditor-ir .katex-tag:visible")).to_have_count(0)
    instant.hover()
    check_preview(tip)
    page.locator("[data-mode=split]").click()
    assert '[这个公式](#eq-PG)' in source.input_value()
    assert r'\tag{PG}' in source.input_value()

    url = origin + "/#/note/example"
    page.goto(url)
    reader = page.locator('a[href="#eq-PG"]')
    reader.hover()
    expect(page.locator(".entry-body .katex-tag:visible")).to_have_count(0)
    check_preview(tip)
    page.screenshot(path="/tmp/notes-equations-reader.png")
    reader.click()
    expect(page.locator(".equation-target")).to_be_in_viewport()
    assert page.url == url
    phone = new_page(viewport={"width":375, "height":740}, has_touch=True, is_mobile=True)
    phone.goto(url)
    mobile_link = phone.locator('a[href="#eq-PG"]')
    mobile_link.tap()
    popup = phone.locator("#equation-popover")
    check_preview(popup)
    box = popup.bounding_box()
    assert box["x"] >= 0 and box["x"]+box["width"] <= 375
    phone.screenshot(path="/tmp/notes-equations-phone.png")
    mobile_link.tap()
    expect(phone.locator(".equation-target")).to_be_in_viewport()
    assert phone.url == url
    assert not errors, errors
    browser.close()
print("PASS: named equation references, source, split, instant, preview, reader and touch")
