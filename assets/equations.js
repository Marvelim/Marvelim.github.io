// Markdown links like [this result](#eq-PG) refer to a display containing \tag{PG}.
// Resolve in the current rendering, never from a cached or published revision.
(() => {
  const ref = '.content a[href^="#eq-"], #instant .vditor-ir__link[data-equation]';
  const tip = document.createElement("div");
  tip.id = "equation-popover";
  tip.className = "equation-popover";
  tip.setAttribute("role", "tooltip");
  let active, dismiss, tapped, anchorTop;
  const label = name => name.trim().replace(/\s+/g, " ").replace(/−/g, "-");
  const tagName = el => label(el.textContent.replace(/^\((.*)\)$/, "$1"));
  const idOf = link => {
    if (link.dataset.equation) return link.dataset.equation;
    try { return decodeURIComponent(link.getAttribute("href").slice(4)); }
    catch { return ""; }
  };

  function targets(link) {
    const name = label(idOf(link));
    if (link.closest(".equation-mirror")) return sourceTargets(name);
    const cell = link.closest("#pairs .cell");
    const root = link.closest("#instant")?.querySelector(".vditor-ir") ||
      (cell ? cell.closest("#pairs") : link.closest(".entry-body, .content"));
    if (!root) return [];
    return Array.from(root.querySelectorAll(".katex-display > .katex > .katex-html > .katex-tag"))
      .filter(tag => tagName(tag) === name && (!cell || tag.closest(".cell")?.lang === cell.lang))
      .map(tag => tag.closest(".katex-display"));
  }

  function hide() {
    clearTimeout(dismiss);
    active?.removeAttribute("aria-describedby");
    active = tapped = null;
    tip.remove();
    tip.replaceChildren();
  }

  function show(link, y) {
    clearTimeout(dismiss);
    if (active === link) return;
    hide();
    const matches = targets(link);
    active = link;
    if (matches.length === 1) {
      const copy = matches[0].cloneNode(true);
      copy.classList.remove("equation-target");
      tip.append(copy);
    } else {
      tip.textContent = (matches.length ? "Duplicate equation tag" : "Equation not found") + " (" + idOf(link) + ")";
    }
    link.setAttribute("aria-describedby", tip.id);
    tip.style.left = tip.style.top = "0px";
    tip.style.fontSize = "";
    document.body.append(tip);
    // Fit moderately wide expressions on phones. Long derivations remain scrollable.
    if (tip.scrollWidth > tip.clientWidth) {
      const inset = 2 * parseFloat(getComputedStyle(tip).paddingLeft);
      const ratio = (tip.clientWidth - inset) / (tip.scrollWidth - inset);
      tip.style.fontSize = Math.max(.76, ratio * .98) + "rem";
    }
    anchorTop = link.getBoundingClientRect().top;
    const rect = Array.from(link.getClientRects()).find(r => r.top <= y && y <= r.bottom)
      || link.getBoundingClientRect();
    const gap = 8;
    const width = document.documentElement.clientWidth;
    tip.style.left = Math.max(8, Math.min(width - tip.offsetWidth - 8,
      rect.left + (rect.width - tip.offsetWidth) / 2)) + "px";
    const above = rect.top - tip.offsetHeight - gap;
    tip.style.top = Math.max(8, above >= 8 ? above :
      Math.min(innerHeight - tip.offsetHeight - gap, rect.bottom + gap)) + "px";
  }

  function leave() {
    clearTimeout(dismiss);
    dismiss = setTimeout(hide, 160);
  }
  tip.onpointerenter = () => clearTimeout(dismiss);
  tip.onpointerleave = leave;
  document.addEventListener("pointerover", e => {
    if (e.pointerType === "touch") return;
    const link = e.target.closest(ref);
    if (link) show(link, e.clientY);
  });
  document.addEventListener("pointerout", e => {
    if (active?.contains(e.target) && !active.contains(e.relatedTarget)) leave();
  });
  document.addEventListener("focusin", e => {
    if (e.target.matches(ref)) show(e.target);
    else if (active && !tip.contains(e.target) && active.getBoundingClientRect().top !== anchorTop) hide();
  });
  document.addEventListener("focusout", e => { if (active === e.target) hide(); });
  document.addEventListener("pointerdown", e => {
    if (active && !tip.contains(e.target) && !active.contains(e.target)) hide();
  });
  document.addEventListener("keydown", e => {
    if (active && e.key === "Escape") {
      e.stopPropagation();
      hide();
    }
    if (e.target.matches(ref) && e.key === "Enter" && !e.target.isContentEditable) {
      e.stopPropagation(); // Bilingual's paragraph shortcut should not start editing.
    }
  }, true);
  document.addEventListener("click", e => {
    const link = e.target.closest(ref);
    if (!link || (link.isContentEditable && !e.metaKey && !e.ctrlKey)) return;
    e.preventDefault(); // Keep the hash router and draft URL untouched.
    e.stopPropagation();
    if (e.pointerType === "touch" && tapped !== link) {
      show(link, e.clientY);
      tapped = link;
      return;
    }
    const matches = targets(link);
    if (matches.length !== 1) return show(link);
    hide();
    const target = matches[0];
    target.scrollIntoView({block: "center", inline: "nearest"});
    target.classList.add("equation-target");
    setTimeout(() => target.classList.remove("equation-target"), 1400);
  }, true);
  document.addEventListener("scroll", e => {
    if (active && !tip.contains(e.target) && active.getBoundingClientRect().top !== anchorTop) hide();
  }, true);
  for (const event of ["resize", "hashchange", "pagehide"]) window.addEventListener(event, hide);
  // Re-rendering the editor or switching languages replaces the anchor.
  new MutationObserver(() => {
    if (active && !active.isConnected) hide();
  }).observe(document.querySelector("main"), {childList:true, subtree:true});

  const source = document.getElementById("source");
  if (!source) return;

  // Vditor keeps destinations in a sibling marker. Don't rewrite editable text.
  const instant = document.getElementById("instant");
  new MutationObserver(records => {
    const links = new Set();
    for (const record of records) {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      const parent = target?.closest('[data-type="a"]');
      if (parent) links.add(parent);
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches('[data-type="a"]')) links.add(node);
        for (const child of node.querySelectorAll('[data-type="a"]')) links.add(child);
      }
    }
    for (const parent of links) {
      const link = parent.querySelector(".vditor-ir__link");
      if (!link) continue;
      const href = link.parentElement.querySelector(".vditor-ir__marker--link")?.textContent || "";
      if (href.startsWith("#eq-")) link.dataset.equation = href.slice(4);
      else delete link.dataset.equation;
    }
  }).observe(instant, {subtree:true, childList:true, characterData:true});

  // Source is a native textarea. A noninteractive mirror tracks wrapped words
  // without changing the selection, scroll position, undo stack or draft.
  const mirror = document.createElement("div");
  mirror.className = "equation-mirror";
  mirror.setAttribute("aria-hidden", "true");
  function sourceTargets(name) {
    const matches = [];
    if (typeof marked === "undefined" || typeof katex === "undefined") return matches;
    marked.walkTokens(marked.lexer(source.value), token => {
      if (!token.displayMode || !token.text?.includes("\\tag")) return;
      const math = document.createElement("div");
      katex.render(token.text, math, {displayMode:true, throwOnError:false});
      const tag = math.querySelector(".katex-tag");
      if (tag && tagName(tag) === name) matches.push(tag.closest(".katex-display"));
    });
    return matches;
  }
  const ink = document.createElement("div");
  mirror.append(ink);
  let prefix;
  function alignMirror() {
    ink.style.transform = `translateY(${-source.scrollTop}px)`;
  }
  function syncMirror() {
    const text = source.value;
    const last = text.lastIndexOf("](#eq-");
    if (source.hidden || last < 0) {
      mirror.remove();
      ink.replaceChildren();
      prefix = undefined;
      return;
    }
    // Edits below the last reference can't affect its wrapping. Only mirror through that line.
    const end = text.indexOf("\n", last);
    const next = end < 0 ? text : text.slice(0, end);
    const style = getComputedStyle(source);
    const dimensions = {
      top: source.offsetTop + "px", left: source.offsetLeft + "px",
      width: source.clientWidth + "px", height: source.clientHeight + "px"
    };
    for (const key of ["font","letterSpacing","lineHeight","wordSpacing","tabSize","padding","wordBreak"]) {
      dimensions[key] = style[key];
    }
    Object.assign(mirror.style, dimensions);
    if (next !== prefix) {
      prefix = next;
      const fragment = document.createDocumentFragment();
      let pos = 0;
      for (const m of prefix.matchAll(/\[([^\]\n]+)\]\(#eq-([^\s)]+)\)/g)) {
        const span = document.createElement("span");
        span.dataset.equation = m[2];
        span.textContent = m[1];
        fragment.append(prefix.slice(pos, m.index + 1), span);
        pos = m.index + 1 + m[1].length;
      }
      fragment.append(prefix.slice(pos));
      ink.replaceChildren(fragment);
    }
    if (!mirror.isConnected) source.after(mirror);
    alignMirror();
  }
  let frame;
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = null; syncMirror(); });
  }
  source.addEventListener("input", () => {
    if (active && mirror.contains(active)) hide();
    schedule();
  });
  source.addEventListener("scroll", alignMirror);
  new ResizeObserver(schedule).observe(source);
  new MutationObserver(schedule).observe(source, {attributes:true, attributeFilter:["hidden"]});
  source.addEventListener("pointermove", e => {
    if (!mirror.isConnected || e.buttons) return;
    for (const link of ink.children) {
      for (const r of link.getClientRects()) {
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
          return show(link, e.clientY);
        }
      }
    }
    if (active && mirror.contains(active)) leave();
  });
  source.addEventListener("pointerleave", () => { if (active && mirror.contains(active)) leave(); });
})();
