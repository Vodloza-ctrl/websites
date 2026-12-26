/**
 * websites.co.zw -- Outreach Admin Worker  v1.1
 * ---------------------------------------------------------------------------
 * v1.1:
 *   - Demos are now hosted on a separate domain (sale.co.zw by default,
 *     configurable via DEMO_HOST_DOMAIN) instead of *.websites.co.zw --
 *     isolates any WhatsApp/Facebook spam-reputation risk from cold
 *     outreach at volume away from paying customers' own site links.
 *     render-worker needed ZERO changes for this: its routing already
 *     falls through to an exact custom_domain string match for any
 *     hostname that isn't *.websites.co.zw (the same mechanism real
 *     customers' connected domains already use), so a demo's
 *     custom_domain is simply set to `{slug}.sale.co.zw` with
 *     custom_domain_status='active' at creation time.
 *   - New outreach_sends table + GET /api/sends/today + POST /api/sends --
 *     a soft, self-imposed daily-volume counter shown on the admin page.
 *     Never blocks a send, just makes today's count visible so pacing
 *     doesn't rely on memory during a long outreach session. See the
 *     WhatsApp/Facebook risk discussion this was built from.
 *
 * ---------------------------------------------------------------------------
 * Single-file Worker. Owns the prospect-demo creation/listing tool discussed
 * and built across this session -- reuses ALL the plumbing already shipped
 * elsewhere rather than duplicating it:
 *   - A "demo" IS a normal sites row: status='draft', is_prospect_demo=1,
 *     owned by your own account (OUTREACH_OWNER_ID below), plus a
 *     preview_tokens row with purpose='demo'. Same mechanism render-worker
 *     v10.30+ already serves unauthenticated, same mechanism
 *     renewal-cron's demo-cleanup sweep already auto-deletes.
 *   - render-worker v10.35 already stamps preview_tokens.first_viewed_at
 *     (first view) and sites.demo_claimed_at (first "Claim this website"
 *     click, via its new /claim redirect route) -- this worker only READS
 *     those columns for the dashboard, never writes them.
 *   - Copy generation calls websites-cozw-ai's real POST /generate and
 *     POST /recommend-template routes (confirmed against that file's
 *     actual source, not guessed), service-to-service via
 *     AI_SERVICE_SECRET + X-Owner-Id -- the exact same auth path
 *     resolveOwnerId() there already supports.
 *
 * Routes:
 *   GET  /                          the admin page itself (HTML)
 *   GET  /api/demos                 list all prospect demos + status
 *   POST /api/demos                 create a new demo
 *   GET  /api/demos/:id             single demo detail
 *   POST /api/demos/:id/draft-copy  (re)generate AI copy for an existing demo
 *   GET  /api/fb-logo?page_url=     resolve a Facebook Page URL -> public
 *                                   picture URL, via graph.facebook.com's
 *                                   real unauthenticated /picture endpoint
 *                                   (confirmed public, no token needed --
 *                                   NOT the same as scraping the Page itself,
 *                                   which is blocked and not attempted here)
 *
 * All routes except the page itself require Authorization: Bearer
 * <ADMIN_SECRET> -- same rotated secret already protecting
 * websites-cozw-auth's /api/admin/* routes. Set the SAME value here too.
 *
 * ── Bindings ──
 *   DB           D1 database (websites-cozw)
 *   AI_WORKER    Service binding -> websites-cozw-ai (optional; falls back
 *                to AI_WORKER_URL fetch if no binding, same pattern as
 *                every other cross-worker call on this platform)
 *
 * ── Secrets ──
 *   ADMIN_SECRET       Same value as websites-cozw-auth's ADMIN_SECRET
 *   AI_SERVICE_SECRET  Same value already configured on websites-cozw-ai
 *
 * ── Vars ──
 *   OUTREACH_OWNER_ID     D1 owners.id that demo sites are created under
 *                         (defaults to 'user_001' -- change if that's not
 *                         actually your own account's id)
 *   OUTREACH_WHATSAPP     Outreach WhatsApp number, digits only, no + --
 *                         defaults to 263716173131 per direct instruction.
 *                         Must match the number hardcoded in render-worker
 *                         v10.35's /claim handler if you ever change it --
 *                         update both together.
 *   AI_WORKER_URL          Fallback if no AI_WORKER service binding
 *
 * ── D1 migration (already run directly against production during this
 *    session -- included here for reference / redeploy elsewhere) ──
 *   ALTER TABLE sites ADD COLUMN is_prospect_demo INTEGER DEFAULT 0;
 *   ALTER TABLE sites ADD COLUMN demo_claimed_at INTEGER;
 *   ALTER TABLE preview_tokens ADD COLUMN first_viewed_at INTEGER;
 */

const DEMO_EXPIRY_DAYS = 14; // New links only; previously issued expiry timestamps are unchanged.

const TEMPLATE_CATALOGUE = [
  { id: "grill-house",        name: "Grill House",         desc: "Restaurants, cafés, takeaways, grills" },
  { id: "grill-frame",        name: "Grill (Frame)",       desc: "Food-photography-forward -- content/media food brands" },
  { id: "beauty-salon",       name: "Beauty Salon",        desc: "Salons, spas, barbers, beauty clinics" },
  { id: "school-institution", name: "School & Academy",    desc: "Schools, NGOs, academies" },
  { id: "church",             name: "Church & Ministry",   desc: "Churches and ministries" },
  { id: "advisory-firm",      name: "Advisory Firm",       desc: "Consultants, lawyers, accountants" },
  { id: "property-estate",    name: "Property Estate",     desc: "Real estate agencies, property managers" },
  { id: "boutique-fashion",   name: "Boutique Fashion",    desc: "Fashion, cosmetics, jewellery boutiques" },
  { id: "grocery-fmcg",       name: "Grocery & Spaza",     desc: "Grocers, spaza shops, FMCG retailers" },
  { id: "hardware-store",     name: "Hardware & Retail",   desc: "Hardware stores, electronics, general retail" },
  { id: "hospitality-inn",    name: "Lodge / B&B / Hotel", desc: "Lodges, B&Bs, guesthouses, hotels" },
  { id: "medical-clinic",     name: "Medical Clinic",      desc: "Clinics, doctors, dentists" },
  { id: "personal-portfolio", name: "Personal Portfolio",  desc: "Consultants, coaches, speakers, personal brands" },
  { id: "creative-studio",    name: "Creative Studio",     desc: "Photographers, videographers, musicians, artists" },
  { id: "creative-performer", name: "Performer",           desc: "Musicians / touring performers -- streaming embeds, tour dates" },
  { id: "creative-photographer", name: "Photographer",     desc: "Photographers -- gallery-wall aesthetic, print sales" },
  { id: "bold-retail",        name: "General Business",    desc: "Safe general-purpose default" },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS() });

    if (url.pathname === "/" && request.method === "GET") {
      // no-store: this page changes every time it's redeployed, and a
      // stale cached copy in the browser (or at Cloudflare's edge) would
      // make every future fix invisible no matter how many times the
      // worker itself gets updated -- exactly the symptom being debugged
      // right now. Never cache this response.
      return new Response(ADMIN_PAGE_HTML, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      });
    }

    // Everything below requires the admin secret.
    const provided = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!env.ADMIN_SECRET || provided !== env.ADMIN_SECRET) {
      return json({ error: "unauthorized" }, 401);
    }

    try {
      const claimPath=url.pathname.match(/^\/api\/demos\/(site_[a-f0-9]{16})\/claim-link$/);
      if(claimPath&&request.method==='POST'){
        const row=await env.DB.prepare(`SELECT s.*,pt.token,pt.expires_at preview_end FROM sites s
          JOIN preview_tokens pt ON pt.site_id=s.id AND pt.owner_id=s.owner_id AND pt.purpose='demo' AND pt.expires_at>unixepoch()
          WHERE s.id=?1 AND s.is_prospect_demo=1 AND s.status='draft' AND s.demo_claimed_at IS NULL
          AND s.published_at IS NULL AND s.expires_at IS NULL AND s.custom_domain LIKE '%.sale.co.zw'
          AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.site_id=s.id)
          AND NOT EXISTS(SELECT 1 FROM domain_wishes w WHERE w.site_id=s.id)
          ORDER BY pt.created_at DESC LIMIT 1`).bind(claimPath[1]).first();
        if(!row||['elite-bespoke','hospitality-sands','hospitality-wild','beauty-atelier','beauty-maison','grill-noir','grill-market','grill-frame','creative-performer','creative-photographer'].includes(row.template_id))return json({error:'This demo needs review. Check expiry and ownership.'},409);
        const contact=JSON.parse(row.content)?.content?.contact;
        const phone=normalizeZimPhone(contact?.phone);
        if(!/^[1-9]\d{7,14}$/.test(phone||''))return json({error:'Add the owner’s WhatsApp number in Contact first.'},409);
        const ref=await outreachRevision(row,row.token);
        return Response.json({link:'https://wa.me/263791121374?text='+encodeURIComponent('Claim this website '+ref),
          ending:phone.slice(-4),emailRequired:!!String(contact?.email||'').trim(),expires:row.preview_end},
          {headers:{'Cache-Control':'private, no-store'}});
      }
      const demoAccess=url.pathname.match(/^\/api\/demos\/(site_[a-f0-9]{16})\/prompt-access$/);
      if(demoAccess&&request.method==='POST'){
        const {enable,tester}=await request.json();
        if(typeof tester==='string'){
          const phone=normalizeZimPhone(tester),id=demoAccess[1];
          if(!tester.trim()){
            await env.DB.prepare('DELETE FROM demo_prompt_tester WHERE site_id=?').bind(id).run();
            return json({ok:true});
          }
          if(!/^2637\d{8}$/.test(phone))return json({error:'Check your number'},400);
          const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('demo-tester:'+id+':'+phone));
          const digest=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
          const grant=await env.DB.prepare(`INSERT OR REPLACE INTO demo_prompt_tester(site_id,digest,expires)
            SELECT site_id,?1,min(expires,unixepoch()+86400) FROM demo_prompt_access WHERE site_id=?2 AND expires>unixepoch()`).bind(digest,id).run();
          return grant.meta.changes?json({ok:true}):json({error:'Enable test first'},409);
        }
        if(enable===false)await env.DB.prepare('DELETE FROM demo_prompt_tester WHERE site_id=?').bind(demoAccess[1]).run();
        if(typeof enable!=='boolean')return json({error:'invalid'},400);
        const result=await env.DB.prepare(`INSERT INTO demo_prompt_access(site_id,expires)
          SELECT s.id,CASE WHEN ?1 THEN (SELECT MAX(pt.expires_at) FROM preview_tokens pt
            WHERE pt.site_id=s.id AND pt.owner_id=s.owner_id AND pt.purpose='demo' AND pt.expires_at>unixepoch()) ELSE 0 END
          FROM sites s WHERE s.id=?2 AND s.status='draft' AND s.is_prospect_demo=1 AND s.demo_claimed_at IS NULL
            AND (?1=0 OR (length(json_extract(s.content,'$.content.contact.phone'))>=9 AND EXISTS(
              SELECT 1 FROM preview_tokens pt WHERE pt.site_id=s.id AND pt.owner_id=s.owner_id AND pt.purpose='demo' AND pt.expires_at>unixepoch())))
          ON CONFLICT(site_id) DO UPDATE SET expires=excluded.expires`)
          .bind(enable?1:0,demoAccess[1]).run();
        return result.meta.changes?json({ok:true}):json({error:'Check the demo phone and draft status'},409);
      }
      if(url.pathname==='/api/private-demo'&&request.method==='POST'){
        if(!env.WA_STUDIO)return json({error:'Studio unavailable'},503);
        if(Number(request.headers.get('content-length'))>13000000)return json({error:'12 MB maximum'},413);
        const form=await request.formData();
        form.set('phone',normalizeZimPhone(form.get('phone'))||'');
        return env.WA_STUDIO.fetch('https://studio.internal/create',{method:'POST',body:form});
      }
      if (url.pathname === "/api/templates" && request.method === "GET") {
        return json({ templates: TEMPLATE_CATALOGUE });
      }
      if (url.pathname === "/api/demos" && request.method === "GET") {
        return await listDemos(env);
      }
      if (url.pathname === "/api/demos" && request.method === "POST") {
        return await createDemo(request, env);
      }
      const edit = url.pathname.match(/^\/api\/demos\/(site_[a-f0-9]+)\/editor$/);
      if (edit && request.method === 'POST') {
        const token = 'outedit_' + randomHex(32);
        const [,created] = await env.DB.batch([
          env.DB.prepare('DELETE FROM outreach_editor_grants WHERE expires<=unixepoch()'),
          env.DB.prepare(`INSERT INTO outreach_editor_grants(digest,site_id,owner_id,expires)
            SELECT ?1,id,owner_id,unixepoch()+3600 FROM sites
            WHERE id=?2 AND owner_id=?3 AND is_prospect_demo=1 AND demo_claimed_at IS NULL AND status='draft'`)
            .bind(await editorDigest(token),edit[1],env.OUTREACH_OWNER_ID || 'user_001')
        ]);
        if (!created.meta.changes) return json({error:'not_editable'},403);
        return Response.json({token},{headers:{'Cache-Control':'no-store'}});
      }
      const demoMatch = url.pathname.match(/^\/api\/demos\/([^/]+)$/);
      if (demoMatch && request.method === "GET") {
        return await getDemo(env, demoMatch[1]);
      }
      const draftMatch = url.pathname.match(/^\/api\/demos\/([^/]+)\/draft-copy$/);
      if (draftMatch && request.method === "POST") {
        return await draftCopyForDemo(request, env, draftMatch[1]);
      }
      if (url.pathname === "/api/fb-logo" && request.method === "GET") {
        return await resolveFbLogo(url, env);
      }
      if (url.pathname === "/api/sends" && request.method === "POST") {
        return await logSend(request, env);
      }
      if (url.pathname === "/api/sends/today" && request.method === "GET") {
        return await sendsToday(env);
      }
      const sendLinksMatch = url.pathname.match(/^\/api\/demos\/([^/]+)\/send-links$/);
      if (sendLinksMatch && request.method === "GET") {
        return await sendLinksForDemo(env, sendLinksMatch[1]);
      }
    } catch (e) {
      return json({ error: "internal_error", detail: String(e?.message || e) }, 500);
    }

    return json({ error: "not_found" }, 404);
  },
};

// ── List: all prospect demos + derived status ───────────────────────────────
async function outreachRevision(site, token) {
  const bytes = new TextEncoder().encode(JSON.stringify([site.id,site.owner_id,site.site_name,site.template_id,site.content,token]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const hex = site.id.slice(5)+'-'+Array.from(hash.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
  return hex.replace(/[0-9a-f]/g,c=>String.fromCharCode(97+parseInt(c,16)));
}

async function listDemos(env) {
  const rows = await env.DB.prepare(
    `SELECT s.id, s.site_name, s.draft_subdomain, s.custom_domain, s.template_id, s.created_at,
            s.demo_claimed_at,s.status site_status,pt.token,pt.expires_at,pt.first_viewed_at,
            m.first_open,m.last_open,m.opens,m.copied,m.claim_started,m.changes_requested,
            (SELECT max(sent_at) FROM outreach_sends WHERE site_id=s.id) initiated,
            EXISTS(SELECT 1 FROM payments WHERE site_id=s.id AND kind='site_plan' AND status='paid') paid,
            EXISTS(SELECT 1 FROM payments WHERE site_id=s.id AND kind='site_plan' AND status='pending') pending
       FROM sites s LEFT JOIN outreach_metrics m ON m.site_id=s.id
       LEFT JOIN preview_tokens pt ON pt.token=(SELECT token FROM preview_tokens
         WHERE site_id=s.id AND owner_id=s.owner_id AND purpose='demo' ORDER BY created_at DESC LIMIT 1)
      WHERE s.is_prospect_demo=1 OR s.demo_claimed_at IS NOT NULL
      ORDER BY s.created_at DESC
      LIMIT 200`
  ).all();

  const now = Math.floor(Date.now() / 1000);
  const prompts=await env.DB.prepare("SELECT site_id,status,reference FROM demo_prompt ORDER BY issued ASC").all().catch(()=>({results:[]}));
  const live=await env.DB.prepare('SELECT site_id FROM demo_prompt_access WHERE expires>unixepoch()').all().catch(()=>({results:[]}));
  const enabled=new Set(live.results.map(r=>r.site_id));
  const latest=new Map(prompts.results.map(r=>[r.site_id,r]));
  const demos = (rows.results || []).map((r) => {
    let status = r.initiated?'initiated':'created';
    if(r.demo_claimed_at)status=r.paid?(r.site_status==='published'?'activated':'paid'):r.pending?'pending':'claimed';
    else if(!r.token||r.expires_at<=now)status='expired';
    else if(r.changes_requested&&r.changes_requested>=Number(r.claim_started))status='changes';
    else if(r.claim_started)status='claiming';
    else if(r.opens)status='opened';
    else if(r.first_viewed_at)status='historical';
    // custom_domain (e.g. slug.sale.co.zw) is how demos are actually
    // hosted -- falls back to the old *.websites.co.zw pattern only for
    // any demo created before this domain-isolation change.
    const host = r.custom_domain || `${r.draft_subdomain}.websites.co.zw`;
    return {
      id: r.id,
      business_name: r.site_name, prompt:latest.get(r.id),live:enabled.has(r.id),
      template_id: r.template_id,
      created_at: r.created_at,
      status,
      initiated:r.initiated,copied:r.copied,opens:r.opens||0,last_open:r.last_open,
      claim_started:r.claim_started,changes_requested:r.changes_requested,
      viewed_at:r.first_open,legacy_view:r.first_viewed_at,
      claimed_at: r.demo_claimed_at,
      expires_at: r.expires_at,
      demo_url: r.demo_claimed_at||!r.token?null:`https://${host}/?preview_token=${r.token}`,
    };
  });

  return json({ demos });
}

async function getDemo(env, siteId) {
  const site = await env.DB.prepare(
    `SELECT s.*, pt.token, pt.expires_at, pt.first_viewed_at
       FROM sites s JOIN preview_tokens pt ON pt.site_id = s.id AND pt.purpose='demo'
      WHERE s.id = ?1 AND s.is_prospect_demo = 1`
  ).bind(siteId).first();
  if (!site) return json({ error: "not_found" }, 404);
  let content = {};
  try { content = JSON.parse(site.content || "{}"); } catch {}
  return json({
    id: site.id,
    business_name: site.site_name,
    template_id: site.template_id,
    demo_url: `https://${site.custom_domain || (site.draft_subdomain + '.websites.co.zw')}/?preview_token=${site.token}`,
    claimed_at: site.demo_claimed_at,
    viewed_at: site.first_viewed_at,
    expires_at: site.expires_at,
    content,
  });
}

// ── Create ───────────────────────────────────────────────────────────────────
// body: { business_name, phone, category (free text, used for AI template
//         pick if template_id omitted), template_id?, fb_page_url?,
//         about?, tagline?, image_urls?: string[], logo_url?,
//         generate_ai_copy?: boolean (default true) }
async function createDemo(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad_json" }, 400); }

  const businessName = clampStr(body.business_name, 120);
  if (!businessName) return json({ error: "business_name required" }, 400);

  const ownerId = env.OUTREACH_OWNER_ID || "user_001";
  const phone = clampStr(body.phone, 40);

  // Facebook logo auto-resolve, if a page URL was given and no explicit
  // logo_url override. Uses graph.facebook.com's real public /picture
  // endpoint (see resolveFbLogo below) -- never scrapes the Page itself.
  let logoUrl = clampStr(body.logo_url, 500);
  if (!logoUrl && body.fb_page_url) {
    const pageId = extractFbPageId(body.fb_page_url);
    if (pageId) logoUrl = `https://graph.facebook.com/${pageId}/picture?type=large`;
  }

  const imageUrls=Array.isArray(body.image_urls)?body.image_urls.filter(Boolean):[];
  const heroUrl=body.hero_url||imageUrls[0]||'';
  const gallery=[...new Set(imageUrls.filter(u=>u!==heroUrl))];
  const validPhoto=u=>{
    if(typeof u!=='string'||u.length>2048||/["'<>\s{}]/.test(u))return false;
    try{const url=new URL(u);return url.protocol==='https:'&&!url.username&&!url.password}catch{return false}
  };
  if((heroUrl&&!validPhoto(heroUrl))||gallery.length>8||!gallery.every(validPhoto))
    return json({error:'Use one direct HTTPS cover image and up to eight gallery links, one per line.'},400);
  const description=clampStr(body.description,4000);
  if(String(body.description||'').trim().length>4000)return json({error:'Please use up to 4,000 characters for the description.'},400);

  // Template: explicit choice wins; otherwise ask the AI worker to pick
  // from category/description via its real /recommend-template route.
  let templateId = body.template_id;
  if (!templateId) {
    const rec = await callAiWorker(env, ownerId, "/recommend-template", {
      industry: clampStr(body.category, 80),
      business_name: businessName,
      description,
    });
    templateId = (rec && rec.template_id) || "bold-retail";
  }

  const siteId = "site_" + randomHex(8);
  const slug = slugify(businessName) + "-" + randomHex(3);

  // AI copy draft, unless explicitly turned off or already supplied.
  // (Actual generation happens further below, after the site row exists --
  // /generate requires a real, already-owned site_id per websites-cozw-ai's
  // contract, so it can't run before the INSERT.)
  let about = clampStr(body.about, 1200);
  let tagline = clampStr(body.tagline, 160);
  let services = Array.isArray(body.services) ? body.services : [];
  const wantAiCopy = body.generate_ai_copy !== false && (!about || !tagline);

  const content = {
    theme: { sections: ["hero", "about", "gallery", "testimonials", "contact"], variant: "hero-centered" },
    content: {
      _brief: {business_name:businessName,industry:clampStr(body.category,80),description,
        city:clampStr(body.city,120),target_customers:clampStr(body.target_customers,200),
        unique_selling_point:clampStr(body.unique_selling_point,200),services},
      business_name: businessName,
      tagline: tagline || "",
      about: about || description,
      location: clampStr(body.city, 120) || "Zimbabwe",
      contact: { phone, whatsapp: phone, email: clampStr(body.email, 120), address: clampStr(body.city, 120) },
      socials: { facebook: clampStr(body.fb_page_url, 300), whatsapp: "", instagram: "", tiktok: "", twitter: "", linkedin: "" },
      services: services,
      menu: [], listings: [], team: [], stats: [], events: [], testimonials: [], hours: {},
      images: { gallery, hero: heroUrl, logo: logoUrl },
      products: [], video: null, map_embed_url: null,
      reviews: [], reviews_enabled: true, press_mentions: [], press_enabled: true,
      rooms: [], amenities: [], conference: [], experiences: [], packages: [], booking_services: [],
      articles: [], articles_enabled: true, experience: [], awards: [],
      hero_image_url: heroUrl,
    },
  };

  // Demos are hosted on a separate, isolated domain (not *.websites.co.zw)
  // so that any spam/reputation risk from cold outreach at volume never
  // touches paying customers' own site links -- see the risk discussion
  // this was built from. draft_subdomain is still set (useful, unique,
  // free) but the URL actually served/sent uses custom_domain instead --
  // render-worker's routing already falls through to an exact
  // custom_domain string match for any non-*.websites.co.zw hostname, so
  // this needed zero render-worker changes.
  const demoHostDomain = env.DEMO_HOST_DOMAIN || "sale.co.zw";
  const demoCustomDomain = `${slug}.${demoHostDomain}`;

  await env.DB.prepare(
    `INSERT INTO sites (id, owner_id, site_name, draft_subdomain, custom_domain, custom_domain_status, status, plan, template_id, content, is_prospect_demo, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, 'active', 'draft', 'starter', ?6, ?7, 1, datetime('now'), unixepoch())`
  ).bind(siteId, ownerId, businessName, slug, demoCustomDomain, templateId, JSON.stringify(content)).run();

  // Now that the site row exists, actually generate + merge AI copy if
  // requested -- /generate requires an existing, owned site_id.
  let copyStatus=wantAiCopy?"fallback":"manual";
  if (wantAiCopy) {
    try {
      const gen = await callAiWorker(env, ownerId, "/generate", {
        site_id: siteId,
        template_id: templateId,
        brief: {
          business_name: businessName,
          industry: clampStr(body.category, 80),
          description, services,
          city: clampStr(body.city, 80) || "Zimbabwe",
          target_customers: clampStr(body.target_customers, 200),
          unique_selling_point: clampStr(body.unique_selling_point, 200),
          contact: { phone, whatsapp: phone },
          social: { facebook: clampStr(body.fb_page_url, 300) },
          sections: ["about", "services"],
        },
      });
      if (gen?.content?.about && gen.content.tagline) {
        content.content.tagline = tagline || gen.content.tagline || content.content.tagline;
        content.content.about = about || gen.content.about || content.content.about;
        if (!services.length && Array.isArray(gen.content.services)) {
          content.content.services = gen.content.services.map((s) => ({ photo: "", category: "", description: "", body: s.body, title: s.title }));
        }
        if(content.content.services.length&&!content.theme.sections.includes("services"))content.theme.sections.splice(2,0,"services");
        await env.DB.prepare("UPDATE sites SET content=?2 WHERE id=?1").bind(siteId, JSON.stringify(content)).run();
        copyStatus="generated";
      }
    } catch (e) {
      console.error("AI copy generation failed (non-fatal, demo created without it):", e?.message);
    }
  }

  const token = randomUrlSafe(24);
  const expiresAt = Math.floor(Date.now() / 1000) + Math.max(1,Math.min(60,Number(env.DEMO_EXPIRY_DAYS)||DEMO_EXPIRY_DAYS)) * 86400;
  // Only an unclaimed prospect can use the test. The customer's phone and
  // single-use WhatsApp confirmation are still checked by the gateway.
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO preview_tokens (token, site_id, owner_id, expires_at, created_at, purpose)
     VALUES (?1, ?2, ?3, ?4, ?5, 'demo')`)
      .bind(token, siteId, ownerId, expiresAt, Math.floor(Date.now() / 1000)),
    env.DB.prepare('INSERT INTO demo_prompt_access(site_id,expires) VALUES (?,?)').bind(siteId,expiresAt)
  ]);

  const demoUrl = `https://${demoCustomDomain}/?preview_token=${token}`;
  const links = buildSendLinks(businessName, demoUrl, phone, clampStr(body.email, 200));

  return json({
    id: siteId, copy_status:copyStatus,
    demo_url: demoUrl,
    template_id: templateId,
    suggested_message: links.suggestedMessage,
    send_via_whatsapp_url: links.sendViaWhatsappUrl,
    send_via_email_url: links.sendViaEmailUrl,
    lead_phone_missing: !links.sendViaWhatsappUrl,
    lead_email_missing: !links.sendViaEmailUrl,
    expires_at: expiresAt,
  }, 201);
}

// Shared by createDemo() and the re-send endpoint below, so a demo's
// message/links are built identically whether you're sending it for the
// first time or coming back to it later (e.g. after editing photos in the
// real editor, per the "save then come back and send" workflow).
function buildSendLinks(businessName, demoUrl, phone, emailAddr) {
  const suggestedMessage =
    `Hi! I put together a quick concept of what ${businessName}'s website could look like -- ` +
    `no strings attached, just wanted to show you: ${demoUrl}`;

  // wa.me/<number> opens a chat WITH that number -- this must be the
  // LEAD's phone (so you're messaging them), never OUTREACH_WHATSAPP
  // (that's YOUR number, only used the other direction -- see
  // render-worker's handleClaimRedirect, where the LEAD messages YOU).
  const leadPhone = normalizeZimPhone(phone);
  const sendViaWhatsappUrl = leadPhone
    ? `https://wa.me/${leadPhone}?text=${encodeURIComponent(suggestedMessage)}`
    : null;

  const emailSubject = `A quick website concept for ${businessName}`;
  const emailBody =
    `Hi,\n\nI put together a quick concept of what ${businessName}'s website could look like -- ` +
    `no strings attached, just wanted to show you.\n\n${demoUrl}\n\nLet me know what you think.`;
  const sendViaEmailUrl = emailAddr
    ? `mailto:${encodeURIComponent(emailAddr)}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`
    : null;

  return { suggestedMessage, sendViaWhatsappUrl, sendViaEmailUrl };
}

// GET /api/demos/:id/send-links -- regenerate send links for an EXISTING
// demo, any time. This is what makes "edit photos in the real editor,
// then come back later and send" actually work without depending on the
// original create-tab still being open. Phone/email are re-read from the
// site's own content.contact fields (saved at creation time), so this
// works even in a brand new browser session.
async function sendLinksForDemo(env, siteId) {
  const site = await env.DB.prepare(
    "SELECT site_name, custom_domain, draft_subdomain, content,template_id FROM sites WHERE id=?1 AND is_prospect_demo=1 AND status='draft' AND demo_claimed_at IS NULL"
  ).bind(siteId).first();
  if (!site) return json({ error: "not_found" }, 404);

  const tokenRow = await env.DB.prepare(
    "SELECT token FROM preview_tokens WHERE site_id=?1 AND purpose='demo' AND expires_at>unixepoch() ORDER BY created_at DESC LIMIT 1"
  ).bind(siteId).first();
  if (!tokenRow) return json({ error: "no_demo_token" }, 404);

  let content = {};
  try { content = JSON.parse(site.content || "{}"); } catch {}
  const c = content.content || {};
  const phone = c.contact?.phone || c.contact?.whatsapp || "";
  const email = c.contact?.email || "";

  const host = site.custom_domain || `${site.draft_subdomain}.websites.co.zw`;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([site.site_name,site.template_id,site.content,tokenRow.token])));
  const version=Array.from(new Uint8Array(digest).slice(0,8),x=>x.toString(16).padStart(2,'0')).join('');
  const demoUrl = `https://${host}/?preview_token=${tokenRow.token}&v=${version}`;
  const links = buildSendLinks(site.site_name, demoUrl, phone, email);

  return json({
    id: siteId, business_name:site.site_name,
    demo_url: demoUrl,
    suggested_message: links.suggestedMessage,
    send_via_whatsapp_url: links.sendViaWhatsappUrl,
    send_via_email_url: links.sendViaEmailUrl,
  });
}

// Zimbabwean phone -> wa.me-compatible digits-only international format
// (2637XXXXXXXX). Accepts local (0779614436), already-international
// (263779614436 or +263779614436), or bare 9-digit forms.
function normalizeZimPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("263") && digits.length >= 11) return digits;
  if (digits.startsWith("0") && digits.length >= 9) return "263" + digits.slice(1);
  if (digits.length === 9) return "263" + digits;
  return digits.length >= 9 ? digits : null;
}

// Re-run AI copy generation against an already-created demo (e.g. after
// the operator adds a description that wasn't there at creation time).
async function draftCopyForDemo(request, env, siteId) {
  let body = {};
  try { body = await request.json(); } catch {}
  const ownerId = env.OUTREACH_OWNER_ID || "user_001";

  const site = await env.DB.prepare("SELECT * FROM sites WHERE id=?1 AND is_prospect_demo=1").bind(siteId).first();
  if (!site) return json({ error: "not_found" }, 404);

  let content;
  try { content = JSON.parse(site.content || "{}"); } catch { content = { content: {} }; }

  const saved=content.content?._brief||{};
  const gen = await callAiWorker(env, ownerId, "/generate", {
    site_id: siteId,
    template_id: site.template_id,
    brief: {
      business_name: site.site_name,
      industry: clampStr(body.category, 80)||saved.industry,
      description: clampStr(body.description||saved.description, 4000),
      city: clampStr(body.city, 80)||saved.city||content.content?.location,
      target_customers: clampStr(body.target_customers, 200),
      unique_selling_point: clampStr(body.unique_selling_point, 200),
      sections: ["about", "services"],
    },
  });

  if (!gen || !gen.content) return json({ error: "generation_failed" }, 502);

  content.content = content.content || {};
  content.content._brief={...saved,description:clampStr(body.description||saved.description,4000)};
  content.content.tagline = gen.content.tagline || content.content.tagline;
  content.content.about = gen.content.about || content.content.about;
  if (Array.isArray(gen.content.services)) {
    content.content.services = gen.content.services.map((s) => ({ photo: "", category: "", description: "", body: s.body, title: s.title }));
  }
  await env.DB.prepare("UPDATE sites SET content=?2 WHERE id=?1").bind(siteId, JSON.stringify(content)).run();

  return json({ ok: true, content: content.content });
}

// ── Facebook Page logo resolve ───────────────────────────────────────────────
// graph.facebook.com/{page-id-or-username}/picture is a genuinely public,
// unauthenticated, documented endpoint -- redirects straight to the Page's
// current profile photo. This is NOT scraping: it's a stable Graph API
// edge Facebook itself serves without a token for any public Page. This
// worker never attempts to read anything else from Facebook (no about
// text, no other photos, no posts) -- everything else stays a manual
// field the operator fills in themselves, by design (see the legal
// discussion earlier in this build).
// ── Daily send tracking (soft warning, never blocks) ────────────────────────
// Logged client-side, fire-and-forget, the moment the operator clicks
// "Send via WhatsApp" or "Send via Email" -- see the risk discussion this
// was built from (WhatsApp/Facebook block-rate and volume risk). This is
// purely a visibility aid for the human sending these, never an
// enforcement mechanism -- there is no cap here, just a number and a
// colour change once you pass whatever threshold you've set yourself.
async function logSend(request, env) {
  let body = {};
  try { body = await request.json(); } catch {}
  if(body.channel==='copy'){
    await env.DB.prepare(`INSERT INTO outreach_metrics(site_id,copied) SELECT id,unixepoch() FROM sites
      WHERE id=? AND is_prospect_demo=1 ON CONFLICT(site_id) DO UPDATE SET copied=unixepoch()`).bind(body.site_id).run();
    return json({ok:true});
  }
  if(!['email','whatsapp','share'].includes(body.channel))return json({error:'channel'},400);
  const channel=body.channel;
  const siteId = clampStr(body.site_id, 60) || "unknown";
  await env.DB.prepare(
    "INSERT INTO outreach_sends (site_id, channel, sent_at) VALUES (?1, ?2, ?3)"
  ).bind(siteId, channel, Math.floor(Date.now() / 1000)).run();
  return json({ ok: true });
}

async function sendsToday(env) {
  // UTC day boundary -- a simple, unambiguous "today" rather than trying
  // to track Harare local midnight for what is just a soft self-imposed
  // pacing aid, not a precise compliance boundary.
  const dayStart = Math.floor(Date.now() / 86400000) * 86400;
  const rows = await env.DB.prepare(
    "SELECT channel, COUNT(*) as n FROM outreach_sends WHERE sent_at >= ?1 GROUP BY channel"
  ).bind(dayStart).all();
  let whatsapp = 0, email = 0, share=0;
  for (const r of rows.results || []) {
    if (r.channel === "whatsapp") whatsapp = r.n;
    else if (r.channel === "email") email = r.n; else if(r.channel==="share")share=r.n;
  }
  return json({ whatsapp, email, share,total: whatsapp + email + share });
}

async function resolveFbLogo(url, env) {
  const pageUrl = url.searchParams.get("page_url");
  if (!pageUrl) return json({ error: "page_url required" }, 400);
  const pageId = extractFbPageId(pageUrl);
  if (!pageId) return json({ error: "could_not_parse_page_url" }, 400);
  return json({ logo_url: `https://graph.facebook.com/${pageId}/picture?type=large`, page_id: pageId });
}

// Handles both URL shapes:
//   facebook.com/people/Some-Name/61578359084697/   -> numeric id
//   facebook.com/somepagehandle                     -> username, also
//     valid as-is for the /picture endpoint (Graph API accepts usernames
//     for Pages that have one, not just numeric IDs)
function extractFbPageId(rawUrl) {
  try {
    const u = new URL(rawUrl.startsWith("http") ? rawUrl : "https://" + rawUrl);
    if (!/facebook\.com$/.test(u.hostname.replace(/^www\./, ""))) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    // /people/Some-Name/{numeric-id}/
    const peopleIdx = parts.indexOf("people");
    if (peopleIdx > -1 && parts[peopleIdx + 2] && /^\d+$/.test(parts[peopleIdx + 2])) {
      return parts[peopleIdx + 2];
    }
    // /profile.php?id=NNNN
    if (parts[0] === "profile.php") {
      const id = u.searchParams.get("id");
      if (id) return id;
    }
    // /{username-or-id}
    if (parts[0] && !["photo", "photo.php", "reel", "watch", "groups", "events"].includes(parts[0])) {
      return parts[0];
    }
    return null;
  } catch {
    return null;
  }
}

// ── AI worker call (service-to-service, matches websites-cozw-ai's real
//    resolveOwnerId() contract exactly: AI_SERVICE_SECRET bearer token +
//    X-Owner-Id header) ───────────────────────────────────────────────────
async function callAiWorker(env, ownerId, path, body) {
  if (!env.AI_WORKER && !env.AI_WORKER_URL) return null;
  if (!env.AI_SERVICE_SECRET) return null;
  const opts = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + env.AI_SERVICE_SECRET,
      "X-Owner-Id": ownerId,
    },
    body: JSON.stringify(body),
  };
  try {
    const resp = env.AI_WORKER
      ? await env.AI_WORKER.fetch(new Request("https://internal" + path, opts))
      : await fetch(env.AI_WORKER_URL.replace(/\/+$/, "") + path, opts);
    if (!resp.ok) { console.warn("Copy service unavailable",resp.status); return null; }
    return await resp.json();
  } catch (e) {
    console.error("AI worker call failed (non-fatal):", path, e?.message);
    return null;
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function clampStr(v, max) {
  const s = String(v == null ? "" : v).trim();
  return s.length > max ? s.slice(0, max) : s;
}
function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "demo";
}
async function editorDigest(token) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
}

function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomUrlSafe(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return btoa(String.fromCharCode(...arr)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function CORS_HEADERS() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}
function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json" }, CORS_HEADERS()),
  });
}

// ── Admin page (single file, no build step) ─────────────────────────────────
const ADMIN_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Outreach -- websites.co.zw</title>
<style>
  :root { --bg:#0c0e13; --panel:#161922; --border:#262b38; --text:#eef1f7; --muted:#8b93a7; --accent:#e94560; --green:#15924B; --amber:#d99a3c; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
  .wrap { max-width:1000px; margin:0 auto; padding:32px 20px 80px; }
  h1 { font-size:22px; margin:0 0 4px; }
  .sub { color:var(--muted); font-size:14px; margin:0 0 28px; }
  .key-gate { max-width:420px; margin:80px auto; text-align:center; }
  .key-gate input { width:100%; padding:12px 14px; border-radius:10px; border:1px solid var(--border); background:var(--panel); color:var(--text); font-size:14px; margin:12px 0; }
  .key-gate button { width:100%; padding:12px; border-radius:10px; border:none; background:var(--accent); color:#fff; font-weight:700; cursor:pointer; }
  .panel { background:var(--panel); border:1px solid var(--border); border-radius:14px; padding:20px; margin-bottom:20px; }
  .panel h2 { font-size:15px; margin:0 0 14px; color:var(--muted); text-transform:uppercase; letter-spacing:.04em; }
  label { display:block; font-size:12px; color:var(--muted); margin:12px 0 4px; }
  input, textarea, select { width:100%; padding:10px 12px; border-radius:8px; border:1px solid var(--border); background:#10131b; color:var(--text); font-size:14px; font-family:inherit; }
  textarea { min-height:60px; resize:vertical; }
  .row2 { display:grid; grid-template-columns:1fr 1fr; gap:14px; }
  button.primary { margin-top:16px; padding:12px 20px; border-radius:10px; border:none; background:var(--accent); color:#fff; font-weight:700; cursor:pointer; font-size:14px; }
  button.primary:disabled { opacity:.5; cursor:default; }
  button.ghost { padding:8px 14px; border-radius:8px; border:1px solid var(--border); background:transparent; color:var(--text); cursor:pointer; font-size:13px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th { text-align:left; color:var(--muted); font-weight:600; padding:8px 10px; border-bottom:1px solid var(--border); font-size:11px; text-transform:uppercase; letter-spacing:.03em; }
  td { padding:10px; border-bottom:1px solid var(--border); vertical-align:middle; }
  .badge { display:inline-block; padding:3px 9px; border-radius:999px; font-size:11px; font-weight:700; }
  .badge.sent { background:#2a2f3d; color:var(--muted); }
  .badge.viewed { background:#3a3010; color:var(--amber); }
  .badge.claimed { background:#0d2e1c; color:var(--green); }
  .badge.expired { background:#2a1414; color:#c0576b; }
  .actions a, .actions button { font-size:12px; margin-right:8px; }
  a { color:#7db8ff; }
  .result-box { margin-top:16px; padding:14px; border-radius:10px; background:#10131b; border:1px solid var(--border); font-size:13px; }
  .result-box a.btn { display:inline-block; margin-top:10px; padding:8px 14px; border-radius:8px; background:var(--green); color:#fff; text-decoration:none; font-weight:700; font-size:13px; }
  .msg-box { white-space:pre-wrap; background:#0c0e13; padding:10px; border-radius:8px; margin-top:8px; font-size:13px; color:var(--muted); }
  .hint { font-size:12px; color:var(--muted); margin-top:4px; }
</style>
</head>
<body>
<div id="gate" class="key-gate">
  <h1>Outreach</h1>
  <p class="sub">Enter your admin key to continue.</p>
  <input id="key-input" type="password" placeholder="Admin secret">
  <button onclick="saveKey()">Continue</button>
</div>

<div id="app" class="wrap" style="display:none">
  <h1>Outreach</h1>
  <p class="sub">Create and track prospect demo sites.</p>

  <div id="send-counter" class="panel" style="padding:14px 20px;display:flex;align-items:center;justify-content:space-between">
    <div>Initiated today (UTC): <strong id="send-count-text">--</strong></div>
    <div style="font-size:12px;color:var(--muted)">
      Daily heads-up at
      <input id="send-threshold" type="number" min="1" style="width:56px;padding:4px 6px;display:inline-block" value="20">
      <button class="ghost" onclick="saveThreshold()" style="padding:4px 10px">Save</button>
    </div>
  </div>

  <div class="panel">
    <h2>New demo</h2>
    <label>Business name *</label>
    <input id="f-name" placeholder="e.g. kwaBulawayo Food Guide">

    <div class="row2">
      <div>
        <label>Category / industry</label>
        <input id="f-category" placeholder="e.g. restaurant, salon, food guide">
      </div>
      <div>
        <label>Template</label>
        <select id="f-template"><option value="">-- Let AI pick --</option></select>
      </div>
    </div>

    <label>Business description · saved in Information and used as public About text if AI copy is unavailable</label>
    <textarea maxlength="4000" id="f-description" placeholder="e.g. A Bulawayo food guide reviewing restaurants and running a braai competition"></textarea>

    <div class="row2">
      <div>
        <label>Lead's Phone / WhatsApp</label>
        <input id="f-phone" placeholder="0779614436">
      </div>
      <div>
        <label>Lead's Email (optional)</label>
        <input id="f-email" placeholder="them@example.com">
      </div>
    </div>

    <label>City</label>
    <input id="f-city" placeholder="Bulawayo, Zimbabwe">

    <details style="margin:18px 0">
      <summary>Private 24-hour WhatsApp preview</summary>
      <p>Use the business name, selected template and WhatsApp number above. The first photo is the cover. Choose up to six files including the logo, 5 MB each and 12 MB total. Only the specified number can claim it.</p>
      <label>Logo<input type="file" accept="image/png,image/jpeg" id="studio-logo"></label>
      <label>Photos<input multiple type="file" accept="image/png,image/jpeg" id="studio-images"></label>
      <label><input type="checkbox" id="studio-ok"> I have permission to share this business and these images.</label>
      <button class="primary" type="button" id="studio-create">Create private preview</button>
      <div id="studio-result" role="status" style="overflow-wrap:anywhere"></div>
    </details>
    <label>Facebook Page URL (optional -- best-effort logo fetch, works inconsistently)</label>
    <input id="f-fb" placeholder="https://www.facebook.com/...">
    <div class="hint" id="fb-hint"></div>

    <label>Photo links · first line is the cover, next eight are gallery photos (direct HTTPS links)</label>
    <textarea id="f-images" placeholder="https://...\nhttps://..."></textarea>

    <button class="primary" id="create-btn" onclick="createDemo()">Create demo</button>

    <div id="create-result" class="result-box" style="display:none"></div>
  </div>

  <div class="panel">
    <h2>Outreach pipeline <button class="ghost" onclick="loadDemos()" style="float:right">Refresh</button></h2>
    <p class="hint">Latest 200 records. Initiated means a send action, not confirmed delivery. Opens are filtered page requests, not proof of who visited. Historical views may include staff.</p>
    <select id="pipeline" onchange="loadDemos()"><option value="">All stages</option></select>
    <table>
      <thead><tr><th>Business</th><th>Status</th><th>Created</th><th></th></tr></thead>
      <tbody id="demo-rows"><tr><td colspan="4" class="hint">Loading...</td></tr></tbody>
    </table>
  </div>
</div>

<script>
const KEY_STORAGE = 'wcz_outreach_admin_key';

function getKey() { return localStorage.getItem(KEY_STORAGE) || ''; }
function showGateError(msg) {
  let el = document.getElementById('gate-error');
  if (!el) {
    el = document.createElement('div');
    el.id = 'gate-error';
    el.style.cssText = 'margin-top:14px;padding:10px 12px;border-radius:8px;background:#2a1414;color:#e88;font-size:13px;text-align:left';
    document.getElementById('gate').appendChild(el);
  }
  el.textContent = msg;
}
function saveKey() {
  const k = document.getElementById('key-input').value.trim();
  if (!k) { showGateError('Enter a key first.'); return; }
  localStorage.setItem(KEY_STORAGE, k);
  boot();
}

async function api(path, opts) {
  opts = opts || {};
  opts.headers = Object.assign({ 'Authorization': 'Bearer ' + getKey(), 'Content-Type': 'application/json' }, opts.headers || {});
  let r;
  try {
    r = await fetch(path, opts);
  } catch (networkErr) {
    throw new Error('network_error: ' + networkErr.message);
  }
  if (r.status === 401) {
    localStorage.removeItem(KEY_STORAGE);
    document.getElementById('gate').style.display = '';
    document.getElementById('app').style.display = 'none';
    throw new Error('unauthorized');
  }
  if (!r.ok) {
    let bodyText = '';
    try { bodyText = await r.text(); } catch (e) {}
    throw new Error('http_' + r.status + (bodyText ? ': ' + bodyText.slice(0, 200) : ''));
  }
  return r.json();
}

async function boot() {
  const k = getKey();
  if (!k) return;
  try {
    await api('/api/templates');
  } catch (e) {
    if (e.message === 'unauthorized') {
      showGateError('Key rejected -- check ADMIN_SECRET matches exactly (no extra spaces) on this worker.');
    } else {
      showGateError('Could not reach the tool: ' + e.message);
    }
    return;
  }
  document.getElementById('gate').style.display = 'none';
  document.getElementById('app').style.display = '';
  loadTemplates();
  loadDemos();
  initThreshold();
  refreshSendCounter();
}

const THRESHOLD_KEY = 'wcz_outreach_daily_threshold';

function initThreshold() {
  const saved = localStorage.getItem(THRESHOLD_KEY);
  if (saved) document.getElementById('send-threshold').value = saved;
}
function saveThreshold() {
  const v = parseInt(document.getElementById('send-threshold').value, 10);
  if (v > 0) localStorage.setItem(THRESHOLD_KEY, String(v));
  refreshSendCounter();
}
function getThreshold() {
  return parseInt(localStorage.getItem(THRESHOLD_KEY), 10) || 20;
}

async function refreshSendCounter() {
  try {
    const data = await api('/api/sends/today');
    const el = document.getElementById('send-count-text');
    const panel = document.getElementById('send-counter');
    const threshold = getThreshold();
    el.textContent = data.total + ' (WhatsApp: ' + data.whatsapp + ', Email: ' + data.email + ', Share: '+data.share+')';
    if (data.total >= threshold) {
      panel.style.borderColor = 'var(--accent)';
      el.style.color = 'var(--accent)';
      el.textContent += '  -- past your daily heads-up, consider pacing the rest for tomorrow';
    } else {
      panel.style.borderColor = 'var(--border)';
      el.style.color = 'var(--text)';
    }
  } catch (e) { /* non-fatal, counter is a convenience only */ }
}

// Fire-and-forget log of a send click -- never blocks or delays the
// actual WhatsApp/email link from opening, this is purely for the
// counter's benefit.
function logSendClick(siteId, channel) {
  api('/api/sends', { method: 'POST', body: JSON.stringify({ site_id: siteId, channel: channel }) })
    .then(refreshSendCounter)
    .catch(function() {});
}

async function loadTemplates() {
  const data = await api('/api/templates');
  const sel = document.getElementById('f-template');
  (data.templates || []).forEach(function(t) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.name + ' -- ' + t.desc;
    sel.appendChild(opt);
  });
}

let fbLogoUrl = '';
document.addEventListener('DOMContentLoaded', function() {
  const fbInput = document.getElementById('f-fb');
  if (!fbInput) return;
  let debounce;
  fbInput.addEventListener('input', function() {
    clearTimeout(debounce);
    const val = fbInput.value.trim();
    fbLogoUrl = '';
    document.getElementById('fb-hint').textContent = '';
    if (!val) return;
    debounce = setTimeout(async function() {
      try {
        const data = await api('/api/fb-logo?page_url=' + encodeURIComponent(val));
        if (data.logo_url) {
          fbLogoUrl = data.logo_url;
          document.getElementById('fb-hint').innerHTML = 'Logo found: <a href="' + data.logo_url + '" target="_blank">preview</a>';
        }
      } catch (e) {
        document.getElementById('fb-hint').textContent = "Couldn't resolve a logo from that URL -- you can still add images manually below.";
      }
    }, 600);
  });
});

// Shared by createDemo() (fresh demo) and sendExisting() (coming back to
// an already-created demo later, e.g. after editing photos) -- one place
// renders the "here's your link, here's your message, send it" box.
// Bind the handoff to the editor window opened by this click.
document.addEventListener('click', function(e) {
  const link = e.target.closest('a[href^="https://www.websites.co.zw/editor/?outreach=1&site="]');
  if (!link) return;
  e.preventDefault();
  const url = new URL(link.href);
  const id = url.searchParams.get('site');
  const tab = window.open(url.href, '_blank');
  if (!tab) return alert('Allow pop-ups to open the editor.');
  function stop() { window.removeEventListener('message', ready); }
  async function ready(event) {
    if (event.origin !== url.origin || event.source !== tab || event.data !== 'edit-ready:'+id) return;
    stop();
    let token = '';
    try { token = (await api('/api/demos/'+encodeURIComponent(id)+'/editor',{method:'POST'})).token; }
    catch (_) { /* editor displays access error */ }
    tab.postMessage({site:id, grant:token}, url.origin);
  }
  window.addEventListener('message', ready);
  setTimeout(stop,30000);
});

let lastScreenshot;
function addShareTools(box,data){
  if(lastScreenshot)URL.revokeObjectURL(lastScreenshot);
  const panel=document.createElement('div');
  panel.style.cssText='margin-top:16px;border-top:1px solid #8885;padding-top:14px';
  panel.innerHTML='<strong>Website screenshot</strong><p class="hint" role="status">Preparing image…</p><img alt="Demo screenshot" hidden style="max-width:100%;width:480px;border-radius:8px"><div><button type="button" disabled>Share with screenshot</button> <a class="btn" hidden download="website-preview.jpg" style="display:none;background:#334155">Download JPG</a> <button type="button">Copy caption</button> <button type="button">Refresh</button></div>';
  box.append(panel);
  const status=panel.querySelector('p'),img=panel.querySelector('img'),download=panel.querySelector('a');
  const [share,copy,refresh]=panel.querySelectorAll('button');
  const caption=data.suggested_message;
  refresh.onclick=()=>sendExisting(data.id);
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(caption);logSendClick(data.id,'copy');status.textContent='Caption and private link copied. Paste them with your photo.'}
    catch{prompt('Copy this message',caption)}
  };
  (async()=>{
    const url=new URL(data.demo_url);
    url.pathname='/_outreach/share.jpg';
    const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',redirect:'error'});
    if(!r.ok||r.headers.get('content-type')!=='image/jpeg')throw Error();
    const blob=await r.blob();
    if(!panel.isConnected)return;
    lastScreenshot=URL.createObjectURL(blob);
    img.src=lastScreenshot;img.hidden=false;
    download.href=lastScreenshot;download.hidden=false;download.style.display='inline-block';
    const file=new File([blob],'website-preview.jpg',{type:'image/jpeg'});
    const manual='Download the JPG and attach it in WhatsApp. Copy the caption and paste it with the photo.';
    const payload={files:[file],text:caption};
    if(!navigator.share||!navigator.canShare?.(payload)){
      share.hidden=true;share.style.display='none';status.textContent=manual;return;
    }
    status.textContent='Choose WhatsApp and check the recipient and caption. Downloaded photos remain visible after the private link expires.';
    share.disabled=false;
    share.onclick=async()=>{
      try{await navigator.share(payload);logSendClick(data.id,'share');status.textContent='If the app omitted the link, use Copy caption.'}
      catch(e){if(e.name!=='AbortError')status.textContent=manual}
    };
  })().catch(()=>{status.textContent='Screenshot unavailable. Refresh to retry or use the private link above.'});
}

function renderSendBox(data) {
  const editorUrl = 'https://www.websites.co.zw/editor/?outreach=1&site=' + encodeURIComponent(data.id);
  const box = document.getElementById('create-result');
  box.style.display = '';
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  let html =
    claimButton(data.id)+'<br><strong>' + escapeHtml(data.business_name || 'Demo') + '</strong><br>' +
    (data.copy_status==='generated'?'AI copy added. Review before sharing.<br>':data.copy_status==='fallback'?'AI unavailable. Please review the supplied wording before sharing.<br>':'') +
    '<a class="btn" href="' + editorUrl + '" target="_blank">Add photos &amp; edit content</a> ' +
    '<a class="btn" style="background:#3a3a3a" href="' + data.demo_url + '&amp;staff_preview=1" target="_blank">Preview demo</a>' +
    '<div class="hint" style="margin-top:8px">Add real photos and adjust the copy in the editor first, then send once it looks right.</div>' +
    '<div class="msg-box">' + data.suggested_message.replace(/</g,'&lt;') + '</div>';
  if (data.send_via_whatsapp_url) {
    html += '<a class="btn" href="' + data.send_via_whatsapp_url + '" target="_blank" onclick="logSendClick(&#39;' + data.id + '&#39;,&#39;whatsapp&#39;)">WhatsApp link only</a> ';
  } else {
    html += '<span class="hint">No phone number on file -- add one in the editor&#39;s Contact tab to send via WhatsApp.</span> ';
  }
  if (data.send_via_email_url) {
    html += '<a class="btn" style="background:#3a5fc4" href="' + data.send_via_email_url + '" onclick="logSendClick(&#39;' + data.id + '&#39;,&#39;email&#39;)">Send via Email</a>';
  } else {
    html += '<span class="hint">No email on file -- add one in the editor&#39;s Contact tab to send via email.</span>';
  }
  box.innerHTML = html;
  addShareTools(box,data);
}

document.getElementById('studio-create').onclick=async function(){
 const el=id=>document.getElementById(id),out=el('studio-result'),f=new FormData();
 out.textContent='Choose a template and confirm permission first.';
 if(!el('studio-ok').checked||!el('f-template').value)return;
 this.disabled=true;
 out.textContent='Preparing preview…';
 try{
  f.set('permission','yes');f.set('brand',el('f-name').value);f.set('template',el('f-template').value);
  f.set('phone',el('f-phone').value);
  f.set('description',el('f-description').value.trim());
  for(const file of el('studio-images').files)f.append('image',file);
  if(el('studio-logo').files.length)f.set('logo',el('studio-logo').files[0]);
  const r=await fetch('/api/private-demo',{method:'POST',headers:{Authorization:'Bearer '+getKey()},body:f});
  const d=await r.json();
  if(!r.ok)throw Error(d.error||'Could not create preview.');
  out.textContent=(d.copy_status==='generated'?'AI copy added. Review before sharing. ':d.copy_status==='fallback'?'Using your original description. ':'')+'Anyone with this link can view it for 24 hours. Copy and share manually with the intended customer. Nothing has been sent. ';
  const link=document.createElement('a');link.href=d.url;link.textContent=d.url;link.target='_blank';link.rel='noreferrer';out.append(link);
  el('studio-ok').checked=false;el('studio-images').value='';el('studio-logo').value='';
 }catch(e){out.textContent=e.message}
 finally{this.disabled=false}
};
async function createDemo() {
  const name = document.getElementById('f-name').value.trim();
  if (!name) { alert('Business name required'); return; }
  const btn = document.getElementById('create-btn');
  btn.disabled = true; btn.textContent = 'Creating...';

  const images = document.getElementById('f-images').value.split('\\n').map(s => s.trim()).filter(Boolean);

  try {
    const data = await api('/api/demos', {
      method: 'POST',
      body: JSON.stringify({
        business_name: name,
        category: document.getElementById('f-category').value.trim(),
        template_id: document.getElementById('f-template').value || undefined,
        description: document.getElementById('f-description').value.trim(),
        phone: document.getElementById('f-phone').value.trim(),
        email: document.getElementById('f-email').value.trim(),
        city: document.getElementById('f-city').value.trim(),
        fb_page_url: document.getElementById('f-fb').value.trim(),
        logo_url: fbLogoUrl || undefined,
        image_urls: images,
      }),
    });

    if (data.error) { alert('Error: ' + data.error); return; }

    data.business_name = name;
    renderSendBox(data);

    document.getElementById('f-name').value = '';
    document.getElementById('f-category').value = '';
    document.getElementById('f-description').value = '';
    document.getElementById('f-phone').value = '';
    document.getElementById('f-email').value = '';
    document.getElementById('f-fb').value = '';
    document.getElementById('f-images').value = '';
    fbLogoUrl = '';
    loadDemos();
  } catch (e) {
    if (e.message !== 'unauthorized') alert('Failed: ' + e.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Create demo';
  }
}

// Regenerates send links for a demo you created earlier -- this is what
// makes "edit photos in the real editor, then come back later and send"
// actually work, instead of depending on the original create-tab still
// being open in your browser.
async function setTester(id){
  const tester=prompt('Add a tester for up to 24 hours. Enter your own WhatsApp number linked to EcoCash to try this checkout. You will confirm the US$1 request in WhatsApp. Leave blank to remove the extra tester.');
  if(tester===null)return;
  try{await api('/api/demos/'+id+'/prompt-access',{method:'POST',body:JSON.stringify({tester})});
    alert(tester.trim()?'Open the preview and choose Experience EcoCash Payment. Decline on your phone.':'Extra tester removed.')}
  catch{alert('Check your number and enable the test first.')}
}
function claimButton(id){
  return /^site_[a-f0-9]{16}$/.test(id)?'<button type="button" onclick="copyClaim(&#39;'+id+'&#39;)">Copy WhatsApp claim link</button>':'';
}
async function copyClaim(id){
  try{
    const info=await api('/api/demos/'+id+'/claim-link',{method:'POST'});
    if(!confirm('Share only with the owner using WhatsApp ending '+info.ending+'. '+(info.emailRequired?'They must verify the email saved in Contact.':'They must verify their own email.')+' Valid until '+new Date(info.expires*1000).toLocaleString()+'. Copy a fresh link after editing.'))return;
    try{await navigator.clipboard.writeText(info.link);alert('Claim link copied. Ask the owner to open it and send the prefilled message unchanged.')}
    catch{prompt('Copy this WhatsApp claim link',info.link)}
  }catch(err){alert('Check the demo and its contact details. '+err.message)}
}
async function allowPrompt(id,enable){
  if(enable&&!confirm('Allow this prospect to request a real US$1 EcoCash prompt while this demo link is active? They must confirm in WhatsApp and decline on their phone. If approved, the money goes to Websites Zimbabwe and requires refund review.'))return;
  try{await api('/api/demos/'+id+'/prompt-access',{method:'POST',body:JSON.stringify({enable})});await loadDemos()}
  catch{alert('Check the saved WhatsApp number and demo status.')}
}
async function sendExisting(id) {
  try {
    const data = await api('/api/demos/' + encodeURIComponent(id) + '/send-links');
    if (data.error) { alert('Error: ' + data.error); return; }
    renderSendBox(data);
  } catch (e) {
    if (e.message !== 'unauthorized') alert('Failed: ' + e.message);
  }
}

async function loadDemos() {
  const tbody = document.getElementById('demo-rows');
  tbody.innerHTML = '<tr><td colspan="4" class="hint">Loading...</td></tr>';
  try {
    const data = await api('/api/demos');
    const labels={created:'No recorded send · review',initiated:'Initiated, no open · check delivery',opened:'Opened · follow up',historical:'Historical view · verify',changes:'Changes requested · contact',claiming:'Claim started · check verification',claimed:'Claimed, unpaid · offer help',pending:'Payment pending · reconcile',paid:'Paid · check activation',activated:'Paid and activated',expired:'Expired · review'};
    const filter=document.getElementById('pipeline');
    if(filter.options.length===1)for(const [key,label] of Object.entries(labels))filter.add(new Option(label,key));
    const demos=(data.demos||[]).filter(d=>!filter.value||filter.value===d.status);
    const when=t=>t?new Date(t*1000).toLocaleString():'';
    const events=d=>[['Copied',d.copied],['Initiated',d.initiated],['First open',d.viewed_at],['Latest open',d.last_open],['Changes',d.changes_requested],['Claim started',d.claim_started],['Claimed',d.claimed_at]].filter(x=>x[1]).map(x=>x[0]+' '+when(x[1])).join('<br>');
    if (!demos.length) { tbody.innerHTML = '<tr><td colspan="4" class="hint">No matching demos.</td></tr>'; return; }
    tbody.innerHTML = demos.map(function(d) {
      const sentDate = new Date(d.created_at + 'Z').toLocaleDateString();
      return '<tr>' +
        '<td>' + escapeHtml(d.business_name) + (d.prompt?'<br><strong>EcoCash test · '+escapeHtml(d.prompt.status)+'</strong><br>'+escapeHtml(d.prompt.reference):'') + '</td>' +
        '<td><span class="badge ' + d.status + '">' + labels[d.status] + '</span><br>Filtered opens: '+d.opens+'<br>'+events(d)+'</td>' +
        '<td>' + sentDate + '</td>' +
        (d.claimed_at||!d.demo_url?'<td>—</td>':'<td class="actions"><a href="' + d.demo_url + '&amp;staff_preview=1" target="_blank">Open</a><a href="https://www.websites.co.zw/editor/?outreach=1&site=' + encodeURIComponent(d.id) + '" target="_blank">Edit</a><a href="javascript:void(0)" onclick="sendExisting(&#39;' + d.id + '&#39;)">Send / Share</a>' +
        (d.status==='expired'||d.claimed_at?'':claimButton(d.id))+
        (/^site_[a-f0-9]{16}$/.test(d.id)&&!d.claimed_at&&d.status!=='expired'?'<button type="button" onclick="allowPrompt(&#39;'+d.id+'&#39;,'+(!d.live)+')">'+(d.live?'Disable':'Enable')+' US$1 test</button>'+(d.live?'<button type="button" onclick="setTester(&#39;'+d.id+'&#39;)">Test my number</button>':''):'')+'</td>')+'</tr>';
    }).join('');
  } catch (e) {
    if (e.message !== 'unauthorized') tbody.innerHTML = '<tr><td colspan="4" class="hint">Failed to load.</td></tr>';
  }
}

function escapeHtml(s) { return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

boot();
</script>
</body>
</html>`;
