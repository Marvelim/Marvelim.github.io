"""Regression checks for incremental preview and Instant math serialization."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
origin = "https://marvelim.github.io"
errors, requests = [], []

def serve(route):
    path = urlsplit(route.request.url).path.strip("/") or "index.html"
    requests.append(path)
    file = root / path
    if path == "assets/write.js":
        # Keep the unmodified, configured Vditor converter for exact comparisons.
        js = file.read_text().replace("prepareSnapshots(instance);", """
            const {lute, ir} = instance.vditor;
            const original = lute.VditorIRDOM2Md.bind(lute);
            window.referenceMarkdown = () => original(ir.element.innerHTML);
            prepareSnapshots(instance);""")
        return route.fulfill(body=js, content_type="text/javascript")
    if file.is_file():
        return route.fulfill(path=file)
    route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(service_workers="block")
    page.set_default_timeout(6000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", serve)
    page.goto(origin + "/#/notes")
    expect(page.locator("input[type=search]")).to_be_visible()
    assert not any(path.startswith("assets/lib/") for path in requests)

    page.goto(origin + "/write.html")
    page.locator("#instant .vditor-ir pre[contenteditable=true]").wait_for()
    page.locator("[data-mode=split]").click()
    source = page.locator("#source")
    pane = page.locator("#preview")
    body = "# Title\n\n[ref][label]\n\n$$\nx^2 \\tag{a}\n$$\n\nEdit\n\n- $y$\n- $z$\n\n[label]: #first"
    page.locator("#title").fill("Title")
    source.fill(body)
    expect(pane.locator(".katex")).to_have_count(3)
    expect(pane.locator("h1")).to_have_count(0)
    page.evaluate("window.originalNodes = Array.from(document.querySelectorAll('#preview .katex'))")
    updated = body.replace("Edit", "Edited 中文")
    source.fill(updated)
    expect(pane).to_contain_text("Edited 中文")
    assert page.evaluate("originalNodes.every(node => node.isConnected)")
    pane.locator(".katex").last.click()
    assert source.evaluate("s => s.selectionStart") == updated.index("$z$")+1
    source.fill(updated.replace("#first", "#second"))
    expect(pane.locator("a")).to_have_attribute("href", "#second")
    source.fill("~~~\n" + body + "\n~~~")
    expect(pane.locator("pre code")).to_contain_text("x^2")
    expect(pane.locator(".katex")).to_have_count(0)
    source.fill('<div>\n\n$x$\n\n</div>\n\n<img src="https://example.org/pixel" onerror="alert(1)">')
    expect(pane.locator(".entry-body > div .katex")).to_have_count(1)
    expect(pane.locator("img")).to_have_count(1)
    assert not pane.locator("img").get_attribute("src")
    assert not pane.locator("img").get_attribute("onerror")
    assert "pixel" not in requests

    text = body + "\n\n中文 $a < b$ and `$literal$`.\n\n> **Bold** $z$\n\nLast"
    source.fill(text)
    page.locator("[data-mode=instant]").click()
    expect(page.locator("#instant .katex")).to_have_count(5)
    assert page.evaluate("editor.getValue() === referenceMarkdown()")
    original = page.evaluate("referenceMarkdown()")
    last = page.locator("#instant .vditor-ir p").filter(has_text="Last").last
    last.click()
    page.keyboard.press("End")
    page.keyboard.insert_text(" edited")
    expect(last).to_contain_text("Last edited")
    page.wait_for_timeout(250)
    assert page.evaluate("editor.getValue() === referenceMarkdown()")
    page.keyboard.press("ControlOrMeta+z")
    expect(last).to_have_text("Last")
    assert page.evaluate("editor.getValue() === referenceMarkdown()")
    page.locator("[data-mode=split]").click()
    # Vditor normalizes whitespace after editing. Undo must match its original output.
    assert source.input_value() == original
    page.locator("#new").click()
    page.locator("[data-mode=split]").click()
    expect(pane.locator(".entry-body")).to_be_empty()
    assert not errors, errors
    browser.close()
print("PASS: calendar assets, incremental DOM, offsets, references, fences, sanitization, Instant snapshots and undo")
