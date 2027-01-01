// Keep offsets in the original Markdown, including syntax that the preview hides.
const splitPreview = (() => {
  const pane = document.querySelector("#preview .entry-body");
  const input = document.getElementById("source");
  let rendered, flash;

  let entries = [], context;
  const origins = new WeakMap();

  function clear() {
    entries = [];
    rendered = context = undefined;
    pane.replaceChildren();
  }

  function locate(text, raw, from) {
    const exact = text.indexOf(raw, from);
    if (exact !== -1) return exact;
    // Marked sometimes normalizes indentation inside quotes and lists.
    return Math.max(from, text.indexOf(raw.split("\n", 1)[0].trim(), from));
  }

  function typeset(entry, slug, title) {
    const math = [], items = [];
    const fragment = renderNoteBody(entry.raw, slug, title, (text, options) => {
      let cursor = 0;
      return entry.tokens.map(block => {
        const start = locate(text, block.raw, cursor);
        const end = Math.min(text.length, start + block.raw.length);
        cursor = end;
        let formula = start, item = start;
        marked.walkTokens([block], token => {
          if (token.type === "inlineKatex" || token.type === "blockKatex") {
            const offset = locate(text, token.raw, formula);
            math.push(offset + token.raw.match(/^\$+\s*/)[0].length);
            formula = offset + token.raw.length;
          }
          if (token.type === "list_item") {
            item = locate(text, token.raw, item);
            items.push([item, item + token.raw.length]);
            item++;
          }
        });
        return marked.parser([block], options).replace(/^(\s*<[a-z][\w-]*)/i,
          `$1 data-start="${start}" data-end="${end}"`);
      }).join("");
    });
    fragment.querySelectorAll("li").forEach((li, i) => {
      if (items[i]) [li.dataset.start, li.dataset.end] = items[i];
    });
    fragment.querySelectorAll(".katex").forEach((element, i) => {
      if (math[i] != null) element.dataset.formula = math[i];
    });
    entry.nodes = Array.from(fragment.childNodes);
    for (const node of entry.nodes) origins.set(node, entry);
    return fragment;
  }

  function render(body, slug, title) {
    // Lex the whole note so edits to fences, lists and reference definitions are respected.
    // Only typeset the changed range. Offsets inside each retained block stay relative.
    const tokens = marked.lexer(body);
    const key = JSON.stringify([slug, tokens.links]);
    let cursor = 0;
    const next = tokens.filter(token => token.type !== "space").map(token => {
      const start = locate(body, token.raw, cursor);
      cursor = start + token.raw.length;
      return { start, raw: token.raw, type: token.type, tokens: [token] };
    });
    // Raw HTML may enclose other Markdown blocks. Sanitize that document as one unit.
    if (next.some(entry => entry.type === "html")) {
      next.length = 0;
      next.push({ start: 0, raw: body, type: "document", tokens });
    }
    if (next.length) next[0].title = title;
    function matches(a, b) {
      return context === key && a.raw === b.raw && a.type === b.type && a.title === b.title;
    }
    let left = 0, oldEnd = entries.length, end = next.length;
    while (left < oldEnd && left < end && matches(entries[left], next[left])) {
      entries[left].start = next[left].start;
      next[left] = entries[left];
      left++;
    }
    while (oldEnd > left && end > left && matches(entries[oldEnd-1], next[end-1])) {
      entries[--oldEnd].start = next[--end].start;
      next[end] = entries[oldEnd];
    }
    const patch = document.createDocumentFragment();
    for (let i = left; i < end; i++) patch.append(typeset(next[i], slug, next[i].title));
    if (context === undefined) pane.replaceChildren(patch);
    else {
      for (let i = left; i < oldEnd; i++) for (const node of entries[i].nodes) node.remove();
      let anchor;
      for (let i = end; !anchor && i < next.length; i++) anchor = next[i].nodes[0];
      if (patch.hasChildNodes()) pane.insertBefore(patch, anchor || null);
    }
    entries = next;
    context = key;
    rendered = body;
  }

  function offsetAt(event, block) {
    let root = block;
    while (root.parentNode !== pane) root = root.parentNode;
    const base = origins.get(root).start;
    const formula = event.target.closest("[data-formula]");
    if (formula) return base + Number(formula.dataset.formula);
    const start = base + Number(block.dataset.start);
    const point = document.caretPositionFromPoint?.(event.clientX, event.clientY)
      || document.caretRangeFromPoint?.(event.clientX, event.clientY);
    const node = point?.offsetNode || point?.startContainer;
    if (node?.nodeType !== Node.TEXT_NODE || !block.contains(node)) return start;
    const offset = point.offset ?? point.startOffset;
    const raw = rendered.slice(start, base + Number(block.dataset.end));
    // Match the clicked line, even when quote/list prefixes interrupt a text node.
    const before = node.data.slice(0, offset).split("\n").at(-1);
    const line = before + node.data.slice(offset).split("\n", 1)[0];
    const text = line.trim();
    if (!text) return start;
    let index = raw.indexOf(text);
    if (index < 0) return start;
    if (raw.indexOf(text, index + text.length) >= 0) {
      const range = document.createRange();
      range.setStart(block, 0);
      range.setEnd(node, offset - before.length);
      const count = range.toString().split(text).length - 1;
      for (let i = 0; i < count; i++) {
        const next = raw.indexOf(text, index + text.length);
        if (next < 0) break;
        index = next;
      }
    }
    return start + index + Math.max(0, Math.min(text.length, before.length - line.indexOf(text)));
  }

  function jump(offset) {
    input.focus({ preventScroll: true });
    input.setSelectionRange(offset, offset);
    // Measure a wrapped line at the textarea's actual width, without editing its value or undo stack.
    const style = getComputedStyle(input);
    const mirror = document.createElement("div");
    mirror.style.cssText = "position:fixed;visibility:hidden;top:0;left:0;white-space:pre-wrap;overflow-wrap:break-word";
    for (const prop of ["font", "lineHeight", "letterSpacing", "tabSize", "padding", "wordBreak"]) {
      mirror.style[prop] = style[prop];
    }
    mirror.style.width = input.clientWidth + "px";
    const marker = document.createElement("span");
    marker.textContent = "\u200b";
    const end = input.value.indexOf("\n", offset);
    mirror.append(input.value.slice(0, offset), marker, input.value.slice(offset, end < 0 ? undefined : end));
    document.body.append(mirror);
    const line = parseFloat(style.lineHeight);
    const top = marker.offsetTop - (line - marker.offsetHeight) / 2;
    mirror.remove();
    input.scrollTop = top - input.clientHeight * .35;
    input.style.backgroundPositionY = top + "px";
    input.classList.add("source-jump");
    clearTimeout(flash);
    flash = setTimeout(() => input.classList.remove("source-jump"), 1100);
  }

  pane.addEventListener("click", event => {
    if (!pane.closest(".split") || event.button || event.metaKey || event.ctrlKey || event.shiftKey ||
        event.altKey || event.target.closest("a, button, input, summary") || !getSelection().isCollapsed) return;
    const block = event.target.closest("[data-start]");
    if (!block || input.value !== rendered) return;
    const offset = offsetAt(event, block);
    if (Number.isInteger(offset) && offset >= 0 && offset <= input.value.length) jump(offset);
  });
  return { render, clear };
})();
