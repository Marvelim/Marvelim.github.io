// Wire up Markdown -> KaTeX once the deferred scripts have loaded.
function configureMarked() {
  marked.setOptions({ gfm: true, breaks: false });
  if (typeof markedKatex === "function") {
    marked.use(markedKatex({ throwOnError: false, nonStandard: true }));
  }
}

// Pull a minimal `--- title: ... ---` block off the top, if present.
function parseFrontmatter(text) {
  const match = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
  if (!match) return { meta: {}, body: text };
  const meta = {};
  for (const line of match[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > -1) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: text.slice(match[0].length) };
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function validDate(value) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value || "")) return false;
  const date = new Date(`${value}T12:00:00`);
  return !Number.isNaN(date.getTime()) && dateKey(date) === value;
}

function formatDate(value, options = { month: "long", day: "numeric", year: "numeric" }) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-US", options);
}

function postBody(text, slug, title) {
  const { body } = parseFrontmatter(text);
  const template = document.createElement("template");
  template.innerHTML = DOMPurify.sanitize(marked.parse(body), { SANITIZE_NAMED_PROPS: true, FORBID_TAGS: ["style", "form"] });
  const first = template.content.firstElementChild;
  if (first?.tagName === "H1" && first.textContent.trim() === title) first.remove();
  // Markdown assets are relative to the source file, not index.html.
  for (const element of template.content.querySelectorAll("[src], a[href]")) {
    const attribute = element.hasAttribute("src") ? "src" : "href";
    const value = element.getAttribute(attribute);
    if (value && !/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(value)) {
      element.setAttribute(attribute, new URL(value, new URL(`content/posts/${slug}.md`, document.baseURI)).href);
    }
  }
  return template.innerHTML;
}
