"""Browser smoke tests. Serve the site on port 8765 and install Python Playwright."""
import json
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build_posts import build_index


with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    posts_dir = root / "content/posts"
    posts_dir.mkdir(parents=True)
    (posts_dir / "first.md").write_text("---\ntitle: First\ndate: 2024-02-29\n---\nHello")
    (posts_dir / "draft.md").write_text("---\ndraft: true\n---\nDraft")
    build_index(root)
    assert len(json.loads((root / "content/posts.json").read_text())) == 1
    (posts_dir / "invalid.md").write_text("---\ndate: 2026-02-29\n---\nInvalid")
    try:
        build_index(root)
        raise AssertionError("Invalid date accepted")
    except ValueError:
        pass

with sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(viewport={"width": 1200, "height": 1100}, timezone_id="Asia/Shanghai")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/content/posts.json", lambda route: route.fulfill(json=[]))
    page.goto("http://127.0.0.1:8765/#/notes/2026-10-20")
    page.wait_for_load_state("networkidle")
    expect(page.locator(".calendar-day")).to_have_count(31)
    expect(page.locator(".notes-empty")).to_contain_text("The first note")
    expect(page.locator(".site-nav a.active")).to_have_text("Notes")
    page.screenshot(path="/tmp/notes-calendar-desktop.png", full_page=True)
    page.get_by_role("button", name="Next month").click()
    expect(page.locator("#calendar-month")).to_contain_text("November")
    page.get_by_role("button", name="Previous month").click()
    expect(page.locator("#calendar-month")).to_contain_text("October")
    page.goto("http://127.0.0.1:8765/#/notes/2024-02-29")
    expect(page.locator(".calendar-day")).to_have_count(29)
    page.locator('[data-day="2024-02-29"]').focus()
    page.keyboard.press("ArrowRight")
    expect(page.locator('[data-day="2024-03-01"]')).to_be_focused()
    page.goto("http://127.0.0.1:8765/#/notes/2026-12-31")
    page.get_by_role("button", name="Next month").click()
    expect(page.locator("#calendar-month")).to_have_text("January 2027")
    page.get_by_role("button", name="Today", exact=True).click()
    expect(page.locator('[aria-current="date"]')).to_have_attribute("aria-pressed", "true")

    # Fixture posts exist only in intercepted requests; public calendar stays empty.
    fixtures = [
        {"slug": "first", "date": "2026-10-20", "title": "First note"},
        {"slug": "second", "date": "2026-10-20", "title": "Second note"},
        {"slug": "older", "date": "2026-09-02", "title": "Older note"},
    ]
    page.route("**/content/posts.json", lambda route: route.fulfill(json=fixtures))
    def serve_post(route):
        slug = route.request.url.rsplit("/", 1)[1].removesuffix(".md")
        title = next(post["title"] for post in fixtures if post["slug"] == slug)
        route.fulfill(body=f"---\ntitle: {title}\n---\n# {title}\n\nHello **calendar**.\n\n$x^2$\n\n![test](./photo.png)")
    page.route("**/content/posts/*.md", serve_post)
    page.route("**/content/posts/photo.png", lambda route: route.fulfill(status=204))
    page.goto("http://127.0.0.1:8765/#/notes/2026-10-01")
    page.reload()
    page.locator('[data-day="2026-10-20"]').click()
    expect(page.locator(".journal-entry")).to_have_count(2)
    expect(page.locator(".entry-body").first).to_contain_text("Hello calendar.")
    expect(page.locator(".entry-body").first.locator("h1")).to_have_count(0)
    expect(page.locator(".katex").first).to_be_visible()
    expect(page.locator(".entry-body img").first).to_have_attribute(
        "src", "http://127.0.0.1:8765/content/posts/photo.png"
    )
    page.get_by_role("link", name="First note", exact=True).click()
    expect(page.locator(".page-note h1")).to_have_text("First note")
    page.get_by_role("link", name="Back to the calendar").click()
    expect(page.locator('[data-day="2026-10-20"]')).to_have_attribute("aria-pressed", "true")
    page.locator('[data-day="2026-10-21"]').click()
    expect(page.locator(".notes-empty")).to_contain_text("No notes on this day")
    page.get_by_role("link", name="Latest note").click()
    expect(page.locator(".journal-entry")).to_have_count(2)
    page.go_back()
    expect(page.locator('[data-day="2026-10-21"]')).to_have_attribute("aria-pressed", "true")
    page.goto("http://127.0.0.1:8765/#/note/missing")
    expect(page.locator("h1")).to_have_text("Note not found")
    page.get_by_role("link", name="About", exact=True).click()
    expect(page.locator(".profile h1")).to_have_text("Mingyu Li")

    # Error state and retry on index failure.
    page.unroute("**/content/posts/*.md")
    page.unroute("**/content/posts.json")
    page.route("**/content/posts.json", lambda route: route.fulfill(status=503))
    page.goto("http://127.0.0.1:8765/#/notes")
    page.reload()
    expect(page.get_by_role("button", name="Try again")).to_be_visible()
    page.unroute("**/content/posts.json")
    page.get_by_role("button", name="Try again").click()
    expect(page.locator(".calendar")).to_be_visible()

    page.goto("http://127.0.0.1:8765/#/notes/2026-10-20")
    for width in [390, 320]:
        page.set_viewport_size({"width": width, "height": 844})
        expect(page.locator(".calendar")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 390, "height": 844})
    page.screenshot(path="/tmp/notes-calendar-mobile.png", full_page=True)
    assert not errors, errors
    browser.close()
print("PASS: index validation, empty calendar, month/year/leap-day navigation, keyboard focus,")
print("multiple posts, full text, math, relative assets, permalinks, browser back, errors/retry, mobile.")
