/* Markdown pages and searchable note previews. */

const DEFAULT_PAGE = "about";
let renderVersion = 0;
let postsRequest, markdownReady, mathReady;

// Start these alongside the article request. The calendar needs none of them.
function prepareMarkdown() {
  return markdownReady ||= Promise.all([
    loadAsset("marked/marked.min.js"),
    loadAsset("dompurify/dist/purify.min.js")
  ]).then(configureMarkdown).catch(error => {
    markdownReady = null;
    throw error;
  });
}

function prepareMath() {
  return mathReady ||= Promise.all([
    prepareMarkdown(),
    loadAsset("katex/katex.min.css"),
    loadAsset("katex/katex.min.js", "", true),
    loadAsset("marked-katex-extension/lib/index.umd.js", "", true)
  ]).then(configureMath).catch(() => {
    // Keep the text readable if the optional typesetter is unavailable.
    mathReady = null;
  });
}

const safeSlug = (s) => s.replace(/[^a-z0-9_-]/gi, "");

async function fetchText(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(String(res.status));
  return res.text();
}

// Highlight the nav link for the current top-level section.
function setActiveNav(section) {
  document.querySelectorAll(".site-nav a").forEach((a) => {
    const route =
      a.getAttribute("href").replace(/^#\/?/, "").split("/")[0] || DEFAULT_PAGE;
    a.classList.toggle("active", route === section);
  });
}

function parseHash() {
  return location.hash.split("?")[0]
    .replace(/^#\/?/, "")
    .trim()
    .split("/")
    .filter(Boolean)
    .map((part) => {
      try { return decodeURIComponent(part); } catch { return ""; }
    });
}

function notFound(path) {
  return (
    `<h1>Not found</h1><p>Couldn’t load <code>${escapeHtml(path)}</code>. ` +
    `If you opened this file directly, serve it over HTTP — see the README.</p>`
  );
}

async function renderPage(event) {
  const version = ++renderVersion;
  const seg = parseHash();
  const el = document.getElementById("content");
  let [route, key] = seg;
  // Preserve bookmarks from when the same posts had a separate Blog link.
  if (route === "blog") {
    route = key ? "note" : "notes";
    history.replaceState(null, "", key ? "#/note/" + encodeURIComponent(key) : "#/notes");
  }
  const privateView = route === "private" || route === "private-note";
  if (privateView || route === "notes" || route === "public" || route === "note") {
    const reading = route === "note" || route === "private-note";
    const wasNotes = el.classList.contains("page-notes");
    setActiveNav("notes");
    el.className = reading ? "content page-note" : "content page-notes";
    document.title = "Notes — Mingyu Li";
    if (el.dataset.route !== route) el.replaceChildren();
    el.dataset.route = route;
    try {
      if (reading) prepareMath();
      const [publicPosts, personal] = await Promise.all([
        privateView ? [] : loadPosts(),
        privateView || route === "notes" ? library.read(reading ? key : undefined) : null,
        reading ? prepareMarkdown() : null
      ]);
      if (version !== renderVersion) return;
      if (privateView && !personal) {
        const dest = reading && key ? encodeURIComponent(key) : "";
        el.innerHTML = `<div class="back"><a href="#/notes">← Notes</a></div>
          <h1>Private notes</h1><p>Sign in with the owner’s GitHub account to read private notes.</p>
          <a href="write.html#signin=${dest}">Sign in with GitHub ↗</a>`;
        return;
      }
      const posts = publicPosts.concat((personal || []).map(p => ({
        ...p, slug:p.id, private:true, category:p.category || "Uncategorized"
      }))).sort((a,b) => b.date.localeCompare(a.date));
      if (reading) {
        if (privateView && posts.some(p => p.rows?.some(row => row.zh?.includes("$") || row.en?.includes("$")))) {
          await mathReady;
          if (version !== renderVersion) return;
        }
        if (wasNotes && event?.oldURL && !history.state?.archive) {
          history.replaceState({ archive: new URL(event.oldURL).hash }, "");
        }
        renderPost(el, posts, key, version, privateView);
      } else {
        renderNotes(el, posts, key, route);
      }
      if (!wasNotes || reading) window.scrollTo(0, 0);
    } catch {
      if (version !== renderVersion) return;
      el.innerHTML = `<h1>Notes</h1><p>Couldn’t load the notes.</p>
        <button class="notes-button" id="retry-notes">Try again</button> · <a href="#/public">Public</a> · <a href="#/private">Private</a>`;
      el.querySelector("#retry-notes").onclick = renderPage;
    }
    return;
  }
  return renderMarkdownPage(el, safeSlug(seg[0] || DEFAULT_PAGE), version);
}

async function renderMarkdownPage(el, slug, version) {
  el.className = "content page-" + slug;
  setActiveNav(slug);
  try {
    const [text] = await Promise.all([fetchText(`content/${slug}.md`), prepareMarkdown()]);
    const { meta, body } = parseFrontmatter(text);
    if (body.includes("$")) await prepareMath();
    if (version !== renderVersion) return;
    document.title = meta.title || "Mingyu Li";
    el.innerHTML = marked.parse(body);
  } catch {
    if (version !== renderVersion) return;
    document.title = "Not found";
    el.innerHTML = notFound(`content/${slug}.md`);
  }
  window.scrollTo(0, 0);
}

async function loadPosts() {
  if (!postsRequest) {
    postsRequest = fetchText("content/posts.json").then((text) => {
      const posts = JSON.parse(text);
      if (!Array.isArray(posts)) throw new Error("Invalid post index");
      return posts.filter((post) => typeof post.slug === "string" &&
        /^[a-zA-Z0-9_-]+$/.test(post.slug) && validDate(post.date))
        .map(post => ({ ...post, category: post.category || post.course || "Uncategorized" }))
        .sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
    }).catch((error) => {
      postsRequest = undefined;
      throw error;
    });
  }
  return postsRequest;
}

// Render simple powers in lecture titles without treating titles as Markdown.
function titleMarkup(title) {
  return escapeHtml(title).replace(/\^(\d+|\*)/g, "<sup>$1</sup>");
}

function categoryLink(category, archive) {
  return `<a class="entry-category" href="${archive}?category=${encodeURIComponent(category)}">${escapeHtml(category)}</a>`;
}

function renderPost(el, posts, slug, version, local) {
  const post = posts.find(item => item.slug === slug || item.sections?.some(section => section.slug === slug));
  const archive = local ? "#/private" : "#/notes";
  const back = history.state?.archive || archive;
  const label = back.startsWith("#/private") ? "Private" : back.startsWith("#/notes/") ? "the calendar" : "Notes";
  const edit = local ? "write.html#edition=" + encodeURIComponent(slug) : "write.html?edit=" + post?.slug;
  el.innerHTML = `<div class="back"><a href="${escapeHtml(back)}">← Back to ${label}</a>
    ${post ? `<a class="edit-note" href="${edit}">Edit</a>` : ""}</div>`;
  if (!post) {
    el.insertAdjacentHTML("beforeend", local ? "<h1>Private note</h1><p>This private edition is unavailable.</p>" :
      "<h1>Note not found</h1><p>This note is no longer available.</p>");
    return;
  }
  document.title = local ? "Private note — Notes" : `${post.title} — Mingyu Li`;
  el.insertAdjacentHTML("beforeend", `<article class="journal-entry">
    <header>
      <h1>${titleMarkup(post.title)}</h1>
      <div class="entry-meta">
        <a class="entry-date" href="${archive}/${post.date}"><time datetime="${post.date}">${formatDate(post.date)}</time></a>
        ${categoryLink(post.category, archive)}
        ${local ? "<span>Private · Only you</span>" : ""}
      </div>
    </header>
    <div class="entry-body"><p class="notes-muted" role="status">Loading note…</p></div>
  </article>`);
  const target = el.querySelector(".entry-body");
  if (local) {
    const article = el.querySelector(".journal-entry");
    const header = article.querySelector("h1");
    function show(lang) {
      article.lang = lang === "en" ? "en" : "zh-CN";
      const title = lang === "en" ? post.englishTitle : post.title;
      header.innerHTML = titleMarkup(title);
      target.replaceChildren(renderNoteBody(post.rows.map(row => row[lang]).join("\n\n"), null, title));
      article.querySelectorAll("[data-language]").forEach(button => {
        button.setAttribute("aria-pressed", button.dataset.language === lang);
      });
    }
    if (post.englishTitle) {
      article.querySelector(".entry-meta").insertAdjacentHTML("beforeend",
        `<div class="note-language" role="group" aria-label="Reading language">
          <button data-language="zh" lang="zh-CN">中文</button>
          <button data-language="en" lang="en">English</button>
        </div>`);
      article.querySelectorAll("[data-language]").forEach(button => {
        button.onclick = () => show(button.dataset.language);
      });
    }
    show("zh");
    return;
  }
  async function read() {
    try {
      const text = await fetchText(`content/posts/${post.slug}.md`);
      if (text.includes("$")) await prepareMath();
      if (version !== renderVersion) return;
      target.replaceChildren(postBody(text, post.slug, post.title));
      for (const section of post.sections || []) {
        const link = target.querySelector(`a[href="#/note/${section.slug}"]`);
        const meta = link?.closest("p");
        if (!meta) continue;
        meta.className = "section-meta";
        link.textContent = formatDate(section.date);
        if (section.slug === slug) meta.previousElementSibling?.scrollIntoView();
      }
    } catch {
      if (version !== renderVersion) return;
      target.innerHTML = '<p>This note couldn’t be loaded.</p><button class="notes-button">Try again</button>';
      target.querySelector("button").onclick = read;
    }
  }
  read();
}

function previewMarkup(post) {
  const local = post.private === true;
  return `<article class="post-preview">
    <div class="entry-meta">
      <time datetime="${post.date}">${formatDate(post.date)}</time>
      ${categoryLink(post.category, local ? "#/private" : "#/notes")}
      ${local ? '<span class="private-label">Private</span>' : ""}
    </div>
    <h2><a href="${local ? "#/private-note/" : "#/note/"}${encodeURIComponent(post.slug)}">${titleMarkup(post.parent?.title || post.title)}</a></h2>
    ${post.parent ? `<p>${titleMarkup(post.title)}</p>` : post.summary ? `<p>${escapeHtml(post.summary)}</p>` : ""}
  </article>`;
}

function calendarMarkup(monthKey, selected, today) {
  const first = new Date(`${monthKey}-01T12:00:00`);
  const year = first.getFullYear();
  const month = first.getMonth();
  const offset = (first.getDay() + 6) % 7; // Monday first.
  const length = new Date(year, month + 1, 0).getDate();
  const focusDay = [selected, today].find(day => validDate(day) && day.startsWith(monthKey)) || monthKey + "-01";
  let cells = "";
  for (let day = 1; day <= length; day++) {
    const key = `${monthKey}-${String(day).padStart(2, "0")}`;
    cells += `<button type="button" class="calendar-day" data-day="${key}"
      data-label="${formatDate(key)}${key === today ? ", today" : ""}" aria-pressed="${key === selected}"
      ${key === today ? 'aria-current="date"' : ""} tabindex="${key === focusDay ? "0" : "-1"}"
      ${day === 1 ? `style="grid-column-start:${offset + 1}"` : ""}>${day}</button>`;
  }
  return `<section class="calendar" id="calendar" aria-label="Notes calendar">
    <div class="calendar-toolbar">
      <h2 id="calendar-month">${formatDate(monthKey + "-01", { month: "long", year: "numeric" })}</h2>
      <button data-calendar-control="previous" aria-label="Previous month" ${monthKey === "1000-01" ? "disabled" : ""}>‹</button>
      <button data-calendar-control="next" aria-label="Next month" ${monthKey === "9999-12" ? "disabled" : ""}>›</button>
    </div>
    <div class="calendar-weekdays" aria-hidden="true">${Array.from("MTWTFSS", day => `<span>${day}</span>`).join("")}</div>
    <div class="calendar-grid" role="group" aria-labelledby="calendar-month" aria-describedby="calendar-help">${cells}</div>
    <span class="sr-only" id="calendar-help">Use the arrow keys to move between dates.</span>
    <div class="calendar-caption">
      <button data-calendar-control="today">Today</button>
      <a hidden>Latest note ↗</a>
    </div>
  </section>`;
}

function renderNotes(el, posts, key, route) {
  const archive = "#/" + route;
  const local = route === "private";
  const signedIn = !!library.session();
  const today = dateKey(new Date());
  const date = validDate(key) || validDate(`${key}-01`) ? key : "";
  const params = new URLSearchParams(location.hash.split("?")[1]);
  const category = params.get("category") || "";
  // Keep a collection together in the feed, but let filters find individual entries.
  const entries = posts.flatMap(post => [
    post, ...(post.sections || []).map(section => ({ ...section, parent: post }))
  ]);
  const inCategory = entries.filter(entry => !category || entry.category === category)
    .sort((a, b) => b.date.localeCompare(a.date));
  const month = (date || inCategory[0]?.date || posts[0]?.date || today).slice(0, 7);
  // Keep categories in the fragment so private names never enter HTTP requests.
  const defaults = new URLSearchParams();
  if (category) defaults.set("category", category);
  if (local || (category && inCategory.some(entry => entry.private))) defaults.set("private", "1");
  const writeURL = "write.html?date=" + (validDate(date) ? date : today) + "&new" +
    (defaults.size ? "#" + defaults : "");
  const categories = new Map();
  for (const post of posts) {
    const topics = new Set([post.category, ...(post.sections || []).map(section => section.category)]);
    for (const topic of topics) categories.set(topic, (categories.get(topic) || 0) + 1);
  }
  const choices = [["", posts.length], ...Array.from(categories).sort(([a, n], [b, m]) => m - n || a.localeCompare(b))];
  const previous = document.activeElement;
  const focusControl = previous?.dataset.calendarControl;
  const focusDay = previous?.dataset.day;
  const calendarOpen = Boolean(date && (focusControl || focusDay || !previous?.closest(".archive")));
  const selectedLabel = !date ? "" : validDate(date) ? formatDate(date) :
    formatDate(month + "-01", { month: "long", year: "numeric" });

  el.innerHTML = `<header class="notes-header">
      <h1>Notes<span class="notes-title-dot" aria-hidden="true">.</span></h1>
      <nav class="note-visibility" aria-label="Note visibility">
        ${signedIn ? `<a href="#/notes" ${route === "notes" ? 'aria-current="page"' : ""}>All</a>` : ""}
        <a href="${signedIn ? "#/public" : "#/notes"}" ${!local && (!signedIn || route === "public") ? 'aria-current="page"' : ""}>Public</a>
        <a href="#/private" ${local ? 'aria-current="page"' : ""}>
          <svg aria-hidden="true" viewBox="0 0 16 16"><rect x="3" y="7" width="10" height="8" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2M8 10v2"/></svg>Private</a>
      </nav>
      <a class="write-note" href="${escapeHtml(writeURL)}">+ Write</a>
    </header>
    <div class="archive">
      ${signedIn ? '<div class="private-hint">Signed in as Marvelim · <button class="notes-button" id="sign-out">Sign out</button></div>' : ""}
      <div class="note-filters" role="search" aria-label="Filter notes">
        <div class="filter-controls">
          <div class="note-search">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
            <input type="search" aria-label="Search notes by title" placeholder="Search by title" value="${escapeHtml(params.get("q") || "")}">
          </div>
          <button aria-expanded="${calendarOpen}" aria-controls="calendar">
            <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6M17 2v6M3 11h18"/></svg>
            Calendar
          </button>
          <button aria-expanded="false" aria-controls="categories">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 5h7l2 3h9v12H3Z"/></svg>
            Categories
          </button>
        </div>
        ${calendarMarkup(month, date, today)}
        <section class="categories" id="categories" aria-label="Categories">
          ${choices.map(([name, count]) => `<button data-category="${escapeHtml(name)}" aria-pressed="${name === category}">
            ${escapeHtml(name || "All notes")}<span>${count}</span></button>`).join("")}
        </section>
      </div>
      <section class="note-results" aria-label="Notes" aria-live="polite"></section>
    </div>`;

  if (signedIn) el.querySelector("#sign-out").onclick = () => {
    library.forget();
    history.replaceState(null, "", "#/notes");
    el.replaceChildren();
    renderPage();
  };
  const search = el.querySelector('input[type="search"]');
  const results = el.querySelector(".note-results");
  function archiveURL(nextDate, nextCategory) {
    const query = new URLSearchParams();
    if (nextCategory) query.set("category", nextCategory);
    if (search.value) query.set("q", search.value);
    return archive + (nextDate ? "/" + nextDate : "") + (query.size ? "?" + query : "");
  }
  function updateResults() {
    const normalize = text => text.normalize("NFKC").toLowerCase().replace(/\^(?=[\d*])/g, "");
    const query = normalize(search.value.trim());
    const found = inCategory.filter(post => normalize(post.title).includes(query) || normalize(post.englishTitle || "").includes(query));
    const matches = new Map();
    const byDate = new Map();
    for (const post of found) {
      const owner = post.parent || post;
      if (post.date.startsWith(date) && (!matches.has(owner) || (date && post.parent))) {
        matches.set(owner, post);
      }
      if (!post.date.startsWith(month)) continue;
      if (!byDate.has(post.date)) byDate.set(post.date, new Map());
      byDate.get(post.date).set(owner, post.title);
    }
    for (const button of el.querySelectorAll("[data-day]")) {
      const titles = Array.from(byDate.get(button.dataset.day)?.values() || []);
      button.classList.toggle("has-notes", titles.length > 0);
      button.title = titles.join(" · ");
      button.setAttribute("aria-label", `${button.dataset.label}, ${titles.length} ${titles.length === 1 ? "note" : "notes"}`);
    }
    const latest = el.querySelector(".calendar-caption a");
    latest.hidden = !found.length;
    if (found.length) latest.href = archiveURL(found[0].date, category);

    let html = "";
    if (date || category || query) {
      html = `<div class="filtered-heading">
        <span>${date ? `<a href="${escapeHtml(archiveURL("", category))}" aria-label="Remove date filter">${selectedLabel} ×</a> · ` : ""}
        ${escapeHtml([category, matches.size + (matches.size === 1 ? " note" : " notes")].filter(Boolean).join(" · "))}</span>
        <a href="${archive}">Clear all</a></div>`;
    }
    html += Array.from(matches.values(), previewMarkup).join("");
    if (!matches.size) {
      const message = !posts.length ? (local ? "No privately published notes yet." : "The first note will appear here.") :
        validDate(date) && !category && !query ? "No notes on this day." : "No matching notes.";
      html += `<div class="notes-empty"><p>${message}</p></div>`;
    }
    results.innerHTML = html;
  }
  updateResults();
  const toggles = el.querySelectorAll(".filter-controls button");
  function togglePanel(active) {
    for (const toggle of toggles) {
      toggle.setAttribute("aria-expanded", toggle === active && toggle.getAttribute("aria-expanded") !== "true");
    }
  }
  for (const toggle of toggles) toggle.onclick = () => togglePanel(toggle);
  search.onfocus = () => togglePanel(null);
  search.oninput = () => {
    history.replaceState(null, "", archiveURL(date, category));
    updateResults();
  };
  el.querySelectorAll("[data-category]").forEach(button => {
    button.onclick = () => {
      el.querySelector('[aria-controls="categories"]').focus({ preventScroll: true });
      togglePanel(null);
      location.hash = archiveURL(date, button.dataset.category);
    };
  });
  if (previous?.getAttribute("aria-controls") === "categories") {
    el.querySelector('[aria-controls="categories"]').focus({ preventScroll: true });
  }
  const navigate = key => { location.hash = archiveURL(key, category); };
  el.querySelectorAll("[data-day]").forEach(button => {
    button.onclick = () => navigate(button.dataset.day === date ? "" : button.dataset.day);
    button.onkeydown = event => {
      const shifts = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
      if (!(event.key in shifts)) return;
      event.preventDefault();
      const next = new Date(`${button.dataset.day}T12:00:00`);
      next.setDate(next.getDate() + shifts[event.key]);
      if (validDate(dateKey(next))) navigate(dateKey(next));
    };
  });
  el.querySelectorAll("[data-calendar-control]").forEach(button => {
    button.onclick = () => {
      const control = button.dataset.calendarControl;
      const next = new Date(`${month}-01T12:00:00`);
      next.setMonth(next.getMonth() + (control === "previous" ? -1 : 1));
      navigate(control === "today" ? today : dateKey(next).slice(0, 7));
    };
    if (button.dataset.calendarControl === focusControl) button.focus({ preventScroll: true });
  });
  if (focusDay) el.querySelector('[data-day][tabindex="0"]')?.focus({ preventScroll: true });
}

// Warm the writer only on intent. Calendar readers never need the Instant engine.
const prefetched = new Set();
function warmWriter(event) {
  const link = event.target.closest("a.write-note, a.edit-note");
  if (!link || link.hash || navigator.connection?.saveData || link.origin !== location.origin) return;
  for (const href of [link.href, "assets/write.js?v=13", "assets/split.js?v=2", "assets/bilingual.js?v=5", "assets/write.css?v=9"]) {
    if (prefetched.has(href)) continue;
    prefetched.add(href);
    const hint = document.createElement("link");
    hint.rel = "prefetch";
    hint.href = href;
    document.head.append(hint);
  }
}
for (const type of ["pointerover", "focusin", "pointerdown"]) {
  document.getElementById("content").addEventListener(type, warmWriter);
}
window.addEventListener("pageshow", event => {
  if (event.persisted) renderPage();
});
window.addEventListener("pagehide", () => {
  if (library.session() || location.hash.startsWith("#/private")) document.getElementById("content").replaceChildren();
});
const readerSession = library.session();
if (readerSession) setTimeout(() => {
  if (!library.session()) {
    document.getElementById("content").replaceChildren();
    renderPage();
  }
}, readerSession.until - Date.now() + 10);
window.addEventListener("hashchange", renderPage);
const monoFont = document.getElementById("mono-font");
if (monoFont.sheet) monoFont.media = "all";
else monoFont.onload = () => { monoFont.media = "all"; };
renderPage();
