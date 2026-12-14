import { studio } from "./preview.mjs";
const origin = "https://demo.websites.co.zw";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; frame-src 'self'; connect-src 'self'; img-src https://images.unsplash.com data:; font-src https://fonts.gstatic.com; script-src 'self'; style-src https://fonts.googleapis.com 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const enc = new TextEncoder();
const cookie = (value, seconds) =>
  "__Host-studio=" +
  value +
  "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
  seconds;
function login(wrong = false) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Websites.co.zw · Private demo</title>
<style>*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#ecf3ee;color:#163c34;font:16px/1.5 system-ui;padding:18px}main{max-width:420px;width:100%;padding:32px;border-radius:22px;background:white;box-shadow:0 20px 60px #163c3410}strong{color:#007860}h1{letter-spacing:-1px;margin:28px 0 6px}p{margin:0 0 24px;color:#526761}input,button{font:inherit;width:100%;padding:14px;border-radius:10px;border:1px solid #a2b9ad;margin:6px 0}button{background:#075847;color:white;cursor:pointer}small{color:#99462c}</style>
<main><strong>websites.co.zw</strong><h1>Private demo</h1><p>Try the WhatsApp simulator and website dashboard with fictional details.</p><form method="post" action="/enter"><label>Access code<input name="code" type="password" autocomplete="current-password" required maxlength="64"></label>${wrong ? "<small>Incorrect code. Please try again.</small>" : ""}<button>Open simulator →</button></form></main></html>`,
    {
      status: wrong ? 403 : 200,
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    },
  );
}
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const deny = () => new Response(null, { status: 403, headers });
    if (u.origin !== origin || !env.STUDIO_KEY) return deny();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(env.STUDIO_KEY),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    const sign = async (v) =>
      btoa(
        String.fromCharCode(
          ...new Uint8Array(
            await crypto.subtle.sign("HMAC", key, enc.encode(v)),
          ),
        ),
      );
    const redirect = (value, ttl) =>
      new Response(null, {
        status: 303,
        headers: {
          ...headers,
          Location: origin + "/",
          "Set-Cookie": cookie(value, ttl),
        },
      });
    const preview =
      req.method === "POST" &&
      u.pathname === "/studio" &&
      req.headers.get("Origin") === origin;
    if (!preview && req.method === "POST") {
      if (req.headers.get("Origin") !== origin) return deny();
      if (u.pathname === "/exit") return redirect("", 0);
      if (
        u.pathname !== "/enter" ||
        Number(req.headers.get("content-length") || 999) > 256
      )
        return deny();
      const code = (new URLSearchParams(await req.text()).get("code") || "")
        .trim()
        .toUpperCase()
        .replace(/[ -]/g, "");
      const a = new Uint8Array(
        await crypto.subtle.digest("SHA-256", enc.encode(code)),
      );
      const b = new Uint8Array(
        await crypto.subtle.digest("SHA-256", enc.encode(env.STUDIO_KEY)),
      );
      if (!crypto.subtle.timingSafeEqual(a, b)) return login(true);
      const exp = String(Date.now() + 8 * 3600000);
      return redirect(exp + "." + (await sign(exp)), 28800);
    }
    if (!preview && (req.method !== "GET" || !Object.hasOwn(files, u.pathname)))
      return deny();
    const match = req.headers
      .get("Cookie")
      ?.match(/(?:^|;\s*)__Host-studio=(\d{13})\.([a-zA-Z0-9+/]{43}=)(?:;|$)/);
    if (
      !match ||
      Number(match[1]) <= Date.now() ||
      match[2] !== (await sign(match[1]))
    )
      return u.pathname === "/" ? login() : deny();
    if (preview) return studio(req, env);
    const [body, type] = files[u.pathname];
    return new Response(body, {
      headers: { ...headers, "Content-Type": type + "; charset=utf-8" },
    });
  },
};
