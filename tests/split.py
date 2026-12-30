"""Map rendered blocks and inline math back to unmodified Markdown."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
body = ("## Heading\n\n" + ("Same paragraph with $x^2$ and **bold**.\n\n" * 24)
    + "1. First item\n2. Second item\n\n> Quoted sentence\n\n"
    + "$$\n\\frac{a}{b}\n$$\n\n"
    + "Some [link](#here) text\n\n" + ("Long 中文 line " * 35) + "End\n\n"
    + "Last line\n\n" + "More text\n\n" * 30)

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width":1100,"height":760},service_workers="block")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    def serve(route):
        path = root / urlsplit(route.request.url).path.strip("/")
        if path.is_file():
            return route.fulfill(path=path)
        route.abort()
    page.route("**/*",serve)
    page.goto("https://marvelim.github.io/write.html")
    page.locator('[data-mode=split]').click()
    source = page.locator("#source")
    preview = page.locator("#preview")
    source.fill(body)
    expect(preview.locator(".katex")).to_have_count(25)
    expect(page.locator("#saved")).to_have_text("Saved locally")
    expected = body
    def check(target, start, length=0):
        target.click()
        expect(source).to_be_focused()
        a,b,scroll = source.evaluate("s => [s.selectionStart,s.selectionEnd,s.scrollTop]")
        assert a == b and start <= a <= start+length, (a, b, start, length, body[a-8:a+12])
        expect(source).to_have_value(expected)
        return scroll
    check(preview.locator("h2"), 3, 7)
    assert check(preview.locator(".katex").nth(23), body.rindex("$x^2$")+1)>0
    check(preview.locator("strong").nth(23),body.rindex("bold"),4)
    check(preview.locator("li").last,body.index("Second item"),11)
    check(preview.locator("blockquote p"),body.index("Quoted"),15)
    check(preview.locator(".katex").last,body.index("\\frac"))
    assert check(preview.get_by_text("Last line",exact=True),body.index("Last line"),9)>0
    page.screenshot(path="/tmp/notes-split-jump.png")
    check(preview.locator("h2"),3,7)
    assert source.evaluate("s => s.scrollTop") == 0
    page.set_viewport_size({"width":390,"height":800})
    check(preview.locator(".katex").last,body.index("\\frac"))
    expected = "A new title\n\n" + body
    source.fill(expected)
    expect(preview.get_by_text("A new title")).to_be_visible()
    check(preview.locator(".katex").last,body.index("\\frac")+13)
    assert not errors, errors
    browser.close()
print("PASS: split preview to Markdown, repeated text, inline & block math, scrolling, refresh and mobile")
