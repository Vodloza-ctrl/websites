const token = location.hash.slice(1) || sessionStorage.token;
if (token) sessionStorage.token = token;
history.replaceState(null, "", "/");
const $ = (x) => document.getElementById(x);
const panel = $("panel"),
  preview = $("preview");
let state = {},
  busy = false,
  code = "";
function add(tag, text, parent = panel, cls = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  parent.append(el);
  return el;
}
async function run(op, args = {}) {
  if (busy) return;
  busy = true;
  try {
    const r = await fetch("/session", {
      method: "POST",
      headers: { Authorization: token || "" },
      body: JSON.stringify({ op, revision: state.revision, ...args }),
    });
    if (r.status === 403)
      throw Error("Use the private links printed by the local server.");
    const s = await r.json();
    if (s.error) throw Error(s.error);
    if (op !== "read") $("error").textContent = "";
    if (s.code) code = s.code;
    if (s.linked || op === "revoke") code = "";
    if (op !== "read" || s.revision !== state.revision || !state.actor) {
      state = s;
      render();
    }
  } catch (e) {
    $("error").textContent = e.message;
  } finally {
    busy = false;
  }
}
function button(label, op, args = {}, cls = "") {
  const b = add("button", label, panel, cls);
  b.onclick = () => run(op, args);
}
function input(label, placeholder, send) {
  const f = add("form", ""),
    i = add("input", "", f);
  i.placeholder = placeholder;
  i.required = true;
  i.setAttribute("aria-label", label);
  i.maxLength = 220;
  add("button", label, f);
  f.onsubmit = (e) => {
    e.preventDefault();
    send(i.value.trim());
  };
}
function render() {
  panel.replaceChildren();
  preview.replaceChildren();
  const { actor, step, linked, history: versions, pending: p, locked } = state;
  const admin = actor === "Dashboard";
  $("channel").textContent = admin ? "Owner dashboard" : "WhatsApp simulator";
  $("title").textContent = admin ? "Manage your demo" : "Website assistant";
  if (locked) {
    add("p", "Access revoked. Ask the dashboard owner to reconnect.");
    input("Link chat", "Owner code", (text) => run("link", { text }));
    return;
  }
  if (!versions?.length) {
    add(
      "p",
      admin
        ? "Waiting for the simulated chat to finish the business brief."
        : [
            "Welcome! What’s your business called?",
            "Where are you based?",
            "What products or services do you offer?",
          ][step],
      panel,
      "bubble",
    );
    if (!admin) {
      add("small", "Brief · " + (step + 1) + " / 3");
      input(
        "Send",
        ["Sunrise Catering", "Harare", "Wedding cakes and event catering"][
          step
        ],
        (text) => run("answer", { text }),
      );
      add(
        "p",
        state.ai
          ? "AI enabled. Your brief will be sent to OpenAI."
          : "Offline template mode · Use fictional details.",
      );
    }
    const hero = add("div", "", preview, "hero");
    add("small", "Private preview", hero);
    add("h2", "Your website starts here.", hero);
    add("p", "Three answers will turn into your first demo.", hero);
    return;
  }
  const last = versions.at(-1),
    current = last.content,
    c = { ...current };
  if (p) c[p.field] = p.value;
  const hero = add("div", "", preview, "hero");
  add(
    "small",
    p
      ? "Proposed change · Private preview"
      : "Private demo · v" + last.version + " · " + state.mode,
    hero,
  );
  add("h2", c.business_name, hero);
  add("p", c.tagline, hero);
  const detail = add("div", "", preview);
  add("small", "About us", detail);
  add("p", c.about, detail);
  add("hr", "", detail);
  add("strong", c.location, detail);
  add("p", c.hours, detail);
  if (admin) {
    if (linked) button("Revoke WhatsApp access", "revoke", {}, "alt");
    else {
      button("Create owner code", "issue");
      if (code) {
        add("code", code);
        add("p", "Enter in the simulated chat within five minutes.");
      }
    }
  } else if (!linked) {
    add(
      "p",
      "Your demo is ready. Open the private dashboard link from the server and create an owner code to enable edits.",
      panel,
      "bubble",
    );
    input("Link chat", "Owner code", (text) => run("link", { text }));
    return;
  }
  if (p) {
    add(
      "p",
      p.actor + " · " + p.field + "\n" + current[p.field] + " → " + p.value,
      panel,
      "bubble",
    );
    if (admin || p.actor === actor) {
      button("Approve change", "approve", { proposal: p.id });
      button("Cancel", "cancel", { proposal: p.id }, "alt");
    } else add("p", "Waiting for dashboard approval.");
  }
  if (!p || admin) {
    const sel = add("select", "");
    sel.setAttribute("aria-label", "Section");
    for (const f of ["hours", "tagline", "location", "about"])
      add("option", f, sel);
    input(
      p ? "Replace proposal" : "Preview edit",
      admin ? "New field value" : "Change hours to 8am–6pm",
      (text) => {
        const m = text.match(
          /^(?:change|set|update) (?:my |the )?(?:opening )?(hours|tagline|location|about) to (.+)$/i,
        );
        if (
          !m &&
          /^(change|set|update|delete|remove|transfer|publish)\b/i.test(text)
        ) {
          $("error").textContent =
            "Choose a supported section and enter its new value.";
          return;
        }
        run("propose", {
          field: m ? m[1].toLowerCase() : sel.value,
          text: m ? m[2] : text,
        });
      },
    );
  }
  add("hr", "");
  add("small", "Version history");
  for (const v of [...versions].reverse()) {
    add("p", "v" + v.version + " · " + v.actor + " · " + v.action);
    if (admin && v !== last) {
      const b = add("button", "Restore v" + v.version, panel, "alt");
      b.onclick = () => {
        if (
          confirm(
            "Restore all demo fields from version " +
              v.version +
              " and clear pending edits?",
          )
        )
          run("restore", { version: v.version });
      };
    }
  }
}
await run("read");
if (state.actor) setInterval(() => run("read"), 1500);
