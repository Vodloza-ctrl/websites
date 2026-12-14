const $ = (id) => document.getElementById(id);
const chat = $("chat"),
  owner = $("owner"),
  site = $("site");
const fresh = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const key = (localStorage.labKey ||= fresh());
const questions = [
  "What’s your business called?",
  "Where are you based?",
  "What services do you offer?",
];
const sample = [
  "Sunrise Catering",
  "Harare",
  "Wedding cakes and event catering",
];
let answers = JSON.parse(localStorage.labBrief || "[]"),
  s = {},
  code = "",
  busy = false;
function add(parent, tag, value, cls = "") {
  const e = document.createElement(tag);
  e.textContent = value;
  e.className = cls;
  parent.append(e);
  return e;
}
function btn(parent, label, fn, primary = false) {
  const b = add(parent, "button", label, primary ? "primary" : "");
  b.onclick = fn;
  return b;
}
async function run(actor, op, args = {}) {
  if (busy) return;
  busy = true;
  try {
    const res = await fetch("/session", {
      method: "POST",
      headers: { "X-Lab-Session": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        actor,
        op,
        revision: s.dashboard?.revision,
        ...args,
      }),
    });
    if (res.status === 403)
      throw Error("Reopen the private preview while signed into Codex.");
    const next = await res.json();
    if (next.error) throw Error(next.error);
    if (op !== "read") $("error").textContent = "";
    if (next.code) code = next.code;
    if (next.dashboard.linked || op === "revoke") code = "";
    if (op === "answer") answers.push(args.text);
    if (!next.dashboard.step) answers = [];
    localStorage.labBrief = JSON.stringify(answers);
    if (
      !s.dashboard ||
      s.dashboard.revision !== next.dashboard.revision ||
      op !== "read"
    ) {
      s = next;
      render();
    }
  } catch (e) {
    $("error").textContent = e.message;
  } finally {
    busy = false;
  }
}
const wa = (op, args) => run("WhatsApp", op, args),
  dash = (op, args) => run("Dashboard", op, args);
function form(parent, label, hint, fn) {
  const f = add(parent, "form", ""),
    input = add(f, "input", "");
  input.placeholder = hint;
  input.required = true;
  input.setAttribute("aria-label", hint);
  input.maxLength = 220;
  add(f, "button", label, "primary");
  f.onsubmit = (e) => {
    e.preventDefault();
    fn(input.value.trim());
  };
}
function edit(parent, act) {
  const select = add(parent, "select", "");
  select.setAttribute("aria-label", "Section");
  for (const [f, label] of Object.entries({
    hours: "Opening hours",
    tagline: "Tagline",
    about: "About us",
    location: "Location",
  }))
    add(select, "option", label).value = f;
  form(parent, "Preview edit", "New value", (text) => {
    const m = text.match(
      /^(?:change|set|update) (?:my |the )?(?:opening )?(hours|location|about|tagline) to (.+)$/i,
    );
    if (
      !m &&
      /^(?:change|set|update|publish|delete|remove|transfer)\b/i.test(text)
    ) {
      $("error").textContent =
        "Choose an available field and enter its new value.";
      return;
    }
    act("propose", {
      field: m ? m[1].toLowerCase() : select.value,
      text: m ? m[2] : text,
    });
  });
  if (parent === chat)
    btn(chat, "Try 8am–6pm", () =>
      wa("propose", { field: "hours", text: "8am–6pm" }),
    );
}
function render() {
  for (const x of [owner, chat, site]) x.replaceChildren();
  const { step, history, linked, pending: p } = s.dashboard;
  const hero = add(site, "div", "", "hero");
  if (!history?.length) {
    add(hero, "small", "PRIVATE DEMO");
    add(hero, "h3", "Your website will appear here.");
    add(hero, "p", "Answer three short questions in the chat.");
    add(chat, "small", "Business brief · " + (step + 1) + " of 3");
    for (let i = 0; i <= step; i++) {
      add(chat, "p", questions[i], "bubble");
      if (i < step) add(chat, "p", answers[i] || "Answered", "answer");
    }
    form(chat, "Send", sample[step], (text) => wa("answer", { text }));
    btn(chat, "Use sample business", async () => {
      for (let i = step; i < 3; i++) {
        await wa("answer", { text: sample[i] });
        if (s.dashboard.step !== i + 1) break;
      }
    });
    add(owner, "strong", "Waiting for your brief");
    add(
      owner,
      "p",
      "Once the demo appears, create an owner code here to enable chat edits.",
    );
    add(owner, "hr", "");
    add(owner, "small", "Try the sample");
    add(owner, "p", "Sunrise Catering · Harare");
    return;
  }
  const last = history.at(-1),
    c = { ...last.content };
  if (p) c[p.field] = p.value;
  add(hero, "small", p ? "PROPOSED CHANGE" : "PRIVATE DEMO · V" + last.version);
  add(hero, "h3", c.business_name);
  add(hero, "p", c.tagline);
  const detail = add(site, "div", "", "detail");
  add(detail, "strong", "About us");
  add(detail, "p", c.about);
  add(detail, "hr", "");
  add(detail, "strong", c.location);
  add(detail, "p", c.hours);
  if (!linked) {
    add(
      chat,
      "p",
      s.chat.locked
        ? "Chat access revoked. Request a new owner code."
        : "Your demo is ready. Create an owner code in the dashboard to try editing via chat.",
      "bubble",
    );
    form(chat, "Link chat", "Owner code", (text) => wa("link", { text }));
    btn(
      owner,
      code ? "Replace code" : "Create owner code",
      () => dash("issue"),
      true,
    );
    if (code) {
      add(owner, "code", code);
      add(owner, "small", "Single use · Expires in five minutes");
      btn(owner, "Fill chat code", () => {
        chat.querySelector("input").value = code;
      });
    }
  } else {
    add(
      chat,
      "p",
      "Chat linked. Try “Change hours to 8am–6pm” or select a section below.",
      "bubble",
    );
    btn(owner, "Revoke chat access", () => dash("revoke"));
    if (!p) edit(chat, wa);
  }
  if (p) {
    for (const parent of p.actor === "WhatsApp" ? [chat, owner] : [owner]) {
      const act = parent === chat ? wa : dash;
      add(
        parent,
        "p",
        p.field + " · " + last.content[p.field] + " → " + p.value,
        "bubble",
      );
      btn(
        parent,
        "Approve change",
        () => act("approve", { proposal: p.id }),
        true,
      );
      btn(parent, "Cancel", () => act("cancel", { proposal: p.id }));
    }
    if (linked && p.actor === "Dashboard")
      add(chat, "p", "Waiting for dashboard approval.");
  } else {
    add(owner, "hr", "");
    add(owner, "strong", "Edit demo");
    edit(owner, dash);
  }
  add(owner, "hr", "");
  add(owner, "strong", "Version history");
  for (const v of [...history].reverse()) {
    add(owner, "p", "v" + v.version + " · " + v.actor + " · " + v.action);
    if (v !== last)
      btn(owner, "Restore v" + v.version, () => {
        if (confirm("Restore this version and clear pending changes?"))
          dash("restore", { version: v.version });
      });
  }
}
$("reset").onclick = () => {
  if (confirm("Start a new demo in this browser?")) {
    localStorage.removeItem("labKey");
    localStorage.removeItem("labBrief");
    location.reload();
  }
};
await wa("read");
