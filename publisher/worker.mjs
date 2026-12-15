// GitHub App OAuth with PKCE. The editor only gets an encrypted, short-lived ticket.
const site = "https://marvelim.github.io";
const repo = "Marvelim/Marvelim.github.io";
const owner = 152409116;
const utf8 = new TextEncoder();
const base64 = bytes => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};
const unpack = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const headers = {
  "Access-Control-Allow-Origin": site,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Cache-Control": "no-store"
};
const reply = (data, status = 200) => Response.json(data, { status, headers });
const error = (message, status) => reply({ error: message }, status);

async function sessionKey(env) {
  return crypto.subtle.importKey("raw", unpack(env.SESSION_KEY), "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(env, token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = JSON.stringify({ token, expires: Date.now() + 3600000 });
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sessionKey(env), utf8.encode(plaintext));
  return base64(iv) + "." + base64(new Uint8Array(encrypted));
}

async function unseal(env, auth) {
  if (!auth?.startsWith("Bearer ")) return;
  const [iv, ciphertext] = auth.slice(7).split(".");
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unpack(iv) }, await sessionKey(env), unpack(ciphertext));
  const { token, expires } = JSON.parse(new TextDecoder().decode(clear));
  if (expires > Date.now()) return token;
}

function github(token, path, body) {
  return fetch("https://api.github.com/" + path, {
    method: body ? "PUT" : "GET",
    headers: {
      "User-Agent": "Marvelim-Notes", "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json", "Content-Type": "application/json"
    },
    body: body && JSON.stringify(body)
  });
}

async function login(env, { code, verifier }) {
  if (!/^[\w-]{43,128}$/.test(verifier || "") || !/^[\w-]{8,128}$/.test(code || "")) {
    return error("Invalid login. Please try again.", 400);
  }
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: env.CLIENT_ID, client_secret: env.CLIENT_SECRET,
      redirect_uri: site + "/write.html", code, code_verifier: verifier
    })
  });
  const token = (await response.json()).access_token;
  if (!response.ok || !token) return error("GitHub sign-in expired. Please sign in again.", 401);
  const user = await github(token, "user");
  if (!user.ok || (await user.json()).id !== owner) return error("Only the blog owner can post.", 403);
  return reply({ ticket: await seal(env, token) });
}

async function publish(token, { slug, title, date, summary, body, sha }) {
  if (typeof slug !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(slug) ||
      typeof title !== "string" || !title.trim() || title.length > 200 ||
      typeof summary !== "string" || summary.length > 1000 || /[\r\n\0]/.test(title + summary) ||
      typeof date !== "string" || !/^[1-9]\d{3}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
      typeof body !== "string" || !body.trim() || (sha !== undefined && !/^[a-f0-9]{40}$/.test(sha))) {
    return error("Check the note title, date and text.", 400);
  }
  const md = "---\ntitle: " + title.trim() + "\ndate: " + date +
    (summary.trim() ? "\nsummary: " + summary.trim() : "") + "\n---\n\n" + body;
  const bytes = utf8.encode(md);
  if (bytes.length > 1000000) return error("The note exceeds 1 MB. Reduce image sizes.", 413);
  const result = await github(token, "repos/" + repo + "/contents/content/posts/" + slug + ".md", {
    message: (sha ? "Edit " : "Post ") + title.trim(), branch: "main", content: base64(bytes), sha
  });
  if (result.status === 409 || result.status === 422) {
    return error("This note changed on GitHub. Your draft is safe. Compare the latest version before posting.", 409);
  }
  if (result.status === 401) return error("Sign in again to post.", 401);
  if (!result.ok) return error("GitHub rejected the write. Check the app’s repository access.", 403);
  const data = await result.json();
  return reply({ sha: data.content.sha, commit: data.commit.html_url });
}

export default {
  async fetch(request, env) {
    if (request.headers.get("Origin") !== site) return error("Unknown origin.", 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST" || request.headers.get("content-type") !== "application/json") return error("JSON required.", 400);
    if (!env.CLIENT_SECRET || !env.SESSION_KEY || !env.CLIENT_ID) return error("Publisher is not configured.", 503);
    const path = new URL(request.url).pathname;
    try {
      if (path === "/config") return reply({ clientId: env.CLIENT_ID });
      if (path === "/login") return await login(env, await request.json());
      if (path !== "/post") return error("Not found.", 404);
      const token = await unseal(env, request.headers.get("Authorization")).catch(() => null);
      if (!token) return error("Sign in again to post.", 401);
      return await publish(token, await request.json());
    } catch {
      return error("Could not complete the request. Check GitHub before retrying.", 502);
    }
  }
};
