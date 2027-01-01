"use strict";
const publisher = "https://marvelim-notes.marvelim.workers.dev";
const byId = id => document.getElementById(id);
const titleField = byId("title"), dateField = byId("date"), source = byId("source");
const params = new URLSearchParams(location.search);
const encoder = new TextEncoder();
let editor, db, note, mode = "source", ticket, lastInstant, saving, unsaved = false;
let instantLoading, preferInstant, rendererReady = false, mathReady;
let previewTimer, countTimer;
const instantButton = document.querySelector('[data-mode="instant"]');
const preview = document.querySelector("#preview .entry-body");

function notice(text, link, label) {
  const el = byId("message");
  el.textContent = text;
  el.hidden = !text;
  if (link) {
    const a = document.createElement("a");
    a.href = link;
    a.textContent = label;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    el.append(" ", a);
  }
}
function report(error) { notice(error.message || String(error)); }
function action(label, fn, primary = false) {
  const button = document.createElement("button");
  button.textContent = label;
  if (primary) button.className = "primary";
  button.onclick = () => {
    byId("panel").close();
    Promise.resolve().then(fn).catch(report);
  };
  byId("options").append(button);
  return button;
}
function panel(heading, text) {
  byId("heading").textContent = heading;
  const info = document.createElement("p");
  info.textContent = text;
  byId("options").replaceChildren(info);
  byId("panel").showModal();
}
byId("close").onclick = () => byId("panel").close();

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("notes-writer");
    request.onupgradeneeded = () => {
      request.result.createObjectStore("drafts", { keyPath: "id" }).createIndex("slug", "slug");
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      notice("");
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}
function drafts(method, arg) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("drafts", method.startsWith("get") ? "readonly" : "readwrite");
    const store = tx.objectStore("drafts");
    const req = store[method](arg);
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
// Old writer tabs can stay open. Use the index where available without a blocking upgrade.
async function draftBySlug(slug) {
  const store = db.transaction("drafts").objectStore("drafts");
  if (!store.indexNames.contains("slug")) return (await drafts("getAll")).find(n => n.slug === slug);
  return new Promise((resolve, reject) => {
    const req = store.index("slug").get(slug);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function ownerDraft(n) {
  return n?.privateRevision || n?.privateDraft;
}
function blank(date) {
  return { id: crypto.randomUUID(), title: "", date: validDate(date) ? date : dateKey(new Date()),
    category: "", summary: "", body: "", updated: 0 };
}
function slugFor(n) {
  const words = n.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-|-$/g, "");
  return n.slug || n.date + "-" + (words || "note") + "-" + n.id.slice(0, 6);
}
function markdown(n) {
  return "---\ntitle: " + n.title.trim() + "\ndate: " + n.date +
    (n.category?.trim() ? "\ncategory: " + n.category.trim() : "") +
    (n.summary ? "\nsummary: " + n.summary.trim() : "") + "\n---\n\n" + n.body;
}
function fromMarkdown(text, fallback) {
  const { meta, body } = parseFrontmatter(text.replace(/\r\n/g, "\n"));
  return { ...blank(meta.date), title: meta.title || fallback,
    category: meta.category || meta.course || "", summary: meta.summary || "", body };
}
async function blobSha(text) {
  const bytes = encoder.encode(text);
  const hash = await crypto.subtle.digest("SHA-1", encoder.encode("blob " + bytes.length + "\0" + text));
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,"0")).join("");
}
async function loadPost(slug) {
  if (!/^[a-zA-Z0-9_-]+$/.test(slug)) throw Error("Invalid note address.");
  const path = "content/posts/" + slug + ".md";
  // Use the blob we actually opened as the expected revision, including on stale Pages caches.
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw Error("Could not load this note.");
  const text = await res.text();
  return { ...fromMarkdown(text, slug), slug, sha: await blobSha(text) };
}
const autoSize = CSS.supports("field-sizing", "content");
function fit(field) {
  if (autoSize || field.hidden) return;
  field.style.height = "auto";
  field.style.height = field.scrollHeight + "px";
}
function renderPreview() {
  if (mode !== "split" && mode !== "preview") return;
  if (rendererReady) splitPreview.render(note.body, note.slug, note.title.trim());
  else preview.textContent = note.body;
}
function countWords() {
  const words = note.body.replace(/data:image\/[^)]+/g, "").match(/[\p{Script=Han}]|(?:(?!\p{Script=Han})[\p{Letter}\p{Number}])+/gu);
  const count = words?.length || 0;
  byId("count").textContent = count + (count === 1 ? " word" : " words");
}
function display() {
  clearTimeout(previewTimer);
  previewTimer = null;
  clearTimeout(countTimer);
  fit(titleField);
  fit(byId("summary"));
  if (mode === "source") fit(source);
  renderPreview();
  countWords();
  displayPublication();
}
function displayPublication() {
  const dual = note.sha && note.privateRevision;
  byId("post").hidden = !!note.privateDraft;
  byId("post").textContent = note.sha ? "Update public ↗" : "Publish publicly ↗";
  byId("private").textContent = dual ? "Manage versions…" : note.sha ? "Make private…" : note.privateRevision ? "Update private" : "Publish privately";
  byId("visibility").textContent = dual ? "Private saved · Check public" : note.sha ? "Public" : note.privateRevision ? "Private edition" : note.privateDraft ? "Private draft" : "Local draft";
  document.title = note.sha && !dual ? note.title + " — Notes" : "Private — Notes";
}
function displayChanges(fields) {
  if ("title" in fields) {
    fit(titleField);
    if (note.sha && !note.privateRevision) document.title = note.title + " — Notes";
  }
  if ("body" in fields) {
    if (mode === "source") fit(source);
    clearTimeout(countTimer);
    countTimer = setTimeout(countWords, 180);
  }
  // Coalesce a burst, but keep showing progress during continuous typing.
  if (previewTimer == null && (mode === "split" || mode === "preview") &&
      ("body" in fields || "title" in fields)) {
    previewTimer = setTimeout(() => {
      previewTimer = null;
      renderPreview();
    }, 60);
  }
}
function persist() {
  note.updated = Date.now();
  unsaved = true;
  byId("saved").textContent = "Saving…";
  const pending = drafts("put", note);
  saving = pending;
  pending.then(() => {
    if (pending !== saving) return;
    unsaved = false;
    byId("saved").textContent = "Saved locally";
    if (location.search && new URLSearchParams(location.search).has("new")) {
      history.replaceState(null, "", "write.html#draft=" + encodeURIComponent(note.id));
    }
    localStorage.setItem("last-note", note.id);
  }).catch(() => {
    if (pending === saving) byId("saved").textContent = "Save failed — export a copy";
  });
  return pending;
}
function change(fields) {
  if (!note) return;
  if (Object.keys(fields).every(key => fields[key] === note[key])) return;
  Object.assign(note, fields);
  displayChanges(fields);
  persist();
}
function instantInput(body) {
  if (!note || mode !== "instant" || !editor) return;
  if (body !== lastInstant) {
    lastInstant = body;
    change({ body });
  }
}
function readInstant() {
  if (mode === "instant") instantInput(editor.getValue());
}
function switchMode(next) {
  preferInstant = next === "instant";
  if (mode === next) return;
  if (preferInstant && !editor) {
    prepareInstant();
    if (mode) return;
    next = "source";
  }
  readInstant();
  if (mode === "bilingual") bilingual.leave();
  mode = next;
  byId("takeaway-tools").hidden = next === "preview";
  titleField.hidden = next === "bilingual";
  byId("parallel").hidden = next !== "bilingual";
  if (next === "bilingual") bilingual.open();
  byId("instant").hidden = next !== "instant";
  if (next === "instant") {
    editor.setValue(note.body, true);
    lastInstant = editor.getValue();
  }
  source.hidden = next !== "source" && next !== "split";
  if (!source.hidden) source.value = note.body;
  source.style.height = "";
  byId("preview").hidden = next !== "preview" && next !== "split";
  byId("work").classList.toggle("split", next === "split");
  document.querySelectorAll("[data-mode]").forEach(button => {
    button.setAttribute("aria-pressed", button.dataset.mode === next);
  });
  display();
}
function openNote(n, keepDefaults = false) {
  if (mode === "bilingual") bilingual.leave();
  splitPreview.clear();
  note = n;
  saving = undefined;
  unsaved = false;
  titleField.value = n.title;
  dateField.value = n.date;
  byId("category").value = n.category || "";
  byId("summary").value = n.summary || "";
  byId("back").href = n.sha ? "./#/notes/" + n.date : "./#/notes";
  byId("saved").textContent = n.updated ? "Saved locally" : n.sha || n.privateRevision ? "Published version" : "New draft";
  if (!keepDefaults) history.replaceState(null, "", n.slug ? "write.html?draft=" + n.id + "&edit=" + n.slug :
    "write.html#" + (n.privateRevision ? "edition=" : "draft=") + encodeURIComponent(n.id));
  mode = null;
  switchMode(n.parallel ? "bilingual" : "instant");
  window.scrollTo(0,0);
}
async function flush() {
  readInstant();
  if (saving) await saving;
}
function newDraft(n) {
  notice("");
  openNote(n);
  if (n.body || n.title) persist();
  titleField.focus();
}
function bindEditor() {
  titleField.oninput = () => {
    titleField.value = titleField.value.replace(/[\r\n]+/g, " ");
    change({ title: titleField.value });
  };
  titleField.onkeydown = e => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      if (mode === "instant") editor.focus();
      else if (!source.hidden) source.focus();
    }
  };
  dateField.oninput = () => change({ date: dateField.value });
  byId("category").oninput = e => change({ category: e.target.value });
  byId("summary").oninput = ({ target }) => {
    target.value = target.value.replace(/[\r\n]+/g, " ");
    fit(target);
    change({ summary: target.value });
  };
  // Suggestions are optional, including when writing offline.
  byId("category").addEventListener("focus", async () => {
    try {
      const [posts, personal] = await Promise.all([
        fetch("content/posts.json").then(res => res.json()).catch(() => []),
        library.read().catch(() => null)
      ]);
      const names = new Set(posts.concat(personal || []).map(post => post.category || post.course).filter(Boolean));
      for (const name of [...names].sort()) byId("categories").append(new Option(name, name));
    } catch { /* Free text still works without the public index. */ }
  }, { once: true });
  // Never replace a live selection or IME composition when Instant finishes loading.
  source.onfocus = () => { preferInstant = false; };
  source.oninput = () => { preferInstant = false; change({ body: source.value }); };
  byId("parallel").addEventListener("focusin", () => { preferInstant = false; });
  document.querySelectorAll("[data-mode]").forEach(button => {
    button.onclick = () => switchMode(button.dataset.mode);
  });
  byId("focus").onclick = () => {
    const on = document.body.classList.toggle("focus");
    byId("focus").textContent = on ? "Exit focus" : "Focus";
    byId("focus").setAttribute("aria-pressed", on);
    display();
  };
  if (!autoSize) window.addEventListener("resize", () => {
    fit(titleField);
    if (mode === "source") fit(source);
    bilingual.resize();
  });
  window.addEventListener("keydown", e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      readInstant();
      persist();
    }
    if (e.key === "Escape" && document.body.classList.contains("focus")) byId("focus").click();
  });
  window.addEventListener("beforeunload", e => {
    readInstant();
    if (unsaved) { e.preventDefault(); e.returnValue = true; }
  });
  document.addEventListener("visibilitychange", readInstant);
  byId("new").onclick = () => flush().then(() => newDraft(blank(dateField.value))).catch(report);
  byId("drafts").onclick = async () => {
    await flush();
    const all = (await drafts("getAll")).filter(n => !ownerDraft(n) || library.session());
    panel("Drafts", all.length ? "Saved in this browser." : "No drafts in this browser yet.");
    for (const item of all.sort((a,b) => b.updated - a.updated)) {
      const button = action(item.title || "Untitled note", () => { notice(""); openNote(item); });
      const date = document.createElement("small");
      date.textContent = item.date + (item.sha ? " · Public revision" : item.privateRevision ? " · Private revision" : item.privateDraft ? " · Private draft" : " · Local draft");
      button.append(date);
    }
  };
}

async function api(path, data) {
  const headers = { "Content-Type": "application/json" };
  if (ticket) headers.Authorization = "Bearer " + ticket;
  const response = await fetch(publisher + path, {
    method: "POST", headers, body: JSON.stringify(data), signal: AbortSignal.timeout(30000)
  });
  const result = await response.json();
  if (response.status === 401) ticket = undefined;
  if (!response.ok) {
    const error = Error(result.error || "Publishing failed. Your local draft is safe.");
    error.status = response.status;
    if (response.status === 409 && /^[a-f0-9]{40}$/.test(result.currentSha)) error.currentSha = result.currentSha;
    throw error;
  }
  return result;
}
function url64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}
async function signIn(resume, destination = "") {
  if (location.origin !== "https://marvelim.github.io") {
    notice("GitHub sign-in is available on the live site.", "https://marvelim.github.io/write.html", "Open writer");
    return;
  }
  if (resume !== "library") {
    await flush();
    if (note.title || note.body || note.parallel || note.category || note.privateDraft) await persist();
  }
  library.forget();
  const { clientId } = await api("/config", {});
  const state = crypto.randomUUID();
  const verifier = url64(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
  sessionStorage.setItem("notes-login", JSON.stringify({ state, verifier, id: note?.id, resume, destination, at: Date.now() }));
  const query = new URLSearchParams({
    client_id: clientId, redirect_uri: location.origin + "/write.html", state,
    code_challenge: url64(new Uint8Array(challenge)), code_challenge_method: "S256", login: "Marvelim"
  });
  location.assign("https://github.com/login/oauth/authorize?" + query);
}
async function authenticate(login, id) {
  sessionStorage.removeItem("notes-login");
  if (!login || login.state !== params.get("state") || Date.now() - login.at > 600000 ||
      !params.get("code") || login.id !== id) throw Error("Login cancelled or expired. Please try again.");
  const result = await api("/login", { code: params.get("code"), verifier: login.verifier });
  library.remember(result.reader);
  if (login.resume === "library") {
    location.replace(login.destination ? "./#/private-note/" + encodeURIComponent(login.destination) : "./#/notes");
    return;
  }
  ticket = result.ticket;
}
function finishLogin(login) {
  notice("Signed in as Marvelim. You can now post to Notes.");
  if (login.resume === "unpublish") return reviewWithdrawal();
  if (login.resume === "private") return reviewPrivateUpdate();
  if (login.resume === "translate") {
    if (mode !== "bilingual") switchMode("bilingual");
    bilingual.activate();
  } else if (login.resume) review(login.resume);
}
function review(language) {
  readInstant();
  if (note.parallel && !language) {
    panel("Choose a version", "Only the selected version will be public. Both versions stay in this browser." +
      (note.sha ? " This replaces the current public note." : ""));
    action("English", () => review("en"), true);
    action("Original", () => review("original"));
    return;
  }
  const selected = language === "en" ? bilingual.english() : note;
  if (!note.title.trim() || !validDate(note.date) || !note.body.trim()) {
    notice("Add a title, a valid date and some text before posting.");
    return;
  }
  if (encoder.encode(markdown(selected)).length > 1000000) {
    notice("The note exceeds 1 MB. Reduce the image sizes before posting.");
    return;
  }
  panel(note.sha ? "Update public note?" : "Make this note public?",
    "“" + selected.title.trim() + "” · " + formatDate(note.date) +
    ". The text and images will be public on your blog and in GitHub history.");
  if (ticket) action(note.sha ? "Update on GitHub" : "Post to GitHub", () => publish(selected), true);
  else action("Sign in with GitHub", () => signIn(language || "original"), true);
}
function privateSnapshot() {
  readInstant();
  if (!note.title.trim() || !validDate(note.date) || !note.body.trim()) {
    throw Error("Add a title, a valid date and some text before publishing.");
  }
  const english = note.parallel ? bilingual.english() : null;
  return {
    id: note.id, revision: note.privateRevision || 0, date: note.date, title: note.title,
    category: note.category || "", summary: note.summary || "", englishTitle: english?.title ?? null,
    rows: english ? note.parallel.rows.map(({zh, en, manual}) => ({zh, en, manual})) : [{zh: note.body}]
  };
}
function reviewPrivate() {
  if (note.sha && note.privateRevision) return reviewWithdrawal();
  reviewPrivateUpdate();
}
function reviewPrivateUpdate() {
  const edition = privateSnapshot();
  const languages = edition.englishTitle ? "中文 + English" : "Original";
  const verb = note.privateRevision ? "Update private edition" : "Publish privately";
  panel(note.sha ? "Make this note private?" : verb + "?",
    "“" + edition.title + "” · " + languages + ". Only your GitHub account can read this edition on Cloudflare." +
    (note.sha ? " This will also withdraw the public page after deployment. Earlier versions remain in Git history and caches." :
      " Your local draft stays editable. Changes appear only when you publish again."));
  if (ticket) action(note.sha ? "Publish privately and withdraw" : verb, publishPrivate, true);
  else action("Sign in with GitHub", () => signIn("private"), true);
}
async function reviewConflict(snapshot) {
  const [latest] = await library.read(snapshot.id) || [];
  if (!latest) throw Error("Reopen the private note in Notes and sign in to review the latest edition.");
  notice("");
  const label = category => category || "Uncategorized";
  panel("Private versions differ",
    "Online version " + latest.revision + " of “" + latest.title + "” is filed under “" + label(latest.category) +
    "”. Your draft uses “" + label(snapshot.category) + "”. Replacing the private edition will overwrite its text and translations.");
  if (!note.sha && latest.category !== snapshot.category) {
    action("Update only the category", () => publishPrivate(latest, true), true);
  }
  action(note.sha ? "Replace private edition and withdraw public note" : "Replace private edition with this draft",
    () => publishPrivate(latest));
  action("Keep editing", () => {});
}

// A private save and a public withdrawal can succeed independently.
// Retrying the latter must never overwrite the private copy with newer edits.
function reviewWithdrawal(error) {
  if (!note.sha || !note.privateRevision) throw Error("Reopen the note to check its publication status.");
  const sha = error?.currentSha || note.sha;
  const message = error ? "Public removal was not confirmed. " + error.message : "";
  if (error) {
    displayPublication();
    notice("Private edition saved. " + message);
  }
  panel(error?.currentSha ? "Public version changed" : "Withdraw public version?",
    "Private edition saved. " + (message ? message + " " : "") +
    "You can withdraw the public page without updating the private copy. Deployment takes a moment. Earlier versions remain in Git history and caches.");
  const link = document.createElement("a");
  link.textContent = "Review " + note.slug + ".md on GitHub ↗";
  link.href = "https://github.com/Marvelim/Marvelim.github.io/blob/main/content/posts/" + encodeURIComponent(note.slug) + ".md";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  const file = document.createElement("p");
  file.append(link);
  byId("options").append(file);
  if (ticket) {
    action(error?.currentSha ? "Withdraw changed version" : "Withdraw public only", () => withdrawPublic(sha), true);
  } else {
    action("Sign in to withdraw", () => signIn("unpublish"), true);
  }
  if (!error) action("Update private edition and withdraw…", reviewPrivateUpdate);
  action("Keep editing", () => {});
}

async function withdrawPublic(sha) {
  const writer = document.querySelector(".writer");
  writer.inert = true;
  try {
    await flush();
    notice("Withdrawing public version…");
    try {
      await api("/unpublish", { slug: note.slug, sha });
    } catch (error) {
      return reviewWithdrawal(error);
    }
    delete note.sha;
    delete note.slug;
    await persist();
    location.assign("./#/private-note/" + encodeURIComponent(note.id));
  } finally {
    writer.inert = false;
  }
}

async function publishPrivate(latest, categoryOnly = false) {
  if (mode === "bilingual") bilingual.pause();
  const writer = document.querySelector(".writer");
  writer.inert = true;
  try {
    await flush();
    const snapshot = privateSnapshot();
    await persist();
    notice("Publishing privately…");
    // Retry only against the exact version the owner reviewed.
    const payload = categoryOnly ? { ...latest, category: snapshot.category } : snapshot;
    if (latest) payload.revision = latest.revision;
    let result;
    try {
      result = await api("/private/publish", payload);
    } catch (error) {
      if (error.status !== 409) throw error;
      return await reviewConflict(snapshot);
    }
    // A category-only change leaves the local text on its original revision.
    if (!categoryOnly) note.privateRevision = result.revision;
    await persist();
    if (note.sha) return await withdrawPublic(note.sha);
    location.assign("./#/private-note/" + encodeURIComponent(note.id));
  } finally {
    writer.inert = false;
  }
}

async function editEdition(id) {
  const records = await library.read(id);
  if (!records) {
    location.replace("./#/private-note/" + encodeURIComponent(id));
    return;
  }
  const published = records[0];
  if (!published) throw Error("Private note not found.");
  const draft = await drafts("get", id);
  if (draft) {
    if (draft.privateRevision !== published.revision) {
      notice("This draft differs from the private edition. Publishing privately will let you review the conflict before replacing it.");
    }
    return draft;
  }
  const { title, date, category, summary, rows, englishTitle, revision } = published;
  const result = { id, title, date, category, summary, body: rows.map(r => r.zh).join("\n\n"),
    privateRevision: revision, updated: 0 };
  if (englishTitle) {
    result.parallel = {
      title: { zh: title, en: englishTitle, original: title, manual: true },
      rows: rows.map(r => ({...r, original:r.zh}))
    };
  }
  return result;
}
async function publish(selected) {
  const slug = slugFor(selected);
  if (mode === "bilingual") bilingual.pause();
  const writer = document.querySelector(".writer");
  writer.inert = true;
  notice("Sending to GitHub…");
  try {
    await flush();
    const { title, date, body, category, summary, sha } = selected;
    const result = await api("/post", { slug, title, date, body, category, summary, sha });
    delete note.privateDraft;
    note.sha = result.sha;
    note.slug = slug;
    byId("back").href = "./#/notes/" + date;
    history.replaceState(null, "", "write.html?edit=" + slug);
    if (note.parallel || note.privateRevision) {
      await persist();
    } else {
      await drafts("delete", note.id);
      saving = undefined;
      note.updated = 0;
    }
    display();
    byId("saved").textContent = note.parallel ? "Committed · Both saved locally" : "Committed";
    notice("Committed to GitHub. The calendar updates after deployment.", result.commit, "View commit ↗");
  } finally {
    writer.inert = false;
  }
}
function download(selected = note) {
  readInstant();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([markdown(selected)], { type: "text/markdown;charset=utf-8" }));
  link.download = slugFor(selected) + (selected === note ? "" : "-en") + ".md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
async function insertImage(file) {
  if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw Error("Choose a PNG, JPG, WebP or GIF.");
  if (file.size > 700000) throw Error("Choose an image smaller than 700 KB.");
  const current = note;
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  if (note !== current) return;
  const md = "\n\n![Image](" + url + ")\n\n";
  if (mode === "bilingual") return bilingual.append(md.trim());
  if (mode === "instant") {
    // A selection inside a rendered equation is not a Markdown offset.
    // Append a separate block so the math source is never overwritten.
    readInstant();
    change({ body: note.body + md });
    editor.setValue(note.body);
    lastInstant = editor.getValue();
    byId("instant").scrollIntoView({ block: "end" });
  } else {
    if (mode === "preview") switchMode("source");
    source.setRangeText(md, source.selectionStart, source.selectionEnd, "end");
    change({ body: source.value });
  }
}
// A normal Markdown quote survives export, switching editors and publishing.
function insertTakeaway(color) {
  const header = `> [!takeaway-${color}] Takeaway\n> `;
  if (mode === "instant") {
    const root = editor.vditor.ir.element;
    editor.focus();
    const selection = getSelection();
    // Insert after the top-level block, even inside a list or another takeaway.
    if (selection.rangeCount && root.contains(selection.anchorNode)) {
      selection.collapseToEnd();
      let block = selection.anchorNode;
      while (block !== root && block.parentNode !== root) block = block.parentNode;
      if (block !== root && block.nodeType === Node.ELEMENT_NODE) {
        selection.collapse(block, block.childNodes.length);
      }
    }
    const existing = new Set(root.querySelectorAll("blockquote.callout"));
    editor.insertMD(header + "…");
    const box = Array.from(root.querySelectorAll("blockquote.callout")).find(el => !existing.has(el));
    if (box) {
      selection.selectAllChildren(box.lastElementChild);
      box.scrollIntoView({block: "nearest"});
    }
    readInstant();
    return;
  }
  const field = mode === "bilingual" ? byId("pairs").querySelector(".pair:not(.pair-title) textarea:focus") : source;
  if (!field) return bilingual.append(header);
  const { value, selectionStart: start, selectionEnd: end } = field;
  const before = value.slice(0, start), after = value.slice(end);
  const leading = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const trailing = !after || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const content = value.slice(start, end).replace(/\n/g, "\n> ");
  const block = leading + header + content;
  field.focus({preventScroll: true});
  // Native text insertion keeps a single Undo step and emits the usual input event.
  if (!document.execCommand("insertText", false, block + trailing)) {
    field.setRangeText(block + trailing, start, end, "end");
    field.dispatchEvent(new Event("input", {bubbles: true}));
  }
  const caret = start + block.length;
  field.setSelectionRange(caret, caret);
}

function bindTakeaways() {
  const tools = byId("takeaway-tools"), trigger = byId("takeaway"), palette = byId("takeaway-palette");
  function toggle(open) {
    palette.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  }
  // Keep the editing caret while choosing a color with the pointer.
  tools.onmousedown = e => e.preventDefault();
  trigger.onclick = () => {
    preferInstant = false;
    toggle(palette.hidden);
  };
  for (const color of takeawayColors) {
    const choice = document.createElement("button");
    choice.dataset.subtype = "takeaway-" + color;
    choice.textContent = color[0].toUpperCase() + color.slice(1);
    choice.onclick = () => {
      toggle(false);
      insertTakeaway(color);
    };
    palette.append(choice);
  }
  document.addEventListener("pointerdown", e => {
    if (!tools.contains(e.target) && !palette.hidden) toggle(false);
  });
  document.addEventListener("keydown", e => {
    if (!palette.hidden && e.key === "Escape") {
      e.stopPropagation();
      toggle(false);
      if (tools.contains(document.activeElement)) trigger.focus();
    }
  }, true);
  tools.addEventListener("focusout", e => {
    if (!tools.contains(e.relatedTarget)) toggle(false);
  });
}

function bindTools() {
  bindTakeaways();
  byId("private").onclick = () => {
    try { reviewPrivate(); } catch (err) { report(err); }
  };
  byId("post").onclick = () => review();
  byId("tools").onclick = () => {
    readInstant();
    panel("Note options", "Edits stay in this browser until you publish. Export a copy to keep a backup.");
    if (note.privateDraft) action("Publish publicly ↗", () => review());
    action("Import Markdown…", () => byId("import").click());
    action("Export Markdown", download);
    action("Insert image…", () => byId("image").click());
    if (ticket || library.session()) action("Sign out of the editor", () => {
      ticket = undefined;
      library.forget();
      byId("categories").replaceChildren();
      bilingual.pause();
      if (ownerDraft(note)) location.replace("./#/notes");
      else notice("Signed out.");
    });
    else action("Sign in with GitHub", () => signIn(false));
    if (note.updated) action("Discard local draft…", () => {
      panel("Discard draft?", "This removes the local copy. Published editions stay online.");
      action("Discard local draft", async () => {
        await drafts("delete", note.id);
        newDraft(blank(dateField.value));
      }, true);
    });
  };
  byId("import").onchange = async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      await flush();
      newDraft(fromMarkdown(await file.text(), file.name.replace(/\.[^.]+$/, "")));
    } catch (err) { report(err); }
  };
  byId("image").onchange = e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) insertImage(file).catch(report);
  };
  byId("work").addEventListener("paste", e => {
    const file = e.clipboardData.files[0];
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    insertImage(file).catch(report);
  }, true);
}
// Only the small writer scripts and site styles are required for editing and saving.
function prepareRenderer() {
  mathReady = Promise.all([
    loadAsset("katex/katex.min.css", "vditorKatexStyle"),
    loadAsset("katex/katex.min.js", "vditorKatexScript", true),
    loadAsset("katex/mhchem.min.js", "vditorKatexChemScript", true)
  ]);
  Promise.all([
    mathReady, loadAsset("marked/marked.min.js"),
    loadAsset("marked-katex-extension/lib/index.umd.js", "", true),
    loadAsset("dompurify/dist/purify.min.js")
  ]).then(() => {
    configureMarkdown();
    configureMath();
    rendererReady = true;
    renderPreview();
    if (mode === "bilingual") bilingual.render();
  }).catch(() => notice("Preview unavailable. You can still edit and save Markdown."));
}
function prepareInstant() {
  if (instantLoading) return;
  instantButton.textContent = "Instant…";
  instantButton.disabled = true;
  instantLoading = loadInstant().then(instance => {
    prepareSnapshots(instance);
    editor = instance;
    instantButton.disabled = false;
    if (preferInstant) switchMode("instant");
  }).catch(() => {
    instantButton.title = "Reload to retry Instant mode";
    notice("Instant mode unavailable. You can still edit and save Markdown.");
  }).finally(() => { instantButton.textContent = "Instant"; });
}
// Vditor 3.11 serializes the entire IR tree for each Markdown snapshot. Mirror its
// undo serializer: keep the editable source and replace only rendered math on a
// detached copy. Partial selections sent to the clipboard use the original path.
function prepareSnapshots(instance) {
  const { lute, ir } = instance.vditor;
  const convert = lute.VditorIRDOM2Md.bind(lute);
  const math = '.vditor-ir__preview[data-render="1"] > .language-math[data-math]';
  lute.VditorIRDOM2Md = html => {
    if (!html.includes("data-math=") || html !== ir.element.innerHTML) return convert(html);
    const copy = ir.element.cloneNode(true);
    for (const preview of copy.querySelectorAll(math)) {
      preview.textContent = preview.dataset.math;
    }
    return convert(copy.innerHTML);
  };
}

async function loadInstant() {
  const dist = "vditor/dist/";
  await Promise.all([
    mathReady,
    loadAsset(dist + "js/lute/lute.min.js", "vditorLuteScript"),
    loadAsset(dist + "index.min.js"),
    loadAsset(dist + "js/i18n/en_US.js", "vditorI18nScripten_US"),
    loadAsset(dist + "js/icons/ant.js", "vditorIconScript"),
    loadAsset(dist + "index.css")
  ]);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error("Instant mode unavailable. Source and Split still work.")), 12000);
    const instance = new Vditor("instant", {
      mode: "ir", lang: "en_US", cdn: "assets/lib/vditor", toolbar: [],
      placeholder: "Write a thought, a question, or an equation…",
      cache: { enable: false }, undoDelay: 90, hint: { parse: false },
      preview: { hljs: { enable: false }, math: { engine: "KaTeX", inlineDigit: true },
        markdown: { sanitize: true, mathBlockPreview: true }, render: { media: { enable: false } } },
      input: instantInput,
      after: () => { clearTimeout(timeout); resolve(instance); }
    });
  });
}
async function start() {
  const callback = params.has("code") || params.has("error");
  const login = callback && JSON.parse(sessionStorage.getItem("notes-login") || "null");
  if (callback) history.replaceState(null, "", "write.html");
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (callback && login?.resume === "library") return authenticate(login);
  if (!callback && fragment.has("signin")) {
    notice("Opening GitHub sign-in…");
    return signIn("library", fragment.get("signin"));
  }
  db = await openDatabase();
  const draftId = login?.id || params.get("draft") || fragment.get("draft");
  const edit = params.get("edit");
  const date = params.get("date");
  const edition = fragment.get("edition");
  let initial = edition ? await editEdition(edition) : draftId && await drafts("get", draftId);
  if (edition && !initial) return;
  if (!initial && edit) {
    initial = await draftBySlug(edit) || await loadPost(edit);
  }
  if (!initial && !draftId && !params.has("new")) {
    const lastId = localStorage.getItem("last-note");
    const last = lastId && await drafts("get", lastId);
    if (last && (!date || (date === last.date && !last.slug))) initial = last;
  }
  prepareRenderer();
  if (ownerDraft(initial) && !library.session() && !login) {
    if (draftId && !initial.privateRevision) return location.replace("./#/private");
    if (draftId || edition) return location.replace("./#/private-note/" + encodeURIComponent(initial.id));
    initial = null;
  }
  if (login && !initial && !login.resume) initial = { ...blank(date), id: login.id };
  if (callback) await authenticate(login, initial?.id);
  const fromArchive = !initial && !callback && !draftId && params.has("new");
  if (fromArchive) {
    initial = blank(date);
    initial.category = (fragment.get("category") || "").replace(/[\r\n\0]/g, " ").slice(0, 100);
    if (fragment.get("private") === "1") initial.privateDraft = true;
  }
  // Preserve the selection on reload until there is a saved draft to reopen.
  openNote(initial || blank(date), fromArchive && !!(initial.category || initial.privateDraft));
  bindEditor();
  bindTools();
  byId("paper").inert = false;
  byId("post").disabled = false;
  byId("private").disabled = false;
  if (draftId && !initial) notice("This draft isn’t saved in this browser. A blank note is open.");
  if (callback) finishLogin(login);
  performance.mark("writer-ready");
}
window.addEventListener("pageshow", event => {
  if (event.persisted && ownerDraft(note)) location.reload();
});
start().catch(report);

// Keep first load independent of the worker, including in private browsing.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("writer-sw.js", { scope: "./write.html" }).catch(() => {});
  });
}
