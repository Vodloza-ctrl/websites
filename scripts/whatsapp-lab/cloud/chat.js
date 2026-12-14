const $ = (id) => document.getElementById(id),
  thread = $("thread"),
  dialog = document.querySelector("dialog"),
  key = "chat-lab-v1";
let raw = localStorage.getItem(key),
  s = JSON.parse(raw) || { history: [], events: [], pins: {}, invites: {} },
  role = "Owner",
  board = false,
  epoch = 0,
  session = null;
$("lang").selectedIndex = Number(localStorage.chatLang || 0);
const L = (a, b, c) => [a, b, c][$("lang").selectedIndex] || a,
  owner = () => role === "Owner",
  current = () => s.history.at(-1),
  now = () => Date.now();
function requireOK(
  ok,
  msg = "This action is unavailable. Please go back and try again.",
) {
  if (!ok) throw Error(msg);
}
function save(event) {
  requireOK(
    raw === localStorage.getItem(key),
    "Another tab changed the demo. Refresh this page.",
  );
  if (event)
    s.events.unshift(
      new Date().toLocaleTimeString() + " · " + role + " · " + event,
    );
  const next = JSON.stringify(s);
  localStorage.setItem(key, next);
  raw = next;
}
addEventListener("storage", (e) => {
  if (e.key === key) location.reload();
});
function el(parent, tag, text = "", cls = "") {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  parent.append(e);
  return e;
}
function warn(e) {
  $("status").textContent = e.message || String(e);
}
function button(parent, label, fn, primary = false) {
  const b = el(parent, "button", label, primary ? "primary" : "");
  b.type = "button";
  b.onclick = async () => {
    b.disabled = true;
    try {
      await fn();
    } catch (e) {
      warn(e);
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
const bubble = (v, mine = false) =>
    el(thread, "div", v, "bubble" + (mine ? " mine" : "")),
  card = (title) => {
    const box = bubble("");
    box.classList.add("card");
    el(box, "h2", title);
    return box;
  };
const menu = () => L("Main menu", "Menyu", "Imenyu"),
  cancel = () => L("Cancel", "Kanzura", "Khansela"),
  back = (p) => button(p, menu(), home);
function clear() {
  epoch++;
  thread.replaceChildren();
  thread.scrollTop = 0;
  $("send").reset();
  document.body.classList.toggle("wide", board);
  $("status").textContent = "";
  $("send").hidden = true;
  $("who").textContent = board
    ? "Owner dashboard"
    : role + " · " + L("Practice chat", "Kudzidzira", "Ukuzilolonga");
  thread.classList.toggle("board", board);
  $("board").textContent = board ? "Back to chat" : "Owner dashboard";
}
function flow(title, desc, fields, go, done) {
  $("fields").replaceChildren();
  $("problem").textContent = "";
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("p").textContent = desc;
  const inputs = fields.map(([text, type = "text", limit = 60, value = ""]) => {
    const label = el($("fields"), "label", text),
      i = el(label, "input");
    i.type = type;
    i.required = true;
    i.maxLength = limit;
    i.value = value;
    i.autocomplete = "off";
    if (type === "password") {
      i.inputMode = "numeric";
      i.pattern = "[0-9]{6}";
      i.autocomplete = "new-password";
    }
    return i;
  });
  $("ok").textContent = go;
  $("cancel").textContent = cancel();
  $("cancel").onclick = () => dialog.close();
  const submit = ($("flow").onsubmit = async (e) => {
    e.preventDefault();
    if ($("ok").disabled) return;
    $("ok").disabled = true;
    try {
      const values = inputs.map((i) => i.value.trim());
      requireOK(values.every(Boolean), "Please complete the form.");
      inputs
        .filter((i) => i.type === "password")
        .forEach((i) => (i.value = ""));
      await done(...values);
      if ($("flow").onsubmit === submit) dialog.close();
    } catch (err) {
      $("problem").textContent = err.message;
    } finally {
      $("ok").disabled = false;
    }
  });
  dialog.showModal();
}
dialog.oncancel = (e) => {
  if ($("ok").disabled) e.preventDefault();
};
const pinText = () =>
  L(
    "Use a made-up six-digit PIN only. Never use a WhatsApp or wallet PIN.",
    "Shandisa nhamba nhanhatu dzekuedza chete.",
    "Sebenzisa inombolo eziyisithupha zokuzama kuphela.",
  );
async function digest(pin, salt) {
  const enc = new TextEncoder(),
    material = await crypto.subtle.importKey(
      "raw",
      enc.encode(pin),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
  return Array.from(
    new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: "PBKDF2",
          salt: enc.encode(salt),
          iterations: 600000,
          hash: "SHA-256",
        },
        material,
        256,
      ),
    ),
  ).join(".");
}
function setup(reset = false) {
  const who = role;
  flow(
    L("Create a practice PIN", "Gadzira PIN", "Dala iPIN"),
    pinText(),
    [
      ["PIN", "password", 6],
      [L("Repeat PIN", "Dzokorora PIN", "Phinda iPIN"), "password", 6],
    ],
    L("Save PIN", "Chengeta PIN", "Gcina iPIN"),
    async (a, b) => {
      requireOK(a === b, "PINs must match.");
      requireOK(
        /^\d{6}$/.test(a) &&
          new Set(a).size >= 3 &&
          !(
            "0123456789012345".includes(a) ||
            "987654321098765".includes(a) ||
            /^(\d{3})\1$/.test(a) ||
            ["121314", "112233", "123123"].includes(a)
          ),
        "Choose a less predictable practice PIN.",
      );
      const salt = crypto.randomUUID(),
        hash = await digest(a, salt);
      requireOK(
        role === who &&
          current() &&
          (owner()
            ? !s.pins.Owner || (reset && s.recovery?.approved > now())
            : s.invites[who] && !s.pins[who]),
      );
      s.pins[who] = { salt, hash, tries: 0 };
      session = null;
      if (owner()) {
        delete s.recovery;
        delete s.pending;
      }
      save(reset ? "Practice PIN reset" : "Practice PIN created");
      home();
    },
  );
}
function verify(next, fresh = false) {
  const who = role,
    p = s.pins[who];
  requireOK(p);
  if (
    !fresh &&
    session?.who === who &&
    session.end > now() &&
    session.idle > now()
  ) {
    session.idle = now() + 900000;
    return next();
  }
  flow(
    L("Confirm it’s you", "Simbisa kuti ndiwe", "Qinisekisa ukuthi nguwe"),
    pinText(),
    [["PIN", "password", 6]],
    L("Confirm", "Simbisa", "Qinisekisa"),
    async (pin) => {
      requireOK(!(p.until > now()), "Too many tries. Wait five minutes.");
      const hash = await digest(pin, p.salt);
      requireOK(
        role === who && p === s.pins[who] && raw === localStorage.getItem(key),
      );
      if (hash !== p.hash) {
        if (++p.tries >= 5) {
          p.until = now() + 300000;
          p.tries = 0;
        }
        session = null;
        save("Failed PIN check");
        throw Error(
          p.until > now()
            ? "Try again in five minutes."
            : "Incorrect practice PIN.",
        );
      }
      p.tries = 0;
      p.until = 0;
      session = { who, end: now() + 3600000, idle: now() + 900000 };
      save();
      dialog.close();
      await next();
    },
  );
}
const risk =
  /[<>@]|(?:https?:|www\.|\.com\b|\.zw\b|wa\.me|\b(?:pay|deposit|bank|payment|ecocash|whatsapp|wallet|pin|otp|password|account|owner|delete|domain|admin|crypto|gambling|cocaine|weapons?|phone|email|transfer|guaranteed returns?)\b)|(?:\d[ .+()-]*){6}/iu;
function safe(text) {
  const v = text.normalize("NFKC").trim();
  requireOK(
    v && !risk.test(v) && !/[\p{C}]/u.test(v),
    L(
      "Held for review. Leave out contacts, money transfers, links and private details.",
      "Bvisa manhamba, mari nezvinongedzo.",
      "Susa inombolo, imali lamalinki.",
    ),
  );
  return v;
}
async function post(data) {
  const r = await fetch("/studio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  requireOK(
    r.ok,
    r.status === 403
      ? "Session expired. Reload to sign in."
      : "Please try simpler fictional details or retry.",
  );
  return r;
}
function register() {
  flow(
    L(
      "Tell us about your business",
      "Tiudze nezvebhizimisi rako",
      "Sitshele ngebhizimusi lakho",
    ),
    L(
      "Use fictional details. Cloudflare AI helps write your draft.",
      "Shandisa mashoko ekuyedza chete.",
      "Sebenzisa imininingwane yokuzama kuphela.",
    ),
    [
      [L("Business name", "Zita rebhizimisi", "Ibizo lebhizimusi")],
      [L("Town", "Guta", "Idolobho")],
      [L("What do you offer?", "Munotengesa chii?", "Lithengisani?")],
    ],
    L("Create preview", "Gadzira", "Dala"),
    (...a) => create(...a),
  );
}
async function create(name, town, service) {
  const t = epoch,
    brief = {
      business_name: safe(name),
      location: safe(town),
      service: safe(service),
    };
  $("status").textContent = L(
    "Preparing your website…",
    "Tiri kugadzira…",
    "Siyalungisa…",
  );
  if (dialog.open) $("problem").textContent = $("status").textContent;
  const d = await (await post(brief)).json();
  requireOK(t === epoch && owner() && !current());
  s.designs = d.designs;
  s.mode = d.mode;
  const ok = (v) => v && !risk.test(v);
  s.history.push({
    ...brief,
    id: d.id,
    tagline: ok(d.tagline) ? d.tagline : service + " · " + town,
    about: ok(d.about) ? d.about : name + " · " + service + " · " + town,
    hours: "By appointment",
    services: d.services?.filter(ok) || [service],
  });
  save("Demo created");
  home();
}
const designName = (id) => {
  const d = s.designs.find((x) => x.id === id);
  return d.name + (d.premium ? " · Premium" : "");
};
async function preview(parent, c) {
  const ticket = epoch,
    box = el(
      parent,
      "div",
      L(
        "Preparing picture…",
        "Tiri kugadzira mufananidzo…",
        "Silungisa umfanekiso…",
      ),
    );
  try {
    const response = await post(c),
      html = await response.text();
    if (epoch !== ticket || !box.isConnected) return;
    const tmp = document.createElement("template");
    tmp.innerHTML = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
    tmp.content
      .querySelectorAll(
        "script,link,iframe,object,embed,form,base,meta,video,audio,noscript",
      )
      .forEach((n) => n.remove());
    for (const n of tmp.content.querySelectorAll("*"))
      for (const a of [...n.attributes]) {
        if (
          /^on|href|srcset|action/i.test(a.name) ||
          (a.name === "src" && !a.value.startsWith("data:image/webp"))
        )
          n.removeAttribute(a.name);
      }
    const css =
      "<style>body{margin:0;overflow:auto!important}.reveal,.fade-up,.animate-on-scroll,[data-aos],.fade-in,.rv{opacity:1!important;visibility:visible!important;transform:none!important}*{animation:none!important;transition:none!important}button,a{pointer-events:none}</style>";
    const body = tmp.innerHTML + css;
    const doc = new DOMParser().parseFromString(
      "<!doctype html>" + body,
      "text/html",
    );
    const source = new XMLSerializer().serializeToString(doc.documentElement);
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="390" height="480"><foreignObject width="390" height="840">' +
      source +
      "</foreignObject></svg>";
    box.replaceChildren();
    const img = el(box, "img", "", "shot");
    img.alt = c.business_name + " · " + designName(c.id);
    img.onerror = () => {
      img.remove();
      el(box, "p", c.tagline);
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    const full = () => {
      const frame = el(box, "iframe");
      frame.title = c.business_name;
      frame.setAttribute("sandbox", "");
      frame.srcdoc = "<!doctype html>" + body;
      img.replaceWith(frame);
      expand.hidden = true;
      button(box, L("Close preview", "Vhara", "Vala"), () => previewReplace());
    };
    function previewReplace() {
      box.remove();
      preview(parent, c);
    }
    const expand = button(
      box,
      L("See full design", "Ona zvese", "Bona konke"),
      full,
    );
  } catch (e) {
    box.textContent = e.message;
    button(box, "Retry", () => {
      box.remove();
      preview(parent, c);
    });
  }
}
function designs() {
  clear();
  const p = card(L("Choose a design", "Sarudza dhizaini", "Khetha umklamo"));
  const select = el(p, "select");
  select.setAttribute("aria-label", "Design");
  for (const d of s.designs)
    select.add(
      new Option(designName(d.id), d.id, false, d.id === current().id),
    );
  const box = el(p, "div");
  function show() {
    box.replaceChildren();
    const next = { ...current(), id: select.value };
    preview(box, next);
  }
  select.onchange = show;
  show();
  button(
    p,
    L("Use this design", "Shandisa iyi", "Sebenzisa lo"),
    () => {
      if (current().id === select.value) return home();
      if (!s.pins.Owner) {
        requireOK(owner());
        current().id = select.value;
        save("Design chosen");
        home();
      } else propose("id", select.value);
    },
    true,
  );
  back(p);
}
const labels = () => ({
  hours: L("Opening hours", "Nguva dzekuvhura", "Isikhathi sokuvula"),
  location: L("Location", "Nzvimbo", "Indawo"),
  tagline: L("Headline", "Musoro", "Isihloko"),
  about: L("About us", "Nezvedu", "Mayelana lathi"),
  id: L("Design", "Dhizaini", "Umklamo"),
  services: L("Product", "Chigadzirwa", "Impahla"),
});
function propose(field, value) {
  requireOK(
    (owner() || role === "Employee") &&
      s.pins[role] &&
      !s.pending &&
      Object.hasOwn(labels(), field),
  );
  const old = current(),
    next = { ...old };
  if (field === "id") {
    requireOK(s.designs.some((t) => t.id === value));
    next.id = value;
  } else if (field === "services") {
    next.services = [safe(value), ...old.services].slice(0, 4);
  } else next[field] = safe(value);
  const token = crypto.randomUUID();
  verify(() => {
    requireOK(!s.pending && current() === old);
    s.pending = { token, field, next, author: role, v: s.history.length };
    save("Proposed " + field);
    home();
  });
}
function edit(field) {
  flow(
    labels()[field],
    L("Enter the new wording", "Nyora mashoko matsva", "Bhala amazwi amatsha"),
    [[labels()[field], "text", field === "services" ? 100 : 180]],
    L("Review", "Ongorora", "Hlola"),
    (v) => {
      safe(v);
      dialog.close();
      propose(field, v);
    },
  );
}
function interpret(text) {
  const v = safe(text);
  if (/^(hi|hello|menu|mhoro|sawubona)$/i.test(v)) return home();
  if (/^(help|support|rubatsiro|uncedo)$/i.test(v)) return help();
  const m = v.match(
    /^(?:(?:please|my|our|the|change|set|update|make|new|business|website|add)\s+)*(opening hours|hours|location|address|headline|tagline|about us|about|product|service|nguva|nzvimbo|isikhathi|indawo)\s*(?:to\s+|are\s+|is\s+|[:=-]\s*|\s+)(.+)$/i,
  );
  if (!m) {
    warn(
      L(
        "Try “Change hours to 8am–6pm” or tap Edit below.",
        "Nyora “nguva 8am–6pm”.",
        "Bhala “isikhathi 8am–6pm”.",
      ),
    );
    return;
  }
  const f = m[1].toLowerCase();
  propose(
    /hours|nguva|isikhathi/.test(f)
      ? "hours"
      : /location|address|nzvimbo|indawo/.test(f)
        ? "location"
        : /tagline|headline/.test(f)
          ? "tagline"
          : /product|service/.test(f)
            ? "services"
            : "about",
    m[2],
  );
}
function review() {
  const q = s.pending,
    p = card(L("Check this change", "Ongorora shanduko", "Hlola inguquko"));
  const describe = (c) =>
    q.field === "id"
      ? designName(c.id)
      : q.field === "services"
        ? c.services.join(", ")
        : c[q.field];
  el(p, "small", q.author + " · " + labels()[q.field]);
  el(p, "p", describe(current()) + " → " + describe(q.next));
  preview(p, q.next);
  function finish(approve) {
    requireOK(s.pending?.token === q.token && q.v === s.history.length);
    if (approve) {
      requireOK(owner());
      s.history.push(q.next);
    }
    delete s.pending;
    save(approve ? "Approved " + q.field : "Cancelled proposal");
    home();
  }
  if (owner())
    button(
      p,
      L("Approve change", "Bvuma shanduko", "Vuma inguquko"),
      () => verify(() => finish(true), q.author !== role),
      true,
    );
  else
    el(
      p,
      "p",
      L(
        "Waiting for the owner.",
        "Muridzi achasimbisa.",
        "Silindele umnikazi.",
      ),
    );
  if (owner() || q.author === role)
    button(p, cancel(), () => verify(() => finish(false)));
}
function invite(person) {
  flow(
    person === "Employee"
      ? L("Invite an employee", "Koka mushandi", "Nxusa isisebenzi")
      : L(
          "Choose a trusted person",
          "Sarudza waunovimba naye",
          "Khetha omthembayo",
        ),
    "Practice only. Switch roles in Test controls to accept. No messages are sent.",
    [["Fictional first name"]],
    "Invite",
    (name) => {
      safe(name);
      dialog.close();
      verify(() => {
        requireOK(owner());
        s.invites[person] = name;
        save("Invited " + person);
        home();
      }, true);
    },
  );
}
function recovery() {
  requireOK(owner() && s.pins.Owner);
  if (!s.pins["Trusted contact"]) return help();
  if (s.recovery?.approved > now()) return setup(true);
  flow(
    "Recover website",
    "Your trusted contact must confirm in their own simulated role. Only the owner can choose the replacement practice PIN.",
    [],
    "Ask trusted contact",
    () => {
      session = null;
      s.recovery = { expires: now() + 600000 };
      save("Recovery requested");
      home();
    },
  );
}
function manage() {
  clear();
  const p = card(L("People and access", "Vanhu", "Abantu"));
  for (const person of ["Trusted contact", "Employee"]) {
    const name = s.invites[person];
    if (name) {
      el(
        p,
        "p",
        person + " · " + name + " · " + (s.pins[person] ? "Active" : "Invited"),
      );
      button(p, "Remove " + name, () =>
        verify(() => {
          requireOK(owner());
          delete s.invites[person];
          delete s.pins[person];
          if (person === "Trusted contact") delete s.recovery;
          if (s.pending?.author === person) delete s.pending;
          save("Removed " + person);
          manage();
        }, true),
      );
    } else
      button(
        p,
        person === "Employee" ? "Invite employee" : "Add trusted contact",
        () => invite(person),
      );
  }
  el(
    p,
    "small",
    "Employees can propose updates. Trusted contacts can approve recovery only. Switch roles in Test controls.",
  );
  back(p);
}
function pay() {
  requireOK(owner());
  flow(
    "EcoCash · Simulation",
    "Sample plan · US$10 for one month. Nothing will be charged. Never enter a wallet PIN here.",
    [],
    "Simulate request",
    () => {
      dialog.close();
      verify(() => {
        clear();
        const p = card("Practice EcoCash prompt");
        el(
          p,
          "p",
          "US$10 · Fake wallet ending 0000. In a real payment you would approve on your handset.",
        );
        button(
          p,
          "Simulate success",
          () => {
            requireOK(owner());
            s.paid = Math.max(now(), s.paid || 0) + 30 * 86400000;
            save("Simulated EcoCash payment · US$10");
            home();
          },
          true,
        );
        button(p, "Simulate decline", () => {
          home();
          warn("Payment declined. Nothing changed.");
        });
        back(p);
      }, true);
    },
  );
}
function help() {
  clear();
  const p = card(L("Talk to a person", "Taura nemunhu", "Khuluma lomuntu"));
  el(
    p,
    "p",
    L(
      "A support agent would help here. This practice chat sends nothing.",
      "Mubatsiri angakubatsira pano. Hapana chatumirwa.",
      "Umsizi angakunceda lapha. Akuthunyelwanga lutho.",
    ),
  );
  back(p);
}
function home() {
  clear();
  const title = L("Welcome 👋", "Mauya 👋", "Siyalamukela 👋"),
    pinLabel = L("Set up my PIN", "Gadzira PIN yangu", "Dala iPIN yami");
  if (!owner()) {
    const name = s.invites[role];
    if (!name) {
      bubble("No invitation. Ask the owner to open People and access.");
      return;
    }
    if (!s.pins[role]) {
      const p = card("Hello, " + name);
      el(
        p,
        "p",
        role === "Employee"
          ? "You can suggest changes. Only the owner can approve."
          : "You can confirm a recovery request. You cannot edit the website.",
      );
      button(p, "Accept and create PIN", () => setup(), true);
      return;
    }
    if (role === "Trusted contact") {
      const p = card("Recovery requests"),
        r = s.recovery;
      if (!r || r.approved || r.expires <= now()) {
        el(p, "p", "No pending request.");
        return;
      }
      el(
        p,
        "p",
        "Confirm only if you have checked with the owner independently.",
      );
      for (const accept of [true, false])
        button(p, accept ? "Approve recovery" : "Deny recovery", () =>
          verify(() => {
            requireOK(
              role === "Trusted contact" &&
                r === s.recovery &&
                r.expires > now(),
            );
            s.recovery = accept ? { approved: now() + 300000 } : null;
            save(accept ? "Recovery approved" : "Recovery denied");
            home();
          }, true),
        );
      return;
    }
  }
  const c = current();
  if (!c) {
    const p = card(title);
    el(
      p,
      "p",
      L(
        "Let’s make a website for your business. Tell me three things and I’ll show you a design.",
        "Ngatigadzirei webhusaiti yako. Ndiudze zvinhu zvitatu.",
        "Asenze iwebhusayithi yakho. Ngitshele izinto ezintathu.",
      ),
    );
    button(
      p,
      L(
        "Create my website",
        "Gadzira webhusaiti yangu",
        "Dala iwebhusayithi yami",
      ),
      register,
      true,
    );
    button(
      p,
      L(
        "Try Sunrise Catering",
        "Edza Sunrise Catering",
        "Zama Sunrise Catering",
      ),
      () =>
        create(
          "Sunrise Catering",
          "Harare",
          "Wedding cakes and event catering",
        ),
    );
    button(p, L("Get help", "Rubatsiro", "Uncedo"), help);
    el(
      p,
      "small",
      "Use fictional details only. Cloudflare AI helps draft your copy.",
    );
    return;
  }
  if (board) {
    const overview = card("Site settings");
    el(
      overview,
      "small",
      "Draft · " +
        s.history.length +
        " versions · " +
        (s.paid > now() ? "Practice plan active" : "No active plan"),
    );
    for (const k of ["hours", "location", "tagline", "about"]) {
      const row = el(overview, "div", "", "row");
      el(row, "strong", labels()[k]);
      el(row, "div", c[k]);
      if (!s.pending && s.pins.Owner)
        button(row, "Edit " + labels()[k].toLowerCase(), () => edit(k));
    }
    button(overview, "Return to chat", () => {
      board = false;
      home();
    });
  } else if (s.pending) {
    bubble(
      labels()[s.pending.field] +
        " · " +
        (s.pending.field === "id"
          ? designName(s.pending.next.id)
          : s.pending.field === "services"
            ? s.pending.next.services[0]
            : s.pending.next[s.pending.field]),
      true,
    );
  } else if (s.history.length > 1) {
    bubble(
      L("✓ Update saved in the demo.", "✓ Zvachengetwa.", "✓ Kulondoloziwe."),
    );
  }
  if (s.pending) review();
  const p = card(c.business_name);
  el(p, "small", designName(c.id) + " · " + s.mode + " · v" + s.history.length);
  if (s.paid)
    el(p, "p", "Practice plan · " + new Date(s.paid).toLocaleDateString());
  el(p, "p", c.tagline + "\n" + c.location + " · " + c.hours);
  if (!s.pending) preview(p, c);
  if (!s.pins.Owner) button(p, pinLabel, () => setup(), true);
  if (s.pins.Owner && !board && !s.pending)
    el(
      p,
      "small",
      L(
        "Type a change below or use the edit button.",
        "Nyora shanduko pasi apa.",
        "Bhala inguquko ngezansi.",
      ),
    );
  if (!s.pending)
    button(
      p,
      L("Try another design", "Chinja dhizaini", "Tshintsha umklamo"),
      designs,
    );
  if (!s.pins.Owner) return;
  if (!s.pending) {
    $("send").hidden = board;
    $("send").querySelector("input").placeholder = L(
      "Change hours to 8am–6pm",
      "nguva 8am–6pm",
      "isikhathi 8am–6pm",
    );
    button(
      p,
      L("Edit my website", "Chinja webhusaiti", "Tshintsha iwebhusayithi"),
      () => {
        clear();
        const box = card(
          L(
            "What should change?",
            "Chii chinoshanduka?",
            "Kuyini okumele kutshintshe?",
          ),
        );
        for (const [k, label] of Object.entries(labels()))
          if (k !== "id") button(box, label, () => edit(k));
        back(box);
      },
      true,
    );
  }
  if (owner()) {
    if (s.recovery?.approved > now())
      button(p, "Set replacement PIN", () => setup(true), true);
    button(
      p,
      L("Pay or renew · Practice", "Bhadhara · Edza", "Bhadala · Zama"),
      pay,
    );
    button(p, L("People and access", "Vanhu", "Abantu"), manage);
    button(p, L("Forgot PIN", "Ndakanganwa PIN", "Ngikhohlwe iPIN"), recovery);
    if (s.history.length > 1 && !s.pending)
      button(p, L("Undo last change", "Dzosa shanduko", "Buyisela"), () =>
        verify(() => {
          requireOK(owner() && !s.pending);
          s.history.push(s.history.at(-2));
          save("Restored previous version");
          home();
        }, true),
      );
    if (board) {
      const log = card("Activity");
      for (const event of s.events.slice(0, 15)) el(log, "p", event);
    }
  }
  button(p, L("Get help", "Rubatsiro", "Uncedo"), help);
  if (session)
    button(p, "End editing session", () => {
      session = null;
      home();
    });
}
$("send").onsubmit = (e) => {
  e.preventDefault();
  try {
    const input = e.target.querySelector("input");
    interpret(input.value);
    input.value = "";
  } catch (e) {
    warn(e);
  }
};
$("role").onchange = (e) => {
  role = e.target.value;
  session = null;
  board = false;
  document.querySelector("details").open = false;
  home();
};
$("lang").onchange = (e) => {
  localStorage.chatLang = e.target.selectedIndex;
  home();
};
$("board").onclick = () => {
  document.querySelector("details").open = false;
  if (!owner()) return warn("Switch to Owner first.");
  const toggle = () => {
    board = !board;
    home();
  };
  if (!board && s.pins.Owner) verify(toggle, true);
  else toggle();
};
$("reset").onclick = () => {
  if (!owner()) return warn("Only the simulated owner can reset.");
  if (
    confirm(
      "Erase the fictional site and all practice accounts on this browser?",
    )
  ) {
    localStorage.removeItem(key);
    location.reload();
  }
};
home();
