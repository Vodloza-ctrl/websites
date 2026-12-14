import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { lab, requireThat } from "../model.mjs";
import { createHash } from "node:crypto";
const origin = process.env.LAB_ORIGIN;
if (!/^https:\/\/[a-z0-9-]+--3000--preview\.chatgpt\.site$/.test(origin))
  throw Error("Owner preview origin required");
const store = lab();
const pages = new Map(
  ["index.html", "app.js", "stage.css"].map((file, i) => [
    i ? "/" + file : "/",
    [
      readFileSync(new URL(file, import.meta.url)),
      ["text/html", "text/javascript", "text/css"][i],
    ],
  ]),
);
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (pages.has(req.url) && req.method === "GET") {
    const [body, type] = pages.get(req.url);
    return res
      .writeHead(200, { "Content-Type": type + "; charset=utf-8" })
      .end(body);
  }
  // Both roles are simulated by a single authenticated preview owner.
  const key = req.headers["x-lab-session"];
  if (
    req.url != "/session" ||
    req.method !== "POST" ||
    !/^\w{64}$/.test(key) ||
    ![origin, "http://127.0.0.1:3000"].includes(req.headers.origin)
  )
    return res.writeHead(403).end();
  const owner = createHash("sha256").update(key).digest("hex");
  res.setHeader("Content-Type", "application/json");
  try {
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      raw += chunk;
      requireThat(raw.length <= 4096);
    }
    const input = JSON.parse(raw);
    requireThat(["Dashboard", "WhatsApp"].includes(input.actor));
    const result =
      input.op === "read" ? {} : await store.act(owner, input.actor, input);
    res.end(
      JSON.stringify({
        ...result,
        chat: store.view(owner, "WhatsApp"),
        dashboard: store.view(owner, "Dashboard"),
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
              : "Invalid request",
        }),
      );
  }
}).listen(3000, "0.0.0.0");
