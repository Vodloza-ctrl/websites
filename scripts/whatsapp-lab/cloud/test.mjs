import assert from "node:assert/strict";
const { default: worker } = await import(process.argv[2]);
import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
crypto.subtle.timingSafeEqual = timingSafeEqual;
const origin = "https://demo.websites.co.zw",
  env = { STUDIO_KEY: "FAKE" };
const call = (path, body, cookie) =>
  worker.fetch(
    new Request(origin + path, {
      method: "POST",
      headers: {
        Origin: origin,
        "content-length": String(body.length),
        cookie,
      },
      body,
    }),
    env,
  );
const cookie = (await call("/enter", "code=fake")).headers
  .get("set-cookie")
  .split(";")[0];
globalThis.fetch = async (url) =>
  new Response(fs.readFileSync("../../" + new URL(url).pathname.slice(1)));
const data = {
  business_name: "Sunrise Catering",
  service: "Event catering",
  location: "Harare",
  hours: "By appointment",
  tagline: "Your celebration",
  about: "Come join us",
};
const d = await (await call("/studio", JSON.stringify(data), cookie)).json();
assert.equal(d.id, "grill-house");
assert.equal(d.mode, "Standard");
assert.equal(d.designs.length, 23);
assert.equal((await call("/studio", "{}", "")).status, 403);
assert.equal(
  (await call("/studio", JSON.stringify({ ...data, id: "../bad" }), cookie))
    .status,
  422,
);
for (const { id } of d.designs) {
  const a = await call("/studio", JSON.stringify({ ...data, id }), cookie),
    page = await a.text();
  assert.equal(a.status, 200, id);
  assert.ok(page.includes("Sunrise"), id);
  assert.ok(page.includes("data:image/webp;base64,"),id);
  assert.ok(!page.includes("{{"), id);
}
