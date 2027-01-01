// Only versioned libraries in the writer can reuse expired HTTP cache entries.
// Leave navigation, OAuth, posts, drafts and publishing outside this handler.
const libraries = new URL("assets/lib/", self.location).href;
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(libraries) ||
      !/\.(js|css)\?v=\d+\.\d+\.\d+$/.test(request.url) ||
      !["script", "style"].includes(request.destination) ||
      request.cache !== "default") return;
  event.respondWith(fetch(request, { cache: "force-cache" }).then(response =>
    response.ok ? response : fetch(request, { cache: "reload" })
  ));
});
