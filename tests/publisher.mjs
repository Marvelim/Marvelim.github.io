import assert from "node:assert/strict";
import worker from "../publisher/worker.mjs";

const env = { SESSION_KEY: btoa("k".repeat(32)), CLIENT_ID: "demo", CLIENT_SECRET: "test" };
const origin = "https://marvelim.github.io";
const call = (path, data, auth = "", site = origin) => worker.fetch(new Request("https://test.invalid" + path, {
  method: "POST", headers: { Origin: site, "Content-Type": "application/json", Authorization: "Bearer " + auth },
  body: JSON.stringify(data)
}), env);
let user = 1, stored;
globalThis.fetch = async (url, options) => {
  if (url === "https://github.com/login/oauth/access_token") {
    assert.equal(JSON.parse(options.body).code_verifier.length,43);
    return Response.json({ access_token: "mock-only" });
  }
  assert.equal(options.headers.Authorization, "Bearer mock-only");
  if (url === "https://api.github.com/user") return Response.json({ id: user });
  assert.equal(url, "https://api.github.com/repos/Marvelim/Marvelim.github.io/contents/content/posts/test.md");
  assert.equal(options.method, "PUT");
  const content = JSON.parse(options.body);
  if (stored && content.sha !== stored.sha) return Response.json({}, {status:409});
  stored = {...content, sha:"1".repeat(40)};
  return Response.json({content:stored, commit:{html_url:"https://github.com/mock"}});
};
const login = {code:"testcode", verifier:"a".repeat(43)};
const post = {slug:"test",title:"中文",date:"2026-12-15",summary:"",body:"Hello $x^2$"};
assert.equal((await call("/login",login)).status,403);
user = 152409116;
const {ticket} = await (await call("/login",login)).json();
assert.ok(ticket && !ticket.includes("mock-only"));
assert.equal((await call("/post",post)).status,401);
assert.equal((await call("/post",post,"x"+ticket)).status,401);
assert.equal((await call("/post",post,ticket,"https://other.invalid")).status,403);
for (const invalid of [{slug:"../about"},{date:"2026-02-29"},{title:"hi\ndraft: true"}]) {
  assert.equal((await call("/post",{...post,...invalid},ticket)).status,400);
}
assert.equal(stored,undefined);
assert.equal((await call("/post",post,ticket)).status,200);
assert.equal(stored.branch,"main");
assert.equal(Buffer.from(stored.content,"base64").toString(),"---\ntitle: 中文\ndate: 2026-12-15\n---\n\nHello $x^2$");
assert.equal((await call("/post",post,ticket)).status,409);
assert.equal((await call("/post",{...post,sha:stored.sha},ticket)).status,200);
console.log("PASS: owner, origin, ticket, paths, dates, UTF-8 commit, edit and conflict");

const part = {source:"原文 ⟦0⟧",title:false,context:"Earlier text"};
assert.equal((await call("/translate",part)).status,401);
assert.equal((await call("/translate",part,ticket)).status,503);
assert.equal((await (await call("/config",{})).json()).translation,false);
env.DEEPSEEK_API_KEY = "test-deepseek-only";
assert.equal((await (await call("/config",{})).json()).translation,true);
assert.equal((await call("/translate",{source:"x".repeat(6001)},ticket)).status,413);
assert.equal((await call("/translate",part,ticket,"https://example.org")).status,403);
const events = 'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n';
globalThis.fetch = async (url,options) => {
  assert.equal(url,"https://api.deepseek.com/chat/completions");
  assert.equal(options.headers.Authorization,"Bearer test-deepseek-only");
  const data = JSON.parse(options.body);
  assert.equal(data.model,"deepseek-flash");
  assert.equal(data.thinking.type,"disabled");
  assert.equal(data.stream,true);
  assert.deepEqual(JSON.parse(data.messages[1].content),part);
  assert.ok(!options.body.includes("mock-only"));
  return new Response(events,{headers:{"Content-Type":"text/event-stream"}});
};
const result = await call("/translate",{...part, model:"other",apiKey:"other"},ticket);
assert.equal(result.status,200);
assert.equal(await result.text(),events);
globalThis.fetch = async () => new Response("private upstream error",{status:401});
const badKey = await call("/translate",part,ticket);
assert.equal(badKey.status,503);
assert.ok(!(await badKey.text()).includes("private upstream"));
console.log("PASS: signed translation, missing key, input limits, fixed model, stream and credential isolation");
