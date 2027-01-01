// Preserve Vditor's element IDs so it reuses these parallel requests.
const versions = {
  vditor: "3.11.3", katex: "0.18.10", marked: "12.0.2",
  "marked-katex-extension": "5.1.13", dompurify: "3.5.1"
};
function loadAsset(path, id, ordered = false) {
  return new Promise((resolve, reject) => {
    const url = "assets/lib/" + path + "?v=" + versions[path.split("/")[0]];
    const css = path.endsWith(".css");
    const element = document.createElement(css ? "link" : "script");
    if (id) element.id = id;
    element.onload = resolve;
    element.onerror = () => reject(Error("Could not load " + path));
    if (css) {
      element.rel = "stylesheet";
      element.href = url;
      document.head.insertBefore(element, document.querySelector('link[href^="assets/styles.css"]'));
    } else {
      element.async = !ordered;
      element.src = url;
      document.head.append(element);
    }
  });
}

// Use the same quoted callout format that Instant can edit and export.
const takeawayColors = ["rose", "honey", "mint", "sky", "lilac"];
const takeawayHeader = /^ {0,3}>[ \t]*\[!takeaway(?:-([a-z]+))?\][ \t]*([^\n]*)(?:\n|$)/i;
const takeawayBlock = {
  name: "takeaway",
  level: "block",
  tokenizer(src) {
    const header = takeawayHeader.exec(src);
    if (!header) return;
    const color = header[1]?.toLowerCase() || "rose";
    if (!takeawayColors.includes(color)) return;
    const quoted = /^(?: {0,3}>[^\n]*(?:\n|$))*/.exec(src.slice(header[0].length))[0];
    const body = quoted.replace(/^ {0,3}>[ \t]?/gm, "");
    return { type: "takeaway", raw: header[0] + quoted, color,
      title: header[2].trim() || "Takeaway", tokens: this.lexer.blockTokens(body) };
  },
  renderer(token) {
    return `<blockquote class="callout" data-subtype="takeaway-${token.color}">` +
      `<div class="callout-info">${escapeHtml(token.title)}</div>` +
      this.parser.parse(token.tokens) + "</blockquote>\n";
  }
};

// Reserve placeholders only for math tokens emitted by this parser.
const mathPrefix = Math.random().toString(36).slice(2) + "-";
function configureMarkdown() {
  marked.setOptions({ gfm: true, breaks: false });
  marked.use({ extensions: [takeawayBlock] });
}

function configureMath() {
  if (typeof markedKatex === "function") {
    const math = markedKatex({ throwOnError: false, nonStandard: true });
    for (const extension of math.extensions) {
      const defaultRenderer = extension.renderer;
      extension.renderer = function(token) {
        const queue = this.parser.options.noteMath;
        if (!queue) return defaultRenderer(token);
        const index = queue.push(token) - 1;
        return `<span data-math-slot="${mathPrefix}${index}"></span>` +
          (token.type === "blockKatex" ? "\n" : "");
      };
    }
    marked.use(math);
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
  return renderNoteBody(body, slug, title);
}

function renderNoteBody(body, slug, title, parse = marked.parse) {
  const options = { RETURN_DOM_FRAGMENT: true, SANITIZE_NAMED_PROPS: true, FORBID_TAGS: ["style", "form"] };
  // A local note can display embedded images without contacting a remote host.
  if (!slug) {
    options.FORBID_TAGS.push("video", "audio", "source", "image", "use", "picture");
    options.FORBID_ATTR = ["srcset", "background", "poster", "ping"];
  }
  // Sanitize the author's HTML first. Build KaTeX nodes directly to avoid serializing
  // and reparsing thousands of spans. Trust stays off, including for local drafts.
  const noteMath = [];
  const html = parse(body, { ...marked.defaults, noteMath });
  const fragment = DOMPurify.sanitize(html, options);
  if (noteMath.length) {
    for (const slot of fragment.querySelectorAll(`span[data-math-slot^="${mathPrefix}"]`)) {
      const token = noteMath[Number(slot.dataset.mathSlot.slice(mathPrefix.length))];
      if (!token) continue;
      katex.render(token.text, slot, { displayMode: token.displayMode, throwOnError: false, trust: false });
      if (slot.hasAttribute("data-start")) {
        slot.firstElementChild.dataset.start = slot.dataset.start;
        slot.firstElementChild.dataset.end = slot.dataset.end;
      }
      slot.replaceWith(...slot.childNodes);
    }
  }
  const first = fragment.firstElementChild;
  if (first?.tagName === "H1" && first.textContent.trim() === title) first.remove();
  if (!slug) {
    // Keep KaTeX's inline dimensions, but never load CSS resources from a note.
    for (const el of fragment.querySelectorAll("[style]")) {
      if (!el.closest(".katex") || /[\\(]/.test(el.getAttribute("style"))) el.removeAttribute("style");
    }
    for (const el of fragment.querySelectorAll("[src]")) {
      if (!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(el.getAttribute("src"))) el.removeAttribute("src");
    }
    return fragment;
  }
  // Markdown assets are relative to the source file, not index.html.
  for (const element of fragment.querySelectorAll("[src], a[href]")) {
    const attribute = element.hasAttribute("src") ? "src" : "href";
    const value = element.getAttribute(attribute);
    if (value && !/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(value)) {
      element.setAttribute(attribute, new URL(value, new URL(`content/posts/${slug}.md`, document.baseURI)).href);
    }
  }
  return fragment;
}
