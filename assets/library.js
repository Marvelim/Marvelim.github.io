"use strict";

// The tab can retain a short-lived read pass. The editor's GitHub write ticket
// stays in memory and is never put in storage or passed through a URL.
const library = (() => {
  const key = "notes-reader";
  const endpoint = "https://marvelim-notes.marvelim.workers.dev/private/";
  function forget() { sessionStorage.removeItem(key); }
  function remember(reader) {
    if (reader) sessionStorage.setItem(key, JSON.stringify({reader, until: Date.now() + 3600000}));
  }
  function session() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (saved?.reader && saved.until > Date.now()) return saved;
    } catch { /* Public browsing works with storage disabled. */ }
    return null;
  }
  async function read(id) {
    const auth = session();
    if (!auth) return null;
    const res = await fetch(endpoint + (id ? "read" : "list"), {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Bearer " + auth.reader, "Content-Type": "application/json" },
      body: JSON.stringify(id ? {id} : {})
    });
    if ([401,403].includes(res.status)) { forget(); return null; }
    if (res.status === 404) return [];
    if (!res.ok) throw Error("Private notes are temporarily unavailable.");
    const data = await res.json();
    if (session()?.reader !== auth.reader) return null;
    return id ? [data] : data;
  }
  return { read, remember, forget, session };
})();
