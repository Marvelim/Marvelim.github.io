"""Browser smoke tests. Serve the site on port 8765 and install Python Playwright."""
import json
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build_posts import build_index
from sync_posts import only_added_metadata


with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    posts_dir = root / "content/posts"
    posts_dir.mkdir(parents=True)
    (posts_dir / "first.md").write_text("---\ntitle: First\ndate: 2024-02-29\n---\n# First\n\n$$x$$\n\nHello **world**")
    (posts_dir / "draft.md").write_text("---\ndraft: true\n---\nDraft")
    build_index(root)
    first, = json.loads((root / "content/posts.json").read_text())
    assert first["summary"] == "Hello world" and first["category"] == "Uncategorized"
    original = root / "original.md"
    original.write_bytes((posts_dir / "first.md").read_bytes())
    local = posts_dir / "first.md"
    local.write_text(original.read_text().replace("\n---\n", "\ncategory: RL\nsummary: Preview\n---\n"))
    assert only_added_metadata(local, original)
    build_index(root)
    first, = json.loads((root / "content/posts.json").read_text())
    assert first["category"] == "RL" and first["summary"] == "Preview"
    local.write_text(local.read_text() + "\n\n## A short lesson\n\n[2023-01-12](#/note/lesson) · Theory\n")
    build_index(root)
    first, = json.loads((root / "content/posts.json").read_text())
    assert first["sections"] == [
        {"title": "A short lesson", "slug": "lesson", "date": "2023-01-12", "category": "Theory"}
    ]
    original.write_text(original.read_text() + " changed")
    assert not only_added_metadata(local, original)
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

    # Exercise the combined filters without changing the public posts.
    fixtures = [
        {"slug": "first", "date": "2026-10-20", "title": "First note", "category": "RL & AI", "summary": "Short preview",
         "sections": first["sections"]},
        {"slug": "second", "date": "2026-10-20", "title": "Second note"},
        {"slug": "older", "date": "2026-09-02", "title": "Older note", "category": "RL & AI"},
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
    expect(page.locator(".post-preview")).to_have_count(2)
    expect(page.locator(".entry-body")).to_have_count(0)
    page.get_by_role("link", name="First note", exact=True).click()
    expect(page.locator(".page-note h1")).to_have_text("First note")
    expect(page.locator(".entry-body").first).to_contain_text("Hello calendar.")
    expect(page.locator(".entry-body").first.locator("h1")).to_have_count(0)
    expect(page.locator(".katex").first).to_be_visible()
    expect(page.locator(".entry-body img").first).to_have_attribute(
        "src", "http://127.0.0.1:8765/content/posts/photo.png"
    )
    page.get_by_role("link", name="Back to the calendar").click()
    expect(page.locator('[data-day="2026-10-20"]')).to_have_attribute("aria-pressed", "true")
    page.locator('[data-day="2026-10-21"]').click()
    expect(page.locator(".notes-empty")).to_contain_text("No notes on this day")
    page.get_by_role("link", name="Latest note").click()
    expect(page.locator(".post-preview")).to_have_count(2)
    page.go_back()
    expect(page.locator('[data-day="2026-10-21"]')).to_have_attribute("aria-pressed", "true")
    page.get_by_text("Clear all").click()
    expect(page.locator(".post-preview")).to_have_count(3)
    page.get_by_role("button", name="Categories", exact=True).click()
    page.locator('[data-category="RL & AI"]').click()
    expect(page.locator(".post-preview")).to_have_count(2)
    search = page.get_by_role("searchbox")
    search.fill("FIRST")
    expect(page.locator(".post-preview")).to_have_count(1)
    page.get_by_role("button", name="Calendar", exact=True).click()
    page.locator('[data-day="2026-10-20"]').click()
    expect(page.locator('[data-day="2026-10-20"]')).to_have_attribute("aria-pressed", "true")
    page.reload()
    expect(search).to_have_value("FIRST")
    expect(page.locator('[data-category="RL & AI"]')).to_have_attribute("aria-pressed", "true")
    page.get_by_role("link", name="First note", exact=True).click()
    page.get_by_role("link", name="Back to the calendar").click()
    expect(search).to_have_value("FIRST")
    search.fill("older")
    expect(page.locator(".notes-empty")).to_contain_text("No matching notes")
    expect(page.locator(".calendar-day.has-notes")).to_have_count(0)
    page.get_by_role("button", name="Calendar", exact=True).click()
    expect(page.get_by_role("link", name="Latest note")).to_have_attribute(
        "href", "#/notes/2026-09-02?category=RL+%26+AI&q=older"
    )
    page.get_by_role("link", name="Remove date filter").click()
    expect(page.locator(".post-preview")).to_have_count(1)
    expect(page.locator(".post-preview")).to_contain_text("Older note")
    expect(page.locator(".site-nav a")).to_have_text(["About", "Notes", "Misc"])
    page.goto("http://127.0.0.1:8765/#/blog")
    expect(page).to_have_url("http://127.0.0.1:8765/#/notes")
    expect(page.locator(".post-preview")).to_have_count(3)
    expect(page.locator(".post-preview").first).to_contain_text("Short preview")
    expect(page.locator(".calendar")).to_be_hidden()
    page.goto("http://127.0.0.1:8765/#/blog/first")
    expect(page).to_have_url("http://127.0.0.1:8765/#/note/first")
    expect(page.locator(".entry-body")).to_contain_text("Hello calendar.")
    page.get_by_role("link", name="Back to Notes").click()
    page.locator(".post-preview .entry-category").first.click()
    expect(page.locator(".post-preview")).to_have_count(2)
    page.goto("http://127.0.0.1:8765/#/notes?q=lesson")
    expect(page.locator(".post-preview")).to_have_count(1)
    expect(page.locator(".post-preview h2 a")).to_have_attribute("href", "#/note/lesson")
    page.goto("http://127.0.0.1:8765/#/notes/2023-01-12?category=Theory")
    page.get_by_role("link", name="First note", exact=True).click()
    expect(page.locator(".edit-note")).to_have_attribute("href", "write.html?edit=first")
    expect(page.locator(".entry-body")).to_contain_text("Hello calendar.")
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
    expect(page.get_by_role("searchbox")).to_be_visible()

    page.goto("http://127.0.0.1:8765/#/notes/2026-10-20")
    for width in [390, 320]:
        page.set_viewport_size({"width": width, "height": 844})
        expect(page.locator(".calendar")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 390, "height": 844})
    page.screenshot(path="/tmp/notes-calendar-mobile.png", full_page=True)
    page.get_by_text("Clear all").click()
    expect(page.locator(".calendar")).to_be_hidden()
    page.get_by_role("button", name="Categories", exact=True).click()
    page.locator("[data-category]").nth(1).click()
    expect(page.locator(".filtered-heading")).to_be_visible()
    page.get_by_role("button", name="Calendar", exact=True).click()
    expect(page.locator(".calendar")).to_be_visible()
    page.get_by_text("Clear all").click()
    expect(page.locator(".post-preview").first).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    browser.close()
print("PASS: index validation, empty calendar, month/year/leap-day navigation, keyboard focus,")
print("category, title, date, Blog, full text, math, relative assets, permalinks, browser back, errors/retry, mobile.")
