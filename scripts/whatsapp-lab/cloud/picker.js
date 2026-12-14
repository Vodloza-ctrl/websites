async function studioPost(data) {
  const r = await fetch("/studio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!r.ok)
    throw Error(
      r.status === 403
        ? "Session expired. Reload and enter the demo code."
        : "Could not load this design. Try again.",
    );
  return r;
}
async function prepare(brief) {
  const note = add(
    chat,
    "p",
    "Finding a design and writing your preview…",
    "bubble",
  );
  try {
    const d = await (await studioPost(brief)).json();
    const fallback = await copyFor(brief, null);
    return { ...fallback, ...d, choice: d.id };
  } finally {
    note.remove();
  }
}
function showDesign(c) {
  const state = JSON.parse(localStorage.getItem("demo-state"));
  const design = state.design;
  if (!design) {
    add(
      chat,
      "p",
      "Start over to choose from the template catalogue.",
      "bubble",
    );
    return;
  }
  const { id, designs, mode } = design;
  const selected =
    designs.find((t) => t.id === localStorage.getItem("studio-choice"))?.id ||
    id;
  const label = (t) => t.name + (t.premium ? " · Premium preview" : "");
  const pick = designs.find((t) => t.id === id);
  add(
    chat,
    "p",
    (mode === "AI" ? "AI recommendation" : "Standard recommendation") +
      " · " +
      pick.name +
      " for " +
      c.business_name,
    "bubble",
  );
  const select = add(chat, "select", "");
  select.setAttribute("aria-label", "Website design");
  for (const t of [pick, ...designs.filter((t) => t.id !== id)])
    select.add(new Option(label(t), t.id, false, t.id === selected));
  const panel = document.createElement("dialog");
  const top = add(panel, "div", "", "studio-bar");
  const title = add(top, "strong", "");
  const open = btn(
    chat,
    "View website",
    () => {
      document.body.append(panel);
      panel.showModal();
      panel.append(frame);
    },
    true,
  );
  btn(top, "Close preview", () => panel.close());
  add(
    site,
    "strong",
    s.dashboard.pending
      ? "Proposed change"
      : "Private demo · v" + state.history.at(-1).version,
    "preview-title",
  );
  const frame = add(site, "iframe", "");
  frame.title = "Website design preview";
  frame.setAttribute("sandbox", "");
  frame.referrerPolicy = "no-referrer";
  frame.loading = "eager";

  panel.onclose = () => {
    site.insertBefore(frame, notice);
    panel.remove();
  };
  const notice = add(site, "small", "");
  const details = add(site, "div", "", "detail");
  add(details, "strong", c.business_name);
  add(details, "p", c.location);
  add(details, "p", c.hours);
  const retry = btn(site, "Try again", loadDesign);
  let version = 0;
  async function loadDesign() {
    const current = ++version;
    localStorage.setItem("studio-choice", select.value);
    open.disabled = true;
    retry.hidden = true;
    frame.hidden = true;
    notice.textContent = "Rendering your website…";
    try {
      const html = await (
        await studioPost({
          ...c,
          id: select.value,
          service: state.brief.service,
          services: design.services,
        })
      ).text();
      if (current !== version || !site.contains(frame)) return;
      const tmp = document.createElement("template");
      tmp.innerHTML = html;
      tmp.content
        .querySelectorAll(
          "script,iframe,object,embed,base,meta,form,link:not([rel=stylesheet])",
        )
        .forEach((n) => n.remove());
      tmp.content.querySelectorAll("a,button,input").forEach((n) => {
        if (!n.getAttribute("href")?.startsWith("#")) {
          n.removeAttribute("href");
          n.setAttribute("disabled", "");
          n.style.pointerEvents = "none";
        }
      });
      frame.srcdoc =
        '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
        tmp.innerHTML +
        "<style>.reveal,.fade-up,.animate-on-scroll,[data-aos],.fade-in,.rv{opacity:1!important;visibility:visible!important;transform:none!important}body{overflow:auto!important}</style>";
      title.textContent = select.selectedOptions[0].text + " · Private demo";
      notice.textContent = "Design preview · Orders, links and forms disabled";
      frame.hidden = false;
      open.disabled = false;
    } catch (e) {
      if (current === version) {
        notice.textContent = e.message;
        retry.hidden = false;
      }
    }
  }
  select.onchange = loadDesign;
  loadDesign();
}
