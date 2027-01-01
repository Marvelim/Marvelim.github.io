"use strict";

// Translation state is part of the local draft. Requests, timers and partial
// results are scoped to the current view, never serialized or published.
const bilingual = (() => {
  const el = id => document.getElementById(id);
  const han = /\p{Script=Han}/u;
  const queue = new Map();
  const views = new Map();
  let live = false, running = 0, current, connected;
  const marker = /⟦\d+⟧/g;
  // Hide literal spans and destinations from the model, including inline image data.
  const literals = /^ {0,3}>[ \t]*\[!takeaway(?:-[a-z]+)?\][^\n]*|^(?: {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[ \t]*$|(?![\s\S]))|^(?:(?: {4}|\t).*\n?)+|(`+)[^\n]*?\2|\$\$[\s\S]*?\$\$|(?<!\\)\$(?:\\.|[^$\n\\])+\$|\\\[[\s\S]*?\\\]|\\\(.*?\\\)|!\[[^\]]*\]\((?:[^()\n]|\([^()]*\))*\)|(?<=\])\((?:[^()\n]|\([^()]*\))*\)|<[^>\n]+>|https?:\/\/[^\s<>]+|data:image\/[^\s)]+|⟦\d+⟧/gm;
  function protect(text) {
    const values = [];
    const masked = text.replace(literals, s => "⟦" + (values.push(s)-1) + "⟧");
    return {
      masked,
      restore(result, final) {
        if (final) {
          const found = result.match(marker) || [];
          if (found.length !== values.length || found.some((s,i) => s !== "⟦" + i + "⟧")) {
            throw Error("A formula or link changed. Translation skipped.");
          }
          if (/<\/?[a-z][^>]*>|!\[|\]\(|data:image\/|https?:\/\//i.test(result)) {
            throw Error("Unexpected markup. Translation skipped.");
          }
        }
        return result.replace(marker, s => values[Number(s.slice(1,-1))] ?? s);
      }
    };
  }
  function blocks(text) {
    const parts = [];
    let fence = "", math = false, start = 0, pos = 0;
    for (const line of text.split("\n")) {
      const code = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (fence) {
        if (code && code[1].startsWith(fence) && line.trim() === code[1]) fence = "";
      } else if (!math && code) fence = code[1];
      else if ((line.match(/(?<!\\)\$\$/g) || []).length % 2) math = !math;
      else if (!math && line === "" && pos > start && pos < text.length) {
        parts.push(text.slice(start, pos - 1));
        start = pos + 1;
      }
      pos += line.length + 1;
    }
    parts.push(text.slice(start));
    return parts;
  }
  function row(zh) {
    return { zh, en: "", original: "", manual: false };
  }
  function syncDraft() {
    const data = note.parallel ||= { title: row(note.title), rows: [] };
    data.title.zh = note.title;
    const previous = data.rows;
    if (!previous.length || previous.map(r => r.zh).join("\n\n") !== note.body) {
      const unused = new Set(previous);
      const parts = blocks(note.body);
      const matches = parts.map(zh => {
        const match = previous.find(r => unused.has(r) && r.zh === zh);
        unused.delete(match);
        return match;
      });
      data.rows = parts.map((zh,i) => {
        if (matches[i]) return matches[i];
        const old = previous[i];
        if (unused.has(old) && old.manual) {
          unused.delete(old);
          old.zh = zh;
          return old;
        }
        return row(zh);
      });
      // Keep hand edits if a paragraph was removed/reordered in another mode.
      for (const item of unused) {
        if (item.manual && item.en) (data.recovered ||= []).push(item.en);
      }
    }
    return data;
  }
  function commit(isTitle = false) {
    if (isTitle) {
      note.title = current.title.zh;
      titleField.value = note.title;
      displayChanges({ title: note.title });
    } else {
      note.body = current.rows.map(r => r.zh).join("\n\n");
      displayChanges({ body: note.body });
    }
    persist();
  }
  function autoCopy(item) {
    if (!item.manual && !han.test(protect(item.zh).masked)) {
      item.en = item.original = item.zh;
    }
  }
  function ready(item) {
    return !item.zh.trim() || (item.original === item.zh && item.en.trim());
  }
  function english() {
    const data = syncDraft();
    const all = [data.title, ...data.rows];
    all.forEach(autoCopy);
    if (!note.title.trim() || !note.body.trim() || !all.every(ready)) {
      throw Error("Complete the English title and review each changed or missing translation first.");
    }
    return { ...note, title: data.title.en, body: data.rows.map(r => r.zh.trim() ? r.en : "").join("\n\n"), summary: "" };
  }

  async function stream(payload, signal, update) {
    const response = await fetch(publisher + "/translate", {
      method: "POST", headers: { Authorization: "Bearer " + ticket, "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal
    });
    if (!response.ok) {
      if (response.status === 401) ticket = undefined;
      const problem = await response.json().catch(() => ({}));
      const err = Error(problem.error || "Translation failed. Try again.");
      err.pause = ![413,422].includes(response.status);
      throw err;
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let tail = "", text = "", complete = false;
    try {
      while (true) {
        const { value, done } = await reader.read();
        const lines = (tail + (value || "")).split(/\r?\n/);
        tail = done ? "" : lines.pop();
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") break;
          const chunk = JSON.parse(data);
          if (chunk.error) throw Error("DeepSeek stopped the translation.");
          const choice = chunk.choices?.[0];
          if (choice?.delta?.content) text += choice.delta.content;
          if (choice?.finish_reason) {
            if (choice.finish_reason !== "stop") throw Error("Translation incomplete. Try a shorter paragraph.");
            complete = true;
          }
        }
        if (done || complete) break;
        update(text);
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (!complete || !text.trim()) throw Error("Translation interrupted. Try again.");
    return text.trim();
  }

  function status(message) {
    el("live").setAttribute("aria-pressed", live);
    el("live").textContent = live ? "Pause translation" : "Live translation";
    el("translation-status").textContent = message || (live
      ? running || queue.size ? "Translating…" : "DeepSeek Flash · Live"
      : connected === false ? "DeepSeek key not connected" : "DeepSeek Flash · Off");
  }
  function cancel(item) {
    const v = views.get(item);
    clearTimeout(v.timer);
    queue.delete(item);
    v.request?.abort();
    v.request = null;
    v.partial = null;
  }
  function pause(message) {
    live = false;
    for (const [item,v] of views) {
      cancel(item);
      v.refresh();
    }
    status(message);
  }
  function enqueue(item, delay = 800, force = false) {
    const v = views.get(item);
    if (!live || v.composing || v.request || (!force && (ready(item) || item.manual))) return;
    clearTimeout(v.timer);
    v.timer = setTimeout(() => {
      if (!live || views.get(item) !== v) return;
      queue.set(item, force);
      pump();
    },delay);
  }
  function pump() {
    while (live && running < 2 && queue.size) {
      const [item, segmented] = queue.entries().next().value;
      queue.delete(item);
      running++;
      translate(item, segmented).finally(() => { running--; pump(); });
    }
    status();
  }
  async function translate(item, segmented) {
    const v = views.get(item);
    const controller = new AbortController();
    v.request = controller;
    v.error = "";
    v.refresh();
    const literal = protect(item.zh);
    const index = current.rows.indexOf(item);
    const previous = index < 0 ? [] : current.rows.slice(Math.max(0,index-2), index);
    const context = index < 0 ? "" : [current.title.zh, ...previous.flatMap(r => [r.zh, r.en])]
      .map(text => protect(text).masked.slice(0,450)).join("\n");
    try {
      const output = await stream({ source: literal.masked, title: index < 0, context, segmented },
        AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]), text => {
          if (controller.signal.aborted) return;
          v.partial = literal.restore(text, false);
          v.refresh();
        });
      if (controller.signal.aborted) return;
      const result = literal.restore(output, true);
      if (index < 0 && (result.length > 200 || /[\n\r]/.test(result))) throw Error("Shorten the translated title.");
      item.en = result;
      item.original = item.zh;
      item.manual = false;
      persist();
    } catch (error) {
      if (controller.signal.aborted) return;
      v.error = error.message;
      if (error.pause) pause();
    } finally {
      if (v.request === controller) {
        v.request = null;
        v.partial = null;
        v.refresh();
      }
    }
  }
  function activate() {
    live = true;
    status();
    for (const item of views.keys()) enqueue(item, 0);
  }
  async function enable() {
    if (live) return pause();
    const id = note.id;
    const config = await api("/config", {});
    if (mode !== "bilingual" || id !== note.id) return;
    connected = config.translation === true;
    status();
    if (!connected) {
      panel("Connect DeepSeek Flash", "The API key has not been configured in Cloudflare. You can still write, edit and export both versions here.");
      return;
    }
    panel("Start live translation?", "DeepSeek Flash will receive the title, each untranslated or changed paragraph and up to two preceding pairs for context. Usage is billed to your DeepSeek account. You can pause at any time.");
    action(ticket ? "Start translating" : "Sign in with GitHub to translate", () => ticket ? activate() : signIn("translate"), true);
  }

  function element(tag, cls, parent) {
    const node = document.createElement(tag);
    node.className = cls;
    parent.append(node);
    return node;
  }
  function hintButton(parent, label, fn) {
    const btn = element("button", "", parent);
    btn.textContent = label;
    // Blurring a math editor can move the button between mouse down and click.
    btn.onmousedown = e => e.preventDefault();
    btn.onclick = () => {
      if (document.activeElement.tagName === "TEXTAREA") document.activeElement.blur();
      fn();
    };
  }
  function refreshHint(item, v) {
    const hint = v.hint;
    const changed = item.manual && item.original !== item.zh;
    hint.textContent = v.error || (v.request ? "Translating…" : changed ? "Source changed"
      : item.manual ? "Edited" : item.en && !ready(item) ? "Needs translation" : "");
    if (!v.request && changed && item.en) hintButton(hint, "Keep English", () => {
      item.original = item.zh;
      v.error = "";
      persist();
      v.refresh();
    });
    if (live && !v.request && item.zh && (item.manual || v.error || (ready(item) && v.hover))) {
      hintButton(hint, "Retranslate", () => {
        const retry = () => {
          if (!han.test(protect(item.zh).masked)) {
            item.manual = false;
            autoCopy(item);
            persist();
            v.refresh();
          } else enqueue(item, 0, true);
        };
        if (!item.manual) return retry();
        panel("Replace your English edit?", "This will retranslate this paragraph only. Your edit stays in place if the request fails.");
        action("Retranslate", retry, true);
      });
    }
  }
  function addRow(item, before) {
    autoCopy(item);
    const isTitle = item === current.title;
    const pair = element("div", isTitle ? "pair pair-title" : "pair", el("pairs"));
    if (before) before.before(pair);
    const v = { pair, partial: null };
    views.set(item, v);
    for (const side of ["zh","en"]) {
      const zh = side === "zh";
      const cell = element("div","cell",pair);
      cell.dataset.label = zh ? "中文" : "English";
      cell.lang = zh ? "zh-CN" : "en";
      const field = element("textarea","",cell);
      field.rows = 1;
      field.placeholder = isTitle ? (zh ? "中文标题" : "English title") : (zh ? "写下这一段…" : "English translation…");
      field.setAttribute("aria-label", field.placeholder);
      if (isTitle) field.maxLength = 200;
      const preview = element("div","content entry-body rendered",cell);
      preview.dataset.placeholder = field.placeholder;
      preview.tabIndex = 0;
      preview.setAttribute("role","button");
      preview.setAttribute("aria-label","Edit " + field.placeholder);
      let cached, streaming;
      function redraw() {
        const editing = document.activeElement === field;
        const value = !zh && v.partial !== null ? v.partial : item[side];
        if (!editing && field.value !== item[side]) field.value = item[side];
        field.hidden = !editing && Boolean(value);
        const showPreview = editing && !isTitle && (/\$|[*`#_]|!\[/.test(value) || takeawayHeader.test(value));
        preview.hidden = !field.hidden && !showPreview;
        preview.classList.toggle("editing", showPreview);
        if (!field.hidden) fit(field);
        if (preview.hidden || (value === cached && streaming === (v.partial !== null))) return;
        streaming = v.partial !== null;
        cached = value;
        if (!rendererReady || isTitle || (!zh && v.partial !== null)) preview.textContent = value;
        else preview.replaceChildren(renderNoteBody(value, slugFor(note), ""));
      }
      function edit() {
        field.hidden = false;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      }
      preview.onclick = e => { e.preventDefault(); edit(); };
      preview.onkeydown = e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); edit(); }
      };
      field.onfocus = () => {
        if (!zh && v.request) {
          const partial = v.partial;
          cancel(item);
          if (!item.en && partial) field.value = partial;
        }
        redraw();
      };
      field.onblur = () => {
        redraw();
        if (zh && !v.error) enqueue(item, 0);
      };
      field.addEventListener("compositionstart", () => { v.composing = true; cancel(item); });
      field.addEventListener("compositionend", () => { v.composing = false; if (zh) enqueue(item); });
      field.oninput = e => {
        cancel(item);
        v.error = "";
        if (isTitle && /[\r\n]/.test(field.value)) field.value = field.value.replace(/[\r\n]+/g," ");
        item[side] = field.value;
        if (zh) {
          autoCopy(item);
          if (!e.isComposing) enqueue(item);
        } else {
          item.manual = true;
          item.original = item.zh;
        }
        if (zh) commit(isTitle);
        else persist();
        v.refresh();
      };
      field.onkeydown = e => {
        if (e.isComposing || v.composing || e.keyCode === 229) return;
        if (e.key === "Escape") field.blur();
        if (e.key === "Enter" && (isTitle || !e.shiftKey)) {
          e.preventDefault();
          const i = current.rows.indexOf(item);
          if (isTitle || !zh) {
            const next = current.rows[i+1];
            if (next) views.get(next)[side].edit();
            else field.blur();
          } else {
            const start = field.selectionStart, end = field.selectionEnd;
            splitAt(item, [field.value.slice(0,start), field.value.slice(end)]);
          }
        }
        if (zh && !isTitle && e.key === "Backspace" && !field.value && !item.en && current.rows.length > 1) {
          e.preventDefault();
          const i = current.rows.indexOf(item);
          cancel(item);
          current.rows.splice(i,1);
          views.delete(item);
          pair.remove();
          commit();
          views.get(current.rows[Math.max(i-1,0)]).zh.edit();
        }
      };
      if (zh && !isTitle) field.onpaste = e => {
        const text = e.clipboardData.getData("text/plain").replace(/\r\n/g,"\n");
        if (!text.includes("\n\n")) return;
        const parts = blocks(field.value.slice(0,field.selectionStart) + text + field.value.slice(field.selectionEnd));
        if (parts.length < 2) return;
        e.preventDefault();
        splitAt(item, parts);
      };
      v[side] = { field, redraw, edit, render() { cached = undefined; redraw(); } };
      if (!zh) v.hint = element("div","hint",cell);
    }
    v.refresh = () => { v.zh.redraw(); v.en.redraw(); refreshHint(item,v); };
    pair.onmouseenter = () => { v.hover = true; refreshHint(item,v); };
    pair.onmouseleave = () => { v.hover = false; refreshHint(item,v); };
    v.refresh();
    if (live) enqueue(item);
    return v;
  }
  function splitAt(item, parts) {
    const i = current.rows.indexOf(item);
    const v = views.get(item);
    cancel(item);
    const next = v.pair.nextElementSibling;
    item.zh = parts[0];
    v.zh.field.value = item.zh;
    autoCopy(item);
    const inserted = parts.slice(1).map(row);
    current.rows.splice(i+1,0,...inserted);
    for (const part of inserted) addRow(part,next);
    v.refresh();
    commit();
    views.get(inserted.at(-1)).zh.edit();
    enqueue(item, 0);
  }
  function append(text = "") {
    const item = row(text);
    current.rows.push(item);
    const v = addRow(item);
    commit();
    if (!text || takeawayHeader.test(text)) v.zh.edit();
  }
  function leave() {
    live = false;
    for (const item of views.keys()) cancel(item);
    views.clear();
    el("pairs").replaceChildren();
    current = null;
  }
  function open() {
    current = syncDraft();
    status();
    addRow(current.title);
    for (const item of current.rows) addRow(item);
    if (current.recovered?.length) {
      const details = element("details","",el("pairs"));
      element("summary","",details).textContent = "Unmatched English edits";
      for (const text of current.recovered) element("p","",details).textContent = text;
    }
    el("live").onclick = () => enable().catch(report);
    el("add-pair").onclick = () => append();
    el("export-en").onclick = () => {
      try { download(english()); } catch (err) { report(err); }
    };
  }
  function resize() {
    for (const v of views.values()) {
      for (const field of [v.zh.field,v.en.field]) if (!field.hidden) fit(field);
    }
  }
  function render() {
    for (const v of views.values()) {
      v.zh.render();
      v.en.render();
    }
  }
  return { open, leave, append, activate, pause, english, resize, render };
})();
