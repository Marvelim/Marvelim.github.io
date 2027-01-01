"""Check the same Markdown in the writer, Split preview and public reader."""
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from build_posts import excerpt

origin = "https://marvelim.github.io"
article = """> [!takeaway-mint] Key idea
> **Estimate** $q_{t}$
>
> $$
> x^2
> $$

> Ordinary quote

```md
> [!takeaway-rose] Literal
```
"""
assert excerpt(article) == "Estimate $q_{t}$"
errors = []


def serve(route):
    path = urlsplit(route.request.url).path.strip("/") or "index.html"
    if path == "content/posts.json":
        return route.fulfill(json=[dict(slug="test", title="Test", date="2026-01-01")])
    if path == "content/posts/test.md":
        return route.fulfill(body=article)
    if (root / path).is_file():
        return route.fulfill(path=root / path)
    route.abort()


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(service_workers="block")
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*", serve)
    page.goto(origin + "/write.html")
    page.locator("#instant .vditor-ir pre[contenteditable=true]").wait_for()
    source = page.locator("#source")
    trigger = page.locator("#takeaway")
    palette = page.locator("#takeaway-palette")

    def mode(name):
        page.locator(f"[data-mode={name}]").click()

    def take(color):
        trigger.click()
        palette.get_by_role("button", name=color).click()
        expect(palette).to_be_hidden()

    mode("split")
    original = "Before\n\nImportant $x$\n\nAfter"
    source.fill(original)
    source.evaluate("e => e.setSelectionRange(8,21)")
    take("Mint")
    expect(source).to_have_value(original.replace("Important", "> [!takeaway-mint] Takeaway\n> Important"))
    expect(page.locator("#preview .callout .katex")).to_be_visible()
    page.keyboard.press("ControlOrMeta+z")
    expect(source).to_have_value(original)

    mode("source")
    source.fill("BeforeAfter")
    source.evaluate("e => e.setSelectionRange(6,6)")
    take("Rose")
    page.keyboard.insert_text("Hello")
    expect(source).to_have_value("Before\n\n> [!takeaway-rose] Takeaway\n> Hello\n\nAfter")

    mode("instant")
    page.locator("#instant .callout p").filter(has_text="Hello").click()
    take("Sky")
    page.keyboard.insert_text("World")
    expect(page.locator("#instant .callout")).to_have_count(2)
    mode("source")
    value = source.input_value()
    assert ">>" not in value and "> Hello" in value and "> World" in value
    assert value.index("Before") < value.index("Hello") < value.index("World") < value.index("After")

    mode("bilingual")
    take("Honey")
    page.keyboard.insert_text("More")
    expect(page.locator('#pairs .editing [data-subtype="takeaway-honey"]')).to_contain_text("More")
    mode("source")
    assert source.input_value().endswith("> [!takeaway-honey] Takeaway\n> More")

    page.set_viewport_size({"width": 320, "height": 640})
    trigger.click()
    assert trigger.evaluate("e => parseFloat(getComputedStyle(e,'::before').width)") > 16
    bounds = palette.bounding_box()
    assert 0 <= bounds["x"] <= 320 - bounds["width"]
    page.keyboard.press("Escape")
    expect(palette).to_be_hidden()

    source.fill(article)
    mode("preview")
    expect(trigger).to_be_hidden()
    expect(page.locator("#preview .callout .katex-display")).to_be_visible()
    page.goto(origin + "/#/note/test")
    expect(page.locator(".content .callout")).to_have_count(1)
    expect(page.locator(".callout .katex")).to_have_count(2)
    expect(page.locator(".callout strong")).to_have_text("Estimate")
    expect(page.locator("blockquote:not(.callout)")).to_contain_text("Ordinary quote")
    expect(page.locator("pre code")).to_contain_text("[!takeaway-rose]")

    colors = ["rose", "honey", "mint", "sky", "lilac"]
    article = "\n\n".join(f"> [!takeaway-{c}] <em>{c}</em>\n> Text" for c in colors)
    page.reload()
    boxes = page.locator(".content .callout")
    expect(boxes).to_have_count(5)
    expect(boxes.first.locator(".callout-info")).to_have_text("<em>rose</em>")
    backgrounds = boxes.evaluate_all("nodes => nodes.map(e => getComputedStyle(e).backgroundColor)")
    assert len(set(backgrounds)) == 5 and "rgba(0, 0, 0, 0)" not in backgrounds
    assert not errors, errors
    browser.close()
    print("Takeaway checks passed")
