// The IDE loads toolchain images with range requests. Leave those requests to the browser.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response("embed-ide is offline. Reconnect and reload to open the workbench.", {
          status: 503,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cross-Origin-Opener-Policy": "same-origin",
            "Cross-Origin-Embedder-Policy": "require-corp",
          },
        }),
    ),
  );
});
