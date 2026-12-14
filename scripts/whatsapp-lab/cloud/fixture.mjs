import { createServer } from "node:http";
const { default: worker } = await import(process.argv[2]);
import fs from "node:fs";
import { timingSafeEqual } from "node:crypto";
crypto.subtle.timingSafeEqual = timingSafeEqual;
const origin = "https://demo.websites.co.zw",
  env = { STUDIO_KEY: "TEST" };
globalThis.fetch = async (url) =>
  new Response(fs.readFileSync("../../" + new URL(url).pathname.slice(1)));
const cookie = (
  await worker.fetch(
    new Request(origin + "/enter", {
      method: "POST",
      body: "code=TEST",
      headers: { origin, "content-length": "9" },
    }),
    env,
  )
).headers
  .get("set-cookie")
  .split(";")[0];
createServer(async (req, res) => {
  let body = "";
  for await (const ch of req) body += ch;
  const r = await worker.fetch(
    new Request(origin + req.url, {
      method: req.method,
      headers: { ...req.headers, cookie, origin },
      body: body || undefined,
    }),
    env,
  );
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(await r.text());
}).listen(4169, "127.0.0.1");
