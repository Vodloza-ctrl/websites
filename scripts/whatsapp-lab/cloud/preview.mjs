import stock from "./stock.json";
import {
  getTemplate,
  buildTemplateExtras,
  renderEngine,
  wrapWithShell,
} from "./renderer.mjs";
import {
  TEMPLATE_CATALOGUE,
  PREMIUM_CATALOGUE,
  recommendFromDescription,
  buildSystemPrompt,
  buildUserPrompt,
  validateAndAssemble,
} from "./ai.mjs";
import { clean } from "./policy.mjs";
const designs = TEMPLATE_CATALOGUE.flatMap((t) => [
  t,
  ...(PREMIUM_CATALOGUE[t.id] || []).map((p) => ({ ...p, premium: true })),
]).map(({ id, name, premium }) => ({ id, name: name || id, premium }));
const photos = [
  "1414235077428-338989a2e8c0",
  "1560066984-138dadb4c035",
  "1509062522246-3755977927d7",
  "1438232992991-995b7058bbb3",
  "1497366754035-f200968a6e72",
  "1600596542815-ffad4c1539a9",
  "1441986300917-64674bd600d8",
  "1542838132-92c53300491e",
  "1581783898377-1c85bf937427",
  "1566073771259-6a8506099945",
  "1519494026892-80bbd2d6fd0d",
  "1497366811353-6870744d04b2",
  "1452587925148-ce544e77e70d",
  "1497366754035-f200968a6e72",
];
async function draft(env, b) {
  const sections = ["about", "services"];
  const fallback = recommendFromDescription(
    "",
    b.business_name,
    b.service,
  ).template_id;
  const pick = (id) =>
    TEMPLATE_CATALOGUE.find((t) => t.id === id)?.id ||
    TEMPLATE_CATALOGUE.find((t) => t.id === fallback)?.id ||
    "bold-retail";
  const brief = {
    ...b,
    industry: b.service,
    city: b.location,
    services: [b.service],
  };
  try {
    const messages = [
      {
        role: "system",
        content:
          buildSystemPrompt(sections, pick()) +
          " Include a top-level template_id matching the business from " +
          TEMPLATE_CATALOGUE.map((t) => t.id).join(", ") +
          ". Keep about under 180 characters and tagline under 85. Give up to three services. No invented prices, numbers, links or awards.",
      },
      { role: "user", content: buildUserPrompt(brief, sections) },
    ];
    const result = await Promise.race([
      env.AI.run("@cf/meta/llama-3.1-8b-instruct-fast", {
        messages,
        max_tokens: 550,
        temperature: 0.2,
        response_format: { type: "json_object" },
      }),
      new Promise((_, reject) => setTimeout(reject, 15000)),
    ]);
    const obj =
      typeof result.response === "string"
        ? JSON.parse(result.response)
        : result.response;
    const id = pick(obj.template_id);
    const { content: c } = validateAndAssemble(obj, sections, brief, id);
    return {
      id,
      mode: "AI",
      about: clean(c.about, 220),
      tagline: clean(c.tagline, 160),
      services: (c.services || []).slice(0, 3).map((s) => clean(s.title, 100)),
    };
  } catch {
    return { id: pick(), mode: "Standard" };
  }
}
export async function studio(req, env) {
  try {
    if (!req.body || Number(req.headers.get("content-length") || 9999) > 4096)
      throw Error();
    const data = await req.json();
    const business_name = clean(data.business_name, 60),
      location = clean(data.location),
      service = clean(data.service, 60);
    if (!data.id)
      return Response.json(
        {
          ...(await draft(env, { business_name, location, service })),
          designs,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    const id = data.id;
    if (!designs.some((t) => t.id === id)) throw Error();
    const index = TEMPLATE_CATALOGUE.findIndex(
      (t) => id === t.id || PREMIUM_CATALOGUE[t.id]?.some((p) => p.id === id),
    );
    const image =
      "https://images.unsplash.com/photo-" +
      photos[index] +
      "?w=1100&q=70&fit=crop&fm=jpg";
    const photo = stock[photos[index]];
    const services = (data.services?.length ? data.services : [service])
      .slice(0, 4)
      .map((x) => {
        const title = clean(x, 100);
        return {
          title,
          name: title,
          description: title === service ? "" : service,
          body: service,
          category: "Services",
          image_url: image,
          photo: image,
          image,
        };
      });
    const c = {
      business_name,
      location,
      tagline: clean(data.tagline),
      about: clean(data.about),
      hours_text: clean(data.hours),
      services,
      products: services,
      menu: services,
      hero_image_url: image,
      hero_eyebrow: service,
      images: { hero: image },
      contact: { address: location },
      template: id,
    };
    const site = { template_id: id, content: c, id: "studio", status: "draft" };
    const { html, config } = await getTemplate(id, {
      PAGES_ORIGIN: "https://websites.co.zw",
    });
    config.typeLabels = { [id]: service };
    c.business_type_label = service;
    const extras = await buildTemplateExtras(c, site, config, {});
    const body = renderEngine(html, site, config, extras);
    const page = /<(?:!doctype|html)\b/i.test(body)
      ? body
      : wrapWithShell(body, c, site, config, false, false, "");
    const embedded = photo;
    const output = embedded
      ? page
          .replaceAll(image, embedded)
          .replaceAll(image.replaceAll("&", "&amp;"), embedded)
      : page;
    return new Response(output, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private,no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch {
    return new Response("Preview unavailable", { status: 422 });
  }
}
