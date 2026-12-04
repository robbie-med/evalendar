import { onRequest } from "./functions/api/[[path]].js";
// Set here, not in a _headers file: that file is skipped once the Worker runs first.
const HEADERS = {
  "Strict-Transport-Security": "max-age=31536000",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; connect-src 'self' https://wttr.in; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Passwords must never travel in clear text. localhost is `wrangler dev`.
    if (url.protocol === "http:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
      url.protocol = "https:";
      return Response.redirect(url, 301);
    }
    const res = url.pathname.startsWith("/api/")
      ? await onRequest({ request, env })
      : await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(HEADERS)) out.headers.set(k, v);
    return out;
  },
};
