# minimal-blog

A deliberately small, light, editorial personal site. Every page is written in
**Markdown + LaTeX** — GitHub Actions prepares the browser libraries and post index at deployment.

## How it works

```
minimal-blog/
├── index.html        # tiny shell (you rarely touch this)
├── assets/
│   ├── styles.css     # the whole look lives here
│   └── app.js         # loads a .md file and renders it (Markdown + KaTeX)
└── content/
    └── about.md       # ← your pages live here, in Markdown
```

`index.html` loads the Markdown file named by the URL hash:

- `/`            → `content/about.md`  (home)
- `/#/about`     → `content/about.md`
- `/#/notes`     → Browse short previews and filter by title, category and date
- `/#/notes/2026-12` → Notes for a month (append `-23` for a single day)
- `/#/note/slug` → Read one note
- `/#/misc`      → `content/misc.md`

## Add a page

Drop a new file in `content/`, e.g. `content/research.md`:

```markdown
---
title: Research
---

# Research

Some prose with inline math $e^{i\pi} + 1 = 0$ and a display block:

$$\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0}$$
```

Then link to it from any page with `[Research](#/research)`. That's it.

Math uses standard LaTeX delimiters: `$ ... $` inline, `$$ ... $$` display.

## Write online

Open **Notes → + Write**, or **Edit** on a note’s own page. Instant mode renders
Markdown and KaTeX in place. Source keeps the literal text. Split shows source
and live output together. Click a sentence in the Split preview to jump to
its Markdown and briefly highlight the line. Clicking math jumps to the start
of the formula. Links and text selection still work. Preview uses the public note renderer. Instant mode
may normalize Markdown when editing. Use Source for exact formatting.

Choose an existing category or type a new one. The optional summary is
plain text. If you leave it empty, the index uses the first prose paragraph
when available. For posts made up of equations or images, add a summary by hand.
Deploy the publisher Worker with the updated editor so online edits save the
category in the Markdown file.

### Link to a formula

Use a unique KaTeX tag in a display equation and link to it anywhere in the
same note. Tags are internal labels. They stay in the Markdown source and
are hidden in rendered equations and hover previews.

```markdown
$$
G_t = r_t + \gamma G_{t+1} \tag{PG}
$$

回到[这个公式](#eq-PG)，我们可以继续展开。
```

Hover over the words to preview the formula. In Split's preview, Preview
mode and the reader, click to jump to it or use Tab and Enter. Escape closes
the preview. On touch screens, tap once to preview and again to jump.
Source and Instant keep normal text editing on click. For a multi-line
derivation, place the tag after `\end{aligned}` and before the closing `$$`.

### Public and private notes

The editor automatically saves local drafts in IndexedDB. Cmd/Ctrl+S saves
without publishing. Use **Drafts** to reopen one. Clearing site data removes
local edits. Use **Export Markdown** for backups.

**Publish privately** creates an owner-only edition in the Cloudflare Worker’s
SQLite-backed Durable Object. A complete bilingual draft includes both titles
and all aligned paragraphs. Switch between **中文** and **English** in the
reader. Changes to the draft stay local until **Update private**. A stale
update is rejected. A private edition never goes through the public post API.

On another device, open **Notes → Private → Sign in with GitHub**.
The Worker checks the owner’s numeric GitHub ID. Signed-in owners see private
and public editions together in Notes and can use the Public or Private filter.
The tab keeps a read-only pass for up to an hour. Sign out before leaving a
shared computer. Local drafts are still stored in that browser profile.
Deploy the matching Worker with the PRIVATE_NOTES binding and migration before
deploying the site. Run `node tests/publisher.mjs` and `python3 tests/privacy.py`
for the SQLite, authorization and browser tests.

**Make private** stores the new edition before requesting withdrawal of an
existing public post. The public site updates after deployment. Previous
versions can remain in Git history, caches and copies. Move the withdrawn
local source out of `content/posts/` before syncing to prevent republication.

The options menu imports and exports Markdown, inserts images and signs out.
Images are embedded in the Markdown (700 KB each, 1 MB per complete post).
In Instant mode they are appended. In Source or Split they go at the cursor.
Do not keep the only copy of important writing in browser storage.

**Publish publicly** or **Update public** opens a review dialog. Sign in with the blog owner's
GitHub account, then confirm. A GitHub App with Contents write access to just
this repository commits to main. The Worker restricts writes to public posts.
A stale revision is rejected. Export your draft before discarding it to reload
the current version. The public calendar refreshes when Actions finishes.

## Bilingual notes

Choose **Bilingual** to edit paragraph pairs. Click rendered text to edit it.
Enter starts the next source paragraph. Shift+Enter adds a line inside a block.
Blank lines separate pasted paragraphs. On narrow screens each translation
appears below its source. **Export English** downloads the English Markdown.

**Live translation** is opt-in for the current view. After owner sign-in,
DeepSeek Flash receives the title, a changed paragraph and up to two preceding
pairs for context. The API is metered. Pause or switch modes to stop automatic
requests. The editor waits 800 ms after typing or sends on leaving a paragraph.
It masks common math, code, links and embedded images and checks placeholders
before saving. Review translations before posting. Do not enable this feature
for private material that should not be sent to a third party.

All notes use the same English translation rules for titles, paragraphs and
retries. The Worker normalizes full-width parentheses and common Chinese
punctuation in translated prose before the editor restores protected content.
Plain paragraphs stream as usual. For paragraphs with protected spans, the
Worker checks the complete response for missing, repeated or reordered symbols.
If validation fails, it can make one additional metered call for text fragments
and reassemble them around the original symbols. A failed check leaves the
existing English untouched. These rules only affect new translation requests.

Manual English edits remain locked until you choose **Retranslate**. If the
source changes, review the text and click **Keep English** to accept the edit.
**Publish publicly** lets you choose English or the original. Only the chosen version
is published. The paired draft stays in IndexedDB in this browser.

The Worker needs a DEEPSEEK_API_KEY secret. On macOS open
`publisher/connect-deepseek.command`, or run
`cd publisher && npx wrangler secret put DEEPSEEK_API_KEY` and paste the
key into Wrangler's prompt. Never put the value in the static site or git.
Manual editing and publishing work without a DeepSeek key.
Run `python3 tests/bilingual.py` with Python Playwright and Chromium to test
the editor with simulated translation streams and no API charges.

## Publish a note locally

Create `content/posts/my-first-note.md` with a date and title:

```markdown
---
title: A small observation
date: 2026-10-20
category: Reinforcement Learning
summary: An optional short description.
---

Write your note here. Markdown, images, and LaTeX are supported.
```

Use letters, numbers, hyphens, or underscores in the filename. The date is the
calendar day on which the note appears. Several notes can share a date.
An optional `draft: true` keeps a post out of the calendar index, but files in
`content/posts/` are publicly accessible once deployed; keep private writing in
`content/notes/`.

Run `python3 scripts/build_posts.py` to refresh Notes locally.
`./push.sh` runs this automatically before publishing. The list uses
`content/posts.json`. The index accepts the older `course` field when
`category` is missing. Notes without either field appear under Uncategorized.

Notes shows the newest previews first. Filter by category, type part of a title or
pick a day. The calendar highlights dates matching the current category and
title search. Month arrows filter to that month. Arrow keys move between days
when a date has focus. Bookmark the URL to keep the current filters.

### Short notes

Add a section to `content/posts/some-unforgettable-lessons.md` for each reminder.
Keep a blank line between its heading and its dated permalink, for example

```markdown
## A new observation

[2026-12-28](#/note/a-new-observation) · Statistics

The part I want to remember.
```

Use a unique link for each entry and keep that link when editing. The list
shows one collection. Search, category and date filters can open its sections.
Update the date at the top of the file when adding a new reminder.

## Local notes

Notes are kept in the local `minimal-blog/content/notes/` folder for personal use.
These older private notes are separate from the public calendar.
`push.sh` excludes `content/notes/` and `content/notes.json`,
and deployment excludes them as well.

## Run locally

Browsers block `fetch()` of local files over `file://`, so serve over HTTP:

```bash
cd minimal-blog
npm ci --prefix scripts/vendor --ignore-scripts
npm run build --prefix scripts/vendor
python3 -B scripts/build_posts.py
python3 -m http.server 8000
# open http://localhost:8000
```

## Publish

Edit your content in this folder, then run:

```bash
./push.sh                 # commit message defaults to a timestamp
./push.sh "new blog post" # or pass your own message
```

The local publishing script first pulls public posts and checks for conflicts.
It mirrors the site files, excluding local notes, into the git repo and pushes to
`main`. GitHub Actions builds and deploys to https://marvelim.github.io (live
in about a minute). The repo path is set near the top of `push.sh`.


## Publisher maintenance

The separate Worker in `publisher/` uses the GitHub App callback
`https://marvelim.github.io/write.html`. Keep CLIENT_ID, CLIENT_SECRET and
SESSION_KEY (32 random bytes, base64) in Cloudflare Worker secrets.
Use `cd publisher && npx wrangler deploy` after Worker code changes.
The browser uses a PKCE redirect and holds the resulting encrypted ticket in
memory for up to one hour. Reloading requires signing in again.

Run `node tests/publisher.mjs` with Node 22+ and `python3 tests/writer.py`
with Python Playwright and Chromium. These use simulated GitHub responses.
Run `python3 tests/calendar.py` with a local HTTP server on port 8765.
