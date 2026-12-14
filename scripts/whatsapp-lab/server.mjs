import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { lab, id, requireThat } from "./model.mjs";
const key = process.env.LAB_OPENAI_KEY;
const store = lab(process.env.LAB_DB || ":memory:", undefined, key);
const port = Number(process.env.PORT || 4173);
const host = "127.0.0.1:" + port;
const owner = "sandbox";
const sessions = new Map([
  [id(), "Dashboard"],
  [id(), "WhatsApp"],
]);
const pages = new Map(
  ["index.html", "ui.js", "style.css"].map((x, i) => [
    "/" + (i ? x : ""),
    [
      readFileSync(new URL(x, import.meta.url)),
      ["text/html", "text/javascript", "text/css"][i],
    ],
  ]),
);
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.headers.host !== host) return res.writeHead(403).end();
  if (pages.has(req.url) && req.method === "GET") {
    const [data, type] = pages.get(req.url);
    return res
      .writeHead(200, { "Content-Type": type + "; charset=utf-8" })
      .end(data);
  }
  const actor = sessions.get(req.headers.authorization);
  if (
    !actor ||
    req.url !== "/session" ||
    req.method !== "POST" ||
    req.headers.origin !== "http://" + host
  )
    return res.writeHead(403).end();
  res.setHeader("Content-Type", "application/json");
  try {
    let raw = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      raw += part;
      requireThat(raw.length < 4096);
    }
    const input = JSON.parse(raw);
    const result =
      input.op === "read" ? {} : await store.act(owner, actor, input);
    res.end(
      JSON.stringify({
        ...store.view(owner, actor),
        ...result,
        actor,
        ai: !!key,
      }),
    );
  } catch (e) {
    res
      .writeHead(400)
      .end(
        JSON.stringify({
          error:
            e.stack?.includes("at requireThat") || e.message === "Invalid code"
              ? e.message
              : "Request failed. Check your input or AI configuration.",
        }),
      );
  }
});
server.listen(port, "127.0.0.1", () => {
  for (const [token, actor] of sessions)
    console.log(actor + " http://" + host + "/#" + token);
});
