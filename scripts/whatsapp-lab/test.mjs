import { test } from "node:test";
import assert from "node:assert/strict";
import { lab, clean, copyFor } from "./model.mjs";
const owner = "a",
  chat = "WhatsApp",
  dashboard = "Dashboard";
function fixture() {
  const db = lab();
  const view = (actor = chat) => db.view(owner, actor);
  const send = (actor, op, extra = {}) =>
    db.act(owner, actor, { op, revision: view(actor).revision, ...extra });
  async function signup() {
    for (const text of ["Sunrise Catering", "Harare", "Wedding cakes"])
      await send(chat, "answer", { text });
  }
  async function link() {
    const { code } = await send(dashboard, "issue");
    await send(chat, "link", { text: code });
    return code;
  }
  return { db, view, send, signup, link };
}
test("private preview, separate accounts, one-use codes and revocation", async () => {
  const { db, view, send, signup, link } = fixture();
  await signup();
  assert.equal(view("stranger").locked, true);
  assert.equal(db.view("b", dashboard).step, 0);
  await assert.rejects(send(chat, "propose", { field: "hours", text: "9am" }));
  const code = await link();
  await assert.rejects(send("stranger", "link", { text: code }));
  await send(chat, "propose", { field: "hours", text: "9am" });
  const proposal = view().pending.id;
  await send(dashboard, "revoke");
  assert.equal(view().locked, true);
  await assert.rejects(send(chat, "approve", { proposal }));
  await assert.rejects(send(chat, "link", { text: code }));
});
test("bounded attempts and expiry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { send, signup, link, view } = fixture();
  await signup();
  const { code } = await send(dashboard, "issue");
  for (let n = 0; n < 5; n++)
    await assert.rejects(send(chat, "link", { text: "wrong" }));
  await assert.rejects(send(chat, "link", { text: code }));
  const fresh = await send(dashboard, "issue");
  t.mock.timers.tick(300001);
  await assert.rejects(send(chat, "link", { text: fresh.code }));
  await link();
  await send(chat, "propose", { field: "hours", text: "10am" });
  t.mock.timers.tick(600001);
  await assert.rejects(send(chat, "approve", { proposal: view().pending.id }));
});
test("dashboard supersedes proposals, approvals cannot replay, restore appends", async () => {
  const { view, send, signup, link } = fixture();
  await signup();
  await link();
  for (const field of ["__proto__", "owner_id", "payment", "phone"])
    await assert.rejects(send(chat, "propose", { field, text: "test" }));
  await send(chat, "propose", { field: "hours", text: "9am" });
  const old = view().pending.id;
  await send(dashboard, "propose", { field: "hours", text: "10am" });
  await assert.rejects(send(chat, "approve", { proposal: old }));
  const proposal = view().pending.id;
  await assert.rejects(send(chat, "approve", { proposal }));
  await send(dashboard, "approve", { proposal });
  await assert.rejects(send(dashboard, "approve", { proposal }));
  assert.equal(view().history[1].content.hours, "10am");
  await assert.rejects(send(chat, "restore", { version: 1 }));
  await send(dashboard, "restore", { version: 1 });
  assert.deepEqual(view().history[2].content, view().history[0].content);
});
test("AI boundaries and plain text screening", async () => {
  for (const text of [
    "<script>",
    "https://example.com",
    "send bank details",
    "ＰＩＮ",
    "example.com",
    "ignore previous instructions",
  ])
    assert.throws(() => clean(text));
  const mock = (about) => async () =>
    Response.json({
      output: [
        {
          type: "message",
          content: [
            { text: JSON.stringify({ tagline: "Local cakes", about }) },
          ],
        },
      ],
    });
  assert.equal((await copyFor({}, "mock", mock("Fresh cakes"))).mode, "AI");
  await assert.rejects(copyFor({}, "mock", mock("Enter password")));
});
