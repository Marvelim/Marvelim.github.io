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
  const content = JSON.parse(options.body);
  if (stored && content.sha !== stored.sha) return Response.json({}, {status:409});
  if (options.method === "DELETE") {
    assert.deepEqual(content, {message:"Unpublish note",branch:"main",sha:stored.sha});
    stored = undefined;
    return Response.json({commit:{html_url:"https://github.com/mock"}});
  }
  assert.equal(options.method, "PUT");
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
assert.equal((await call("/post",{...post,category:"A\nB",sha:stored.sha},ticket)).status,400);
assert.equal((await call("/post",{...post,category:"RL",summary:"Preview",sha:stored.sha},ticket)).status,200);
assert.match(Buffer.from(stored.content,"base64").toString(),/\ncategory: RL\nsummary: Preview\n---\n/);
console.log("PASS: owner, origin, ticket, paths, dates, UTF-8 commit, edit and conflict");
const removal = {slug:"test",sha:stored.sha};
assert.equal((await call("/unpublish",removal)).status,401);
assert.equal((await call("/unpublish",{...removal,slug:"../about"},ticket)).status,400);
assert.equal((await call("/unpublish",{slug:"test"},ticket)).status,400);
assert.equal((await call("/unpublish",{...removal,sha:"f".repeat(40)},ticket)).status,409);
assert.ok(stored);
assert.equal((await call("/unpublish",removal,ticket)).status,200);
assert.equal(stored,undefined);
console.log("PASS: owner-only unpublish with path and revision checks");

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

let reply, seen, finish = "stop";
globalThis.fetch = async (url, options) => {
  assert.equal(url,"https://api.deepseek.com/chat/completions");
  const data = JSON.parse(options.body);
  assert.equal(data.stream,false);
  assert.equal(data.response_format.type,"json_object");
  seen = JSON.parse(data.messages[1].content);
  assert.ok(!JSON.stringify(seen.pieces).includes("⟦"));
  return Response.json({choices:[{finish_reason:finish,message:{content:JSON.stringify(reply)}}]});
};
async function translated(input) {
  const response = await call("/translate",input,ticket);
  assert.equal(response.status,200);
  const sse = await response.text();
  assert.ok(sse.endsWith("data: [DONE]\n\n"));
  return JSON.parse(sse.split("\n")[0].slice(6)).choices[0].delta.content;
}
reply = {t3:"take action",t1:"and record",t2:"in state",t0:"Estimate",t4:"thereafter."};
assert.equal(await translated({source:"估计⟦0⟧并记录⟦1⟧在状态⟦2⟧选择动作⟦3⟧之后。",context:"先前⟦0⟧"}),
  "Estimate ⟦0⟧ and record ⟦1⟧ in state ⟦2⟧ take action ⟦3⟧ thereafter.");
assert.equal(seen.context,"先前[symbol]");
const indices = Array.from({length:31},(_,i)=>i);
const quote = word => "> **Proposition**  \n>\n> 1. " + indices.map(i=>word+" ⟦"+i+"⟧").join(" ");
reply = Object.fromEntries(indices.reverse().map(i=>["t"+i,"state"]));
assert.equal(await translated({source:quote("状态")}),quote("state"));
const retry = {...part,segmented:true};
reply = {t0:"Original"};
assert.equal(await translated(retry),"Original ⟦0⟧");
for (reply of [{}, {t0:""}, {t0:"extra ⟦0⟧"}, {t0:"$fake$"}, {t0:"[bad](url)"}, {other:"wrong"}]) {
  assert.equal((await call("/translate",retry,ticket)).status,422);
}
const link = {source:"参见[说明]⟦0⟧和代码 ⟦1⟧。",segmented:true};
reply = {t0:"See [details]",t1:"and code"};
assert.equal(await translated(link),"See [details]⟦0⟧ and code ⟦1⟧.");
reply.t0 = "See details";
assert.equal((await call("/translate",link,ticket)).status,422);
finish = "length";
reply = {t0:"truncated"};
assert.equal((await call("/translate",retry,ticket)).status,422);
console.log("PASS: structured retries, fixed formula order, multiline quotes and incomplete responses");
