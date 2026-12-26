/**
 * websites.co.zw -- Render Worker v10.35 + Church Template Support
 *
 * v10.35:
 *   - Demo view/claim tracking. preview_tokens.first_viewed_at is stamped
 *     the first time a demo (purpose='demo') token renders -- gives an
 *     honest "viewed" signal. The claim redirect sends a revision reference
 *     to WhatsApp. Only verified draft transfer records a claim.
 *
 *
 * v10.36 (reconciliation):
 *   - This file was pulled from live production and found to contain
 *     real, complete work (v10.34/v10.35 prospect-demo outreach tracking)
 *     that had no corresponding entry in the local dev history it was
 *     being compared against -- reconciled by taking the live version as
 *     the base and re-applying local-only work on top, rather than the
 *     other way around, to avoid deleting a real deployed feature.
 *   - Re-applied on top of live: LinkedIn/Instagram/Facebook icon SVGs
 *     for personal-portfolio's footer, a missing has_brands flag for the
 *     same template (its Trusted By section could never have rendered
 *     without it), and church's hero-video + sermon/media-video-library
 *     support.
 *
 * v10.34:
 *   - Prospect demo support. preview_tokens gained a nullable `purpose`
 *     column; a token with purpose='demo' renders a distinct banner
 *     ("PRIVATE WEBSITE CONCEPT... Claim this website" -> WhatsApp deep
 *     link) instead of the owner-facing "Preview mode -> dashboard"
 *     banner. No new route, no new hostname, no sites table change --
 *     reuses the existing draft-status + preview_token mechanism as-is.
 *   - Added <meta name="robots" content="noindex,nofollow"> on any
 *     non-live (preview/demo) render, alongside the existing robots.txt
 *     Disallow -- belt-and-suspenders against accidental indexing.
 *   - This patch was reconciled against the live production worker
 *     (which had independently gained the newsletter-subscribe endpoint
 *     and other work since this file was first pulled into this thread)
 *     rather than applied on top of a stale local snapshot -- confirmed
 *     via diff before delivery.
 *
 * v10.33:
 *   - OG image tags now declare og:image:type (derived from the actual
 *     file extension being served) and og:image:secure_url. Fixes
 *     WhatsApp/Facebook link previews silently not rendering on sites
 *     whose hero image is .webp -- some crawler versions won't fetch an
 *     image at all if the meta tag doesn't pre-declare its type.
 *
 * v10.32:
 *   - Added hospitality-sands and hospitality-wild, two premium ($15
 *     one-time) skins of hospitality-inn. Same buildHospitalityExtras()
 *     content schema and booking engine, different index.html/config.json
 *     folder per skin. Registered across all 10 places a template ID needs
 *     to agree in THIS file: KNOWN_TEMPLATE_IDS, the main dispatch
 *     condition, SITE_PALETTES (2 new palette entries: sand-clay,
 *     void-ember), paletteFor(), FONT_MAP (2 new entries: fraunces-work,
 *     bricolage-inter), fontFor(), FONT_VAR_MAP, TEMPLATE_VAR_MAP,
 *     HOSP_TEMPLATE_IDS, DAY_BOOKING_TEMPLATE_IDS. Still needs the wizard,
 *     editor.html (7 of its own copies), the AI worker catalogue, and
 *     auth-worker's 3 lookup maps + TEMPLATE_ID_ALIASES -- this worker was
 *     the only file available to patch this session.
 *   - Bonus fix: hospitality-inn itself drives typography through
 *     var(--font-display)/var(--font-body) but was never in FONT_VAR_MAP --
 *     font pair overrides have likely been silently doing nothing on it
 *     since it shipped. Added it alongside the two new skins.
 *
 * v10.31:
 *   - Added GET /api/live-preview public endpoint for landing-page live previews
 *   - Renders real templates with synthetic seeded content, no D1 writes,
 *     no auth -- matches an industry string to a real template ID
 *
 * v10.30:
 *   - Added full church template support with dedicated handler
 *   - Church features: service times, ministries, events, giving, pastor bio
 *   - Added church to TEMPLATE_VAR_MAP, paletteFor, fontFor
 *   - Added church to STORE_TEMPLATE_IDS for product support
 *
 * v10.29:
 *   - Added buildSlotBookingWidgetAssets() for service/slot-based bookings (beauty-salon)
 *   - Wired into handlePublic() for SALON_TEMPLATE_IDS
 *   - Uses bookings.websites.co.zw public endpoints
 *
 * v10.28:
 *   - Hospitality-inn: room cards emit data-resource-id attribute
 *
 * v10.27:
 *   - WHATSAPP STORE ADDON GATING: WA ordering gated behind whatsapp_store addon
 *   - See checkAddonActive() for fail-open behaviour
 */

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (err) {
      console.error('Render error:', err);
      return new Response('Internal error', { status: 500 });
    }
  }
};

// --- ROUTING ------------------------------------------------------------------

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const host = url.hostname;
  if (url.pathname==="/.well-known/websites-connection" && !host.endsWith(".websites.co.zw")) {
    const row=await env.DB.prepare("SELECT id FROM domains WHERE hostname=?1").bind(host).first();
    return new Response(row?.id || "",{status:row?200:404,headers:{"Cache-Control":"no-store"}});
  }

  // ── NEW: public live-preview endpoint (any hostname routed to this
  // worker will do — e.g. preview.websites.co.zw already matches your
  // existing *.websites.co.zw wildcard route, no new CF route needed) ──
  if (url.pathname === '/personalize') {
    if (url.origin!=='https://preview.internal'||request.method!=='POST')
      return new Response(null,{status:404});
    const body=await request.json().catch(()=>null);
    if(!body||!KNOWN_TEMPLATE_IDS.has(body.template)||!validatedBrief(body.brief,body.template).business_name)
      return new Response(null,{status:400});
    return handleLivePreview(request,env,body);
  }

  if (url.pathname === '/api/live-preview') {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
        },
      });
    }
    return handleLivePreview(request, env);
  }

  if (url.pathname === '/api/store/whatsapp-orders' && request.method === 'POST') {
    if (!env.ORDERS_WORKER) return new Response(null, { status: 503 });
    const tenant = host.endsWith('.websites.co.zw')
      ? await getSiteBySlug(env.DB, host.split('.')[0]) : await getSiteByDomain(env.DB, host);
    const body = await request.json().catch(() => null);
    if (!tenant || body?.site_id !== tenant.id || !['published', 'grace'].includes(tenant.status)) {
      return new Response(null, { status: 404 });
    }
    return env.ORDERS_WORKER.fetch(new Request('https://internal/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ site_id: tenant.id, items: body.items }),
    }));
  }

  if (url.pathname === '/api/reviews/submit') {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    }
    return handleReviewSubmit(request, env);
  }

  if (url.pathname === '/claim') {
    return handleClaimRedirect(request, env);
  }

  if (url.pathname === '/api/newsletter/subscribe') {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    }
    return handleNewsletterSubscribe(request, env);
  }

  if (host === 'assets.websites.co.zw') {
    const key = url.pathname.replace(/^\/+/, '');
    if (!key) return new Response('Not found', { status: 404 });
    return serveAsset(request, env, key);
  }
  if (url.pathname.startsWith('/assets/')) {
    return serveAsset(request, env, url.pathname.replace('/assets/', ''));
  }

  const parts = host.split('.');
  if (parts.length === 4 && host.endsWith('.websites.co.zw')) {
    return handlePublic(request, env, parts[0]);
  }

  return handlePublic(request, env, null, host);
}

// --- ASSET PROXY --------------------------------------------------------------

async function serveAsset(request, env, key) {
  // Cache API writes only accept GET. A cold HEAD must never try to cache a body.
  const head=request.method==='HEAD';
  const cached = caches.default;
  const cacheKey = new Request(request.url,{method:'GET'});
  const hit = await cached.match(cacheKey);
  if (hit) return head?new Response(null,{headers:hit.headers,status:hit.status}):hit;

  const obj = head?await env.ASSETS.head(key):await env.ASSETS.get(key);
  if (!obj) return new Response('Not found', { status: 404 });

  const ext = key.split('.').pop().toLowerCase();
  const mimeMap = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    pdf: 'application/pdf', woff2: 'font/woff2', woff: 'font/woff'
  };
  const ct = mimeMap[ext] || 'application/octet-stream';
  const response = new Response(head?null:obj.body, {
    headers: { 'Content-Type': ct, 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Length':String(obj.size) }
  });
  if(request.method==='GET')await cached.put(cacheKey, response.clone());
  return response;
}

// --- TEMPLATE FETCHER ---------------------------------------------------------

async function getTemplate(templateId, env) {
  const origin = (env.PAGES_ORIGIN || 'https://www.websites.co.zw').replace(/\/$/, '');
  const base = `${origin}/templates/${templateId}`;

  const [htmlRes, configRes] = await Promise.all([
    fetch(`${base}/index.html?v=${templateId==='school-institution'?6:templateId==='boutique-fashion'?5:4}`),
    fetch(`${base}/config.json?v=${templateId==="hardware-store"?5:4}`),
  ]);

  if (!htmlRes.ok) throw new Error(`Template HTML not found: ${templateId}`);
  if (!configRes.ok) throw new Error(`Template config not found: ${templateId}`);

  const [html, config] = await Promise.all([htmlRes.text(), configRes.json()]);
  return { html, config };
}

// --- RENDER ENGINE ------------------------------------------------------------

// These layouts use a single image or product grid and have no gallery of their own.
function addOwnerGallery(html,c,templateId){
  if(!['advisory-firm','elite-bespoke','grocery-fmcg','hardware-store','property-estate','fashion-retail'].includes(templateId))return html;
  if(!Array.isArray(c.theme?.sections)||!c.theme.sections.includes('gallery'))return html;
  const photos=c.gallery.map(item=>{
    const url=item?.url||item?.thumbnail;
    if(typeof url!=='string'||!/^https:\/\//i.test(url))return '';
    return `<img src="${esc(url)}" alt="${esc(item.caption||item.alt||'')}" loading="lazy" decoding="async" style="display:block;width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:8px">`;
  }).join('');
  if(!photos)return html;
  const section=`<section id="gallery" style="padding:4rem 5%;order:${c.theme.sections.indexOf('gallery')};scroll-margin-top:90px"><h2 style="margin:0 0 1.5rem">Gallery</h2><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(235px,100%),1fr));gap:14px">${photos}</div></section>`;
  return html.replace(/<section\b[^>]*\bid="contact"[^>]*>|<footer\b|<\/body>/i,tag=>section+tag);
}

// Do not present sample marketing promises as customer facts. Transform the
// static layout before interpolating customer content; sample previews remain unchanged.
function neutralCustomerTemplate(html) {
  const claims = [
    ["Pick a service and a time that works for you — no waiting for a reply.","Enquire about service availability."],
    ["You work directly with experienced advisors — never passed to someone who doesn't know your matter.","Meet the team."],
    ["Book a free initial consultation. Tell us where you are and what you need.","Enquire about a consultation."],
    ["Reach us directly on WhatsApp — we respond the same business day.","Contact"],
    ["We look at your skin or hair honestly, talk through what's realistic, and agree a plan before anything starts.","Services"],
    ["You leave with a clear routine, not just a receipt — so the result actually lasts between visits.","Enquire about treatment options."],
    ["The same formulas used in your treatment, for the days in between.","Products"],
    ["Shop our curated selection — order on WhatsApp and we'll confirm availability.","Enquire about products."],
    ["Message us on WhatsApp with what you need — we'll confirm price and availability the same day.","Enquire about price and availability."],
    ["Tell us what you need — quotes, availability, or a call-back — and we'll respond the same day.","Enquire about quotes and availability."],
    ["Order on WhatsApp — we confirm same day.","Enquire about products."],
    ["Message us your size and we'll sort you out. Same-day replies, real people.","Enquire about sizes and availability."],
    ["Books, resources, and gifts — every purchase supports our ministry.","Products"],
    ["Browse in store or order on WhatsApp -- we'll confirm your size, arrange delivery, and sort payment same day.","Enquire about sizes and availability."],
    ["Tell us what you want, your size and colour. We reply same day.","Enquire about sizes and colours."],
    ["“Every dish leaves the kitchen the way we'd serve it to our own family.”",""],
    ["Properties updated regularly — contact us for the latest availability.","Enquire about property availability."],
    ["Experienced property professionals ready to help you buy, sell or rent.","Property enquiries"],
    ["Whether you're buying, renting or selling — we're here to help.","Property enquiries"],
    ["Serious about a property? Reach us directly — we respond same day.","Enquire about a property."],
    ["Quality hardware and building supplies","Products and services"]
  ];
  for(const [claim,replacement] of claims)html=html.split(claim).join(replacement);
  return html;
}

function renderEngine(templateHtml, site, config, extraTokens) {
  const c = site.content || {};

  const computed = buildComputedTokens(site, c, config);
  const tokens = { ...computed, ...(extraTokens || {}) };

  let html = c._personalized ? neutralCustomerTemplate(templateHtml) : templateHtml;

  for (const def of (config.lists || [])) {
    html = processEach(html, def, c, tokens);
  }

  for (const [key, val] of Object.entries(extraTokens || {})) {
    if (key.endsWith('_html') && val) {
      const eachKey = key.replace(/_html$/, '');
      const re = new RegExp(
        `\\{\\{#each ${eachKey}\\}\\}[\\s\\S]*?\\{\\{\\/each\\}\\}`, 'g'
      );
      html = html.replace(re, val);
    }
  }

  for (const def of (config.conditionals || [])) {
    html = processConditional(html, def, c, tokens, computed);
  }

  for (const [key, val] of Object.entries(tokens)) {
    if (!key.endsWith('_html') || typeof val === 'string') {
      html = html.split(`{{${key}}}`).join(String(val ?? ''));
    }
  }

  html = html.replace(/\{\{[^}]+\}\}/g, '');

  html = html.replace(
    /<!--WCZ:(\w+)-->([\s\S]*?)<!--WCZ:\/\1-->/g,
    (_, flag, inner) => tokens[flag] ? inner : ''
  );

  if (extraTokens?.schoolSections) {
    html = html.replace(/id="(siProgrammes|siTeam|siEvents|siGallery|siTestimonials|siReviews|siPress)"><\/div>/g,
      (_, id) => `id="${id}"><!--WCZ:${id}--></div>`);
    Object.assign(tokens, extraTokens.schoolSections);
  }
  html = html.replace(/<!--WCZ:(\w+)-->/g, (_, key) => {
    const val = tokens[key];
    return val !== undefined ? String(val) : '';
  });

  return html;
}

function buildDirectionsHref(address) {
  if (!address) return '';
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
}

function buildComputedTokens(site, c, config) {
  const businessName = c.business_name || c.name || '';
  const theme = c.theme || (site.content && site.content.theme) || {};
  const paletteKey = theme.palette || '';
  const customAccent = theme.custom_accent || '';
  const paletteColors = resolvePalette(paletteKey || config.defaultPalette || 'ember-cream', customAccent);
  const primaryColor = customAccent || (paletteKey ? paletteColors.primary : null) ||
    c.primary_color || site.primary_color ||
    config.defaultPrimaryColor || '#1a3a5c';
  const phone = c.phone || c.contact?.phone || '';
  const whatsapp = c.whatsapp || c.contact?.whatsapp || phone;
  const location = c.location || c.address || c.contact?.address || '';
  const directionsHref = buildDirectionsHref(location);
  const about = c.about || '';

  const nameParts = businessName.trim().split(/\s+/);
  const businessNameFirst = nameParts[0] || businessName;
  const businessNameRest = nameParts.slice(1).join(' ') || '';

  const whatsappDigits = whatsapp.replace(/\D/g, '');
  const whatsappClean = whatsappDigits.startsWith('263') ?
    whatsappDigits :
    '263' + whatsappDigits.replace(/^0/, '');

  const seoTitle = c.seo?.meta_title || `${businessName}${location ? ' -- ' + location : ''}`;
  const seoDesc = c.seo?.meta_description || about.slice(0, 155);

  const typeLabel = (config.typeLabels || {})[site.template_id] ||
    c.business_type_label ||
    config.defaultTypeLabel ||
    '';

  return {
    site_id: site.id || '',
    business_name: businessName,
    business_name_first: businessNameFirst,
    business_name_rest: businessNameRest,
    primary_color: primaryColor,
    accent_color: primaryColor,
    tagline: c.tagline || '',
    about: esc(about),
    about_text: esc(about),
    phone: phone,
    email: c.email || c.contact?.email || '',
    whatsapp: whatsapp,
    whatsapp_clean: whatsappClean,
    whatsapp_wa_link: `https://wa.me/${whatsappClean}`,
    location: location,
    address: location,
    directions_href: directionsHref,
    logo_url: c.logo_url || c.images?.logo || site.logo_url || '',
    hero_image_url: c.hero_image_url || c.hero_image || c.images?.hero || site.hero_image_url || '',
    seo_title: seoTitle,
    seo_description: seoDesc,
    business_type_label: typeLabel,
    current_year: String(new Date().getFullYear()),
  };
}

function processEach(html, def, c, tokens) {
  const re = new RegExp(
    `\\{\\{#each ${def.key}\\}\\}([\\s\\S]*?)\\{\\{\\/each\\}\\}`, 'g'
  );
  return html.replace(re, () => {
    const items = Array.isArray(c[def.key]) ? c[def.key] : [];
    if (!items.length) return def.emptyHtml || '';
    return items.map((item, i) => {
      let block = def.itemTemplate;

      block = block.replace(/\{\{\{item\.(\w+)\}\}\}/g, (_, field) => {
        if (field === 'icon' && !item[field] && def.fallbackIcons) {
          return def.fallbackIcons[i % def.fallbackIcons.length];
        }
        return String(item[field] ?? '');
      });

      block = block.replace(
        /\{\{#if item\.(\w+)\}\}([\s\S]*?)\{\{else\}\}([\s\S]*?)\{\{\/if\}\}/g,
        (_, field, t, f) => item[field] ? t : f
      );
      block = block.replace(
        /\{\{#if item\.(\w+)\}\}([\s\S]*?)\{\{\/if\}\}/g,
        (_, field, content) => item[field] ? content : ''
      );

      block = block.replace(/\{\{item\.(\w+)\}\}/g, (_, field) => {
        if (field === 'icon' && !item[field] && def.fallbackIcons) {
          return esc(def.fallbackIcons[i % def.fallbackIcons.length]);
        }
        if (field.endsWith('_html') || field.endsWith('_link') || field.endsWith('_class')) {
          return String(item[field] ?? '');
        }
        return esc(String(item[field] ?? ''));
      });

      block = block.replace(/\{\{item_index\}\}/g, String(i + 1));
      return block;
    }).join('\n');
  });
}

function processConditional(html, def, c, tokens, computed) {
  const condition = evaluateCondition(def, c, tokens, computed);

  const reElse = new RegExp(
    `\\{\\{#if ${def.flag}\\}\\}([\\s\\S]*?)\\{\\{else\\}\\}([\\s\\S]*?)\\{\\{\\/if\\}\\}`, 'g'
  );
  html = html.replace(reElse, (_, t, f) =>
    def.ifTrue !== undefined || def.ifFalse !== undefined ?
    (condition ? (def.ifTrue ?? t) : (def.ifFalse ?? '')) :
    (condition ? t : f)
  );

  const reIf = new RegExp(
    `\\{\\{#if ${def.flag}\\}\\}([\\s\\S]*?)\\{\\{\\/if\\}\\}`, 'g'
  );
  html = html.replace(reIf, (_, content) =>
    condition ? (def.ifTrue ?? content) : ''
  );

  return html;
}

function evaluateCondition(def, c, tokens, computed) {
  switch (def.type) {
    case 'field_present':
      return !!(deepGet(c, def.field));
    case 'list_present':
      return Array.isArray(c[def.field]) && c[def.field].length > 0;
    case 'nested_field':
      return !!(c[def.field]?.[def.subfield]);
    case 'computed':
      return !!(computed[def.token] || tokens[def.token]);
    case 'config_value':
      return !!def.value;
    case 'content_flag':
      return deepGet(c, def.field) !== false && (deepGet(c, def.field) ?? def.default ?? true);
    default:
      return false;
  }
}

function deepGet(obj, path) {
  if (!path) return undefined;
  return path.split('.').reduce((o, k) => o?.[k], obj);
}

// --- PUBLIC RENDER ------------------------------------------------------------


const cardHeaders={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, noarchive','Referrer-Policy':'no-referrer',
  'Access-Control-Allow-Origin':'https://outreach.websites.co.zw','X-Content-Type-Options':'nosniff'};
function cardResponse(body,type='image/jpeg'){
  return new Response(body,{headers:{...cardHeaders,'Content-Type':type}});
}
async function cardKey(revision){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('outreach-card-v1:'+revision));
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
function cardMeta(html,site,image){
  const title=esc(site.site_name||'Your website')+' · Website preview';
  const tags=`<meta property="og:type" content="website"><meta property="og:title" content="${title}">
<meta property="og:description" content="Explore your personalised website and let us know what you think.">
<meta property="og:image" content="${image}"><meta property="og:image:secure_url" content="${image}">
<meta property="og:image:alt" content="${title}"><meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${image}"><meta name="robots" content="noindex,nofollow,noarchive">`;
  return html.replace(/<meta\b[^>]*(?:property|name)\s*=\s*["'](?:og:|twitter:)[^>]*>/gi,'')
    .replace(/<head\b[^>]*>/i,h=>h+'<meta charset="utf-8">'+tags);
}

// Browser Run CDP adapter from whatsapp-assistant/capture.mjs, extended for unmarked hero images.
async function captureOutreach(binding,html){
 const endpoint='https://fake.host/v1/devtools/browser';
 const signal=AbortSignal.timeout(9000);
 const start=await binding.fetch(endpoint+'?keep_alive=10000',{method:'POST',signal});
 if(!start.ok)throw Error('launch_'+start.status);
 const {sessionId}=await start.json();
 const conn=await binding.fetch(endpoint+'/'+sessionId,{headers:{Upgrade:'websocket','cf-brapi-client':'websites-preview-cdp/1'},signal});
 const ws=conn.webSocket;
 if(!ws)throw Error('connect_'+conn.status);
 ws.accept();
 let seq=0;
 const pending=new Map();
 function finish(){
  for(const op of pending.values())op.reject(Error('ended'));
  pending.clear();
 }
 ws.addEventListener('message',evt=>{
  if(typeof evt.data!=='string')return;
  const o=JSON.parse(evt.data),op=pending.get(o.id);
  if(!op)return;
  pending.delete(o.id);
  if(o.error)op.reject(Error('cdp_'+op.method.split('.').pop()));else op.resolve(o.result);
 });
 ws.addEventListener('error',finish);ws.addEventListener('close',finish);
 signal.addEventListener('abort',finish,{once:true});
 function call(method,params={},sessionId){
  return new Promise((resolve,reject)=>{
   if(signal.aborted)return reject(Error('timeout'));
   const id=++seq;
   pending.set(id,{resolve,reject,method});
   ws.send(JSON.stringify({method,params,sessionId,id}));
  });
 }
 try{
  const target=await call('Target.createTarget',{url:'about:blank'});
  const page=await call('Target.attachToTarget',{targetId:target.targetId,flatten:true});
  const cmd=(m,p)=>call(m,p,page.sessionId);
  const [,tree]=await Promise.all([cmd('Emulation.setDeviceMetricsOverride',{width:1080,height:567,mobile:false,deviceScaleFactor:1}),cmd('Page.getFrameTree')]);
  await cmd('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
  const ready=await cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{
   await Promise.race([new Promise(r=>setTimeout(r,3200)),Promise.all([document.fonts.ready,...Array.from(document.images).filter(x=>x.getBoundingClientRect().top<567).slice(0,4).map(x=>x.decode().catch(()=>{}))])]);
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const cover=document.querySelector('.hero-bg > img');
   return !!document.body && (!cover||!!cover.naturalWidth);
  })()`});
  if(!ready.result?.value)throw Error('layout');
  const {data}=await cmd('Page.captureScreenshot',{format:'jpeg',quality:84,fromSurface:true});
  if(!data||data.length>500000||!data.startsWith('/9j/'))throw Error('screenshot');
  return Uint8Array.from(atob(data),c=>c.charCodeAt(0));
 }finally{
  try{ws.send(JSON.stringify({id:++seq,method:'Browser.close'}));ws.close(1000,'done')}catch{}
  finish();
 }
}


async function makeCard(env,html,key,content,staff){
  const bucket=env.CARDS;
  try{
    // Keep a single capture in flight per saved design. The private photos/ prefix expires after one day.
    const lock=key+'.busy';
    const acquired=await bucket.put(lock,'1',{onlyIf:{etagDoesNotMatch:'*'}});
    if(!acquired){
      for(let i=0;i<18;i++){
        await new Promise(r=>setTimeout(r,400));
        const hit=await bucket.get(key);
        if(hit)return cardResponse(hit.body);
      }
      const busy=await bucket.head(lock);
      if(busy&&Date.now()-busy.uploaded.getTime()>30000)await bucket.delete(lock);
    }else try{
      const cached=await bucket.get(key);
      if(cached)return cardResponse(cached.body);
      // Static snapshot only. No tenant scripts, forms, frames, tracking or arbitrary navigation.
      const policy=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com https://assets.websites.co.zw; font-src https://fonts.gstatic.com https://assets.websites.co.zw data:; img-src https://assets.websites.co.zw https://images.unsplash.com data:; base-uri 'none'; form-action 'none'">`;
      const safe=html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,'').replace(/<meta\b[^>]*http-equiv[^>]*>/gi,'')
        .replace(/<head\b[^>]*>/i,h=>h+policy)
        .replace('</head>','<style>*{animation:none!important;transition:none!important}.reveal,[data-aos],.fade-up{opacity:1!important;transform:none!important}</style></head>');
      const jpg=await captureOutreach(env.BROWSER,safe);
      await bucket.put(key,jpg,{httpMetadata:{contentType:'image/jpeg'}}).catch(()=>{});
      return cardResponse(jpg);
    }finally{await bucket.delete(lock).catch(()=>{})}
  }catch{console.warn('Outreach screenshot unavailable')}
  if(staff)return new Response('Try again',{status:503,headers:cardHeaders});
  const hero=content.images?.hero||content.hero_image_url;
  const path=typeof hero==='string'&&hero.match(/^https:\/\/assets\.websites\.co\.zw\/(sites\/[a-zA-Z0-9_/-]+\.(?:jpg|jpeg|png))$/i);
  const obj=path&&await env.ASSETS.get(path[1]).catch(()=>null);
  if(obj&&obj.size<500000)return cardResponse(obj.body,/png$/i.test(path[1])?'image/png':'image/jpeg');
  const fallback=await env.ASSETS.get('websites-og-image.png').catch(()=>null);
  return fallback?cardResponse(fallback.body,'image/png'):new Response(null,{status:302,headers:{...cardHeaders,Location:'https://assets.websites.co.zw/websites-og-image.png'}});
}

// Public cards only. Draft outreach cards have a separate access and expiry policy.
const socialDefault='https://assets.websites.co.zw/websites-og-image.png';
function socialPicture(site,c,origin,cover){
  const candidates=[cover,c.images?.og_image,c.hero_image_url,c.images?.hero,
    c.gallery?.[0]?.url,c.logo_url,c.images?.logo];
  for(const value of candidates){
    if(typeof value!=='string'||!value.trim())continue;
    try{
      const u=new URL(value,origin);
      if(u.protocol!=='https:'||u.username||u.password||/preview_token|editor_draft/i.test(u.search))continue;
      const path=decodeURIComponent(u.pathname);
      if(!/\.(jpg|jpeg|png|webp|gif|avif)$/i.test(path))continue;
      const key=u.hostname==='assets.websites.co.zw'?path.slice(1):
        u.origin===origin&&path.startsWith('/assets/')?path.slice(8):'';
      if(key.startsWith('sites/'+site.id+'/')&&!key.includes('..')){
        // Pre-rendered site covers are already 1200 × 630. Avoid another transform.
        if(key.startsWith('sites/'+site.id+'/share/')&&/^[a-z0-9_-]+[.]jpg$/i.test(key.split('/').pop()))
          return {url:origin+'/assets/'+key.split('/').map(encodeURIComponent).join('/'),type:'image/jpeg',wide:true};
        // Versioned by the uploaded asset. Never use a client-supplied R2 key.
        let version=2166136261;
        for(const ch of key)version=Math.imul(version^ch.codePointAt(0),16777619);
        const portrait=site.template_id==='creative-performer'&&value===c.hero_image_url&&!cover&&!c.images?.og_image;
        const route='/_social/'+(portrait?'portrait-':'v1-')+(version>>>0).toString(36)+'.jpg';
        return {key,route,portrait,url:origin+route,type:'image/jpeg',wide:true,logo:value===c.logo_url};
      }
      if(/\.(jpe?g|png)$/i.test(path))return {url:u.href,type:/png$/i.test(path)?'image/png':'image/jpeg'};
    }catch{}
  }
  return {url:socialDefault,type:'image/png',wide:true};
}

async function publicCard(request,env,site,c,url){
  if(!['GET','HEAD'].includes(request.method))return render404();
  let image=socialPicture(site,c,url.origin);
  // Previously shared links may still refer to the current public hero.
  if(image.route!==url.pathname&&c.images?.og_image&&c.hero_image_url)
    image=socialPicture(site,{...c,images:{...c.images,og_image:null}},url.origin);
  if(image.route!==url.pathname&&c.articles_enabled){
    for(const item of c.articles||[]){
      if(item?.status!=='published'||!item.cover_image)continue;
      image=socialPicture(site,c,url.origin,item.cover_image);
      if(image.route===url.pathname)break;
    }
  }
  if(!image.key||image.route!==url.pathname)return render404();
  const key='photos/public/'+site.id+image.route;
  const reply=(body,size)=>new Response(request.method==='HEAD'?null:body,{headers:{
    'Content-Type':'image/jpeg','Content-Length':String(size),'Cache-Control':'public, max-age=86400',
    'X-Content-Type-Options':'nosniff'
  }});
  try{
    const hit=await env.CARDS?.get(key);
    if(hit)return reply(hit.body,hit.size);
    const input=await env.ASSETS.get(image.key);
    if(input&&input.size<=12*1024*1024){
      const output=await env.SOCIAL_IMAGES.input(input.body)
        .transform({width:1200,height:630,fit:image.logo?'pad':'cover',background:'#ffffff',gravity:image.portrait?'top':'auto'})
        .output({format:'image/jpeg',quality:80});
      const bytes=await output.response().arrayBuffer();
      if(bytes.byteLength>0&&bytes.byteLength<1000000){
        await env.CARDS?.put(key,bytes,{httpMetadata:{contentType:'image/jpeg'}}).catch(()=>{});
        return reply(bytes,bytes.byteLength);
      }
    }
  }catch{console.warn('Public card transform unavailable')}
  const original=/\.jpe?g$/i.test(image.key)&&await env.ASSETS.head(image.key).catch(()=>null);
  return Response.redirect(original?'https://assets.websites.co.zw/'+image.key.split('/').map(encodeURIComponent).join('/'):socialDefault,302);
}

function socialTags(site,c,canonical,title,description,cover,article=false){
  const clean=(text,n)=>Array.from(String(text||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()).slice(0,n).join('');
  const name=clean(c.business_name||site.site_name||'websites.co.zw',100);
  const heading=clean(title,120)||name;
  const summary=clean(description||c.social_description||c.about||c.tagline,200)||[name,c.location,'Visit the official website'].filter(Boolean).join(' · ');
  const image=socialPicture(site,c,new URL(canonical).origin,cover);
  const fields={'og:type':article?'article':'website','og:site_name':name,'og:title':heading,
    'og:description':summary,'og:url':canonical,'og:image':image.url,'og:image:secure_url':image.url,
    'og:image:type':image.type,...(image.wide?{'og:image:width':'1200','og:image:height':'630'}:{}),
    'og:image:alt':heading,'twitter:card':'summary_large_image','twitter:title':heading,
    'twitter:description':summary,'twitter:image':image.url,'twitter:image:alt':heading};
  return Object.entries(fields).map(([k,v])=>`<meta ${k.startsWith('og:')?'property':'name'}="${k}" content="${esc(v)}">`).join('\n');
}

function publicHead(html,tags){
  // Put cards before inline styles, even in templates with partial hard-coded tags.
  return html.replace(/<head(?:\s[^>]*)?>[\s\S]*?<\/head>/i,head=>{
    const rest=head.replace(/<meta\b[^>]*>/gi,tag=>/\s(?:property|name)\s*=\s*["']?(?:og:|twitter:)/i.test(tag)?'':tag)
      .replace(/<link\b[^>]*>/gi,tag=>/\srel\s*=\s*["']?canonical\b/i.test(tag)?'':tag);
    return rest.replace(/<head(?:\s[^>]*)?>(?:\s*<meta\s+charset=[^>]*>)?/i,start=>start+'\n'+tags+'\n');
  });
}

async function handlePublic(request, env, slug, customDomain) {
  let site;
  if (slug) site = await getSiteBySlug(env.DB, slug);
  else if (customDomain) site = await getSiteByDomain(env.DB, customDomain);
  if (!site||site.status==='deletion_pending') return render404();

  const isLive = ['published', 'grace'].includes(site.status);
  let isPreview = false;
  let isDemo = false;
  let demoToken = null;
  const previewParams = new URL(request.url).searchParams;
  const cardUrl=new URL(request.url);
  const imageRequest=cardUrl.pathname.startsWith('/_outreach/');
  const staffImage=cardUrl.pathname==='/_outreach/share.jpg';
  let previewToken=previewParams.get('preview_token'),imageKey;
  if(imageRequest){
    if(!['GET','HEAD'].includes(request.method)||!site.is_prospect_demo||site.status!=='draft'||site.demo_claimed_at)return render404();
    const latest=await env.DB.prepare("SELECT token FROM preview_tokens WHERE site_id=? AND owner_id=? AND purpose='demo' AND expires_at>unixepoch() ORDER BY created_at DESC LIMIT 1").bind(site.id,site.owner_id).first();
    if(!latest||(staffImage&&latest.token!==previewToken))return render404();
    previewToken=latest.token;
    const hash=await cardKey(await outreachRevision(site,previewToken));
    if(!staffImage&&cardUrl.pathname!=='/_outreach/'+hash+'.jpg')return render404();
    imageKey='photos/outreach/'+hash+'.jpg';
    const hit=await env.CARDS?.get(imageKey).catch(()=>null);
    if(hit)return cardResponse(hit.body);
    if(request.method==='HEAD')return cardResponse(null);
  }
  if (!isLive || (previewToken && (previewParams.has('appearance') || previewParams.has('editor_draft')))) {
    if (previewToken) {
      const result = await checkPreviewToken(env.DB, previewToken, site.id);
      if (!result || !result.valid) return render404();
      isPreview = true;
      isDemo = result.isDemo;
      if (isDemo) {
        demoToken = await outreachRevision(site,previewToken);
        const robot=/whatsapp|facebookexternalhit|facebot|meta-external|twitterbot|linkedinbot|telegrambot|slackbot|discordbot|bot\b|crawler|spider|preview/i.test(request.headers.get('user-agent')||'');
        if(!previewParams.has('staff_preview')&&!previewParams.has('editor_draft')&&!previewParams.has('appearance')&&!imageRequest&&!robot&&request.method==='GET'&&!/prefetch|preview/i.test([request.headers.get('purpose'),request.headers.get('sec-purpose')].join(' '))){
        // Fire-and-forget view stamp -- "first_viewed_at" only ever gets
        // set once (WHERE ... IS NULL), so this is safe to run on every
        // render of the same demo without corrupting the "first" semantics.
        // Non-fatal: a failure here must never break rendering the demo.
        try {
          await env.DB.prepare(
            "UPDATE preview_tokens SET first_viewed_at=?2 WHERE token=?1 AND first_viewed_at IS NULL"
          ).bind(previewToken, Math.floor(Date.now() / 1000)).run();
          await env.DB.prepare(`INSERT INTO outreach_metrics(site_id,first_open,last_open,opens)
            VALUES(?,unixepoch(),unixepoch(),1) ON CONFLICT(site_id) DO UPDATE SET
            first_open=coalesce(first_open,unixepoch()),last_open=unixepoch(),opens=opens+1`).bind(site.id).run();
        } catch (e) { console.error('demo view-stamp failed (non-fatal):', e?.message); }
        }
      }
    } else {
      return render404();
    }
  }

  // SEO: once a site's custom domain is active, its *.websites.co.zw
  // subdomain must stop serving the same content directly -- two live
  // hostnames with identical content is duplicate content, splits link
  // equity, and risks the wrong (throwaway) URL getting indexed instead
  // of the client's real domain. Use a temporary redirect because the owner can change the primary.
  if (isLive && !isPreview && (slug || (customDomain && customDomain!==site.custom_domain)) &&
      site.custom_domain && site.custom_domain_status === 'active' && ["GET","HEAD"].includes(request.method)) {
    const target = new URL(request.url);
    target.protocol = 'https:';
    target.hostname = site.custom_domain;
    target.port = '';
    return Response.redirect(target.toString(), 302);
  }

  if(isPreview&&!isDemo&&previewParams.has('editor_draft')){
    const draft=await env.DB.prepare('SELECT data FROM editor_preview WHERE token=?1 AND site_id=?2 AND owner_id=?3 AND expires>unixepoch()').bind(previewToken,site.id,site.owner_id).first();
    if(!draft)return render404();
    const snapshot=JSON.parse(draft.data);
    const tpl=snapshot.editorTemplate||'school-institution'; // Old short-lived school snapshots
    if(!/^[a-z0-9-]+$/.test(tpl))return render404();
    site={...site,content:snapshot,template_id:tpl};
  }
  const raw = typeof site.content === 'string' ? JSON.parse(site.content) : site.content;
  const content = normalizeContent(raw, site.template_id);
  const imported=(raw.content||raw)._brief;
  if(isPreview&&site.status==='draft'&&imported?.personalized_version===1&&Array.isArray(imported.catalogue)&&!content.products.length){
    const draftItems=await env.DB.prepare("SELECT name,base_price FROM products WHERE site_id=?1 AND status='draft' ORDER BY position").bind(site.id).all();
    content.products=(draftItems.results||[]).map(i=>({name:i.name,price:i.base_price?'$'+i.base_price:'',stock:0}));
  }


  const seoUrl = new URL(request.url);
  const baseUrl = 'https://'+seoUrl.host;
  if(seoUrl.pathname.startsWith('/_social/')){
    if(!isLive||isPreview)return render404();
    return publicCard(request,env,site,content,seoUrl);
  }


  const artist=site.template_id==='creative-performer'&&content.theme?.artist?.enabled===true
    ?artistModel(content,seoUrl,isPreview||site.draft_subdomain==='demo-performer'):null;
  const sharePage=isLive&&!isPreview&&!previewToken&&['GET','HEAD'].includes(request.method)&&/^\/share\/?$/.test(seoUrl.pathname);
  const artistRoute=sharePage?'/':seoUrl.pathname.replace(/\/$/,'')||'/';
  const kitRoute=['/epk','/press','/epk.pdf','/quick.pdf','/epk.svg','/press.zip'].includes(artistRoute);
  if(artist){
    if(artistRoute==='/artist-enquiry')return isPreview||site.draft_subdomain==='demo-performer'?render404():artistEnquiry(request,env.DB,site.id,env.ARTIST_ALERTS);
    if(artistRoute==='/artist-listen'){
      if(isPreview||request.method!=='POST'||request.headers.get('origin')!==baseUrl)return render404();
      const i=Number(seoUrl.searchParams.get('track')),t=artist.tracks[i];
      if(!Number.isInteger(i)||!t)return render404();
      const metric='Player opened · '+String(t.title||t.url).slice(0,120);
      await env.DB.prepare('INSERT INTO artist_counts(site,metric) VALUES(?,?) ON CONFLICT(site,metric) DO UPDATE SET hits=hits+1').bind(site.id,metric).run();
      return new Response(null,{status:204});
    }
    if(kitRoute){
      if(!['GET','HEAD'].includes(request.method)||artist.a.visibility==='Off')return render404();
      if(artist.a.visibility==='Protected'&&(!isPreview||isDemo)&&!await artistAccess(request,artist.a))
        return new Response('Enter the artist press kit password.',{status:401,headers:{'WWW-Authenticate':'Basic realm="Press kit"','Cache-Control':'no-store'}});
      if(['/epk','/quick.pdf','/epk.pdf'].includes(artistRoute)){
        const stats=await artistStreams(content,env.ARTIST_CACHE);
        if(stats)artist.epk+=artist.group('Streaming statistics',stats);
      }
      const file=artistRoute.includes('.')?await artistFile(env,artist,site,artistRoute,baseUrl,isPreview):null;
      if(!isPreview&&request.method==='GET'&&(!file||file.ok)){
        await env.DB.prepare('INSERT INTO artist_counts(site,metric) VALUES(?,?) ON CONFLICT(site,metric) DO UPDATE SET hits=hits+1')
          .bind(site.id,artistRoute).run().catch(()=>{});
      }
      if(file)return file;
    }
  }

  // IndexNow key verification file. IndexNow requires the key to be
  // reachable at https://{host}/{key}.txt for whichever host is being
  // pinged. Since every tenant hostname (subdomain AND custom domain)
  // routes through this one Worker, a single static route here covers
  // every site, present and future, with zero per-site setup.
  if (seoUrl.pathname === `/${INDEXNOW_KEY}.txt`) {
    return new Response(INDEXNOW_KEY, { headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
  }

  if (seoUrl.pathname === '/robots.txt') {
    const body = isLive
      ? `User-agent: *\nAllow: /\nSitemap: ${baseUrl}/sitemap.xml\n`
      : `User-agent: *\nDisallow: /\n`;
    return new Response(body, {
      headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'Cache-Control': 'public, max-age=3600' },
    });
  }

  if (seoUrl.pathname === '/sitemap.xml') {
    if (!isLive) return render404();
    const urls = [
      { loc: `${baseUrl}/`, priority: '1.0' },
      { loc: `${baseUrl}/privacy`, priority: '0.3' },
    ];
    if(artist)for(const path of Object.keys(artist.pages)){
      if(path!=='/'&&(!['/epk','/press'].includes(path)||artist.a.visibility!=='Protected'))urls.push({loc:baseUrl+path,priority:'0.7'});
    }
    const blogOn = content.articles_enabled !== false;
    const published = blogOn && Array.isArray(content.articles)
      ? content.articles.filter(a => a && a.status === 'published')
      : [];
    if (published.length) {
      urls.push({ loc: `${baseUrl}/blog`, priority: '0.7' });
      for (const a of published) {
        const lastmod = a.updated_at || a.published_at;
        urls.push({
          loc: `${baseUrl}/blog/${encodeURIComponent(a.slug || a.id)}`,
          lastmod: lastmod ? new Date(lastmod).toISOString().slice(0, 10) : null,
          priority: '0.6',
        });
      }
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      urls.map(u => `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.priority}</priority></url>`).join('\n') +
      `\n</urlset>`;
    return new Response(xml, {
      headers: { 'Content-Type': 'application/xml;charset=UTF-8', 'Cache-Control': 'public, max-age=3600' },
    });
  }

  const blogUrl = new URL(request.url);
  const blogEnabled = content.articles_enabled !== false;
  if (blogEnabled && (blogUrl.pathname === '/blog' || blogUrl.pathname === '/blog/')) {
    return handleBlogIndex(site, content, baseUrl);
  }
  if (blogEnabled && blogUrl.pathname.startsWith('/blog/')) {
    const articleSlug = blogUrl.pathname.slice('/blog/'.length).replace(/\/$/, '');
    return handleBlogArticle(site, content, articleSlug, baseUrl);
  }
  if (blogUrl.pathname === '/privacy' || blogUrl.pathname === '/privacy/') {
    return handlePrivacyPolicy(site, content, baseUrl);
  }

  const templateId = site.template_id || content.template || 'beauty-salon';

  let html;
  try {
    const { html: templateHtml, config } = await getTemplate(templateId, env);
    const simulation=!!(isPreview&&site.status==='draft'&&site.is_prospect_demo&&!site.demo_claimed_at&&(STORE_TEMPLATE_IDS.has(templateId)||templateId==='bold-retail'));
    // Editor previews use a separate, short-lived token. Authorise the test
    // against the saved Outreach revision only. Never expose its preview token.
    const demoRow=simulation&&await env.DB.prepare(`SELECT s.id,s.owner_id,s.site_name,s.template_id,s.content,pt.token,a.site_id AS live_test
      FROM sites s LEFT JOIN demo_prompt_access a ON a.site_id=s.id AND a.expires>unixepoch()
      JOIN preview_tokens pt ON pt.site_id=s.id AND pt.owner_id=s.owner_id AND pt.purpose='demo'
      WHERE s.id=? AND pt.expires_at>unixepoch() AND s.is_prospect_demo=1 AND s.status='draft' AND s.demo_claimed_at IS NULL
      ORDER BY pt.created_at DESC LIMIT 1`).bind(site.id).first().catch(()=>null);
    const claimRef=demoRow?await outreachRevision(demoRow,demoRow.token):null;
    const extraTokens = await buildTemplateExtras(content,site,config,simulation?
      {...env,DB:env.DB,COMMERCE_SDK:env.COMMERCE_SDK,demoShop:{claimRef,promptRef:demoRow?.live_test?claimRef:null,simulation:true}}:env);
    let resolved = renderEngine(templateHtml, { ...site, content }, config, extraTokens);
    if(artist&&!imageRequest){
      if(!Object.hasOwn(artist.pages,artistRoute))return render404();
      if(artistRoute==='/'||artistRoute==='/music')await artistSamples(artist,env.ARTIST_CACHE);
      resolved=artistPage(resolved,content,artist,artistRoute,isPreview,extraTokens);
    }

    const _docHead = resolved.replace(/^\s*(?:<!--[\s\S]*?-->\s*)*/, '').toLowerCase();
    const isSelfContained = _docHead.startsWith('<!doctype') ||
      _docHead.startsWith('<html');

    const rawTheme = content.theme || {};
    const paletteBlock = buildPaletteOverride(
      templateId,
      rawTheme.palette || '',
      rawTheme.custom_accent || ''
    );

    const { styleBlock: fontBlock, fontsUrl } = buildFontOverride(rawTheme.font_pair || '', templateId,rawTheme.font_custom===true);

    if (isSelfContained) {
      let out = resolved;
      if (fontsUrl) {
        out = out.replace(
          /https:\/\/fonts\.googleapis\.com\/css2\?[^"]+/,
          fontsUrl
        );
      }
      const headInsert = (paletteBlock || '') + (fontBlock || '');
      if (headInsert) {
        out = out.replace('</head>', headInsert + '</head>');
      }
      if (HOSP_TEMPLATE_IDS.has(templateId)) {
        const hospAssets = buildHospAssets();
        if (hospAssets.css) out = out.replace('</head>', hospAssets.css + '</head>');
        if (hospAssets.js) out = out.replace('</body>', hospAssets.js + '</body>');
      }
      if (DAY_BOOKING_TEMPLATE_IDS.has(templateId)) {
        const bookingAssets = buildBookingWidgetAssets(site);
        if (bookingAssets.css) out = out.replace('</head>', bookingAssets.css + '</head>');
        if (bookingAssets.js) out = out.replace('</body>', bookingAssets.js + '</body>');
      }
      if (SLOT_BOOKING_TEMPLATE_IDS.has(templateId)) {
        const slotConfig = SLOT_BOOKING_CONFIG[templateId] || { accentColor: '#7c3aed', resourceLabel: 'provider' };
        const slotAssets = buildSlotBookingWidgetAssets(site, slotConfig);
        if (slotAssets.css) out = out.replace('</head>', slotAssets.css + '</head>');
        if (slotAssets.js) out = out.replace('</body>', slotAssets.js + '</body>');
      }
      if (isPreview && !imageRequest) {
        const banner = buildPreviewBanner(isDemo, content.business_name || content.name || '', demoToken);
        html = out.replace('</body>', banner + '</body>');
      } else {
        html = out;
      }
    } else {
      let shellOut = wrapWithShell(resolved, content, site, config, isPreview && !imageRequest, isDemo, demoToken);
      if (fontsUrl) {
        shellOut = shellOut.replace(
          /https:\/\/fonts\.googleapis\.com\/css2\?[^"]+/,
          fontsUrl
        );
      }
      if (fontBlock) {
        shellOut = shellOut.replace('</head>', fontBlock + '</head>');
      }
      html = shellOut;
    }
    const override = isPreview && !isDemo ? previewParams.get('appearance') : null;
    html = addOwnerGallery(html,content,templateId);
    html = retailSections(html,content,templateId,simulation,isPreview);
    html = mountMusic(html,content,templateId);
    html = applyAppearance(html, templateId, override || rawTheme.appearance, rawTheme.custom_accent);
    if(templateId==='school-institution')html=schoolStyle(html,content,isPreview&&!isDemo);
  } catch (err) {
    console.error('Template error:', err);
    return new Response(`Template error: ${err.message}`, { status: 500 });
  }

  const personal=(raw.content||raw)._brief;
  if(personal?.personalized_version===1&&personal.illustrative_hero&&content.hero_image_url===personal.illustrative_hero){
    html=html.replace(/<\/body>/i,'<p style="text-align:center;font:12px system-ui;padding:8px">Illustrative image — not supplied by this business.</p></body>');
  }
  if(imageRequest)return makeCard(env,html,imageKey,content,staffImage);
  if(isDemo&&site.is_prospect_demo&&site.status==='draft'&&!site.demo_claimed_at){
    html=cardMeta(html,site,'https://'+cardUrl.hostname+'/_outreach/'+await cardKey(demoToken)+'.jpg');
  }

  // SEO: canonical tag + structured data, injected here rather than left
  // to each template file to remember -- guarantees every template (all
  // 15+ existing ones, any future one, any private bespoke build) gets
  // both automatically. Skipped in preview mode (no canonical claim worth
  // making on unpublished content, and duplicate JSON-LD across
  // preview+live would be noise).
  if (!isPreview) {
    const release=artistRoute==='/music'?artist?.selected:null;
    const canonical=baseUrl+(artist?artistRoute:'/')+(release?'?release='+encodeURIComponent(release.id):'');
    const name=content.business_name||site.site_name;
    const label=release?.title||(artist&&artistRoute!=='/'?artist.pages[artistRoute]:'');
    const title=label?label+' · '+name:content.social_title||name;
    const desc=release?.subtitle||content.social_description||artist?.a.short||content.about||content.tagline;
    const ogTags=socialTags(site,content,sharePage?baseUrl+'/share':canonical,title,desc,release?.cover);
    html=publicHead(html,ogTags+'<link rel="canonical" href="'+esc(canonical)+'">');
    const jsonLd = buildLocalBusinessJsonLd(content, baseUrl, templateId);
    const hasFavicon = html.includes('rel="icon"') || html.includes("rel='icon'");


    let faviconTag = '';
    if (!hasFavicon) {
      // raw.favicon (not content.images.favicon) -- the editor's
      // getFaviconData() generates a colored-initials-badge PNG data URI
      // on every save and stores it here, in the outer content wrapper
      // (sibling to theme/content), then injects it into the editor's
      // own preview iframe. It was never read anywhere in the actual
      // publish/render path -- confirmed by grepping this whole file for
      // "favicon" before writing this, zero matches until now.
      const faviconUrl = raw.favicon || content.images?.favicon || content.images?.logo || content.logo_url
        || 'https://assets.websites.co.zw/Websites-minimalist--design.svg';
      faviconTag = `<link rel="icon" href="${esc(faviconUrl)}">`;
    }

    const headExtra = faviconTag
      + (jsonLd ? `<script type="application/ld+json">${jsonLd}</script>` : '');
    if (html.includes('</head>')) html = html.replace('</head>', headExtra + '</head>');

    // Privacy Policy footer link -- appended via a tiny script rather than
    // editing each template's own footer HTML directly. There are 19
    // templates with 19 different footer structures (different classes,
    // different internal layout, checked before writing this) -- manually
    // patching each one individually risks breaking a layout I have no
    // way to visually verify. This finds whatever <footer> already exists
    // and appends one small link, styled defensively (inherits
    // surrounding color, small muted font) so it can't visually clash
    // with any template's own footer styling. If a template has no
    // <footer> element at all, it's skipped rather than forcing one in.
    const privacyLinkScript = `<script>(function(){
      var f = document.querySelector('footer');
      if (!f) return;
      var a = document.createElement('a');
      a.href = '/privacy';
      a.textContent = 'Privacy Policy';
      a.style.cssText = 'display:inline-block;margin-top:14px;font-size:12px;opacity:.65;color:inherit;text-decoration:underline';
      f.appendChild(a);
    })();</script>`;
    if (html.includes('</body>')&&!html.includes('class="artist-end"')) html = html.replace('</body>', privacyLinkScript + '</body>');
  }

  return new Response(html, {
    headers: {
      'Content-Type': 'text/html;charset=UTF-8',
      ...(isDemo?{'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, noarchive'}:{}),
      ...(artist?{'Referrer-Policy':'no-referrer'}:{}),
      'Cache-Control': artist&&site.status==='published'&&!isPreview&&!seoUrl.search&&artistRoute==='/'&&['GET','HEAD'].includes(request.method)
        ? 'public, max-age=60' : isPreview||artist ? 'no-store' :
        site.status === 'grace' ? 'no-store' :
        'public, max-age=300, stale-while-revalidate=3600',
    }
  });
}


// =============================================================================
// LIVE PREVIEW ENDPOINT (v4 patch — dynamic demo lookup from D1)
// =============================================================================

const KNOWN_TEMPLATE_IDS = new Set([
  'beauty-salon', 'grill-house', 'school-institution', 'church',
  'property-estate', 'advisory-firm', 'hardware-store', 'grocery-fmcg',
  'boutique-fashion', 'bold-retail', 'hospitality-inn', 'fashion-retail',
  'medical-clinic', 'personal-portfolio', 'creative-studio',
  'hospitality-sands', 'hospitality-wild',
  'beauty-atelier', 'beauty-maison',
  'grill-noir', 'grill-market', 'grill-frame',
  'creative-performer', 'creative-photographer',
]);

const PREVIEW_RIBBON = `<div style="position:fixed;bottom:14px;right:14px;z-index:99999;background:rgba(13,15,20,.92);color:#fff;font:600 11px/1 system-ui,sans-serif;letter-spacing:.02em;padding:8px 14px;border-radius:999px;box-shadow:0 6px 20px rgba(0,0,0,.25);pointer-events:none">✨ Preview — claim it to make it yours</div>`;

async function getDemoSiteForTemplate(env, templateId) {
  const row = await env.DB.prepare(
    `SELECT s.* FROM sites s
     JOIN owners o ON o.id = s.owner_id
     WHERE s.template_id = ?1 AND o.is_demo = 1
     ORDER BY
       CASE s.status WHEN 'published' THEN 0 WHEN 'grace' THEN 1 ELSE 2 END,
       s.updated_at DESC
     LIMIT 1`
  ).bind(templateId).first();
  return row || null;
}

async function handleLivePreview(request, env, privateData=null) {
  try {
    const url = new URL(request.url);
    const q = url.searchParams;

    const businessName = privateData ? validatedBrief(privateData.brief,privateData.template).business_name : clampPrev(q.get('name'), 120) || 'Your Business';
    const templateParam = privateData?.template || clampPrev(q.get('template'), 40) || '';
    const templateId = KNOWN_TEMPLATE_IDS.has(templateParam) ? templateParam : 'beauty-salon';

    const demoSite = await getDemoSiteForTemplate(env, templateId);
    if (!demoSite && !privateData) {
      return new Response(renderNoDemoYet(businessName), {
        status: 200,
        headers: { 'Content-Type': 'text/html;charset=UTF-8', 'Access-Control-Allow-Origin': '*' },
      });
    }

    const raw = typeof demoSite?.content === 'string' ? JSON.parse(demoSite.content) : demoSite?.content||{};
    const normalized = normalizeContent(raw, templateId);
    const originalName = normalized.business_name || normalized.name || '';

    let renamed;
    if(privateData){
      const source=privateData.images||{};
      const safe=u=>typeof u==='string'&&/^https:\/\/api\.websites\.co\.zw\/webhooks\/whatsapp\/demo\/[a-f0-9]{32}\/[0-5]$/.test(u)?u:'';
      const images={gallery:Array.isArray(source.gallery)?source.gallery.slice(0,6).map(safe).filter(Boolean):[],hero:safe(source.hero),logo:safe(source.logo)};
      const stock=images.hero?'':sampleIllustration(raw);
      if(stock){images.hero=stock;if(!images.gallery.length)images.gallery=[stock];}
      const c=personalizedContent(privateData.brief,templateId,images);
      const theme={palette:normalized.theme?.palette||'',font_pair:normalized.theme?.font_pair||''};
      if(/^#[a-f0-9]{6}$/i.test(privateData.brief.accent))theme.custom_accent=privateData.brief.accent;
      renamed=normalizeContent({theme,content:c},templateId);
      Object.assign(renamed,{hero_headline:c.hero_headline,hi_hero_headline:c.hi_hero_headline,hero_eyebrow:c.hero_eyebrow,hero_subtext:c.hero_subtext||c.business_name});
      renamed._personalized=true;
      renamed._illustrativeHero=stock;
    }else{
    renamed = deepReplaceName(normalized, originalName, businessName);
    renamed.business_name = businessName;
    renamed.name = businessName;

    // Guarantee the visitor's name is visible wherever THIS template's hero
    // actually pulls from — different templates use different fields:
    //   tagline (advisory-firm, grill-house, property-estate),
    //   hero_headline (beauty-salon, grocery-fmcg, hardware-store),
    //   hi_hero_headline (hospitality-inn). Safe/no-op for the rest.
    renamed.tagline = renamed.tagline
      ? `${businessName} — ${renamed.tagline}`
      : businessName;
    renamed.hero_headline = businessName;
    renamed.hi_hero_headline = businessName;

    // Strip the demo's REAL contact details.
    renamed.contact = {};
    renamed.phone = '';
    renamed.email = '';
    renamed.whatsapp = '';
    renamed.socials = {};
    if(templateId==='school-institution'){
      // A catalogue rename is not an endorsement of the sample school's claims.
      renamed.schoolStats=[];
      renamed.stats=[];
      renamed.schoolFields={};
      renamed.testimonials=[];
      renamed.events=[];
      renamed.team=[];
      renamed.address='';
      renamed.location='';
      renamed.map_embed_url='';
      renamed.about='Explore our school, meet our community and find out how to apply.';
      renamed.tagline='A place to learn, grow and belong';
      if(q.get('layout')==='academy'){
        renamed.theme={...renamed.theme,font_pair:'school-classic',appearance:'white'};
        renamed.schoolFields={layout:'School & Academy',introduction:'Discover learning beyond the classroom. Explore academic pathways, campus life and admissions.',
          admissions:'Contact the school to confirm places and entry requirements.',
          steps:'Enquire about a place\nRequest an application form\nArrange a school visit'};
      }
    }

    }

    const fakeSite = {
      id: 'preview',
      owner_id: 'preview',
      status: 'draft',
      template_id: templateId,
      draft_subdomain: 'preview',
    };

    const previewEnv = Object.assign({}, env, { ORDERS_WORKER: undefined });

    const { html: templateHtml, config } = await getTemplate(templateId, env);
    const extraTokens = await buildTemplateExtras(renamed, fakeSite, config, previewEnv);
    let resolved = renderEngine(templateHtml, { ...fakeSite, content: renamed }, config, extraTokens);
    if(templateId==='creative-performer'&&renamed.theme?.artist?.enabled)
      resolved=artistPage(resolved,renamed,artistModel(renamed,new URL(request.url),true),'/',true,extraTokens);

    const _docHead = resolved.replace(/^\s*(?:<!--[\s\S]*?-->\s*)*/, '').toLowerCase();
    const isSelfContained = _docHead.startsWith('<!doctype') || _docHead.startsWith('<html');

    const rawTheme = renamed.theme || {};
    const paletteBlock = buildPaletteOverride(templateId, rawTheme.palette || '', rawTheme.custom_accent || '');
    const { styleBlock: fontBlock, fontsUrl } = buildFontOverride(rawTheme.font_pair || '', templateId,rawTheme.font_custom===true);

    let html;
    if (isSelfContained) {
      let out = resolved;
      if (fontsUrl) out = out.replace(/https:\/\/fonts\.googleapis\.com\/css2\?[^"]+/, fontsUrl);
      const headInsert = (paletteBlock || '') + (fontBlock || '');
      if (headInsert) out = out.replace('</head>', headInsert + '</head>');
      out = out.replace('</body>', PREVIEW_RIBBON + '</body>');
      html = out;
    } else {
      let shellOut = wrapWithShell(resolved, renamed, fakeSite, config, false);
      if (fontsUrl) shellOut = shellOut.replace(/https:\/\/fonts\.googleapis\.com\/css2\?[^"]+/, fontsUrl);
      if (fontBlock) shellOut = shellOut.replace('</head>', fontBlock + '</head>');
      shellOut = shellOut.replace('</body>', PREVIEW_RIBBON + '</body>');
      html = shellOut;
    }

    html = addOwnerGallery(html,renamed,templateId);
    if(['boutique-fashion','fashion-retail'].includes(templateId))html=retailSections(html,renamed,templateId,false,true);
    html = mountMusic(html,renamed,templateId);
    html = applyAppearance(html, templateId, q.get('appearance') || rawTheme.appearance, rawTheme.custom_accent);
    if(templateId==='school-institution')html=schoolStyle(html,renamed,false);
    if(privateData){
      html=appendCustomerFacts(html,renamed,privateData.brief,templateId);
      return new Response(html,{headers:{'Content-Type':'text/html;charset=UTF-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}});
    }
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html;charset=UTF-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err) {
    console.error('Live preview error:', err);
    if(privateData)return new Response('Personalized preview temporarily unavailable',{status:503});
    return new Response(
      `<!DOCTYPE html><html><head><meta charset="UTF-8"></head>
       <body style="font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f7f7f8;color:#666">
         <p>Preview temporarily unavailable — try again in a moment.</p>
       </body></html>`,
      { status: 200, headers: { 'Content-Type': 'text/html;charset=UTF-8' } }
    );
  }
}

// A common factual section handles information a particular template has no slot for.
function appendCustomerFacts(html,c,brief,template){
 const b=validatedBrief(brief,template);
 const list=(title,items)=>items.length?'<div><h3>'+title+'</h3><ul>'+items.map(i=>'<li>'+esc(i.name)+(i.price?' · US$'+esc(i.price):'')+'</li>').join('')+'</ul></div>':'';
 const facts='<section id="customer-business-details" style="padding:2rem 5%;background:#fff;color:#202020;font:16px/1.6 system-ui"><h2>'+esc(b.business_name)+'</h2>'+
 [b.city,b.description,b.hours,b.channel&&b.channel!=='later'?b.channel:''].filter(Boolean).map(v=>'<p>'+esc(v)+'</p>').join('')+
 list('Products',b.products)+list('Services',b.services)+(c._illustrativeHero&&!html.includes(c._illustrativeHero)?'<figure><img style="max-width:100%;height:auto" alt="Illustrative image" src="'+esc(c._illustrativeHero)+'"></figure>':'')+(c._illustrativeHero?'<p><small>Illustrative photo — not a photograph supplied by this business.</small></p>':'')+'</section>';
 return html.replace(/<\/body>/i,()=>facts+'</body>');
}

function deepReplaceName(value, fromName, toName) {
  if (!fromName || !toName || fromName === toName) return value;
  const escaped = fromName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escaped, 'gi');

  function walk(v) {
    if (typeof v === 'string') return v.replace(re, toName);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const out = {};
      for (const k of Object.keys(v)) out[k] = walk(v[k]);
      return out;
    }
    return v;
  }
  return walk(value);
}

function renderNoDemoYet(businessName) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:system-ui,sans-serif;height:100vh;display:flex;align-items:center;justify-content:center;background:#f7f7f8;color:#333;text-align:center;padding:24px}
    .card{max-width:340px}
    h2{font-size:1.1rem;margin-bottom:8px}
    p{font-size:.88rem;color:#666;line-height:1.5}
  </style>
  </head><body>
    <div class="card">
      <h2>${businessName ? String(businessName).replace(/</g,'&lt;') : 'Your business'} — coming soon</h2>
      <p>We don't have a live demo for this industry yet. Message us on WhatsApp and we'll build your site with you directly.</p>
    </div>
  </body></html>`;
}

function clampPrev(v, max) {
  const s = String(v == null ? '' : v).trim();
  return s.length > max ? s.slice(0, max) : s;
}

// =============================================================================
// END LIVE PREVIEW ENDPOINT
// =============================================================================

// =============================================================================
// PUBLIC REVIEW SUBMISSION ENDPOINT
// =============================================================================
//
// Deliberately NOT a new D1 table. Reviews live inside the same
// `content.reviews` array every other repeater (testimonials, gallery,
// booking_services) already uses — each item just carries a `status`
// ('pending' | 'approved' | 'rejected'). That means moderation is just
// normal content editing through the EXISTING, already-authenticated
// editor save flow (owner approves/rejects, clicks Save) — no new auth
// surface to get right. This endpoint is the one genuinely new piece:
// an UNAUTHENTICATED public write, since the visitor leaving a review
// isn't logged in. It only ever appends one pending review to one site's
// array; it can't read or touch anything else in that site's content.

function jsonResp(obj, status, extraHeaders) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
  });
}

// Public reference to an exact revision. Never accepted as an edit or login credential.
async function outreachRevision(site, token) {
  const bytes = new TextEncoder().encode(JSON.stringify([site.id,site.owner_id,site.site_name,site.template_id,site.content,token]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const hex = site.id.slice(5)+'-'+Array.from(hash.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
  return hex.replace(/[0-9a-f]/g,c=>String.fromCharCode(97+parseInt(c,16)));
}

// Only verified handover marks a claim. Old bookmarked redirects remain enquiries.
async function handleClaimRedirect(request, env) {
  const url = new URL(request.url);
  const ref = url.searchParams.get('ref');
  const text = /^[a-p]{16}-[a-p]{32}$/.test(ref || '') ? 'Claim this website '+ref :
    url.searchParams.get('text') || "Hi, I viewed the website concept you prepared for my business and I'd like to discuss making it official.";
  const ASSISTANT_WHATSAPP_NUMBER = '263791121374';
  // Re-encode the decoded text so & and # in business names stay inside
  // the draft. Only the draft leaves this service, never the preview token.
  return new Response(null, {status:302, headers:{
    'Location': `https://wa.me/${ASSISTANT_WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`,
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'private, no-store'
  }});
}

async function handleReviewSubmit(request, env) {
  const cors = { 'Access-Control-Allow-Origin': '*' };

  if (request.method !== 'POST') {
    return jsonResp({ ok: false, error: 'Method not allowed' }, 405, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch (err) {
    return jsonResp({ ok: false, error: 'Invalid request' }, 400, cors);
  }

  // Honeypot -- a real visitor never fills this hidden field; a bot
  // filling every field on the form will. Fake a success so it doesn't
  // learn the field is a trap, but never actually write anything.
  if (body.website || body.hp) {
    return jsonResp({ ok: true }, 200, cors);
  }

  const siteId = String(body.site_id || '').trim();
  const name = String(body.name || '').trim().slice(0, 80);
  const text = String(body.text || '').trim().slice(0, 600);
  const rating = parseInt(body.rating, 10);

  if (!siteId) return jsonResp({ ok: false, error: 'Missing site' }, 400, cors);
  if (!name) return jsonResp({ ok: false, error: 'Please add your name' }, 400, cors);
  if (text.length < 10) return jsonResp({ ok: false, error: 'Please write a little more detail (at least 10 characters)' }, 400, cors);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return jsonResp({ ok: false, error: 'Please select a star rating' }, 400, cors);

  let site;
  try {
    site = await env.DB.prepare('SELECT id, status, content FROM sites WHERE id = ?1').bind(siteId).first();
  } catch (err) {
    console.error('Review submit DB read failed:', err);
    return jsonResp({ ok: false, error: 'Could not save your review — please try again' }, 500, cors);
  }
  if (!site || !['published', 'grace'].includes(site.status)) {
    return jsonResp({ ok: false, error: 'This site is not accepting reviews right now' }, 404, cors);
  }

  let raw;
  try {
    raw = typeof site.content === 'string' ? JSON.parse(site.content) : (site.content || {});
  } catch (err) {
    raw = {};
  }
  const isWrapped = !!(raw.content && typeof raw.content === 'object' && !Array.isArray(raw.content));
  const inner = isWrapped ? raw.content : raw;
  if (!Array.isArray(inner.reviews)) inner.reviews = [];

  // Cap total pending reviews per site so a spam burst can't grow one
  // site's content blob without bound -- a genuine flood is rare enough
  // that a flat cap is fine; this isn't trying to be a full anti-abuse
  // system, just a backstop.
  const pendingCount = inner.reviews.filter(r => r && r.status === 'pending').length;
  if (pendingCount >= 100) {
    return jsonResp({ ok: false, error: 'Reviews are temporarily unavailable — please try again later' }, 429, cors);
  }

  inner.reviews.push({
    id: 'rev_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
    name,
    rating,
    text,
    status: 'pending',
    created_at: Date.now(),
  });

  if (isWrapped) raw.content = inner; else raw = inner;

  try {
    await env.DB.prepare('UPDATE sites SET content = ?1 WHERE id = ?2')
      .bind(JSON.stringify(raw), siteId)
      .run();
  } catch (err) {
    console.error('Review submit write failed:', err);
    return jsonResp({ ok: false, error: 'Could not save your review — please try again' }, 500, cors);
  }

  return jsonResp({ ok: true }, 200, cors);
}

// =============================================================================
// END PUBLIC REVIEW SUBMISSION ENDPOINT
// =============================================================================

// =============================================================================
// PUBLIC NEWSLETTER SUBSCRIBE ENDPOINT -- same-origin with the tenant site,
// same reasoning as reviews above. Writes to the dedicated
// newsletter_subscribers D1 table rather than the site's content JSON blob
// (unlike reviews) -- subscriber data doesn't need to round-trip through
// the editor's save flow, and a dedicated table avoids a race condition
// where two people subscribing at the same moment could clobber each
// other's write to the same content blob.
// =============================================================================
function isValidEmailAddr(s) {
  return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim()) && s.length < 200;
}

async function handleNewsletterSubscribe(request, env) {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (request.method !== 'POST') {
    return jsonResp({ ok: false, error: 'Method not allowed' }, 405, cors);
  }

  let body;
  try { body = await request.json(); } catch (err) {
    return jsonResp({ ok: false, error: 'Invalid request' }, 400, cors);
  }

  // Honeypot -- same pattern as reviews above. Fake success so a bot
  // doesn't learn the field is a trap.
  if (body.website || body.hp) {
    return jsonResp({ ok: true }, 200, cors);
  }

  const siteId = String(body.site_id || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  if (!siteId) return jsonResp({ ok: false, error: 'Missing site' }, 400, cors);
  if (!isValidEmailAddr(email)) return jsonResp({ ok: false, error: 'Please enter a valid email address' }, 400, cors);

  let site;
  try {
    site = await env.DB.prepare('SELECT id, status FROM sites WHERE id = ?1').bind(siteId).first();
  } catch (err) {
    console.error('Newsletter subscribe DB read failed:', err);
    return jsonResp({ ok: false, error: 'Could not subscribe — please try again' }, 500, cors);
  }
  if (!site || !['published', 'grace'].includes(site.status)) {
    return jsonResp({ ok: false, error: 'This site is not accepting subscriptions right now' }, 404, cors);
  }

  const now = Math.floor(Date.now() / 1000);
  const recent = await env.DB
    .prepare('SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE site_id=?1 AND subscribed_at > ?2')
    .bind(siteId, now - 3600).first();
  if (recent && recent.n >= 30) {
    return jsonResp({ ok: false, error: 'Too many signups right now — please try again shortly' }, 429, cors);
  }

  const token = crypto.randomUUID();
  try {
    await env.DB.prepare(
      "INSERT INTO newsletter_subscribers (id, site_id, email, status, unsubscribe_token, subscribed_at) " +
      "VALUES (?1,?2,?3,'subscribed',?4,?5) " +
      "ON CONFLICT(site_id, email) DO UPDATE SET status='subscribed', unsubscribed_at=NULL"
    ).bind('sub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8), siteId, email, token, now).run();
  } catch (err) {
    console.error('Newsletter subscribe write failed:', err);
    return jsonResp({ ok: false, error: 'Could not subscribe — please try again' }, 500, cors);
  }

  return jsonResp({ ok: true }, 200, cors);
}

// =============================================================================
// END PUBLIC NEWSLETTER SUBSCRIBE ENDPOINT
// =============================================================================

// --- NEWSLETTER SIGNUP WIDGET -------------------------------------------------
// Same self-contained philosophy as buildReviewFormHtml: own scoped
// <style> with sensible var(--gold,#c9a961) fallbacks, own inline
// <script>, drops into any template via {{newsletter_signup_html}} with
// no template-specific wiring. Consent language ("you agree to receive
// email updates... unsubscribe anytime") is baked in, not optional --
// this is the actual legal requirement from the data-protection
// discussion, not just good practice.
function buildNewsletterSignupHtml(siteId, businessName) {
  const sid = esc(siteId);
  const name = esc(businessName || 'us');
  return `<div class="wcz-nl-wrap">
<style>
.wcz-nl-wrap{max-width:440px;margin:0 auto;text-align:center}
.wcz-nl-eyebrow{font-size:.72rem;letter-spacing:.2em;text-transform:uppercase;font-weight:600;color:var(--gold,#c9a961);margin-bottom:8px}
.wcz-nl-heading{font-size:clamp(1.4rem,2.5vw,1.9rem);font-weight:700;margin:0 0 10px}
.wcz-nl-sub{font-size:.88rem;opacity:.65;margin:0 0 22px;line-height:1.5}
.wcz-nl-row{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
.wcz-nl-row input[type=email]{flex:1;min-width:200px;padding:12px 14px;border-radius:8px;border:1.5px solid var(--line,rgba(0,0,0,.15));background:var(--paper,rgba(0,0,0,.03));color:inherit;font:inherit;font-size:.9rem;box-sizing:border-box}
.wcz-nl-row input[type=email]:focus{outline:none;border-color:var(--gold,#c9a961)}
.wcz-nl-hp{position:absolute;left:-9999px;opacity:0;height:0;width:0}
.wcz-nl-submit{padding:12px 22px;border-radius:8px;border:none;background:var(--gold,#c9a961);color:var(--bg,#1a1a1a);font-weight:700;font-size:.85rem;cursor:pointer;transition:opacity .2s;white-space:nowrap}
.wcz-nl-submit:hover{opacity:.88}
.wcz-nl-submit:disabled{opacity:.5;cursor:not-allowed}
.wcz-nl-msg{margin-top:12px;font-size:.83rem;padding:9px 13px;border-radius:6px;display:none}
.wcz-nl-msg.show{display:block}
.wcz-nl-msg.ok{background:rgba(34,197,94,.14);color:#1a8a4c}
.wcz-nl-msg.err{background:rgba(220,38,38,.12);color:#c0392b}
.wcz-nl-fine{margin-top:14px;font-size:.72rem;opacity:.5;line-height:1.5}
</style>
<div class="wcz-nl-eyebrow">Stay in the loop</div>
<h3 class="wcz-nl-heading">Join the list</h3>
<p class="wcz-nl-sub">Occasional updates from ${name} — new work, new drops, nothing else.</p>
<div class="wcz-nl-row">
  <input type="email" id="wcz-nl-email" placeholder="you@example.com" maxlength="200">
  <input type="text" id="wcz-nl-hp" class="wcz-nl-hp" tabindex="-1" autocomplete="off" aria-hidden="true">
  <button type="button" class="wcz-nl-submit" id="wcz-nl-submit">Subscribe</button>
</div>
<div class="wcz-nl-msg" id="wcz-nl-msg"></div>
<p class="wcz-nl-fine">By subscribing, you agree to receive email updates from ${name}. Unsubscribe any time, no questions asked.</p>
</div>
<script>
(function(){
  var siteId = "${sid}";
  var submitBtn = document.getElementById('wcz-nl-submit');
  var msg = document.getElementById('wcz-nl-msg');
  if (!submitBtn) return;
  submitBtn.addEventListener('click', function(){
    var emailEl = document.getElementById('wcz-nl-email');
    var hpEl = document.getElementById('wcz-nl-hp');
    var email = emailEl ? emailEl.value.trim() : '';
    if (!email || email.indexOf('@') === -1) { msg.className = 'wcz-nl-msg err show'; msg.textContent = 'Please enter a valid email address.'; return; }
    submitBtn.disabled = true; submitBtn.textContent = 'Joining…';
    msg.className = 'wcz-nl-msg'; msg.textContent = '';
    fetch('/api/newsletter/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ site_id: siteId, email: email, website: hpEl ? hpEl.value : '' })
    }).then(function(r){ return r.json().then(function(d){ return { ok: r.ok, data: d }; }); })
      .then(function(res){
        submitBtn.disabled = false; submitBtn.textContent = 'Subscribe';
        if (res.ok && res.data.ok) {
          msg.className = 'wcz-nl-msg ok show'; msg.textContent = "You're on the list — thanks!";
          if (emailEl) emailEl.value = '';
        } else {
          msg.className = 'wcz-nl-msg err show'; msg.textContent = (res.data && res.data.error) || 'Something went wrong — please try again.';
        }
      }).catch(function(){
        submitBtn.disabled = false; submitBtn.textContent = 'Subscribe';
        msg.className = 'wcz-nl-msg err show'; msg.textContent = 'Network error — please try again.';
      });
  });
})();
</script>`;
}


// Music URLs are data. Build each iframe from a fixed provider origin.
function musicLink(value){
  let u;
  try{u=new URL(String(value||'').trim())}catch{return null}
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>2048)return null;
  const host=u.hostname.replace(/^www\./,''),path=u.pathname.replace(/\/$/,'');
  const entry=(provider,url,src,height)=>({provider,url,src,height});
  let m;
  if(host==='open.spotify.com'&&(m=path.match(/^\/(?:intl-[a-z]{2}\/)?(?:embed\/)?(track|album|playlist|episode|show|artist)\/([a-zA-Z0-9]{22})$/))){
    const key=m[1]+'/'+m[2];
    return entry('Spotify','https://open.spotify.com/'+key,'https://open.spotify.com/embed/'+key,['track','episode'].includes(m[1])?152:352);
  }
  if(['youtube.com','music.youtube.com','m.youtube.com','youtube-nocookie.com','youtu.be'].includes(host)){
    const id=host==='youtu.be'?path.slice(1):path==='/watch'?u.searchParams.get('v'):path.match(/^\/(?:embed|live|shorts)\/([\w-]+)$/)?.[1];
    if(/^[\w-]{11}$/.test(id||''))return entry('YouTube','https://www.youtube.com/watch?v='+id,'https://www.youtube-nocookie.com/embed/'+id+'?playsinline=1',204);
    const list=u.searchParams.get('list');
    if(/^[\w-]{10,100}$/.test(list||''))return entry('YouTube','https://www.youtube.com/playlist?list='+list,'https://www.youtube-nocookie.com/embed/videoseries?list='+list,204);
  }
  if(host==='audiomack.com'&&(m=path.match(/^\/(?:embed\/(song|album)\/([\w.-]+)|([\w.-]+)\/(song|album))\/([\w.-]+)$/))){
    const kind=m[1]||m[4],artist=m[2]||m[3],slug=m[5];
    return entry('Audiomack','https://audiomack.com/'+artist+'/'+kind+'/'+slug,'https://audiomack.com/embed/'+kind+'/'+artist+'/'+slug,kind==='song'?252:360);
  }
  if(['music.apple.com','embed.music.apple.com'].includes(host)&&/^\/[a-z]{2}\/(?:album|playlist|song)\/(?:[^/]+\/)?[\w.-]+$/.test(path)){
    const suffix=path+(/^\d+$/.test(u.searchParams.get('i')||'')?'?i='+u.searchParams.get('i'):'');
    return entry('Apple Music','https://music.apple.com'+suffix,'https://embed.music.apple.com'+suffix,175);
  }
  if(host==='w.soundcloud.com'&&path==='/player'){
    const nested=u.searchParams.get('url')||'';
    return /^https:\/\/(?:api\.|www\.)?soundcloud\.com\//i.test(nested)?musicLink(nested):null;
  }
  if((['soundcloud.com','m.soundcloud.com'].includes(host)&&/^\/[\w.-]+\/(?:sets\/)?[\w.-]+$/.test(path))||
     (host==='api.soundcloud.com'&&/^\/(?:tracks|playlists)\/\d+$/.test(path))||
     (host==='on.soundcloud.com'&&/^\/[\w-]+$/.test(path))){
    const url='https://'+host.replace(/^m\./,'')+path;
    return entry('SoundCloud',url,'https://w.soundcloud.com/player/?url='+encodeURIComponent(url)+'&auto_play=false&show_comments=false&show_teaser=false',166);
  }
  return null;
}


async function musicMetadata(item){
  const endpoint={'SoundCloud':'https://soundcloud.com/oembed?format=json&url=','Spotify':'https://open.spotify.com/oembed?url=','YouTube':'https://www.youtube.com/oembed?format=json&url='}[item.provider];
  if(!endpoint)return item;
  try{
    const r=await fetch(endpoint+encodeURIComponent(item.url),{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(4000)});
    if(!r.ok)return item;
    const data=await r.json();
    let src=item.src;
    if(item.provider==='SoundCloud'){
      const id=decodeURIComponent(String(data.html||'').match(/[?&]url=([^&"']+)/)?.[1]||'').match(/https:\/\/api\.soundcloud\.com\/(tracks|playlists)\/(\d+)/);
      if(id)src='https://w.soundcloud.com/player/?url='+encodeURIComponent(id[0])+'&auto_play=false&show_comments=false&show_teaser=false';
    }
    const art=String(data.thumbnail_url||'');
    return {...item,src,title:String(data.title||'').slice(0,150),art:/^https:\/\/(?:[\w-]+\.sndcdn\.com|i\.ytimg\.com|i\.scdn\.co|image-cdn-ak\.spotifycdn\.com)\//.test(art)?art:''};
  }catch{return item}
}


function musicItems(c){
  const list=(Array.isArray(c.tracks)?c.tracks:[]).map(raw=>{
    const obj=typeof raw==='string'?{url:raw}:raw;
    const item=musicLink(obj?.url);
    if(!item||obj.authorized===false)return null;
    return {...item,title:String(obj.title||'').trim(),subtitle:String(obj.subtitle||''),featured:obj.featured===true};
  }).filter(Boolean);
  return list.sort((a,b)=>Number(b.featured)-Number(a.featured));
}
function buildTracksSectionHtml(tracks,artist){
  if(!tracks.length)return '';
  const rows=tracks.map((t,i)=>`<article class="release-row">
    <div><small>${i===0&&artist?'Featured · ':''}${esc(t.provider)}</small>
      <h3>${esc(t.title||'Listen on '+t.provider)}</h3>${t.subtitle?`<p>${esc(t.subtitle)}</p>`:''}</div>
    ${artist?`<button type="button" data-release="${i}">Show player</button>`:`<iframe loading="lazy" title="${esc(t.provider)} music" src="${esc(t.src)}" height="${t.height}" allow="encrypted-media; fullscreen; picture-in-picture"></iframe>`}

  </article>`).join('');
  return `<div class="wcz-tracks-section"><style>
  .wcz-tracks-section{width:min(100%,820px);margin:0 auto}.wcz-tracks-section h2{font-size:clamp(28px,5vw,54px);margin:0 0 22px}
  .release-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;padding:22px 0;border-top:1px solid #8886;align-items:center}
  .release-row h3,.release-row p{margin:6px 0;overflow-wrap:anywhere}.release-row small{text-transform:uppercase;letter-spacing:.12em}
  .release-row a,.release-row iframe{grid-column:1/-1}.release-row iframe{border:0;width:100%;border-radius:12px}
  .release-row a{color:inherit;text-decoration:underline;font-size:14px;width:fit-content}
  .release-row button{cursor:pointer;border:0;border-radius:28px;padding:14px 18px;background:var(--gold,#efd092);color:#171712;font-weight:700}
  </style><h2>Music</h2>${rows}</div>`;
}

const musicCss=`<style>
#store-sound{position:relative;box-sizing:border-box;width:min(680px,94%);margin:24px auto;scroll-margin-top:100px;flex:none;background:#171817;color:white;border:1px solid #ffffff20;border-radius:4px;padding:0 10px 10px}
#store-sound .sound-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 4px}
#store-sound strong{font-size:14px;line-height:1.4;overflow-wrap:anywhere;text-align:left}
#store-sound button{display:block;min-height:44px;flex:none;background:transparent;border:0;color:white;font-size:13px;text-decoration:underline;text-underline-offset:4px;cursor:pointer}
#store-sound iframe{display:block;width:100%;border:0}
#store-sound [hidden]{display:none!important}
#store-sound:has([hidden]){padding-bottom:0}
</style>`;
function setupSound(items,metadata){
  const dock=document.getElementById('store-sound');
  if(!dock)return;
  const toggle=dock.querySelector('button'),title=dock.querySelector('strong'),frame=dock.querySelector('iframe');
  const anchor=document.querySelector('#listen .wcz-tracks-section h2,#hero,#fr-filter');
  if(anchor)anchor.insertAdjacentElement(anchor.id==='fr-filter'?'beforebegin':'afterend',dock);
  let current=0,request=0;
  function stop(){
    request++;
    frame.removeAttribute('src');
    frame.hidden=true;
    toggle.textContent='Show player';
    toggle.setAttribute('aria-expanded','false');
  }
  async function open(i){
    const item=items[i];
    if(!item)return;
    stop();current=i;
    const seq=request;
    title.textContent=item.title||item.provider;
    toggle.textContent='Stop & hide';
    toggle.setAttribute('aria-expanded','true');
    frame.hidden=false;
    frame.title=item.provider+' player';
    frame.style.height=item.height+'px';
    const result=item.provider==='SoundCloud'?await metadata(item):item;
    if(seq!==request)return;
    title.textContent=item.title||result.title||item.provider;
    frame.src=result.src+(item.provider==='SoundCloud'?'&sharing=false&buying=false&download=false&show_reposts=false':'');
  }
  toggle.onclick=()=>frame.hidden?open(current):stop();
  document.querySelectorAll('button[data-release]').forEach(b=>b.onclick=()=>{
    const index=Number(b.dataset.release);
    if(index!==current||frame.hidden)open(index);
    dock.scrollIntoView({block:'center'});frame.focus({preventScroll:true});
  });
  document.querySelector('#brand-film video')?.addEventListener('play',stop);
  window.addEventListener('blur',()=>{if(document.activeElement===document.querySelector('#brand-film iframe'))stop()});
  dock.onkeydown=e=>{if(e.key==='Escape'){stop();toggle.focus()}};
  open(0);
}

function mountMusic(html,c,tpl){
  const artist=tpl==='creative-performer',f=c.theme?.fashion||{};
  if(artist&&c.theme?.artist?.enabled===true)return html;
  if(!artist&&!['boutique-fashion','fashion-retail'].includes(tpl))return html;
  const track=f.musicEnabled!==false&&f.musicAuthorized!==false&&musicLink(f.track);
  const items=artist?(c.theme?.musicEnabled===false?[]:musicItems(c)):track?[{...track,title:String(f.trackName||'').trim()}]:[];
  if(!items.length)return artist?html.replace(/<a href="#listen"[^>]*>[^<]*<\/a>/g,''):html;
  const first=items[0];
  const bar=`<aside id="store-sound" aria-label="Music player">
    <div class="sound-row"><strong>${esc(first.title||first.provider)}</strong>
      <button type="button" id="sound-close" aria-expanded="true" aria-controls="sound-frame">Stop &amp; hide</button>
    </div>
    <div class="sound-widget">
      <iframe id="sound-frame" title="Music player" data-src="${esc(first.src)}" allow="encrypted-media; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin"></iframe>
    </div>
  </aside><script>(${setupSound.toString()})(${JSON.stringify(items).replace(/</g,'\\u003c')},${musicMetadata.toString()})</script>`;
  return html.replace('position:fixed;bottom:0;left:0;right:0;z-index:9999;background:linear-gradient','position:relative;z-index:2;background:linear-gradient')
    .replace('</head>',()=>musicCss+'</head>').replace('</body>',()=>bar+'</body>');
}


// --- SHARED FEATURED ITEM HELPER ---------------------------------------------

// --- SHARED SECTION ORDER / TOGGLE HELPER -------------------------------------
// One reusable implementation of the pattern already proven in
// creative-studio/bold-retail/church: content.theme.sections is an
// owner-ordered array of active section keys (written by the Design tab's
// Page Sections list). sectionOn(key) answers "is this section switched on
// right now" (required keys are always on); orderOf(key) gives its position
// for a CSS `order:` value, so sections never added to theme.sections yet
// sort to the end in their template-default relative order instead of
// vanishing. Every template gets the SAME helper rather than reimplementing
// this per template.

function fashionGroups(c,products){
  const groups=new Map(), tags=c.theme?.productCollections||{};
  for(const s of c.services||[]){
    const name=String(s?.name||s?.title||'').trim();
    if(name)groups.set(name.toLowerCase(),{...s,name});
  }
  for(const p of products){
    const name=String(tags[p.id]||'').trim().slice(0,80);
    if(!name)continue;
    const key=name.toLowerCase(), group=groups.get(key)||{name};
    tags[p.id]=group.name;
    group.linked=true;
    group.photo||=group.image_url||p.image_url||p.image||p.images?.[0]?.url||p.images?.[0];
    groups.set(key,group);
  }
  return [...groups.values()];
}

// Runs after the shared commerce module. Keep cart, variants and payments in the SDK.
function mountFashion(looks){
  const one=s=>document.querySelector(s),all=s=>Array.from(document.querySelectorAll(s));
  const menu=one('#nav-ham'),close=one('#mob-close');
  for(const el of [menu,close])if(el&&el.tagName!=='BUTTON'){
    el.tabIndex=0;el.role='button';el.setAttribute('aria-label',el===menu?'Open menu':'Close menu');
    el.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();el.click()}};
  }
  if(menu?.tagName!=='BUTTON'&&menu){
    menu.setAttribute('aria-controls','nav-mob');
    const mob=one('#nav-mob');
    const update=()=>menu.setAttribute('aria-expanded',String(mob.classList.contains('open')));
    update();new MutationObserver(update).observe(mob,{attributes:true,attributeFilter:['class']});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&mob.classList.contains('open')){close.click();menu.focus()}});
  }

  // Use native horizontal scrolling for touch momentum and browser pinch zoom.
  function lookbook(images){
    if(!images.length)return;
    const dialog=document.createElement('dialog');
    dialog.id='look-viewer';dialog.setAttribute('aria-label','Lookbook');
    dialog.innerHTML=`<header><span>Lookbook</span><output aria-live="polite"></output>
      <button type="button" aria-label="Close lookbook" autofocus><svg viewBox="0 0 24 24"><path d="M5 5L19 19M5 19L19 5"/></svg></button></header>
      <div class="look-stage"><div class="look-reel"></div>
      <button class="look-prev" type="button" aria-label="Previous photo"><svg viewBox="0 0 24 24"><path d="M15 4L7 12L15 20"/></svg></button>
      <button class="look-next" type="button" aria-label="Next photo"><svg viewBox="0 0 24 24"><path d="M9 4L17 12L9 20"/></svg></button></div>
      <div class="look-detail"><span></span><button type="button" class="look-buy">Shop item</button></div>
      <div class="look-thumbs" aria-label="Choose photo"></div>`;
    document.body.append(dialog);
    const reel=dialog.querySelector('.look-reel'),thumbs=dialog.querySelector('.look-thumbs'),detail=dialog.querySelector('.look-detail');
    const shop=detail.querySelector('button'),counter=dialog.querySelector('output');
    const motion=matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth';
    let index=0,returnTo;
    function select(i){
      index=i;
      const original=images[i],buy=original.parentElement.querySelector('.look-buy');
      counter.textContent=String(i+1).padStart(2,'0')+' / '+String(images.length).padStart(2,'0');
      detail.querySelector('span').textContent=original.alt||buy?.title||'';
      shop.hidden=!buy;detail.hidden=!buy&&!original.alt;
      shop.onclick=()=>{dialog.close();buy?.click()};
      for(const btn of thumbs.children)btn.setAttribute('aria-current',String(btn===thumbs.children[i]));
      const active=thumbs.children[i];
      thumbs.scrollLeft=active.offsetLeft-(thumbs.clientWidth-active.offsetWidth)/2;
    }
    function go(i,instant=false){
      const target=(i+images.length)%images.length;
      select(target);
      reel.scrollTo({left:target*reel.clientWidth,behavior:instant?'instant':motion});
    }
    images.forEach((img,i)=>{
      const slide=new Image();slide.alt=img.alt||'Photo '+(i+1);slide.decoding='async';
      reel.append(slide);
      const btn=document.createElement('button');btn.type='button';btn.setAttribute('aria-label','Photo '+(i+1));
      const thumb=new Image();thumb.alt='';btn.append(thumb);thumbs.append(btn);btn.onclick=()=>go(i);
      img.tabIndex=0;img.setAttribute('role','button');img.setAttribute('aria-label','Enlarge '+(img.alt||'photo '+(i+1)));
      function show(){
        returnTo=img;
        if(!slide.hasAttribute('src'))images.forEach((item,n)=>{
          const url=item.currentSrc||item.src;
          reel.children[n].src=url;thumbs.children[n].firstChild.src=url;
        });
        dialog.showModal();go(i,true);
      }
      img.onclick=e=>{e.stopPropagation();show()};
      img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();show()}};
    });
    dialog.querySelector('header button').onclick=()=>dialog.close();
    dialog.onclose=()=>returnTo?.focus({preventScroll:true});
    dialog.querySelector('.look-prev').onclick=()=>go(index-1);
    dialog.querySelector('.look-next').onclick=()=>go(index+1);
    dialog.onkeydown=e=>{
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();go(index+(e.key==='ArrowRight'?1:-1))}
    };
    if(images.length===1)dialog.classList.add('single');
    reel.onscroll=()=>{
      if(!dialog.open||!reel.clientWidth)return;
      const i=Math.max(0,Math.min(images.length-1,Math.round(reel.scrollLeft/reel.clientWidth)));
      if(index!==i)select(i);
    };
    new ResizeObserver(()=>{if(dialog.open)go(index,true)}).observe(reel);
  }


  const images=all('#gallery img');
  lookbook(images);
  const cards=all('#wcz-products .wcz-prod-card');
  const cats=one('#wcz-filter-cats,#wcz-cat-filters');
  if(!cards.length)return;
  for(const img of images){
    const card=cards.find(el=>el.dataset.id&&el.dataset.id===looks[img.getAttribute('src')]);
    if(!card)continue;
    const buy=document.createElement('button');buy.className='look-buy';buy.type='button';
    const name=card.querySelector('.wcz-prod-name')?.textContent?.trim();
    if(!name)continue;
    buy.textContent='Shop item';
    buy.title=name;
    buy.setAttribute('aria-label','Shop '+name);
    buy.onclick=e=>{e.stopPropagation();window.wczOpenProduct(card)};
    if(img.parentElement.matches('.g-item'))img.after(buy);
    else{const wrap=document.createElement('div');wrap.style.position='relative';wrap.className='linked-photo';img.replaceWith(wrap);wrap.append(img,buy)}
  }
  if(!cats)return;
  const data=cards.map(card=>{
    let q={};try{q=JSON.parse(card.dataset.qv)}catch{}
    return {card,q,rows:q.variant_matrix||[]};
  });
  const form=document.createElement('div');form.className='fashion-find';
  form.innerHTML='<input type="search" aria-label="Search products" placeholder="Search pieces"><select aria-label="Size"><option value="">All sizes</option></select><select aria-label="Colour"><option value="">All colours</option></select><select aria-label="Price"><option value="">All prices</option><option value="25">Up to $25</option><option value="50">Up to $50</option><option value="100">Up to $100</option></select><label><input type="checkbox"> In stock</label><label><input type="checkbox"> Sale</label><output aria-live="polite"></output>';
  const [search,size,color,price,stock,sale]=form.querySelectorAll('input,select');
  const option=(r,re)=>Object.entries(r.option_values||{}).find(([k])=>re.test(k))?.[1];
  for(const [select,re] of [[size,/size/i],[color,/colou?r/i]]){
    for(const v of new Set(data.flatMap(d=>d.rows.map(r=>option(r,re))).filter(Boolean)))select.add(new Option(v,v));
    select.hidden=select.length===1;
  }
  const discounted=q=>Number(q.price_was)>Number(q.price);
  sale.parentElement.hidden=!data.some(d=>discounted(d.q));
  const filter=()=>{
    const cat=cats.querySelector('.active')?.dataset.cat||'all';
    let count=0;
    for(const {card,q,rows} of data){
      const show=(cat==='all'||card.dataset.cat===cat)&&[q.name,q.category,q.description].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())
       &&(!sale.checked||discounted(q))&&(!stock.checked||!['out','sold','sold_out'].includes(q.stock))
       &&(rows.length?rows:[{}]).some(r=>(!size.value||option(r,/size/i)===size.value)&&(!color.value||option(r,/colou?r/i)===color.value)&&(!price.value||Number(r.price??q.price)<=Number(price.value))&&(!stock.checked||r.stock==null||Number(r.stock)>0));
      card.style.display=show?'':'none';if(show)count++;
    }
    form.querySelector('output').textContent=count?'':'No matches. Try another filter.';
    if(one('#wcz-filter-count'))one('#wcz-filter-count').textContent=count+' item'+(count===1?'':'s');
  };
  one('#wcz-products').before(form);
  form.oninput=filter;cats.addEventListener('click',()=>queueMicrotask(filter));
  all('[data-shop-collection]').forEach(a=>a.onclick=()=>{
    search.value=size.value=color.value=price.value='';stock.checked=sale.checked=false;
    Array.from(cats.children).find(b=>b.dataset.cat===a.dataset.shopCollection)?.click();
  });
}


function fashionLayout(html,c,tpl,safe){
  const f=c.theme?.fashion||{}, retail=tpl==='fashion-retail';
  const presets=new Map([
    ['Heritage','--gold:#d9b77d;--ink:#161510;--ink2:#25251c;--gold2:#aa794a'],
    ['Minimal','--gold:#bdbdbd;--ink:#161616;--ink2:#222;--serif:system-ui,sans-serif'],
    ['Urban','--gold:#ffa44b;--ink:#101012;--ink2:#212127;--serif:Impact,system-ui,sans-serif'],
    ['Modern Retail','--sand:#346859;--off:#f2f7f6;--r:14px;--serif:system-ui,sans-serif'],
    ['Luxury Boutique','--sand:#906239;--text:#37291e;--off:#f9f1e6;--serif:Georgia,serif'],
    ['Bold Streetwear','--sand:#bb4013;--off:#f4f4f4;--text:#101010;--serif:Impact,system-ui,sans-serif']
  ]);
  const style=`<style>:root{${presets.get(f.style)||''}}

  .fashion-find{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:14px 0 22px;font:14px system-ui}
  .fashion-find input[type=search],.fashion-find select{min-height:44px;flex:1;min-width:min(135px,100%);max-width:100%;background:transparent;color:inherit;border:1px solid #8888;border-radius:6px;padding:8px}
  .fashion-find option{background:white;color:#111}.fashion-find label{padding:10px 3px}
  .fashion-block{width:min(1120px,90%);margin:32px auto;order:7;scroll-margin-top:100px;overflow-wrap:anywhere}
  .fashion-block video,.fashion-block iframe{display:block;width:100%;max-height:78vh;aspect-ratio:16/9;background:#111;border:0;border-radius:12px;margin:14px 0;object-fit:contain}
  .fashion-block audio{width:100%;margin:10px 0}.fashion-block h2{font:clamp(26px,4vw,50px) var(--serif);margin-bottom:12px}
  .fashion-covers{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:18px}
  .fashion-covers img{width:100%;aspect-ratio:4/5;object-fit:cover;border-radius:var(--r)}.fashion-covers a{color:inherit}
  #gallery .linked-photo>img{height:100%}#gallery .g-item{position:relative;isolation:isolate}

  #lb{display:none}
  #gallery img[role=button]{cursor:zoom-in}
  #gallery .look-buy,#look-viewer .look-buy{
    display:inline-flex;align-items:center;justify-content:center;gap:12px;min-height:44px;padding:10px 15px;
    font-family:var(--sans,inherit);font-size:12px;font-weight:600;letter-spacing:.09em;line-height:1.2;text-transform:uppercase;
    background:#fff;color:#111;border:0;border-radius:2px;cursor:pointer;box-shadow:0 2px 14px #0002}
  #gallery .look-buy{position:absolute;inset:auto auto 12px 12px;max-width:calc(100% - 24px);z-index:1}
  #gallery .look-buy:after,#look-viewer .look-buy:after{content:"";width:10px;height:10px;background:linear-gradient(currentColor,currentColor) center/100% 1.5px no-repeat,linear-gradient(currentColor,currentColor) center/1.5px 100% no-repeat}
  #gallery .look-buy:is(:hover,:focus-visible),#look-viewer .look-buy:is(:hover,:focus-visible){background:var(--gold,#efd092);color:#141414}
  .hero-actions :is(.btn-primary,.btn-ghost){font-family:var(--sans,inherit);border-radius:2px}
  html:has(#look-viewer[open]),body:has(#look-viewer[open]){overflow:hidden;overscroll-behavior:none}
  #look-viewer{position:fixed;inset:0;margin:0;width:100%;max-width:none;height:100vh;height:100dvh;max-height:none;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);border:0;background:#0e0e0f;color:#fff;box-sizing:border-box;overflow:hidden;font-family:inherit}
  #look-viewer[open]{display:flex;flex-direction:column}
  #look-viewer::backdrop{background:#0e0e0f}
  #look-viewer [hidden],#look-viewer.single :is(.look-thumbs,.look-prev,.look-next){display:none!important}
  #look-viewer button:not(.look-buy){background:none;border:0;color:white;display:grid;place-items:center;cursor:pointer;padding:0;width:44px;height:44px}
  #look-viewer button.look-buy{width:auto;height:auto;flex:none;padding-inline:16px;background:white;color:#111}
  #look-viewer header{display:grid;position:static;grid-template-columns:1fr auto 1fr;align-items:center;background:none;color:white;padding:6px 12px 6px 20px;text-transform:uppercase;font-size:11px;letter-spacing:.14em;flex:none}
  #look-viewer output{font-variant-numeric:tabular-nums;color:#ddd}
  #look-viewer header button{justify-self:end}
  #look-viewer svg{width:23px;fill:none;stroke:currentColor;stroke-width:1.5}
  #look-viewer .look-stage{flex:1;min-height:0;position:relative}
  #look-viewer .look-reel,#look-viewer .look-thumbs{display:flex;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;overscroll-behavior-x:contain}
  #look-viewer .look-reel{height:100%;scroll-snap-type:x mandatory}
  #look-viewer .look-reel img{flex:0 0 100%;width:100%;height:100%;object-fit:contain;scroll-snap-align:start;border-radius:0;scroll-snap-stop:always}
  #look-viewer :is(.look-prev,.look-next){position:absolute;top:50%;transform:translateY(-50%);background:#1119}
  #look-viewer .look-prev{left:12px}#look-viewer .look-next{right:12px}
  #look-viewer .look-detail{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;font-size:14px;width:min(100%,850px);margin:auto;box-sizing:border-box}
  #look-viewer .look-detail span{overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
  #look-viewer .look-thumbs{position:relative;gap:8px;padding:10px 16px 16px;flex:none}
  #look-viewer .look-thumbs button{flex:none;width:48px;height:60px;opacity:.55;border:1px solid transparent;padding:2px}
  #look-viewer .look-thumbs button:first-child{margin-left:auto}#look-viewer .look-thumbs button:last-child{margin-right:auto}
  #look-viewer .look-thumbs button{display:block}
  #look-viewer .look-thumbs img{width:100%;height:100%;min-height:0;object-fit:cover;border-radius:0}
  #look-viewer .look-thumbs [aria-current=true]{opacity:1;border-color:white}
  @media(max-height:480px){#look-viewer .look-thumbs{display:none}#look-viewer .look-detail{padding:5px 16px}}
  @media(prefers-reduced-motion:no-preference){#look-viewer[open]{animation:look-in .2s ease-out}@keyframes look-in{from{opacity:0;transform:scale(.985)}}}

  .founder{margin:0;align-self:center}.founder img{width:100%;max-height:78vh;object-fit:contain}.founder figcaption{padding:12px 0}.founder blockquote{font:italic 1.3rem var(--serif)}
  #wcz-products .wcz-prod-card{min-width:0;overflow-wrap:anywhere}#nav-mob{overflow-y:auto}
  @media(max-width:700px){footer .footer-links{flex-wrap:wrap}footer .wrap,footer .footer-inner{min-width:0;max-width:100%}#nav{padding-inline:12px;gap:6px}#nav .nav-logo{min-width:0;max-width:46%;font-size:16px;overflow-wrap:anywhere}#nav .nav-cta{padding:10px;font-size:11px}
  #nav-ham,#mob-close{min-width:40px;min-height:44px;justify-content:center}#wcz-products button,.fr-cat{min-height:42px}
  #wcz-order-panel,#wcz-qv-drawer{max-width:100vw}#wcz-order-fab{bottom:calc(14px + env(safe-area-inset-bottom))}
  #gallery .gallery-grid,#gallery>div[style*="display:grid"]{display:flex!important;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory}
  #gallery .gallery-grid>.g-item,#gallery>div[style*="display:grid"]>*{flex:0 0 84%;height:auto;aspect-ratio:4/5;scroll-snap-align:start}
  #gallery .g-item img{height:100%;object-fit:cover}#fr-filter{flex-wrap:wrap}.fr-cats{max-width:100%;overflow-x:auto}.fr-cat{flex-shrink:0}}
  @media(max-width:380px){#wcz-products .wcz-prod-grid{grid-template-columns:minmax(0,1fr)!important}}
  </style>`;
  const photo=safe(f.portrait);
  if(photo)html=html.replace(/<div class="(?:fr-)?about-img reveal">\s*(?:<img[^>]*>\s*)?(?:<div class="about-img-tag">[^<]*<\/div>\s*)?<\/div>/,()=>{
    return `<figure class="founder"><img loading="lazy" src="${photo}" alt="${esc(f.caption||'Founder')}"><figcaption>${esc(f.caption||'')}</figcaption>${f.quote?`<blockquote>${esc(f.quote)}</blockquote>`:''}</figure>`;
  });
  let sections='';
  if(retail&&c.retailGroups?.length){
    sections+=`<section class="fashion-block" id="collections" style="order:1"><h2>Collections</h2><div class="fashion-covers">${c.retailGroups.map(s=>{
      const name=esc(s.name),image=safe(s.photo);
      return `<article>${image?`<img src="${image}" alt="" loading="lazy">`:''}<h3>${s.linked?`<a href="#fr-shop" data-shop-collection="${name}">${name} →</a>`:name}</h3><p>${esc(s.body||s.description||'')}</p></article>`;
    }).join('')}</div></section>`;
  }
  const v=c.video||{},info=hospVideoInfo(c.video_url),src=safe(info.embedUrl);
  if(f.film!==false&&src){
    const player=info.type==='file'?`<video controls playsinline preload="none" poster="${safe(v.thumbnail)||safe(c.images?.hero)}" src="${src}"></video>`:
      /^https:\/\/(www\.youtube\.com\/embed\/|player\.vimeo\.com\/video\/)[\w-]+$/.test(src)?`<iframe loading="lazy" src="${src}" title="Campaign film" allowfullscreen></iframe>`:'';
    if(player)sections+=`<section class="fashion-block" id="brand-film"><h2>${esc(v.title||'Campaign film')} ${esc(v.runtime||'')}</h2>${player}<p>${esc(v.subtitle||v.body||'')}</p></section>`;
  }

  const links=[['brand-film','Watch film'],['collections','Collections']].filter(([id])=>sections.includes('id="'+id+'"')&&!html.includes('href="#'+id+'"')).map(([id,name])=>`<a href="#${id}">${name}</a>`).join('');
  html=html.replace('<div class="nav-links">',m=>m+links);
  if(retail)html=html.replace('<div id="nav-mob">',m=>m+links);
  else html=html.replace('<div class="menu-space">',m=>links.replaceAll('<a ','<a class="mob-link" ')+m);
  const looks=JSON.stringify(f.shopLooks===false?{}:f.looks||{}).replace(/</g,'\\u003c');
  return html.replace('</head>',()=>style+'</head>').replace(/<footer\b|<\/body>/i,m=>sections+m)
    .replace('</body>',()=>`<script>(${mountFashion.toString()})(${looks})</script></body>`);
}


function retailSections(html,c,tpl,simulation,preview){
  if(simulation||(['boutique-fashion','fashion-retail'].includes(tpl)&&c.theme?.fashion?.track&&c.theme.fashion.musicEnabled!==false))html=html.replace('position:fixed;bottom:0;left:0;right:0;z-index:9999;background:linear-gradient','position:relative;z-index:2;background:linear-gradient');
  if(!['boutique-fashion','fashion-retail','bold-retail','grocery-fmcg','hardware-store'].includes(tpl))return html;
  const safe=value=>{
    try{const url=new URL(value);if(url.protocol==='https:'&&!url.username&&!url.password)return esc(url.href)}catch{}
    return '';
  };
  const blocks=[];
  const add=(label,body)=>{if(body)blocks.push(`<section class="wz-extra"><h2>${label}</h2>${body}</section>`)};
  if(tpl==='boutique-fashion'){
    if(html.includes('data-shop-collection='))html=html.replace('</body>',`<script>
    document.querySelectorAll('[data-shop-collection]').forEach(link=>{
      if(!document.getElementById('drops')){link.removeAttribute('href');return}
      link.addEventListener('click',()=>Array.from(document.querySelectorAll('#wcz-cat-filters .fr-cat'))
        .find(b=>b.dataset.cat===link.dataset.shopCollection.trim())?.click());
    });</script></body>`);
    if(!html.includes('id="drops"'))html=html.replace('Shop now</a>','Get in touch</a>');
    if(!html.includes('id="drops"'))html=html.replace(/<a href="#drops">Drops<\/a>/g,'').replace(/href="#drops"/g,'href="#contact"').replace('Shop the drops','Get in touch');
    if(!html.includes('id="collections"'))html=html.replace(/<a href="#collections">Collections<\/a>/g,'');
  }
  if(['boutique-fashion','fashion-retail'].includes(tpl))html=fashionLayout(html,c,tpl,safe);
  else if(!html.includes('<video')&&c.video_url&&(tpl!=='bold-retail'||!c.theme?.sections||c.theme.sections.includes('video'))){
    const v=hospVideoInfo(c.video_url),src=safe(v.embedUrl);
    if(src&&v.type==='file')add('Campaign film',`<video controls playsinline preload="metadata" poster="${safe(c.video?.thumbnail)}" src="${src}"></video>`);
    else if(/^https:\/\/(www\.youtube\.com\/embed\/|player\.vimeo\.com\/video\/)[\w-]+$/.test(src))
      add('Campaign film',`<iframe src="${src}" title="Campaign film" loading="lazy" allowfullscreen></iframe>`);
  }
  if(c.articles_enabled&&!html.includes('href="/blog"')){
    add('Journal',c.articles.filter(a=>a?.status==='published').slice(0,6).map(a=>preview?
      `<details><summary>${esc(a.title)}</summary><p>${esc(a.excerpt||a.summary||'Open the full article after publishing.')}</p></details>`:
      `<a href="/blog/${encodeURIComponent(a.slug||a.id)}">${esc(a.title)}</a>`).join(''));
  }
  if(c.hours&&!html.includes('class="hours-row'))add('Opening hours',typeof c.hours==='string'?esc(c.hours):buildHoursGridHtml(c.hours));
  if(c.newsletter_enabled&&safe(c.newsletter_url))add('Newsletter',`<a target="_blank" rel="noopener noreferrer" href="${safe(c.newsletter_url)}">Join the mailing list ↗</a>`);
  const style='<style>.wz-extra{max-width:1120px;width:90%;padding:36px 0;margin:auto;border-top:1px solid #8885;order:80}.wz-extra h2{font-size:clamp(24px,4vw,44px);margin:0 0 18px}.wz-extra a,.wz-extra summary{display:block;text-decoration:underline;cursor:pointer;padding:9px 0;color:inherit}.wz-extra video,.wz-extra iframe{width:100%;max-height:70vh;aspect-ratio:16/9;border:0}.wz-extra .hours-row{display:flex;gap:20px;justify-content:space-between;max-width:420px}</style>';
  if(simulation&&html.includes('wcz-products'))html=html.replace(/<div id="wcz-products"/,x=>'<p style="padding:14px;background:#fff3cb;color:#392a04">Demo store · No goods are ordered. The optional US$1 EcoCash test is real. Decline the phone prompt.</p>'+x);
  if(!blocks.length)return html;
  return html.replace(/<section id="contact"|<footer\b|<\/body>/i,m=>style+blocks.join('')+m);
}

function buildSectionOrderHelpers(c, defaultSections, requiredKeys) {
  const required = new Set(requiredKeys || ['hero', 'contact']);
  const sections = (c.theme && Array.isArray(c.theme.sections) && c.theme.sections.length) ?
    c.theme.sections : defaultSections;
  const sectionOn = (key) => required.has(key) || sections.includes(key);
  const orderOf = (key) => {
    const i = sections.indexOf(key);
    if (i !== -1) return i;
    // Not in the saved order. A required section still renders regardless
    // (sectionOn above), so it needs a sane position too -- falling back
    // to 999 pushed it to the very end no matter what, silently landing
    // it after things like Contact even when the owner set Contact last
    // on purpose. Falling back to the template's own default relative
    // position keeps a required-but-unlisted section roughly where it
    // belongs instead of jumping the queue.
    if (required.has(key)) {
      const d = defaultSections.indexOf(key);
      return d === -1 ? 999 : d;
    }
    return 999;
  };
  return { sectionOn, orderOf };
}

function extractFeatured(items) {
  if (!Array.isArray(items) || !items.length) {
    return { sorted: items || [], hasFeatured: false, featuredTag: '' };
  }
  const idx = items.findIndex(item => (item.tag || item.badge || '').trim());
  if (idx < 0) return { sorted: items, hasFeatured: false, featuredTag: '' };
  const featuredTag = (items[idx].tag || items[idx].badge || '').trim();
  const sorted = [items[idx], ...items.filter((_, i) => i !== idx)];
  return { sorted, hasFeatured: true, featuredTag };
}

const FEAT_STAR_SVG = `<svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;

function featBadgeHtml(tag) {
  return `<span class="feat-badge">${FEAT_STAR_SVG}${esc(tag)}</span>`;
}

// --- BOOKING DEPOSIT HELPERS -------------------------------------------------
// Shared by every SLOT_BOOKING_TEMPLATE_IDS template's bookable_services_html
// builder (advisory-firm, beauty-salon, medical-clinic, personal-portfolio,
// creative-studio). `s` is one entry from content.booking_services, saved by
// editor.html's v3state.bookingServices — which since the v1.17 deposit patch
// includes commitment_level ('none'|'deposit'|'full'), deposit_amount, and
// deposit_percent alongside the pre-existing name/price/duration_min fields.
//
// This only computes a DISPLAY estimate for the customer before they book —
// the real, authoritative amount is computed server-side by bookings-worker's
// createSlotBooking() at booking time (never trust a client-side number for
// money owed). If the owner's numbers don't quite resolve here (e.g. a
// percent-based deposit with no price set), we simply show nothing rather
// than guess -- the real error surfaces once they actually try to book.
function svcDepositLabel(s) {
  const level = s && s.commitment_level;
  if (level === 'full') {
    return s.price ? `Full payment (${s.price}) required to book` : 'Full payment required to book';
  }
  if (level === 'deposit') {
    if (s.deposit_amount) return 'Deposit required: $' + s.deposit_amount;
    if (s.deposit_percent && s.price) return `Deposit required: ${s.deposit_percent}% of ${s.price}`;
    if (s.deposit_percent) return `Deposit required: ${s.deposit_percent}%`;
    return 'Deposit required to book';
  }
  return '';
}

// Renders the extra data-* attributes the booking widget JS reads off each
// trigger button, so a customer sees the payment requirement (and the
// widget can collect it) before ever calling the availability API.
function svcDepositAttrs(s) {
  const level = (s && s.commitment_level === 'deposit') || (s && s.commitment_level === 'full') ? s.commitment_level : 'none';
  const depositAmount = s && s.deposit_amount ? esc(String(s.deposit_amount)) : '';
  const depositPercent = s && s.deposit_percent ? esc(String(s.deposit_percent)) : '';
  return `data-commitment-level="${level}" data-deposit-amount="${depositAmount}" data-deposit-percent="${depositPercent}"`;
}

// --- SERVICE BINDING HELPERS ------------------------------------------------

function highlightMain(grid,products,theme){
  if(!theme?.featuredProduct||products[0]?.id!==theme.featuredProduct||!grid)return grid;
  // Keep availability and discount badges intact. No pricing or stock overrides.
  return grid.replace('<div class="wcz-prod-name"',m=>'<div class="wcz-main-label" style="width:fit-content;border-radius:6px;padding:5px 9px;background:#ffedbc;color:#553c06;font:700 10px/1.25 system-ui;letter-spacing:.1em;margin-bottom:7px">★ FEATURED</div>'+m);
}
async function callCommerceSDK(env, products, templateId, contentTheme, ctx) {
  if(env.demoShop)ctx={...ctx,...env.demoShop,addonActive:true,storePaymentsEnabled:true,siteId:"",checkoutApiBase:"https://invalid.invalid"};
  const groups=contentTheme?.productCollections;
  if(groups)products=products.map(p=>typeof groups[p.id]==="string"?{...p,category:groups[p.id].slice(0,80)}:p);
  const resp = await env.COMMERCE_SDK.fetch('https://internal/commerce', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ products, templateId, contentTheme, ctx }),
  });
  if (!resp.ok) throw new Error('commerce-sdk-worker /commerce returned ' + resp.status);
  const sdk=await resp.json();
  sdk.gridHtml=highlightMain(sdk.gridHtml,products,contentTheme);
  return sdk;
}

async function callCommerceCSS(env) {
  const resp = await env.COMMERCE_SDK.fetch('https://internal/css', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!resp.ok) throw new Error('commerce-sdk-worker /css returned ' + resp.status);
  const { css } = await resp.json();
  return css;
}

// --- ADDON GATING (WhatsApp Store) -------------------------------------------

async function checkAddonActive(env, siteId, addonType) {
  if (!env.ORDERS_WORKER) return true;
  try {
    const resp = await env.ORDERS_WORKER.fetch(
      `https://internal/addon-check?site_id=${encodeURIComponent(siteId)}&type=${encodeURIComponent(addonType)}`
    );
    return resp.ok;
  } catch (err) {
    console.error('Addon check failed, failing open:', err);
    return true;
  }
}

// --- STORE PAYMENTS GATING ----------------------------------------------
//
// Unlike checkAddonActive (which fails OPEN — a broken binding shouldn't
// block a free feature), this fails CLOSED: if we can't confirm the owner
// has a verified Paynow connection AND a currently-paid Store Payments
// subscription, "Pay online" simply doesn't render. WhatsApp ordering is
// completely unaffected either way — this only ever gates the extra
// "Pay online" button/modal on top of it.
//
// FIXED (Aug 2026): this previously checked ONLY merchant_credentials.
// status='verified' -- meaning once a merchant connected Paynow once,
// "Pay online" stayed live permanently, regardless of whether the actual
// $20/month store_payments_subscriptions billing record was ever renewed,
// lapsed, or was cancelled. Confirmed via grep before writing this fix:
// store_payments_subscriptions was referenced NOWHERE outside the
// payments worker -- not here, not in renewal-cron's sweep. This wasn't
// trial-specific; it affected every Store Payments customer. Checked
// real data before deploying this: two sites (both Lenni's own demo
// sites) had zero subscription row at all, which this stricter check
// would have broken -- gave them an explicit billing_exempt=1 row first,
// matching the column's own intended purpose, rather than let the fix
// regress a real demo.
async function checkStorePaymentsEnabled(env, siteId) {
  if (!env.DB || !siteId) return false;
  try {
    const row = await env.DB.prepare(
      "SELECT status FROM merchant_credentials WHERE site_id = ?1"
    ).bind(siteId).first();
    if (!row || row.status !== 'verified') return false;

    const sub = await env.DB.prepare(
      "SELECT status, billing_exempt, current_period_end FROM store_payments_subscriptions WHERE site_id = ?1"
    ).bind(siteId).first();
    if (!sub) return false; // verified Paynow but never actually subscribed -- fail closed
    if (sub.billing_exempt) return true;
    if (sub.status !== 'active') return false;
    const now = Math.floor(Date.now() / 1000);
    if (!sub.current_period_end || Number(sub.current_period_end) <= now) return false;
    return true;
  } catch (err) {
    console.error('Store Payments check failed, failing closed:', err);
    return false;
  }
}

// --- NORMALIZED PRODUCTS ADAPTER (Store Payments) ---------------------------
//
// Reads the normalized `products` / `variant_options` / `product_variants`
// tables (added for Store Payments) and flattens them into the exact legacy
// shape the Commerce SDK already expects (the same shape as the old
// content.content.products JSON blob):
//   { id, name, description, price:"$65", price_was, category, stock,
//     badge, image, images:[], colors:[{name,hex}], variants:[...],
//     details:[], specs:{} }
//
// This is purely additive and safe to call on every render:
//   - If a site has no rows in `products` yet (not migrated / no Store
//     Payments activity), it returns null and callers fall back to
//     c.products (the legacy JSON) unchanged. Nothing breaks for
//     un-migrated sites.
//   - variant_options + product_variants are folded back into a flat
//     `variants` list (size-like values) and `colors` list, matching what
//     buildColorPicker/buildVariantPicker already read today. This keeps
//     display working immediately; true SKU-level (price/stock per exact
//     combo) picking is a separate SDK upgrade, not part of this adapter.
//
// Money: base_price + price_delta (from the cheapest active variant, if
// has_variants) is formatted back into a "$65" style string since every
// downstream renderer (card, drawer, WA templates) expects a display
// string, not a number — same convention the legacy JSON always used.

function formatPriceUSD(n) {
  if (n === null || n === undefined || isNaN(n)) return '';
  const rounded = Math.round(n * 100) / 100;
  return '$' + (Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2));
}

async function fetchNormalizedProducts(env, siteId) {
  if (!env.DB || !siteId) return null;
  try {
    const { results: rows } = await env.DB.prepare(
      `SELECT id, name, description, product_type, base_price, currency,
              image_url, has_variants, stock, status
       FROM products
       WHERE site_id = ?1 AND status = 'active'
       ORDER BY position ASC, created_at ASC`
    ).bind(siteId).all();

    if (!rows || !rows.length) return null; // not migrated for this site — fall back to legacy JSON

    const productIds = rows.map(r => r.id);
    const placeholders = productIds.map(() => '?').join(',');

    const { results: optionRows } = await env.DB.prepare(
      `SELECT id, product_id, option_name, position FROM variant_options
       WHERE product_id IN (${placeholders}) ORDER BY position ASC`
    ).bind(...productIds).all();

    const { results: variantRows } = await env.DB.prepare(
      `SELECT id, product_id, sku, option_values, price_delta, stock, status
       FROM product_variants
       WHERE product_id IN (${placeholders}) AND status = 'active'`
    ).bind(...productIds).all();

    const optionsByProduct = {};
    for (const o of (optionRows || [])) {
      (optionsByProduct[o.product_id] = optionsByProduct[o.product_id] || []).push(o);
    }
    const variantsByProduct = {};
    for (const v of (variantRows || [])) {
      (variantsByProduct[v.product_id] = variantsByProduct[v.product_id] || []).push(v);
    }

    return rows.map(p => {
      const variants = variantsByProduct[p.id] || [];

      let sizeValues = [];
      let colorValues = [];
      let minPrice = p.base_price;
      let anyInStock = p.has_variants ? false : ((p.stock || 0) > 0);

      if (p.has_variants && variants.length) {
        const sizeSet = new Set();
        const colorSet = new Set();
        for (const v of variants) {
          let ov = {};
          try { ov = JSON.parse(v.option_values || '{}'); } catch (e) { ov = {}; }
          if (ov.Size) sizeSet.add(ov.Size);
          if (ov.Color) colorSet.add(ov.Color);
          const vPrice = p.base_price + (v.price_delta || 0);
          if (minPrice === null || vPrice < minPrice) minPrice = vPrice;
          if ((v.stock || 0) > 0) anyInStock = true;
        }
        sizeValues = [...sizeSet];
        colorValues = [...colorSet];
      }

      return {
        id: p.id,
        name: p.name || '',
        description: p.description || '',
        details: [],
        specs: {},
        price: formatPriceUSD(minPrice),
        price_was: '',
        category: '',
        stock: anyInStock ? 'in' : 'out',
        _available:p.stock,
        badge: '',
        image: p.image_url || '',
        images: p.image_url ? [p.image_url] : [],
        colors: colorValues.map(name => ({ name, hex: '#ccc' })), // no stored hex yet in variant_options; swatches render neutral until a colour-hex field is added
        variants: sizeValues,
        // Not consumed by the SDK yet — carried through for the upcoming
        // SKU-aware picker (Phase: variant matrix upgrade) so the adapter
        // doesn't need to change shape again when that lands.
        _variantMatrix: p.has_variants ? variants.map(v => {
          let ov = {};
          try { ov = JSON.parse(v.option_values || '{}'); } catch (e) { ov = {}; }
          return {
            variant_id: v.id,
            sku: v.sku,
            option_values: ov,
            price: formatPriceUSD(p.base_price + (v.price_delta || 0)),
            stock: v.stock || 0,
          };
        }) : null,
        product_type: p.product_type || 'physical',
      };
    });
  } catch (err) {
    console.error('fetchNormalizedProducts failed, falling back to legacy content.products:', err);
    return null;
  }
}

async function getStoreProducts(env, siteId, legacyProducts,theme) {
  const normalized = await fetchNormalizedProducts(env, siteId);
  const items=normalized || (Array.isArray(legacyProducts) ? legacyProducts : []);
  const order=Array.isArray(theme?.productOrder)?theme.productOrder:[];
  if(!order.length&&!theme?.featuredProduct)return items;
  const rank=new Map(order.map((id,i)=>[id,i]));
  if(theme?.featuredProduct)rank.set(theme.featuredProduct,-1);
  return [...items].sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
}

// =============================================================================
// UNIVERSAL COMMERCE SDK
// =============================================================================

const RENDERERS = {

  fashion: {
    gridCols: { mobile: 2, tablet: 3, desktop: 3 },
    cardAspect: '3/4',
    cardShowPrice: 'below',
    cardShowSpecs: false,
    cardShowStock: false,
    cardHoverEffect: 'quickview',
    drawerImageLayout: 'stack',
    drawerShowDetails: true,
    drawerShowSpecs: false,
    drawerShowRelated: true,
    drawerPricePos: 'below-name',
    variantLabel: 'Size',
    variantStyle: 'pill',
    colorLabel: 'Colour',
    colorStyle: 'swatch',
    showColorName: true,
    showQuantity: false,
    showIngredients: false,
    showWarranty: false,
    waTemplate: 'Hi {biz}, I would like to order:\n\u2022 {name}\n  Colour: {color}\n  Size: {variant}\n  Price: {price}\n\nPlease confirm availability.',
    waTemplateNoVar: 'Hi {biz}, I would like to order:\n\u2022 {name}\n  Price: {price}\n\nPlease confirm availability.',
    badges: {
      new: { label: 'New', bg: '#0e0e0e', color: '#fff' },
      sale: { label: 'Sale', bg: '#b8956a', color: '#fff' },
      out: { label: 'Sold out', bg: '#b8b0a8', color: '#fff' },
    },
    specsLabel: 'Details',
  },

  hardware: {
    gridCols: { mobile: 2, tablet: 3, desktop: 4 },
    cardAspect: '1/1',
    cardShowPrice: 'overlay',
    cardShowSpecs: true,
    cardShowStock: true,
    cardHoverEffect: 'zoom',
    drawerImageLayout: 'thumbs',
    drawerShowDetails: false,
    drawerShowSpecs: true,
    drawerShowRelated: true,
    drawerPricePos: 'top',
    variantLabel: 'Size / Dimension',
    variantStyle: 'pill',
    colorLabel: 'Finish',
    colorStyle: 'text-pill',
    showColorName: false,
    showQuantity: true,
    showIngredients: false,
    showWarranty: false,
    waTemplate: 'Hi {biz}, I would like to order:\n\u2022 {name}\n  Finish: {color}\n  Size: {variant}\n  Qty: {qty}\n  Price: {price}\n\nPlease confirm stock and delivery.',
    waTemplateNoVar: 'Hi {biz}, I would like to order:\n\u2022 {name}\n  Qty: {qty}\n  Price: {price}\n\nPlease confirm stock and delivery.',
    badges: {
      new: { label: 'New', bg: '#1a56db', color: '#fff' },
      sale: { label: 'Special', bg: '#ea580c', color: '#fff' },
      out: { label: 'Out of Stock', bg: '#6b7280', color: '#fff' },
    },
    specsLabel: 'Specifications',
  },

  grocery: {
    gridCols: { mobile: 2, tablet: 3, desktop: 4 },
    cardAspect: '1/1',
    cardShowPrice: 'prominent',
    cardShowSpecs: false,
    cardShowStock: true,
    cardHoverEffect: 'addbutton',
    drawerImageLayout: 'single',
    drawerShowDetails: true,
    drawerShowSpecs: false,
    drawerShowRelated: true,
    drawerPricePos: 'top',
    variantLabel: 'Pack size',
    variantStyle: 'pill',
    colorLabel: '',
    colorStyle: 'none',
    showColorName: false,
    showQuantity: true,
    showIngredients: true,
    showWarranty: false,
    waTemplate: 'Hi {biz}, I would like to order:\n\u2022 {name} ({variant})\n  Qty: {qty}\n  Price: {price} each\n\nPlease confirm availability.',
    waTemplateNoVar: 'Hi {biz}, I would like to order:\n\u2022 {name}\n  Qty: {qty}\n  Price: {price} each\n\nPlease confirm availability.',
    badges: {
      new: { label: 'New', bg: '#16a34a', color: '#fff' },
      sale: { label: 'Special', bg: '#ea580c', color: '#fff' },
      out: { label: 'Unavailable', bg: '#6b7280', color: '#fff' },
      fresh: { label: 'Fresh Today', bg: '#16a34a', color: '#fff' },
    },
    specsLabel: 'Nutritional Info',
  },

  beauty: {
    gridCols: { mobile: 2, tablet: 3, desktop: 3 },
    cardAspect: '3/4',
    cardShowPrice: 'below',
    cardShowSpecs: false,
    cardShowStock: false,
    cardHoverEffect: 'quickview',
    drawerImageLayout: 'stack',
    drawerShowDetails: true,
    drawerShowSpecs: false,
    drawerShowRelated: true,
    drawerPricePos: 'below-name',
    variantLabel: 'Size',
    variantStyle: 'pill',
    colorLabel: 'Shade',
    colorStyle: 'swatch',
    showColorName: true,
    showQuantity: false,
    showIngredients: true,
    showWarranty: false,
    waTemplate: 'Hi {biz}, I would like to order:\n\u2022 {name}\n  Shade: {color}\n  Size: {variant}\n  Price: {price}\n\nPlease confirm availability.',
    waTemplateNoVar: 'Hi {biz}, I would like to order:\n\u2022 {name}\n  Price: {price}\n\nPlease confirm availability.',
    badges: {
      new: { label: 'New', bg: '#0e0e0e', color: '#fff' },
      sale: { label: 'On Sale', bg: '#c96a7e', color: '#fff' },
      out: { label: 'Sold out', bg: '#b8b0a8', color: '#fff' },
      bestseller: { label: 'Best Seller', bg: '#b8956a', color: '#fff' },
    },
    specsLabel: 'Ingredients',
  },

  electronics: {
    gridCols: { mobile: 1, tablet: 2, desktop: 3 },
    cardAspect: '4/3',
    cardShowPrice: 'prominent',
    cardShowSpecs: true,
    cardShowStock: true,
    cardHoverEffect: 'zoom',
    drawerImageLayout: 'thumbs',
    drawerShowDetails: false,
    drawerShowSpecs: true,
    drawerShowRelated: true,
    drawerPricePos: 'top',
    variantLabel: 'Configuration',
    variantStyle: 'pill',
    colorLabel: 'Colour',
    colorStyle: 'text-pill',
    showColorName: false,
    showQuantity: false,
    showIngredients: false,
    showWarranty: true,
    waTemplate: 'Hi {biz}, I would like to enquire about:\n\u2022 {name}\n  Config: {variant}\n  Colour: {color}\n  Price: {price}\n\nPlease confirm availability and warranty.',
    waTemplateNoVar: 'Hi {biz}, I would like to enquire about:\n\u2022 {name}\n  Price: {price}\n\nPlease confirm availability and warranty.',
    badges: {
      new: { label: 'New', bg: '#1a56db', color: '#fff' },
      sale: { label: 'Deal', bg: '#ea580c', color: '#fff' },
      out: { label: 'Sold Out', bg: '#6b7280', color: '#fff' },
      warranty: { label: '1yr Warranty', bg: '#16a34a', color: '#fff' },
    },
    specsLabel: 'Specifications',
  },
};

const TEMPLATE_RENDERER_MAP = {
  'fashion-retail': 'fashion',
  'boutique-fashion': 'fashion',
  'boutique': 'fashion',
  'grocery-fmcg': 'grocery',
  'grocery': 'grocery',
  'hardware-store': 'hardware',
  'hardware': 'hardware',
  'beauty-salon': 'beauty',
  'electronics': 'electronics',
};

function resolveRenderer(templateId, contentTheme) {
  if (contentTheme && contentTheme.shop_renderer && RENDERERS[contentTheme.shop_renderer]) {
    return RENDERERS[contentTheme.shop_renderer];
  }
  const key = TEMPLATE_RENDERER_MAP[templateId];
  if (key && RENDERERS[key]) return RENDERERS[key];
  return RENDERERS.fashion;
}

function _esc(s) {
  if (!s) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildBadgeHtml(product, renderer) {
  const isOut = (product.stock || '').toLowerCase() === 'out';
  const badgeKey = (product.badge || product.tag || '').toLowerCase();
  if (isOut) {
    const b = renderer.badges.out;
    return `<div class="wcz-prod-badge" style="background:${b.bg};color:${b.color}">${_esc(b.label)}</div>`;
  }
  if (badgeKey && renderer.badges[badgeKey]) {
    const b = renderer.badges[badgeKey];
    return `<div class="wcz-prod-badge wcz-prod-badge-${badgeKey}" style="background:${b.bg};color:${b.color}">${_esc(b.label)}</div>`;
  }
  if (product.price_was && renderer.badges.sale) {
    const b = renderer.badges.sale;
    return `<div class="wcz-prod-badge wcz-prod-badge-sale" style="background:${b.bg};color:${b.color}">${_esc(b.label)}</div>`;
  }
  return '';
}

function buildCardSwatchesHtml(colors, renderer) {
  if (!Array.isArray(colors) || !colors.length) return '';
  if (renderer.colorStyle === 'none') return '';
  const swatches = colors.slice(0, 5).map(col => {
    if (renderer.colorStyle === 'swatch') {
      return `<span class="wcz-prod-swatch" style="background:${_esc(col.hex || col.color || '#ccc')}" title="${_esc(col.name || '')}"></span>`;
    }
    return `<span class="wcz-prod-swatch wcz-prod-swatch-text" title="${_esc(col.name || '')}">${_esc((col.name || '').substring(0, 1))}</span>`;
  }).join('');
  return `<div class="wcz-prod-swatches">${swatches}</div>`;
}

function buildCardSpecsHtml(product) {
  const specs = product.specs;
  if (!specs || typeof specs !== 'object') return '';
  const entries = Object.entries(specs).slice(0, 2);
  if (!entries.length) return '';
  return `<div class="wcz-prod-card-specs">${entries.map(([k, v]) =>
    `<span class="wcz-prod-spec-chip">${_esc(String(v))}</span>`
  ).join('')}</div>`;
}

function buildCardStockHtml(product) {
  const isOut = (product.stock || '').toLowerCase() === 'out';
  if (isOut) return `<div class="wcz-prod-stock wcz-prod-stock-out">Out of stock</div>`;
  return `<div class="wcz-prod-stock wcz-prod-stock-in">In stock</div>`;
}

function buildProductCard(product, renderer, ctx, addonActive) {
  const isOut = (product.stock || '').toLowerCase() === 'out';
  const name = product.name || product.title || '';
  const price = product.price || '';
  const priceWas = product.price_was || '';
  const cat = (product.category || '').trim();
  const primaryImg = product.image || product.photo || '';
  const allImgs = Array.isArray(product.images) && product.images.length ?
    product.images : primaryImg ? [primaryImg] : [];

  const photoEl = primaryImg ?
    `<img src="${_esc(primaryImg)}" alt="${_esc(name)}" loading="lazy">` :
    `<div class="wcz-prod-photo-ph"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="m3 9 3-3 4 4 4-4 4 4"/><circle cx="7.5" cy="7.5" r="1"/></svg></div>`;

  const stockOverlay = isOut ?
    `<div class="wcz-prod-stock-overlay">${_esc(renderer.badges.out?.label || 'Out of stock')}</div>` :
    '';

  const badgeHtml = buildBadgeHtml(product, renderer);

  let priceHtml = '';
  if (renderer.cardShowPrice === 'overlay') {
    priceHtml = price ? `<div class="wcz-prod-price-overlay">${_esc(price)}</div>` : '';
  } else if (renderer.cardShowPrice === 'prominent') {
    priceHtml = price ?
      `<div class="wcz-prod-price wcz-prod-price-prominent">${_esc(price)}${priceWas ? `<span class="wcz-prod-price-old">${_esc(priceWas)}</span>` : ''}</div>` :
      '';
  } else {
    priceHtml = price ?
      `<div class="wcz-prod-price">${_esc(price)}${priceWas ? `<span class="wcz-prod-price-old">${_esc(priceWas)}</span>` : ''}</div>` :
      '';
  }

  const cardSpecsHtml = renderer.cardShowSpecs ? buildCardSpecsHtml(product) : '';
  const swatchHtml = buildCardSwatchesHtml(product.colors || [], renderer);

  const qvPayload = {
    id: product.id || '', name, price, price_was: priceWas, category: cat,
    description: product.description || product.body || '',
    details: Array.isArray(product.details) ? product.details : [],
    specs: (typeof product.specs === 'object' && product.specs) ? product.specs : {},
    images: allImgs,
    colors: Array.isArray(product.colors) ? product.colors : [],
    variants: Array.isArray(product.variants) ? product.variants : [],
    stock: product.stock || 'in', badge: product.badge || product.tag || '',
    warranty: product.warranty || '',
  };

  const sn = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const sp = price.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  let addBtn = '';
  if (addonActive !== false) {
    addBtn = isOut ?
      `<button class="wcz-add-btn" disabled>Sold out</button>` :
      `<button class="wcz-add-btn" onclick="wczAddToOrder({name:'${sn}',price:'${sp}'},this)">+ Add to cart</button>`;
  }

  return `<div class="wcz-prod-card" data-cat="${_esc(cat)}" data-id="${_esc(product.id || '')}" data-qv="${_esc(JSON.stringify(qvPayload))}" onclick="wczOpenProduct(this)">
  <div class="wcz-prod-photo" style="aspect-ratio:${renderer.cardAspect}">
    ${photoEl}
    ${badgeHtml}
    ${stockOverlay}
    ${renderer.cardShowPrice === 'overlay' ? priceHtml : ''}
  </div>
  <div class="wcz-prod-info">
    <div class="wcz-prod-name">${_esc(name)}</div>
    ${renderer.cardShowPrice !== 'overlay' ? priceHtml : ''}
    ${cardSpecsHtml}
    ${swatchHtml ? `<div class="wcz-prod-swatches" onclick="event.stopPropagation()">${swatchHtml}</div>` : ''}
    ${addBtn ? `<div onclick="event.stopPropagation()">${addBtn}</div>` : ''}
  </div>
</div>`;
}

function buildGridHtml(products, renderer, ctx, addonActive) {
  if (!products.length) {
    return `<div class="wcz-prod-empty"><p>No products yet -- check back soon.</p></div>`;
  }
  const cards = products.map(p => buildProductCard(p, renderer, ctx, addonActive)).join('\n');
  return `<div class="wcz-prod-grid">${cards}</div>`;
}

function buildFilterHtml(products) {
  const cats = [...new Set(
    products.map(p => (p.category || '').trim()).filter(Boolean)
  )];
  return cats.map(cat =>
    `<button class="fr-cat" data-cat="${_esc(cat)}">${_esc(cat)}</button>`
  ).join('');
}

function buildDrawerImagesHtml(renderer) {
  if (renderer.drawerImageLayout === 'thumbs') {
    return `<div class="wcz-qv-imgs wcz-qv-imgs-thumbs">
  <div class="wcz-qv-main-img" id="wcz-qv-main">
    <div class="wcz-qv-img active" id="wcz-qv-img-0"></div>
    <button class="wcz-qv-arr wcz-qv-arr-prev" id="wcz-qv-prev" aria-label="Previous">&#8249;</button>
    <button class="wcz-qv-arr wcz-qv-arr-next" id="wcz-qv-next" aria-label="Next">&#8250;</button>
  </div>
  <div class="wcz-qv-thumbstrip" id="wcz-qv-thumbs"></div>
</div>`;
  }
  if (renderer.drawerImageLayout === 'single') {
    return `<div class="wcz-qv-imgs wcz-qv-imgs-single">
  <div class="wcz-qv-img active" id="wcz-qv-img-0"></div>
</div>`;
  }
  return `<div class="wcz-qv-imgs wcz-qv-imgs-stack">
  <div class="wcz-qv-img active" id="wcz-qv-img-0"></div>
  <button class="wcz-qv-arr wcz-qv-arr-prev" id="wcz-qv-prev" aria-label="Previous">&#8249;</button>
  <button class="wcz-qv-arr wcz-qv-arr-next" id="wcz-qv-next" aria-label="Next">&#8250;</button>
  <div class="wcz-qv-dots" id="wcz-qv-dots"></div>
</div>`;
}

function buildDrawerHtml(renderer, addonActive) {
  const hasQty = renderer.showQuantity;
  const hasSpecs = renderer.drawerShowSpecs;
  const hasDetail = renderer.drawerShowDetails;
  const priceTop = renderer.drawerPricePos === 'top';

  const actionsHtml = addonActive === false ?
    `<p class="wcz-qv-note">Contact us directly to enquire about this item.</p>` :
    `<div class="wcz-qv-actions">
    <button class="wcz-qv-btn-cart" id="wcz-qv-add-cart">
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
      Add to cart
    </button>
    <a class="wcz-qv-btn-buynow" id="wcz-qv-wa" href="#" target="_blank" rel="noopener">
      <svg viewBox="0 0 24 24" width="15" height="15" fill="#fff" stroke="none"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>
      Buy now
    </a>
  </div>
  <p class="wcz-qv-note">We confirm availability and arrange delivery via WhatsApp.</p>`;

  return `<button class="wcz-qv-close" id="wcz-qv-close" aria-label="Close">&#x2715;</button>

${buildDrawerImagesHtml(renderer)}

<div class="wcz-qv-body">
  <div class="wcz-qv-cat" id="wcz-qv-cat"></div>
  <h2 class="wcz-qv-name" id="wcz-qv-name"></h2>

  ${priceTop ? `<div class="wcz-qv-price-row" id="wcz-qv-price-row">
    <span class="wcz-qv-price" id="wcz-qv-price"></span>
    <span class="wcz-qv-price-was" id="wcz-qv-was"></span>
  </div>` : ''}

  <p class="wcz-qv-desc" id="wcz-qv-desc"></p>

  ${!priceTop ? `<div class="wcz-qv-price-row" id="wcz-qv-price-row">
    <span class="wcz-qv-price" id="wcz-qv-price"></span>
    <span class="wcz-qv-price-was" id="wcz-qv-was"></span>
  </div>` : ''}

  <div id="wcz-qv-colors-wrap" style="display:none">
    <div class="wcz-qv-label">${_esc(renderer.colorLabel || 'Colour')}<span class="wcz-qv-color-name" id="wcz-qv-color-name"></span></div>
    <div class="wcz-qv-colors" id="wcz-qv-colors"></div>
  </div>

  <div id="wcz-qv-variants-wrap" style="display:none">
    <div class="wcz-qv-label">${_esc(renderer.variantLabel || 'Size')}</div>
    <div class="wcz-qv-sizes" id="wcz-qv-sizes"></div>
  </div>

  ${hasQty ? `<div class="wcz-qv-qty-wrap" id="wcz-qv-qty-wrap" style="display:none">
    <div class="wcz-qv-label">Quantity</div>
    <div class="wcz-qv-qty-row">
      <button class="wcz-qv-qty-btn" id="wcz-qty-minus" aria-label="Decrease">&#8722;</button>
      <span class="wcz-qv-qty-val" id="wcz-qty-val">1</span>
      <button class="wcz-qv-qty-btn" id="wcz-qty-plus" aria-label="Increase">&#43;</button>
    </div>
  </div>` : ''}

  ${hasDetail ? `<div id="wcz-qv-details-wrap" style="display:none">
    <div class="wcz-qv-label">${_esc(renderer.specsLabel || 'Details')}</div>
    <ul class="wcz-qv-details" id="wcz-qv-details"></ul>
  </div>` : ''}

  ${hasSpecs ? `<div id="wcz-qv-specs-wrap" style="display:none">
    <div class="wcz-qv-label">${_esc(renderer.specsLabel || 'Specifications')}</div>
    <table class="wcz-qv-specs-table" id="wcz-qv-specs"></table>
  </div>` : ''}

  ${renderer.showWarranty ? `<div id="wcz-qv-warranty-wrap" style="display:none">
    <div class="wcz-qv-label">Warranty</div>
    <div class="wcz-qv-warranty" id="wcz-qv-warranty"></div>
  </div>` : ''}

  <div id="wcz-qv-related-wrap" style="display:none">
    <div class="wcz-qv-label">You might also like</div>
    <div class="wcz-qv-related" id="wcz-qv-related"></div>
  </div>

  ${actionsHtml}
</div>`;
}

function buildLightboxHtml() {
  return `<div id="wcz-lb" role="dialog" aria-modal="true" aria-label="Image viewer">
  <button class="wcz-lb-close" id="wcz-lb-close" aria-label="Close">&#x2715;</button>
  <button class="wcz-lb-arr wcz-lb-prev" id="wcz-lb-prev" aria-label="Previous">&#8249;</button>
  <div class="wcz-lb-stage" id="wcz-lb-stage">
    <img id="wcz-lb-img" src="" alt="">
  </div>
  <button class="wcz-lb-arr wcz-lb-next" id="wcz-lb-next" aria-label="Next">&#8250;</button>
  <div class="wcz-lb-footer">
    <div class="wcz-lb-thumbs" id="wcz-lb-thumbs"></div>
    <div class="wcz-lb-count" id="wcz-lb-count"></div>
  </div>
</div>
<div id="wcz-lb-overlay"></div>`;
}

function buildCartBarHtml() {
  return `<button class="wcz-order-fab" id="wcz-order-fab" onclick="wczCartToggle()">
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
  My order <span class="wcz-order-count" id="wcz-order-count">0</span>
</button>
<div class="wcz-order-panel" id="wcz-order-panel">
  <div class="wcz-order-hdr">
    <span>Your order</span>
    <button class="wcz-order-hdr-close" onclick="wczCartToggle()">&#x2715;</button>
  </div>
  <div class="wcz-order-items" id="wcz-order-items">
    <div class="wcz-order-empty">Your order is empty.<br>Add items to get started.</div>
  </div>
  <div class="wcz-order-total" id="wcz-order-total" style="display:none"></div>
  <div class="wcz-order-actions">
    <button class="wcz-order-clear" onclick="wczCartClear()">Clear</button>
    <a class="wcz-order-send" id="wcz-order-send" href="#" target="_blank" rel="noopener">Send on WhatsApp &#x1F4AC;</a>
  </div>
</div>`;
}

function buildWaFabHtml(ctx) {
  if (!ctx.waNum) return '';
  const msg = encodeURIComponent(`Hello ${ctx.bizName || ''}, I have an enquiry.`);
  return `<a class="wcz-wa-fab" id="wcz-wa-fab" href="https://wa.me/${_esc(ctx.waNum)}?text=${msg}" target="_blank" rel="noopener" aria-label="WhatsApp enquiry">
  <div class="wcz-wa-fab-pulse"></div>
  <svg viewBox="0 0 24 24" width="26" height="26" fill="#fff" stroke="none"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>
</a>`;
}

function buildProductScript(products, renderer, ctx, addonActive) {
  const productsJson = JSON.stringify(products);
  const rendererJson = JSON.stringify({
    colorStyle: renderer.colorStyle,
    showColorName: renderer.showColorName,
    colorLabel: renderer.colorLabel,
    variantLabel: renderer.variantLabel,
    showQuantity: renderer.showQuantity,
    drawerShowSpecs: renderer.drawerShowSpecs,
    drawerShowDetails: renderer.drawerShowDetails,
    drawerShowRelated: renderer.drawerShowRelated,
    showWarranty: renderer.showWarranty,
    drawerImageLayout: renderer.drawerImageLayout,
    waTemplate: renderer.waTemplate,
    waTemplateNoVar: renderer.waTemplateNoVar,
  });

  const waNum = (ctx.waNum || '').replace(/'/g, "\\'");
  const bizName = (ctx.bizName || '').replace(/'/g, "\\'");

  const cartBarHtml = addonActive === false ? '' :
    `<button class="wcz-order-fab" id="wcz-order-fab" onclick="wczCartToggle()"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg> My order <span class="wcz-order-count" id="wcz-order-count">0</span></button><div class="wcz-order-panel" id="wcz-order-panel"><div class="wcz-order-hdr"><span>Your order</span><button class="wcz-order-hdr-close" onclick="wczCartToggle()">&#x2715;</button></div><div class="wcz-order-items" id="wcz-order-items"><div class="wcz-order-empty">Your order is empty.<br>Add items to get started.</div></div><div class="wcz-order-total" id="wcz-order-total" style="display:none"></div><div class="wcz-order-actions"><button class="wcz-order-clear" onclick="wczCartClear()">Clear</button><a class="wcz-order-send" id="wcz-order-send" href="#" target="_blank" rel="noopener">Send on WhatsApp &#x1F4AC;</a></div></div>`;

  const waFabHtml = (addonActive !== false && waNum) ?
    `<a class="wcz-wa-fab" id="wcz-wa-fab" href="https://wa.me/${waNum}?text=${encodeURIComponent('Hello ' + bizName + ', I have an enquiry.')}" target="_blank" rel="noopener" aria-label="WhatsApp enquiry"><div class="wcz-wa-fab-pulse"></div><svg viewBox="0 0 24 24" width="26" height="26" fill="#fff" stroke="none"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg></a>` :
    '';

  return `<script>
(function(){
'use strict';

var WCZ_PRODUCTS = ${productsJson};
var WCZ_R        = ${rendererJson};
var WCZ_WA       = '${waNum}';
var WCZ_BIZ      = '${bizName}';
var WCZ_ADDON_ACTIVE = ${addonActive === false ? 'false' : 'true'};

(function injectUI(){
  if (${JSON.stringify(cartBarHtml)} && !document.getElementById('wcz-order-fab')) {
    var wrap = document.createElement('div');
    wrap.innerHTML = ${JSON.stringify(cartBarHtml)};
    while (wrap.firstChild) document.body.appendChild(wrap.firstChild);
  }
  if (${JSON.stringify(waFabHtml)} && !document.getElementById('wcz-wa-fab')) {
    var wafWrap = document.createElement('div');
    wafWrap.innerHTML = ${JSON.stringify(waFabHtml)};
    while (wafWrap.firstChild) document.body.appendChild(wafWrap.firstChild);
  }
})();

var _cart = [];

function cartParsePrice(p) {
  if (!p) return null;
  var m = String(p).match(/[\\d.,]+/);
  return m ? parseFloat(m[0].replace(/,/g, '')) : null;
}
function cartCurrencySymbol(p) {
  var m = String(p || '').match(/^[^\\d\\s]+/);
  return m ? m[0] : '$';
}

function cartBuildWaMsg() {
  if (!_cart.length || !WCZ_WA) return '#';
  var lines = _cart.map(function(item) {
    var line = '\\u2022 ' + item.qty + '\\xd7 ' + item.name;
    if (item.color)   line += ' \\u2014 ' + item.color;
    if (item.variant) line += ' / ' + item.variant;
    if (item.price)   line += ' (' + item.price + ')';
    return line;
  });
  var msg = 'Hello ' + WCZ_BIZ + ', I would like to order:\\n' + lines.join('\\n');
  var allNum = _cart.every(function(i) { return cartParsePrice(i.price) !== null; });
  if (allNum && _cart[0].price) {
    var sym = cartCurrencySymbol(_cart[0].price);
    var tot = _cart.reduce(function(a, i) { return a + (cartParsePrice(i.price) * i.qty); }, 0);
    msg += '\\n\\nTotal: ' + sym + tot.toFixed(2);
  }
  msg += '\\n\\nPlease confirm availability and payment details.';
  return 'https://wa.me/' + WCZ_WA + '?text=' + encodeURIComponent(msg);
}

function cartRender() {
  var cnt = _cart.reduce(function(a, b) { return a + b.qty; }, 0);

  var fab      = document.getElementById('wcz-order-fab');
  var fabCount = document.getElementById('wcz-order-count');
  if (fab) fab.style.display = cnt > 0 ? 'flex' : 'none';
  if (fabCount) fabCount.textContent = cnt;

  var navBtn   = document.getElementById('wcz-nav-cart');
  var navLabel = document.getElementById('wcz-nav-cart-label');
  var navBadge = document.getElementById('wcz-nav-cart-count');
  if (navBtn) {
    navBtn.classList.toggle('wcz-nav-cart-active', cnt > 0);
    if (navLabel) navLabel.textContent = cnt > 0 ? 'My order' : 'Order online';
    if (navBadge) { navBadge.textContent = cnt; navBadge.style.display = cnt > 0 ? 'inline-flex' : 'none'; }
  }

  var itemsEl = document.getElementById('wcz-order-items');
  var totalEl = document.getElementById('wcz-order-total');
  var sendEl  = document.getElementById('wcz-order-send');

  if (!itemsEl) return;
  if (!_cart.length) {
    itemsEl.innerHTML = '<div class="wcz-order-empty">Your order is empty.<br>Add items to get started.</div>';
    if (totalEl) totalEl.style.display = 'none';
    if (sendEl)  sendEl.href = '#';
    return;
  }

  itemsEl.innerHTML = _cart.map(function(item, idx) {
    var meta = '';
    if (item.color)   meta += '<span class="wcz-order-meta">' + item.color + '</span>';
    if (item.variant) meta += '<span class="wcz-order-meta">' + item.variant + '</span>';
    return '<div class="wcz-order-row">'
      + '<div class="wcz-order-row-info">'
      +   '<span class="wcz-order-row-name">' + item.name + '</span>'
      +   (meta ? '<div class="wcz-order-row-meta">' + meta + '</div>' : '')
      +   (item.price ? '<span class="wcz-order-row-price">' + item.price + '</span>' : '')
      + '</div>'
      + '<div class="wcz-order-qty">'
      +   '<button onclick="wczCartQ(' + idx + ',-1)" aria-label="Decrease">\\u2212</button>'
      +   '<span>' + item.qty + '</span>'
      +   '<button onclick="wczCartQ(' + idx + ',1)" aria-label="Increase">+</button>'
      + '</div>'
      + '</div>';
  }).join('');

  var allNum = _cart.every(function(i) { return cartParsePrice(i.price) !== null; });
  if (allNum && totalEl && _cart[0].price) {
    var sym = cartCurrencySymbol(_cart[0].price);
    var tot = _cart.reduce(function(a, i) { return a + (cartParsePrice(i.price) * i.qty); }, 0);
    totalEl.style.display = 'flex';
    totalEl.innerHTML = '<span>Total</span><span>' + sym + tot.toFixed(2) + '</span>';
  } else if (totalEl) {
    totalEl.style.display = 'none';
  }
  if (sendEl) sendEl.href = cartBuildWaMsg();
}

window.wczCartAdd = function(name, price, color, variant, qty) {
  if (!WCZ_ADDON_ACTIVE) return;
  var key = name + '|' + (color || '') + '|' + (variant || '');
  var ex  = _cart.find(function(i) { return (i.name + '|' + (i.color||'') + '|' + (i.variant||'')) === key; });
  if (ex) { ex.qty += (qty || 1); }
  else    { _cart.push({ name:name, price:price, color:color||'', variant:variant||'', qty:qty||1 }); }
  cartRender();
};
window.wczCartToggle = function() {
  var p = document.getElementById('wcz-order-panel');
  if (p) p.classList.toggle('open');
};
window.wczCartClear = function() {
  _cart = [];
  cartRender();
  var p = document.getElementById('wcz-order-panel');
  if (p) p.classList.remove('open');
};
window.wczCartQ = function(idx, delta) {
  if (!_cart[idx]) return;
  _cart[idx].qty += delta;
  if (_cart[idx].qty <= 0) _cart.splice(idx, 1);
  cartRender();
};
window.wczNavCta = function() {
  if (_cart.length > 0) { wczCartToggle(); }
  else {
    var el = document.getElementById('wcz-products') || document.querySelector('.wcz-prod-grid');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  }
};

window.addEventListener('scroll', function() {
  var f = document.getElementById('wcz-wa-fab');
  if (f) f.classList.toggle('wcz-wa-fab-visible', window.scrollY > 300);
}, { passive:true });

var state = { product:null, imgIdx:0, imgs:[], color:'', variant:'', qty:1, lbImgs:[], lbIdx:0 };

function $(id){ return document.getElementById(id); }
function show(id){ var el=$(id); if(el) el.style.display=''; }
function hide(id){ var el=$(id); if(el) el.style.display='none'; }
function setText(id,v){ var el=$(id); if(el) el.textContent=v; }
function setHref(id,v){ var el=$(id); if(el) el.href=v; }

function buildBuyNowMsg() {
  var p = state.product;
  if (!p || !WCZ_WA) return '#';
  var qty = WCZ_R.showQuantity ? String(state.qty) : '';
  var hasVariant = state.variant || state.color;
  var tpl = (hasVariant || !WCZ_R.waTemplateNoVar) ? WCZ_R.waTemplate : WCZ_R.waTemplateNoVar;
  var msg = tpl
    .replace('{biz}',     WCZ_BIZ)
    .replace('{name}',    p.name    || '')
    .replace('{color}',   state.color   || (WCZ_R.colorLabel   ? 'Not selected' : ''))
    .replace('{variant}', state.variant || (WCZ_R.variantLabel ? 'Not selected' : ''))
    .replace('{qty}',     qty || '1')
    .replace('{price}',   p.price   || '');
  return WCZ_WA ? 'https://wa.me/' + WCZ_WA + '?text=' + encodeURIComponent(msg) : '#';
}
function refreshDrawerActions() { setHref('wcz-qv-wa', buildBuyNowMsg()); }

document.addEventListener('click', function(e) {
  if (!WCZ_ADDON_ACTIVE) return;
  var btn = e.target.closest('#wcz-qv-add-cart');
  if (!btn) return;
  var p = state.product;
  if (!p) return;
  var qty = WCZ_R.showQuantity ? state.qty : 1;
  wczCartAdd(p.name, p.price, state.color, state.variant, qty);
  closeDrawer();
  var fab = document.getElementById('wcz-order-fab');
  if (fab) { fab.style.background = '#1fb357'; setTimeout(function(){ fab.style.background = ''; }, 900); }
});

function drawerGoTo(idx) {
  var imgs = state.imgs;
  if (!imgs.length) return;
  state.imgIdx = ((idx % imgs.length) + imgs.length) % imgs.length;
  var mainEl = $('wcz-qv-img-0');
  if (mainEl) {
    mainEl.innerHTML = imgs[state.imgIdx]
      ? '<img src="' + imgs[state.imgIdx] + '" alt="" style="width:100%;height:100%;object-fit:cover;cursor:zoom-in" onclick="wczOpenLightbox(' + state.imgIdx + ')">'
      : '<div class="wcz-qv-img-ph"></div>';
  }
  var thumbs = $('wcz-qv-thumbs');
  if (thumbs) thumbs.querySelectorAll('.wcz-qv-thumb').forEach(function(t,i){ t.classList.toggle('active', i===state.imgIdx); });
  var dots = $('wcz-qv-dots');
  if (dots) dots.querySelectorAll('.wcz-qv-dot').forEach(function(d,i){ d.classList.toggle('active', i===state.imgIdx); });
}

function buildDrawerImages(imgs) {
  state.imgs = imgs; state.imgIdx = 0;
  var mainEl = $('wcz-qv-img-0');
  if (mainEl && imgs.length) {
    mainEl.innerHTML = '<img src="' + imgs[0] + '" alt="" style="width:100%;height:100%;object-fit:cover;cursor:zoom-in" onclick="wczOpenLightbox(0)">';
  }
  var thumbs = $('wcz-qv-thumbs');
  if (thumbs && imgs.length > 1) {
    thumbs.innerHTML = imgs.map(function(src,i){
      return '<div class="wcz-qv-thumb' + (i===0?' active':'') + '" onclick="drawerGoTo(' + i + ')"><img src="' + src + '" alt="" loading="lazy"></div>';
    }).join('');
  }
  var dots = $('wcz-qv-dots');
  if (dots && imgs.length > 1) {
    dots.innerHTML = imgs.map(function(src,i){
      return '<span class="wcz-qv-dot' + (i===0?' active':'') + '" onclick="drawerGoTo(' + i + ')"></span>';
    }).join('');
  }
  var prev = $('wcz-qv-prev'), next = $('wcz-qv-next');
  if (prev) prev.style.display = imgs.length > 1 ? '' : 'none';
  if (next) next.style.display = imgs.length > 1 ? '' : 'none';
}

function buildColorPicker(colors) {
  var el = $('wcz-qv-colors');
  if (!el) return;
  if (!colors || !colors.length || WCZ_R.colorStyle === 'none') { hide('wcz-qv-colors-wrap'); return; }
  show('wcz-qv-colors-wrap');
  state.color = colors[0].name || '';
  if (WCZ_R.showColorName) setText('wcz-qv-color-name', ' \\u2014 ' + state.color);
  el.innerHTML = colors.map(function(col, i){
    var isActive = i === 0;
    if (WCZ_R.colorStyle === 'swatch') {
      return '<button class="wcz-qv-color' + (isActive?' active':'') + '" style="background:' + (col.hex||col.color||'#ccc') + '" title="' + (col.name||'') + '" data-name="' + (col.name||'') + '" data-img="' + (col.image||'') + '" aria-label="' + (col.name||'') + '"></button>';
    }
    return '<button class="wcz-qv-size' + (isActive?' active':'') + '" data-name="' + (col.name||'') + '">' + (col.name||'') + '</button>';
  }).join('');
  el.querySelectorAll('button').forEach(function(btn){
    btn.addEventListener('click', function(){
      el.querySelectorAll('button').forEach(function(b){ b.classList.remove('active'); });
      btn.classList.add('active');
      state.color = btn.dataset.name || '';
      if (WCZ_R.showColorName) setText('wcz-qv-color-name', state.color ? ' \\u2014 ' + state.color : '');
      refreshDrawerActions();
    });
  });
}

function buildVariantPicker(variants) {
  var el = $('wcz-qv-sizes');
  if (!el) return;
  if (!variants || !variants.length) { hide('wcz-qv-variants-wrap'); state.variant = ''; return; }
  show('wcz-qv-variants-wrap');
  state.variant = '';
  el.innerHTML = variants.map(function(v){
    var label = typeof v === 'string' ? v : (v.label || v.name || String(v));
    var avail = typeof v === 'object' ? v.available !== false : true;
    return '<button class="wcz-qv-size' + (!avail?' out':'') + '" data-val="' + label + '" ' + (avail?'':'disabled ') + 'aria-label="' + label + '">' + label + '</button>';
  }).join('');
  el.querySelectorAll('button:not([disabled])').forEach(function(btn){
    btn.addEventListener('click', function(){
      el.querySelectorAll('button').forEach(function(b){ b.classList.remove('active'); });
      btn.classList.add('active');
      state.variant = btn.dataset.val || '';
      refreshDrawerActions();
    });
  });
}

function initQty() {
  if (!WCZ_R.showQuantity) return;
  state.qty = 1; setText('wcz-qty-val', '1');
  var minus = $('wcz-qty-minus'), plus = $('wcz-qty-plus');
  if (minus) minus.onclick = function(){ if(state.qty>1){ state.qty--; setText('wcz-qty-val',String(state.qty)); } };
  if (plus)  plus.onclick  = function(){ state.qty++; setText('wcz-qty-val',String(state.qty)); };
}

function buildDetails(details) {
  var el = $('wcz-qv-details');
  if (!el) return;
  if (!WCZ_R.drawerShowDetails || !details || !details.length) { hide('wcz-qv-details-wrap'); return; }
  show('wcz-qv-details-wrap');
  el.innerHTML = details.map(function(d){ return '<li class="wcz-qv-detail-item">' + String(d).replace(/&/g,'&amp;').replace(/</g,'&lt;') + '</li>'; }).join('');
}

function buildSpecs(specs) {
  var el = $('wcz-qv-specs');
  if (!el) return;
  if (!WCZ_R.drawerShowSpecs || !specs || !Object.keys(specs).length) { hide('wcz-qv-specs-wrap'); return; }
  show('wcz-qv-specs-wrap');
  el.innerHTML = Object.entries(specs).map(function(entry){
    return '<tr><th class="wcz-spec-key">' + String(entry[0]).replace(/</g,'&lt;') + '</th><td class="wcz-spec-val">' + String(entry[1]).replace(/</g,'&lt;') + '</td></tr>';
  }).join('');
}

function buildWarranty(warranty) {
  var el = $('wcz-qv-warranty');
  if (!el) return;
  if (!WCZ_R.showWarranty || !warranty) { hide('wcz-qv-warranty-wrap'); return; }
  show('wcz-qv-warranty-wrap');
  el.textContent = warranty;
}

function buildRelated(currentId, category) {
  var el = $('wcz-qv-related');
  if (!el) return;
  if (!WCZ_R.drawerShowRelated) { hide('wcz-qv-related-wrap'); return; }
  var related = WCZ_PRODUCTS.filter(function(p){ return p.id !== currentId && (p.category||'') === category; }).slice(0,4);
  if (!related.length) { hide('wcz-qv-related-wrap'); return; }
  show('wcz-qv-related-wrap');
  el.innerHTML = related.map(function(p){
    var img = p.image || p.photo || '';
    return '<div class="wcz-related-card" data-pid="' + p.id + '" onclick="wczOpenProductById(this.dataset.pid)">'
      + (img ? '<img src="' + img + '" alt="' + (p.name||'') + '" loading="lazy">' : '<div class="wcz-related-ph"></div>')
      + '<div class="wcz-related-name">' + (p.name||'') + '</div>'
      + (p.price ? '<div class="wcz-related-price">' + p.price + '</div>' : '')
      + '</div>';
  }).join('');
}

function openDrawer(product) {
  state.product = product; state.qty = 1; state.color = ''; state.variant = '';
  setText('wcz-qv-cat',   product.category || '');
  setText('wcz-qv-name',  product.name     || '');
  setText('wcz-qv-price', product.price    || '');
  var wasEl = $('wcz-qv-was');
  if (wasEl) { wasEl.textContent = product.price_was || ''; wasEl.style.display = product.price_was ? '' : 'none'; }
  setText('wcz-qv-desc', product.description || '');
  var imgs = Array.isArray(product.images) && product.images.length ? product.images : (product.image||product.photo) ? [product.image||product.photo] : [];
  state.lbImgs = imgs;
  buildDrawerImages(imgs);
  buildColorPicker(product.colors   || []);
  buildVariantPicker(product.variants || []);
  if (WCZ_R.showQuantity) { initQty(); show('wcz-qv-qty-wrap'); } else { hide('wcz-qv-qty-wrap'); }
  buildDetails(product.details  || []);
  buildSpecs(product.specs      || {});
  buildWarranty(product.warranty || '');
  buildRelated(product.id || '', product.category || '');
  refreshDrawerActions();
  var overlay = $('wcz-qv-overlay'), drawer = $('wcz-qv-drawer');
  if (overlay) overlay.classList.add('open');
  if (drawer)  drawer.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeDrawer() {
  var overlay = $('wcz-qv-overlay'), drawer = $('wcz-qv-drawer');
  if (overlay) overlay.classList.remove('open');
  if (drawer)  drawer.classList.remove('open');
  document.body.style.overflow = '';
}

function openLightbox(startIdx) {
  var imgs = state.lbImgs;
  if (!imgs.length) return;
  state.lbIdx = ((startIdx||0) % imgs.length);
  var lb = $('wcz-lb'), lbOv = $('wcz-lb-overlay');
  if (!lb) return;
  lbGoTo(state.lbIdx);
  lb.classList.add('open');
  if (lbOv) lbOv.classList.add('open');
}

function closeLightbox() {
  var lb = $('wcz-lb'), lbOv = $('wcz-lb-overlay');
  if (lb)   lb.classList.remove('open');
  if (lbOv) lbOv.classList.remove('open');
}

function lbGoTo(idx) {
  var imgs = state.lbImgs;
  state.lbIdx = ((idx % imgs.length) + imgs.length) % imgs.length;
  var img = $('wcz-lb-img'), cnt = $('wcz-lb-count');
  if (img) { img.src = imgs[state.lbIdx]; img.alt = state.product ? state.product.name : ''; }
  if (cnt) cnt.textContent = (state.lbIdx + 1) + ' / ' + imgs.length;
  var thumbs = $('wcz-lb-thumbs');
  if (thumbs) {
    if (!thumbs.children.length) {
      thumbs.innerHTML = imgs.map(function(src,i){ return '<img class="wcz-lb-thumb' + (i===0?' active':'') + '" src="' + src + '" alt="" loading="lazy" onclick="lbGoTo(' + i + ')">'; }).join('');
    }
    thumbs.querySelectorAll('.wcz-lb-thumb').forEach(function(t,i){ t.classList.toggle('active', i===state.lbIdx); });
  }
}

document.addEventListener('click', function(e) {
  if (e.target.closest('#wcz-qv-prev')) { drawerGoTo(state.imgIdx - 1); return; }
  if (e.target.closest('#wcz-qv-next')) { drawerGoTo(state.imgIdx + 1); return; }
  if (e.target.closest('#wcz-qv-close')) { closeDrawer(); return; }
  if (e.target.id === 'wcz-qv-overlay') { closeDrawer(); return; }
  if (e.target.closest('#wcz-lb-close')) { closeLightbox(); return; }
  if (e.target.closest('#wcz-lb-prev'))  { lbGoTo(state.lbIdx - 1); return; }
  if (e.target.closest('#wcz-lb-next'))  { lbGoTo(state.lbIdx + 1); return; }
  if (e.target.id === 'wcz-lb-overlay')  { closeLightbox(); return; }
});

document.addEventListener('keydown', function(e){
  var lbOpen = $('wcz-lb') && $('wcz-lb').classList.contains('open');
  var dvOpen = $('wcz-qv-drawer') && $('wcz-qv-drawer').classList.contains('open');
  if (e.key==='Escape') { if(lbOpen){closeLightbox();return;} if(dvOpen){closeDrawer();return;} }
  if (lbOpen) { if(e.key==='ArrowLeft') lbGoTo(state.lbIdx-1); if(e.key==='ArrowRight') lbGoTo(state.lbIdx+1); }
  if (dvOpen && !lbOpen) { if(e.key==='ArrowLeft') drawerGoTo(state.imgIdx-1); if(e.key==='ArrowRight') drawerGoTo(state.imgIdx+1); }
});

var tsX = null;
document.addEventListener('touchstart', function(e){
  if (e.target.closest('.wcz-qv-imgs')) tsX = e.touches[0].clientX;
}, {passive:true});
document.addEventListener('touchend', function(e){
  if (tsX === null) return;
  if (!e.target.closest('.wcz-qv-imgs')) { tsX = null; return; }
  var dx = e.changedTouches[0].clientX - tsX; tsX = null;
  if (Math.abs(dx) > 40) drawerGoTo(state.imgIdx + (dx < 0 ? 1 : -1));
}, {passive:true});

var lsX = null;
document.addEventListener('touchstart', function(e){
  if (e.target.closest('#wcz-lb-stage')) lsX = e.touches[0].clientX;
}, {passive:true});
document.addEventListener('touchend', function(e){
  if (lsX === null) return;
  if (!e.target.closest('#wcz-lb-stage')) { lsX = null; return; }
  var dx = e.changedTouches[0].clientX - lsX; lsX = null;
  if (Math.abs(dx) > 40) lbGoTo(state.lbIdx + (dx < 0 ? 1 : -1));
}, {passive:true});

window.wczOpenProduct = function(cardEl) {
  try { openDrawer(JSON.parse(cardEl.dataset.qv)); } catch(e){ console.error('WCZ qv parse error',e); }
};
window.wczOpenProductById = function(id) {
  var p = WCZ_PRODUCTS.find(function(x){ return x.id===id; });
  if (p) openDrawer(p);
};
window.wczOpenLightbox = function(idx){ openLightbox(idx); };
window.drawerGoTo = drawerGoTo;
window.lbGoTo     = lbGoTo;

window.wczCardAdd = function(btn, name, price) {
  if (!WCZ_ADDON_ACTIVE) return;
  wczCartAdd(name, price, '', '', 1);
  var orig = btn.textContent;
  btn.textContent = 'Added \u2713';
  btn.disabled = true;
  setTimeout(function(){ btn.textContent = orig; btn.disabled = false; }, 1400);
};

window.wczAddToOrder = function(item, btnEl) {
  if (!WCZ_ADDON_ACTIVE) return;
  wczCartAdd(item.name || '', item.price || '', '', '', 1);
  if (btnEl) {
    var orig = btnEl.textContent;
    btnEl.textContent = 'Added \u2713';
    btnEl.disabled = true;
    setTimeout(function(){ btnEl.textContent = orig; btnEl.disabled = false; }, 1400);
  }
  var fab = document.getElementById('wcz-order-fab');
  if (fab) { fab.style.background = '#1fb357'; setTimeout(function(){ fab.style.background = ''; }, 900); }
};

cartRender();

})();
<\/script>`;
}

function buildCommerceModule(products, templateId, contentTheme, ctx) {
  const renderer = resolveRenderer(templateId, contentTheme);
  const addonActive = (ctx && ctx.addonActive === false) ? false : true;
  return {
    gridHtml: highlightMain(buildGridHtml(products, renderer, ctx, addonActive),products,contentTheme),
    filterHtml: buildFilterHtml(products),
    drawerHtml: buildDrawerHtml(renderer, addonActive),
    lbHtml: buildLightboxHtml(),
    scriptHtml: buildProductScript(products, renderer, ctx, addonActive),
  };
}

function buildCommerceCSS() {
  return `<style>
.wcz-prod-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:20px}
@media(min-width:640px){.wcz-prod-grid{grid-template-columns:repeat(3,1fr)}}
.wcz-prod-card{cursor:pointer;background:var(--ink2,#1a1a1a);border-radius:6px;overflow:hidden;transition:transform .2s}
.wcz-prod-card:hover{transform:translateY(-4px)}
.wcz-prod-photo{position:relative;overflow:hidden;background:var(--ink3,#2a2a2a)}
.wcz-prod-photo img{width:100%;height:100%;object-fit:cover;transition:transform .4s;display:block}
.wcz-prod-card:hover .wcz-prod-photo img{transform:scale(1.04)}
.wcz-prod-photo-ph{width:100%;height:100%;display:flex;align-items:center;justify-content:center;opacity:.2}
.wcz-prod-badge{position:absolute;top:10px;left:10px;font-size:.6rem;font-weight:600;letter-spacing:.08em;text-transform:uppercase;padding:4px 9px;border-radius:2px;z-index:1}
.wcz-prod-stock-overlay{position:absolute;inset:0;background:rgba(12,12,12,.65);display:flex;align-items:center;justify-content:center;font-size:.7rem;letter-spacing:.14em;text-transform:uppercase;color:#fff}
.wcz-prod-quick{position:absolute;bottom:0;left:0;right:0;background:rgba(12,12,12,.8);color:#fff;font-size:.65rem;letter-spacing:.1em;text-transform:uppercase;text-align:center;padding:10px;opacity:0;transition:opacity .2s}
.wcz-prod-card:hover .wcz-prod-quick{opacity:1}
.wcz-prod-info{padding:14px 16px 18px}
.wcz-prod-name{font-family:var(--mono,"DM Mono",monospace);font-size:.9rem;font-weight:500;line-height:1.3;margin-bottom:6px}
.wcz-prod-price{font-family:var(--mono,"DM Mono",monospace);font-size:1rem;color:var(--gold,#c8a24a);font-weight:500;margin-top:4px}
.wcz-prod-price-old{font-size:.8rem;opacity:.45;text-decoration:line-through;margin-left:8px;color:inherit}
.wcz-prod-swatches{display:flex;gap:5px;margin-top:8px;flex-wrap:wrap}
.wcz-prod-swatch{display:inline-block;width:14px;height:14px;border-radius:50%;border:1.5px solid rgba(255,255,255,.18)}
.wcz-prod-meta-row{display:flex;align-items:center;justify-content:space-between;margin-top:8px}
.wcz-prod-empty{padding:60px 0;text-align:center;opacity:.45;font-size:.95rem}
.fr-cat{font-family:var(--mono,"DM Mono",monospace);font-size:.65rem;letter-spacing:.08em;text-transform:uppercase;padding:7px 16px;border:1px solid rgba(255,255,255,.15);border-radius:2px;color:inherit;cursor:pointer;transition:border-color .15s,background .15s,color .15s;background:transparent}
.fr-cat:hover{border-color:rgba(255,255,255,.4)}
.fr-cat.active{border-color:var(--gold,#c8a24a);color:var(--gold,#c8a24a);background:rgba(200,162,74,.08)}
#wcz-qv-overlay{display:none;position:fixed;inset:0;z-index:190;background:rgba(0,0,0,.7);backdrop-filter:blur(4px)}
#wcz-qv-overlay.open{display:block}
#wcz-qv-drawer{position:fixed;top:0;right:0;bottom:0;z-index:195;width:min(480px,100vw);background:var(--ink2,#1a1a1a);overflow-y:auto;overflow-x:hidden;transform:translateX(100%);transition:transform .32s cubic-bezier(.4,0,.2,1);display:flex;flex-direction:column}
#wcz-qv-drawer.open{transform:translateX(0)}
.wcz-qv-close{position:sticky;top:0;z-index:2;align-self:flex-end;margin:16px 16px 0 0;width:34px;height:34px;border-radius:50%;background:rgba(255,255,255,.08);font-size:1.1rem;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:background .2s}
.wcz-qv-close:hover{background:rgba(255,255,255,.18)}
.wcz-qv-imgs{position:relative;background:var(--ink3,#2a2a2a);flex-shrink:0}
.wcz-qv-imgs-stack,.wcz-qv-imgs-thumbs,.wcz-qv-imgs-single{aspect-ratio:3/4}
.wcz-qv-img{width:100%;height:100%;overflow:hidden}
.wcz-qv-img img{width:100%;height:100%;object-fit:cover}
.wcz-qv-img-ph{width:100%;height:100%;display:flex;align-items:center;justify-content:center;opacity:.2}
.wcz-qv-arr{position:absolute;top:50%;transform:translateY(-50%);background:rgba(0,0,0,.5);border-radius:50%;width:36px;height:36px;display:flex;align-items:center;justify-content:center;font-size:1.3rem;color:#fff;cursor:pointer;transition:background .2s;z-index:1}
.wcz-qv-arr-prev{left:10px}.wcz-qv-arr-next{right:10px}
.wcz-qv-arr:hover{background:rgba(0,0,0,.8)}
.wcz-qv-dots{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);display:flex;gap:5px}
.wcz-qv-dot{width:6px;height:6px;border-radius:50%;background:rgba(255,255,255,.4);cursor:pointer;transition:background .2s}
.wcz-qv-dot.active{background:#fff}
.wcz-qv-thumbstrip{display:flex;gap:6px;padding:8px;overflow-x:auto;background:var(--ink2,#1a1a1a)}
.wcz-qv-thumb{width:56px;height:56px;flex-shrink:0;overflow:hidden;border-radius:2px;cursor:pointer;border:1.5px solid transparent;transition:border-color .15s}
.wcz-qv-thumb img{width:100%;height:100%;object-fit:cover}
.wcz-qv-thumb.active{border-color:var(--gold,#c8a24a)}
.wcz-qv-body{padding:24px 24px 40px;flex:1;display:flex;flex-direction:column;gap:0}
.wcz-qv-cat{font-family:var(--mono,"DM Mono",monospace);font-size:.6rem;letter-spacing:.14em;text-transform:uppercase;color:var(--gold,#c8a24a);margin-bottom:8px}
.wcz-qv-name{font-family:var(--mono,"DM Mono",monospace);font-size:1.25rem;font-weight:500;line-height:1.2;margin-bottom:0}
.wcz-qv-price-row{display:flex;align-items:baseline;gap:10px;margin:12px 0}
.wcz-qv-price{font-family:var(--mono,"DM Mono",monospace);font-size:1.2rem;color:var(--gold,#c8a24a);font-weight:500}
.wcz-qv-price-was{font-size:.9rem;opacity:.4;text-decoration:line-through}
.wcz-qv-desc{font-size:.9rem;opacity:.65;line-height:1.75;margin-bottom:20px}
.wcz-qv-label{font-family:var(--mono,"DM Mono",monospace);font-size:.65rem;letter-spacing:.1em;text-transform:uppercase;opacity:.5;margin:16px 0 8px;display:flex;align-items:center;gap:6px}
.wcz-qv-color-name{opacity:1;color:var(--gold,#c8a24a)}
.wcz-qv-colors{display:flex;gap:7px;flex-wrap:wrap}
.wcz-qv-color{width:22px;height:22px;border-radius:50%;border:2px solid transparent;cursor:pointer;transition:box-shadow .15s,border-color .15s}
.wcz-qv-color.active{border-color:#fff;box-shadow:0 0 0 2px rgba(255,255,255,.35)}
.wcz-qv-sizes{display:flex;flex-wrap:wrap;gap:6px}
.wcz-qv-size{font-family:var(--mono,"DM Mono",monospace);font-size:.65rem;letter-spacing:.06em;padding:6px 14px;border:1px solid rgba(255,255,255,.2);border-radius:2px;cursor:pointer;transition:border-color .15s,background .15s,color .15s}
.wcz-qv-size:hover{border-color:rgba(255,255,255,.5)}
.wcz-qv-size.active{border-color:var(--gold,#c8a24a);color:var(--gold,#c8a24a);background:rgba(200,162,74,.08)}
.wcz-qv-size.out{opacity:.35;cursor:not-allowed;text-decoration:line-through}
.wcz-qv-qty-row{display:flex;align-items:center;gap:12px}
.wcz-qv-qty-btn{width:32px;height:32px;border:1px solid rgba(255,255,255,.2);border-radius:2px;font-size:1.1rem;display:flex;align-items:center;justify-content:center;transition:background .15s}
.wcz-qv-qty-btn:hover{background:rgba(255,255,255,.1)}
.wcz-qv-qty-val{font-family:var(--mono,"DM Mono",monospace);font-size:1rem;min-width:24px;text-align:center}
.wcz-qv-details{display:flex;flex-direction:column;gap:4px;list-style:none;padding:0;margin:0}
.wcz-qv-detail-item{font-size:.88rem;opacity:.7;line-height:1.6;padding-left:14px;position:relative}
.wcz-qv-detail-item::before{content:'--';position:absolute;left:0;opacity:.4}
.wcz-qv-specs-table{width:100%;border-collapse:collapse}
.wcz-spec-key{font-family:var(--mono,"DM Mono",monospace);font-size:.7rem;letter-spacing:.06em;text-transform:uppercase;opacity:.45;padding:6px 12px 6px 0;white-space:nowrap;vertical-align:top;width:40%}
.wcz-spec-val{font-size:.88rem;opacity:.75;padding:6px 0;line-height:1.5}
.wcz-qv-related{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.wcz-related-card{cursor:pointer;border-radius:4px;overflow:hidden;background:var(--ink3,#2a2a2a);transition:opacity .2s}
.wcz-related-card:hover{opacity:.85}
.wcz-related-card img{width:100%;aspect-ratio:3/4;object-fit:cover;display:block}
.wcz-related-ph{width:100%;aspect-ratio:3/4;background:var(--ink3,#2a2a2a)}
.wcz-related-name{font-size:.7rem;padding:5px 7px 2px;opacity:.75;line-height:1.3;font-family:var(--mono,"DM Mono",monospace)}
.wcz-related-price{font-size:.68rem;padding:0 7px 7px;opacity:.5;font-family:var(--mono,"DM Mono",monospace)}
.wcz-qv-warranty{font-size:.88rem;opacity:.65;line-height:1.6;padding:6px 10px;background:rgba(255,255,255,.05);border-radius:4px}
.wcz-qv-actions{display:flex;flex-direction:column;gap:10px;margin-top:auto;padding-top:24px}
.wcz-qv-btn-cart{display:flex;align-items:center;justify-content:center;gap:10px;padding:14px 20px;background:var(--ink,#0c0c0c);color:#fff;border-radius:2px;font-family:var(--mono,"DM Mono",monospace);font-size:.72rem;letter-spacing:.1em;text-transform:uppercase;font-weight:600;transition:background .2s;border:none;cursor:pointer;width:100%}
.wcz-qv-btn-cart:hover{background:var(--gold,#c8a24a);color:var(--ink,#0c0c0c)}
.wcz-qv-btn-buynow{display:flex;align-items:center;justify-content:center;gap:8px;padding:11px 20px;background:#25D366;color:#fff;border-radius:2px;font-family:var(--mono,"DM Mono",monospace);font-size:.7rem;letter-spacing:.08em;text-transform:uppercase;font-weight:600;transition:background .2s}
.wcz-qv-btn-buynow:hover{background:#1fb357}
.wcz-qv-note{font-size:.72rem;opacity:.35;text-align:center;margin-top:12px;line-height:1.5}
#wcz-lb{display:none;position:fixed;inset:0;z-index:210;background:rgba(0,0,0,.96);flex-direction:column;align-items:center;justify-content:center}
#wcz-lb.open{display:flex}
.wcz-lb-close{position:absolute;top:18px;right:22px;font-size:1.6rem;opacity:.5;cursor:pointer;transition:opacity .2s;background:none;border:none;color:#fff;font-family:inherit}
.wcz-lb-close:hover{opacity:1}
.wcz-lb-arr{position:absolute;top:50%;transform:translateY(-50%);font-size:2.2rem;opacity:.4;cursor:pointer;padding:16px;background:none;border:none;color:#fff;transition:opacity .2s}
.wcz-lb-arr:hover{opacity:1}
.wcz-lb-prev{left:8px}.wcz-lb-next{right:8px}
.wcz-lb-stage{max-height:82vh;max-width:88vw;display:flex;align-items:center;justify-content:center}
.wcz-lb-stage img{max-height:82vh;max-width:88vw;object-fit:contain;border-radius:2px}
.wcz-lb-footer{display:flex;flex-direction:column;align-items:center;gap:10px;margin-top:14px}
.wcz-lb-thumbs{display:flex;gap:6px;flex-wrap:wrap;justify-content:center;max-width:480px}
.wcz-lb-thumb{width:48px;height:48px;object-fit:cover;border-radius:2px;cursor:pointer;opacity:.5;border:1.5px solid transparent;transition:opacity .15s,border-color .15s}
.wcz-lb-thumb.active,.wcz-lb-thumb:hover{opacity:1;border-color:var(--gold,#c8a24a)}
.wcz-lb-count{font-family:var(--mono,"DM Mono",monospace);font-size:.62rem;letter-spacing:.1em;opacity:.4}
#wcz-lb-overlay{display:none;position:fixed;inset:0;z-index:209;background:transparent}
#wcz-lb-overlay.open{display:block}
.wcz-order-fab{position:fixed;bottom:1.5rem;left:1.5rem;z-index:950;display:none;align-items:center;gap:.5rem;background:var(--ink,#0c0c0c);color:#fff;border-radius:999px;padding:.68rem 1.2rem;font-weight:700;font-size:.83rem;box-shadow:0 8px 24px rgba(0,0,0,.4);cursor:pointer;transition:transform .2s,background .2s;border:none;font-family:inherit}
.wcz-order-fab:hover{transform:translateY(-2px)}
.wcz-order-count{background:var(--gold,#c8a24a);color:var(--ink,#0c0c0c);border-radius:50%;width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;font-size:.7rem;font-weight:800}
.wcz-order-panel{position:fixed;bottom:0;right:0;z-index:1100;width:min(400px,100%);max-height:85vh;background:#fff;color:#111;border-radius:12px 0 0 0;box-shadow:0 -8px 40px rgba(0,0,0,.2);transform:translateY(110%);transition:transform .35s ease;display:flex;flex-direction:column}
.wcz-order-panel.open{transform:translateY(0)}
.wcz-order-hdr{background:var(--ink,#0c0c0c);color:#fff;padding:.9rem 1.2rem;display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:.95rem;border-radius:12px 0 0 0;flex-shrink:0}
.wcz-order-hdr-close{color:#fff;background:rgba(255,255,255,.15);width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:.85rem;border:none;cursor:pointer}
.wcz-order-items{padding:.88rem 1.2rem;overflow-y:auto;flex:1}
.wcz-order-row{display:flex;justify-content:space-between;align-items:center;gap:.7rem;padding:.5rem 0;border-bottom:1px solid rgba(0,0,0,.07)}
.wcz-order-row:last-child{border-bottom:none}
.wcz-order-row-info{flex:1;min-width:0}
.wcz-order-row-name{font-weight:600;font-size:.85rem;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wcz-order-row-meta{display:flex;gap:6px;margin-top:2px;flex-wrap:wrap}
.wcz-order-meta{font-size:.72rem;background:rgba(0,0,0,.06);padding:2px 7px;border-radius:4px;color:rgba(0,0,0,.6)}
.wcz-order-row-price{font-size:.8rem;color:rgba(0,0,0,.45);display:block;margin-top:2px}
.wcz-order-qty{display:flex;align-items:center;gap:.35rem;flex-shrink:0}
.wcz-order-qty button{width:24px;height:24px;border-radius:50%;border:1px solid rgba(0,0,0,.15);font-weight:700;font-size:.8rem;cursor:pointer;background:#fff;display:flex;align-items:center;justify-content:center}
.wcz-order-qty span{font-size:.85rem;font-weight:600;min-width:18px;text-align:center}
.wcz-order-empty{text-align:center;opacity:.35;padding:2.5rem 0;font-size:.85rem;line-height:1.6}
.wcz-order-total{padding:.75rem 1.2rem;font-weight:800;border-top:2px solid var(--gold,#c8a24a);display:flex;justify-content:space-between;font-size:.95rem;background:rgba(200,162,74,.06);flex-shrink:0}
.wcz-order-actions{padding:.8rem 1.2rem 1.2rem;display:flex;gap:.5rem;flex-shrink:0}
.wcz-order-clear{flex-shrink:0;font-size:.75rem;opacity:.55;background:rgba(0,0,0,.06);border-radius:999px;padding:.42rem .9rem;border:none;cursor:pointer;font-family:inherit}
.wcz-order-clear:hover{opacity:.9}
.wcz-order-send{flex:1;text-align:center;background:#25D366;color:#fff;border-radius:999px;padding:.65rem 1rem;font-weight:700;font-size:.83rem;text-decoration:none;display:block;transition:background .2s}
.wcz-order-send:hover{background:#1fb357}
.wcz-nav-cart-active{background:var(--gold,#c8a24a)!important;color:var(--ink,#0c0c0c)!important;border-color:var(--gold,#c8a24a)!important}
.wcz-nav-cart-count{background:rgba(0,0,0,.2);border-radius:50%;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;font-size:.68rem;font-weight:800;margin-left:4px;vertical-align:middle}
.wcz-wa-fab{position:fixed;bottom:1.5rem;right:1.5rem;z-index:900;width:54px;height:54px;border-radius:50%;background:#25D366;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 20px rgba(37,211,102,.4);opacity:0;transform:scale(.85);transition:opacity .3s,transform .3s;pointer-events:none}
.wcz-wa-fab.wcz-wa-fab-visible{opacity:1;transform:scale(1);pointer-events:auto}
.wcz-wa-fab:hover{transform:scale(1.08)!important;box-shadow:0 6px 28px rgba(37,211,102,.55)}
.wcz-wa-fab-pulse{position:absolute;inset:0;border-radius:50%;border:2px solid #25D366;animation:wcz-fabpulse 2s infinite}
@keyframes wcz-fabpulse{0%{transform:scale(1);opacity:.8}100%{transform:scale(1.8);opacity:0}}
.wcz-add-btn{width:100%;margin-top:10px;padding:8px 12px;font-size:.72rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;border-radius:2px;cursor:pointer;transition:background .2s,transform .15s;border:none;font-family:inherit;background:var(--gold,#c8a24a);color:var(--ink,#0c0c0c)}
.wcz-add-btn:hover{background:var(--gold2,#a87030);transform:translateY(-1px)}
.wcz-add-btn:disabled{background:var(--ink3,#2a2a2a);color:rgba(255,255,255,.3);cursor:not-allowed;transform:none}
.wcz-order-panel .wcz-order-hdr button{color:#fff;background:rgba(255,255,255,.15);width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:.85rem;border:none;cursor:pointer}
</style>`;
}

// =============================================================================
// END UNIVERSAL COMMERCE SDK
// =============================================================================

// --- TEMPLATE EXTRAS ---------------------------------------------------------

// Template IDs that render products via the Universal Commerce SDK
// IndexNow key -- public by design (the whole point is a search engine can
// fetch /{key}.txt and confirm it matches, proving domain control). No
// secret/env var needed; hardcoded here matches the key file route above.
const INDEXNOW_KEY = '3fe3c5a5edef4924019c716d4168529d';

const STORE_TEMPLATE_IDS = new Set([
  'beauty-salon', 'beauty-atelier', 'beauty-maison',
  'school-institution', 'school', 'church', 'sports',
  'boutique-fashion', 'boutique', 'fashion',
  'fashion-retail',
  'grocery-fmcg', 'grocery',
  'hardware-store', 'hardware', 'retail-hardware',
  'personal-portfolio',
  'elite-bespoke',
]);

async function buildTemplateExtras(c, site, config, env) {
  const extras = {};

  const templateId = site.template_id;

  // Single addon check per render
  const whatsappStoreActive = STORE_TEMPLATE_IDS.has(templateId) ?
    await checkAddonActive(env, site.id, 'whatsapp_store') :
    true;

  // Store Payments — "Pay online" only ever appears on store templates,
  // same scope as whatsappStoreActive above. Checked once per render, not
  // per template block, same reasoning as the comment above.
  const storePaymentsEnabled = (STORE_TEMPLATE_IDS.has(templateId)||templateId==='bold-retail') ?
    await checkStorePaymentsEnabled(env, site.id) :
    false;
  const checkoutApiBase = env.CHECKOUT_API_BASE || 'https://api.websites.co.zw';

  const phone = c.phone || c.contact?.phone || '';
  if (phone) {
    const digits = phone.replace(/\D/g, '');
    const num = digits.startsWith('263') ? digits : '263' + digits.replace(/^0/, '');
    extras.wa_href_general = `https://wa.me/${num}?text=${encodeURIComponent('Hello, I found you on websites.co.zw!')}`;
    extras.wa_href_consult = `https://wa.me/${num}?text=${encodeURIComponent('Hello, I would like to book a consultation.')}`;
    extras.wa_href_order = `https://wa.me/${num}?text=${encodeURIComponent('Hello, I would like to place an order.')}`;
    extras.wa_href_enquiry = `https://wa.me/${num}?text=${encodeURIComponent('Hello, I would like to make an enquiry.')}`;
    extras.wa_href_booking = `https://wa.me/${num}?text=${encodeURIComponent('Hello, I would like to book an appointment.')}`;
  }

  const address = c.address || c.location || c.contact?.address || '';
  if (address) {
    extras.maps_href = `https://maps.google.com/?q=${encodeURIComponent(address)}`;
  }

  // Hours/open-badge are now computed whenever hours data exists, for any
  // template — not gated by a per-template config flag. A template that
  // never references {{hours_grid_html}}/{{open_badge_html}} in its HTML
  // simply won't show them regardless; the config flags were redundant
  // gating on top of that and meant some templates (personal-portfolio,
  // creative-studio) couldn't offer hours at all even when it made sense.
  if (c.hours) {
    extras.open_badge_html = openClosedBadge(c.hours);
    extras.hours_grid_html = buildHoursGridHtml(c.hours);
  }

  const services = Array.isArray(c.services) ? c.services : [];
  if (services.length) {
    extras.service_options_html = services
      .map(s => `<option value="${esc(s.name || s.title || '')}">${esc(s.name || s.title || '')}</option>`)
      .join('\n');
  }

  const team = Array.isArray(c.team) ? c.team : [];
  if (team[0]?.photo_url || team[0]?.photo) {
    extras.band_image_url = team[0].photo_url || team[0].photo || '';
  }

  const stats = Array.isArray(c.stats) ? c.stats : [];
  if (stats.length) {
    extras.stats_html = stats.map(s =>
      `<div><b>${esc(String(s.value || s.number || ''))}</b><span>${esc(s.label || '')}</span></div>`
    ).join('\n');
  }

  // Reviews — generic across every template, same design as hours above:
  // compute here unconditionally, a template that never references
  // {{show_reviews_section}}/{{reviews_section_html}} simply won't show
  // them. Only APPROVED reviews are ever exposed publicly; pending/
  // rejected ones stay invisible to visitors and are only ever seen by
  // the owner in the editor's Reviews panel.
  //
  // Deliberately ONE flat token (reviews_section_html) covering the whole
  // section — heading, card grid, and submission form together — rather
  // than separate has_reviews/review_grid/form pieces requiring a nested
  // {{#if}} in every template. Nested conditionals are exactly what broke
  // creative-studio's gallery earlier (see buildReviewsSectionHtml/
  // buildReviewFormHtml comments) — this shape makes that class of bug
  // impossible to reintroduce while retrofitting 14 more templates.
  // reviews_enabled defaults to true (undefined !== false) — an owner has
  // to explicitly turn it off, not opt in.
  const allReviews = Array.isArray(c.reviews) ? c.reviews : [];
  const approvedReviews = allReviews.filter(r => r && r.status === 'approved');
  extras.show_reviews_section = (c.reviews_enabled !== false) ? 'true' : '';
  extras.reviews_section_html = buildReviewsSectionHtml(site.id || '', approvedReviews, c.business_name || c.name || '');

  // Press mentions — same generic-everywhere design as Reviews, but owner-
  // authored (added in the editor, not visitor-submitted) so there's no
  // public write endpoint and no approval state. Unlike reviews_enabled
  // (which stays on even with zero reviews, to invite the first one), an
  // empty press list has nothing to show and no CTA to offer, so the
  // section is gated on BOTH the toggle and having at least one mention.
  const pressMentions = Array.isArray(c.press_mentions) ? c.press_mentions : [];
  extras.show_press_section = (c.press_enabled !== false && pressMentions.length > 0) ? 'true' : '';
  extras.press_section_html = buildPressSectionHtml(pressMentions);

  // Blog — nav-only flag (the blog pages themselves are served directly
  // by handlePublic's /blog routing, not through any template markup).
  const publishedArticleCount = Array.isArray(c.articles) ? c.articles.filter(a => a && a.status === 'published').length : 0;
  extras.has_blog = (c.articles_enabled !== false && publishedArticleCount > 0) ? 'true' : '';

  // Music / "Listen" — same generic-everywhere design as Press: owner-
  // authored track list (Spotify/Apple Music/SoundCloud embed URLs, added
  // in the editor), gated on having at least one track since an empty
  // section has nothing to show. One flat token, same reasoning as
  // reviews_section_html above.
  const tracks = c.theme?.musicEnabled===false?[]:musicItems(c);
  extras.show_tracks_section = tracks.length > 0 ? 'true' : '';
  extras.tracks_section_html = buildTracksSectionHtml(tracks,templateId==='creative-performer');

  // Newsletter signup — generic everywhere, defaults ON like reviews
  // (there's always a first subscriber to invite, unlike press/tracks
  // which need real content to show anything). Owner can turn it off via
  // newsletter_enabled if they don't want to build a list.
  extras.show_newsletter_section = (c.newsletter_enabled !== false) ? 'true' : '';
  extras.newsletter_signup_html = buildNewsletterSignupHtml(site.id || '', c.business_name || c.name || '');

  // -- ADVISORY-FIRM ----------------------------------------------------------
  if (templateId === 'advisory-firm' || templateId === 'consultant') {
    const rawSvcs = Array.isArray(c.services) ? c.services : [];
    const { sorted: sortedSvcs, hasFeatured: hasFeatSvc } = extractFeatured(rawSvcs);

    c.services = sortedSvcs;
    extras.has_featured_service = hasFeatSvc ? 'true' : '';

    const svcTitles = sortedSvcs.slice(0, 4).map(s => s.title || s.name || '').filter(Boolean);
    const points = svcTitles.length >= 2 ? svcTitles : [
      'Partner-led -- you work directly with experienced advisors',
      'Practical advice grounded in local law and regulation',
      'Reachable on WhatsApp -- we respond same business day',
      'Fixed, transparent fees with no hidden charges',
    ];
    extras.service_points_html = points
      .map(p => `<div class="band-point"><div class="band-point-icon"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div><span>${esc(p)}</span></div>`)
      .join('');

    if (sortedSvcs.length) {
      const DEFAULT_ICONS = [
        `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
        `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4l3 3"/></svg>`,
        `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>`,
        `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
        `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>`,
        `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`,
      ];
      extras.services_html = sortedSvcs.map((s, i) => {
        const isFeat = hasFeatSvc && i === 0;
        const tag = (s.tag || s.badge || '').trim();
        const name = esc(s.name || s.title || '');
        const body = esc(s.body || s.description || '');
        const iconRaw = s.icon_html || s.icon || '';
        const iconEl = iconRaw || DEFAULT_ICONS[i % DEFAULT_ICONS.length];
        const badge = isFeat ? featBadgeHtml(tag) : '';
        const hlClass = isFeat ? ' highlighted' : '';
        return `<div class="service-card${hlClass}" style="position:relative">${badge}<div class="service-icon">${iconEl}</div><h3>${name}</h3><p>${body}</p></div>`;
      }).join('');
    }

    // Advisory firm page copy fields
    extras.services_eyebrow = c.services_eyebrow || 'What we do';
    extras.services_heading = c.services_heading || 'Our services';
    extras.services_intro = c.services_intro || (c._personalized?'':'Clear guidance and dependable expertise, tailored to what you need.');
    extras.team_subtext = c.team_subtext || "You work directly with our team — never passed to someone unfamiliar with your case.";
    extras.why_heading = c.why_heading || 'Here to help, every step of the way.';
    extras.contact_heading = c.contact_heading || "Let's talk about what you need.";
    extras.contact_intro = c.contact_intro || (c._personalized?'':'Book a free initial consultation. Tell us where you are and what you need.');

    // Bookable services
    const bookableServices = Array.isArray(c.booking_services) ? c.booking_services : [];
    const syncedBookableServices = bookableServices.filter(s => s && s.service_id);

    extras.bookable_services_html = syncedBookableServices.map(s => {
      const svcName = esc(s.name || '');
      const svcPrice = s.price ? esc(String(s.price)) : '';
      const svcDuration = parseInt(s.duration_min, 10) || 30;
      const staffMode = s.staff_mode === 'any' ? 'any' : 'choose';
      return `<div class="service-card">
        <div class="service-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
        </div>
        <h3>${svcName}</h3>
        <p>${svcDuration} min${svcPrice ? ` &middot; ${svcPrice}` : ''}</p>
        ${svcDepositLabel(s) ? `<p class="wcz-deposit-note">${esc(svcDepositLabel(s))}</p>` : ''}
        <button type="button" class="btn-outline wcz-slot-book-trigger" style="margin-top:14px;width:100%;justify-content:center" data-service-id="${esc(s.service_id)}" data-service-name="${svcName}" data-duration-min="${svcDuration}" data-price="${svcPrice}" data-staff-mode="${staffMode}" ${svcDepositAttrs(s)}>Book</button>
      </div>`;
    }).join('');

    extras.has_bookable_services = syncedBookableServices.length > 0 ? 'true' : '';

    // has_team was referenced in the nav ({{#if has_team}}) but never
    // actually computed anywhere in this block, so the Team link could
    // never appear regardless of whether the owner added team members.
    extras.has_team = (Array.isArray(c.team) && c.team.length > 0) ? 'true' : '';

    // Toggle + reorder (see buildSectionOrderHelpers) — previously nothing
    // here read content.theme.sections, so the Page Sections list had no
    // effect on the live page.
    const { sectionOn: afSectionOn, orderOf: afOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'services', 'book-consultation', 'credentials', 'team', 'why', 'testimonials', 'reviews', 'press', 'contact'],
      ['hero', 'services', 'contact']);
    extras.has_team = (extras.has_team === 'true' && afSectionOn('team')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && afSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && afSectionOn('press')) ? 'true' : '';
    extras.order_services = String(afOrderOf('services'));
    extras.order_book_consultation = String(afOrderOf('book-consultation'));
    extras.order_credentials = String(afOrderOf('credentials'));
    extras.order_team = String(afOrderOf('team'));
    extras.order_why = String(afOrderOf('why'));
    extras.order_testimonials = String(afOrderOf('testimonials'));
    extras.order_reviews = String(afOrderOf('reviews'));
    extras.order_press = String(afOrderOf('press'));
    extras.order_contact = String(afOrderOf('contact'));

    // Dynamic nav — previously hardcoded to Services/Team/Why us/Contact
    // with Reviews and Press never linked regardless of content.
    const afNavItems = [
      { on: true, href: '#services', label: 'Services' },
      { on: extras.has_team === 'true', href: '#team', label: 'Our team' },
      { on: true, href: '#why', label: 'Why us' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: true, href: '#contact', label: 'Contact' },
    ];
    extras.nav_links_html = afNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n      ');
    extras.mobile_nav_links_html = afNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}" onclick="closeMobileMenu()">${esc(i.label)}</a>`).join('\n  ');
  }

  // -- PROPERTY-ESTATE --------------------------------------------------------
  if (templateId === 'property-estate' || templateId === 'realestate') {
    const rawListings = Array.isArray(c.listings) ? c.listings : [];
    const { sorted: sortedListings, hasFeatured: hasFeatListing } = extractFeatured(rawListings);

    extras.sell_heading = c.sell_heading || "Selling or renting out? Let's list it.";
    extras.sell_body = c.sell_body || c.tagline || 'Professional photos, local reach and honest valuations -- your property in front of serious buyers.';
    extras.has_featured_listing = hasFeatListing ? 'true' : '';

    if (sortedListings.length) {
      const WA_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="#fff" stroke="none"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>`;
      const SVG_BED = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/></svg>`;
      const SVG_BATH = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6 6.5 3.5a1.5 1.5 0 0 0-1-.5C4.683 3 4 3.683 4 4.5V17a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/><line x1="3" y1="13" x2="21" y2="13"/></svg>`;
      const SVG_SIZE = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.4 2.4 0 0 1 0-3.4l2.6-2.6a2.4 2.4 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2"/><path d="m11.5 9.5 2-2"/><path d="m8.5 6.5 2-2"/><path d="m17.5 15.5 2-2"/></svg>`;

      extras.listings_html = sortedListings.map((l, li) => {
        const isFeat = hasFeatListing && li === 0;
        const featTag = (l.tag || l.badge || '').trim();
        const type = (l.type || 'For Sale').toLowerCase();
        const badgeClass = type.includes('rent') || type.includes('let') ? 'badge-rent' :
          type.includes('sold') ? 'badge-sold' : 'badge-sale';
        const typeLabel = l.type || 'For Sale';
        const hlClass = isFeat ? ' highlighted' : '';
        const featBadge = isFeat && featTag ? featBadgeHtml(featTag) : '';

        const rawPhone = (l.agent_phone || l.phone || c.phone || '').replace(/\D/g, '');
        const waPhone = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';
        const propMsg = encodeURIComponent(`Hello, I'm interested in: ${l.name || l.title || 'the property'} - ${l.price || ''}. Please send more details.`);
        const waLink = waPhone ? `https://wa.me/${waPhone}?text=${propMsg}` : '#';

        const features = [];
        if (l.beds) features.push(`<span>${SVG_BED}${l.beds} bed${l.beds == 1 ? '' : 's'}</span>`);
        if (l.bathrooms) features.push(`<span>${SVG_BATH}${l.bathrooms} bath${l.bathrooms == 1 ? '' : 's'}</span>`);
        if (l.size) features.push(`<span>${SVG_SIZE}${esc(String(l.size))}</span>`);
        const featuresHtml = features.join('');

        const photos = Array.isArray(l.photos) && l.photos.length ? l.photos : l.photo ? [l.photo] : [];
        let photoHtml = '';
        if (photos.length === 0) {
          photoHtml = `<div class="prop-photo-ph"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="m3 9 3-3 4 4 4-4 4 4"/><circle cx="7.5" cy="7.5" r="1"/></svg></div>`;
        } else if (photos.length === 1) {
          photoHtml = `<img src="${esc(photos[0])}" alt="${esc(l.name || 'Property')}" loading="lazy">`;
        } else {
          const sid = `slider-${li}`;
          const imgs = photos.map((u, pi) => `<img class="pslide" src="${esc(u)}" alt="${esc((l.name || 'Property') + ' photo ' + (pi + 1))}" loading="lazy" style="${pi === 0 ? '' : 'display:none'}">`).join('');
          photoHtml = `<div class="prop-slider" id="${sid}" data-idx="0">${imgs}<button class="ps-btn ps-prev" onclick="propSlide('${sid}',-1)" aria-label="Previous">&lsaquo;</button><button class="ps-btn ps-next" onclick="propSlide('${sid}',1)" aria-label="Next">&rsaquo;</button><div class="ps-dots">${photos.map((_, pi) => `<span class="ps-dot${pi === 0 ? ' active' : ''}" onclick="propSlideTo('${sid}',${pi})"></span>`).join('')}</div></div>`;
        }

        const addr = esc(l.address || l.location || l.name || '');
        const desc = esc(l.description || l.body || '');
        const price = esc(l.price || '');
        const name = esc(l.name || l.title || '');

        return `<div class="prop-card${hlClass}">
  <div class="prop-photo" style="position:relative">
    ${photoHtml}
    <span class="prop-badge ${badgeClass}">${esc(typeLabel)}</span>
    ${featBadge}
  </div>
  <div class="prop-body">
    ${price ? `<div class="prop-price">${price}</div>` : ''}
    ${name ? `<div class="prop-name">${name}</div>` : ''}
    ${addr ? `<div class="prop-loc">${addr}</div>` : ''}
    ${desc ? `<div class="prop-desc">${desc}</div>` : ''}
    ${featuresHtml ? `<div class="prop-features">${featuresHtml}</div>` : ''}
    <div class="prop-actions">
      <a href="${waLink}" class="enq-btn" target="_blank" rel="noopener">Enquire</a>
      <a href="${waLink}" class="enq-wa" target="_blank" rel="noopener" aria-label="WhatsApp">${WA_SVG}</a>
    </div>
  </div>
</div>`;
      }).join('');
    }

    // has_agents was referenced in the nav ({{#if has_agents}}) but never
    // actually computed anywhere in this block, so the "Our agents" link
    // could never appear regardless of whether the owner added any.
    extras.has_agents = (Array.isArray(c.team) && c.team.length > 0) ? 'true' : '';

    // Toggle + reorder — previously nothing here read content.theme.sections.
    const { sectionOn: peSectionOn, orderOf: peOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'listings', 'agents', 'sell', 'reviews', 'press', 'contact'],
      ['hero', 'listings', 'contact']);
    extras.has_agents = (extras.has_agents === 'true' && peSectionOn('agents')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && peSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && peSectionOn('press')) ? 'true' : '';
    extras.order_listings = String(peOrderOf('listings'));
    extras.order_agents = String(peOrderOf('agents'));
    extras.order_sell = String(peOrderOf('sell'));
    extras.order_reviews = String(peOrderOf('reviews'));
    extras.order_press = String(peOrderOf('press'));
    extras.order_contact = String(peOrderOf('contact'));

    // Dynamic nav — previously hardcoded to Listings/Agents/Sell/Contact
    // with Reviews and Press never linked regardless of content.
    const peNavItems = [
      { on: true, href: '#listings', label: 'Listings' },
      { on: extras.has_agents === 'true', href: '#agents', label: 'Our agents' },
      { on: true, href: '#sell', label: 'Sell with us' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: true, href: '#contact', label: 'Contact' },
    ];
    extras.nav_links_html = peNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n      ');
    extras.mobile_nav_links_html = peNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}" onclick="closeMobileMenu()">${esc(i.label)}</a>`).join('\n  ');
  }

  // -- GRILL-HOUSE ------------------------------------------------------------
  // grill-noir and grill-market are premium skins ($15 one-time, see addons
  // table) -- same content schema as grill-house, different index.html/
  // config.json folder. Do NOT resolve these as aliases of 'grill-house'
  // anywhere else (e.g. TEMPLATE_ID_ALIASES) -- that would collapse the
  // Pages fetch onto grill-house's own HTML instead of each skin's real
  // folder.
  if (templateId === 'grill-house' || templateId === 'restaurant' ||
    templateId === 'grill-noir' || templateId === 'grill-market' || templateId === 'grill-frame') {
    const ghTheme = c.theme || {};
    // Was hardcoded to grill-house's own default ('ember-cream') regardless
    // of templateId -- harmless while this block only served grill-house,
    // but grill-noir/grill-market sites without an explicit theme.palette
    // would otherwise silently render in grill-house's colors instead of
    // their own. Same class of bug as beauty-atelier/beauty-maison's
    // primary_color fallback -- branch by templateId here too.
    const GRILL_PALETTE_DEFAULTS = {
      'grill-house': 'ember-cream',
      'restaurant': 'ember-cream',
      'grill-noir': 'trattoria-terracotta',
      'grill-market': 'market-citrus',
      'grill-frame': 'noir-chartreuse',
    };
    const ghPalette = resolvePalette(ghTheme.palette || GRILL_PALETTE_DEFAULTS[templateId] || 'ember-cream', ghTheme.custom_accent || '');
    const grillConfig = Object.assign({}, config, {
      paletteTokens: { ember_color: ghPalette.accent1, amber_color: ghPalette.accent2 },
      defaultPrimaryColor: ghPalette.primary,
    });
    Object.assign(extras, buildGrillExtras(c, grillConfig));
    extras.primary_color = ghPalette.primary;

    // Optional hero video, same convention as hospitality-wild's watch-
    // the-film hero: c.video_url resolves via the shared hospVideoInfo()
    // helper (handles YouTube/Vimeo/direct file), falls back to
    // hero_image_url, then a plain gradient placeholder. Built as one
    // ready-to-drop HTML token here rather than nested {{#if}}s in the
    // template. Purely additive -- grill-house/grill-noir/grill-market
    // don't reference {{hero_media_html}} in their own markup, only
    // grill-frame does, so this has zero effect on them.
    const ghBizName = esc(c.business_name || c.name || '');
    let ghHeroMediaHtml = '';
    if (c.video_url) {
      const ghVideoInfo = hospVideoInfo(c.video_url);
      if (ghVideoInfo.type === 'youtube') {
        const idMatch = ghVideoInfo.embedUrl.match(/embed\/([A-Za-z0-9_-]+)/);
        const vid = idMatch ? idMatch[1] : '';
        const bg = `${ghVideoInfo.embedUrl}?autoplay=1&mute=1&loop=1&controls=0&showinfo=0&rel=0&modestbranding=1&playsinline=1${vid ? '&playlist=' + vid : ''}`;
        ghHeroMediaHtml = `<iframe src="${esc(bg)}" style="width:100%;height:100%;border:0;pointer-events:none" allow="autoplay; fullscreen" title="${ghBizName}"></iframe>`;
      } else if (ghVideoInfo.type === 'vimeo') {
        const bg = `${ghVideoInfo.embedUrl}?autoplay=1&muted=1&loop=1&background=1`;
        ghHeroMediaHtml = `<iframe src="${esc(bg)}" style="width:100%;height:100%;border:0;pointer-events:none" allow="autoplay; fullscreen" title="${ghBizName}"></iframe>`;
      } else if (ghVideoInfo.embedUrl) {
        ghHeroMediaHtml = `<video autoplay muted loop playsinline poster="${esc(c.hero_image_url || '')}"><source src="${esc(ghVideoInfo.embedUrl)}" type="video/mp4"></video>`;
      }
    }
    if (!ghHeroMediaHtml && c.hero_image_url) {
      ghHeroMediaHtml = `<img src="${esc(c.hero_image_url)}" alt="${ghBizName}">`;
    }
    extras.hero_media_html = ghHeroMediaHtml;

    const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
    extras.whatsapp_clean = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';

    // Toggle + reorder — the Design tab's Page Sections list previously
    // updated content.theme.sections but nothing here ever read it, so
    // toggling/reordering had zero effect on the live page. Every existing
    // has_X flag now ALSO requires the section be switched on; order_X
    // values drive a real CSS order once the template wraps its sections
    // in the flex container.
    const { sectionOn: ghSectionOn, orderOf: ghOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'menu', 'about', 'video', 'gallery', 'team', 'hours', 'testimonials', 'reviews', 'press', 'contact'],
      ['hero', 'menu', 'contact']);
    extras.has_team = (extras.has_team === 'true' && ghSectionOn('team')) ? 'true' : '';
    extras.has_gallery = (extras.has_gallery === 'true' && ghSectionOn('gallery')) ? 'true' : '';
    extras.has_testimonials = (extras.has_testimonials === 'true' && ghSectionOn('testimonials')) ? 'true' : '';
    extras.has_hours = (extras.has_hours === 'true' && ghSectionOn('hours')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && ghSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && ghSectionOn('press')) ? 'true' : '';
    extras.order_menu = String(ghOrderOf('menu'));
    extras.order_about = String(ghOrderOf('about'));
    extras.order_video = String(ghOrderOf('video'));
    extras.order_gallery = String(ghOrderOf('gallery'));
    extras.order_team = String(ghOrderOf('team'));
    extras.order_hours = String(ghOrderOf('hours'));
    extras.order_testimonials = String(ghOrderOf('testimonials'));
    extras.order_reviews = String(ghOrderOf('reviews'));
    extras.order_press = String(ghOrderOf('press'));
    extras.order_contact = String(ghOrderOf('contact'));

    // Dynamic nav — previously hardcoded to Menu/Team/Hours/Contact with
    // Gallery, Testimonials, Reviews and Press never linked at all
    // regardless of whether they had content. Now built from whichever
    // sections actually have something to show.
    const ghNavItems = [
      { on: true, href: '#menu', label: 'Menu' },
      { on: extras.has_gallery === 'true', href: '#gallery', label: 'Gallery' },
      { on: extras.has_team === 'true', href: '#team', label: 'Team' },
      { on: extras.has_testimonials === 'true', href: '#testimonials', label: 'Testimonials' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: extras.has_hours === 'true', href: '#hours', label: 'Hours' },
      { on: true, href: '#contact', label: 'Visit us' },
    ];
    extras.nav_links_html = ghNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n      ');
  }

  // -- BEAUTY-SALON -----------------------------------------------------------
  // beauty-atelier and beauty-maison are premium skins ($15 one-time, see
  // addons table) -- same content schema as beauty-salon, different
  // index.html/config.json folder. Do NOT resolve these as aliases of
  // 'beauty-salon' anywhere else (e.g. TEMPLATE_ID_ALIASES) -- that would
  // collapse the Pages fetch onto beauty-salon's own HTML instead of each
  // skin's real folder.
  if (templateId === 'beauty-salon' || templateId === 'beauty-atelier' || templateId === 'beauty-maison') {
    const svcs = Array.isArray(c.services) ? c.services : [];

    const isOldGrouped = svcs.length > 0 && Array.isArray(svcs[0].items);
    const hasCategories = !isOldGrouped && svcs.some(s => s.category && s.category.trim());

    let grouped = [];
    if (isOldGrouped) {
      grouped = svcs;
    } else if (hasCategories) {
      const catMap = new Map();
      svcs.forEach(item => {
        const cat = (item.category || '').trim() || 'Services';
        if (!catMap.has(cat)) catMap.set(cat, []);
        catMap.get(cat).push(item);
      });
      catMap.forEach((items, category) => grouped.push({ category, items }));
    }

    function renderSvcItem(item, isFeatured) {
      const name = esc(item.name || item.title || '');
      const desc = esc(item.description || item.body || '');
      const price = esc(item.price || '');
      const photo = item.photo || item.image || '';
      const tag = (item.tag || item.badge || '').trim();
      const badge = isFeatured && tag ? featBadgeHtml(tag) : '';
      const hlCls = isFeatured ? ' highlighted' : '';
      return `<div class="svc-item${hlCls}" style="position:relative">${badge}
        ${photo ? `<img class="svc-photo" src="${esc(photo)}" alt="${name}" loading="lazy">` : ''}
        <div class="svc-item-body">
          <div class="svc-name">${name}</div>
          ${desc ? `<div class="svc-desc">${desc}</div>` : ''}
        </div>
        ${price ? `<div class="svc-price">${price}</div>` : ''}
      </div>`;
    }

    if (grouped.length > 0) {
      const tabs = grouped.map((cat, ci) => {
        const catId = 'cat' + ci;
        const activeClass = ci === 0 ? ' active' : '';
        return `<button class="svc-tab${activeClass}" data-cat="${catId}" onclick="switchTab('${catId}')">${esc(cat.category || cat.name || 'Services')}</button>`;
      }).join('');

      const panels = grouped.map((cat, ci) => {
        const catId = 'cat' + ci;
        const activeClass = ci === 0 ? ' active' : '';
        const rawItems = Array.isArray(cat.items) ? cat.items : [];
        const { sorted: sortedItems, hasFeatured } = extractFeatured(rawItems);
        const rows = sortedItems.map((item, i) => renderSvcItem(item, hasFeatured && i === 0)).join('');
        const panelClass = `svc-panel${activeClass}${hasFeatured ? ' has-featured' : ''}`;
        return `<div class="${panelClass}" id="svc-${catId}">${rows}</div>`;
      }).join('');

      extras.services_html = `<div class="svc-tabs">${tabs}</div>${panels}`;
    } else if (svcs.length > 0) {
      const { sorted: sortedSvcs, hasFeatured } = extractFeatured(svcs);
      const rows = sortedSvcs.map((item, i) => renderSvcItem(item, hasFeatured && i === 0)).join('');
      extras.services_html = `<div class="svc-flat${hasFeatured ? ' has-featured' : ''}">${rows}</div>`;
    } else {
      extras.services_html = '';
    }

    // Real bookable services
    const bookableServices = Array.isArray(c.booking_services) ? c.booking_services : [];
    const syncedBookableServices = bookableServices.filter(s => s && s.service_id);

    extras.bookable_services_html = syncedBookableServices.map(s => {
      const svcName = esc(s.name || '');
      const svcPrice = s.price ? esc(String(s.price)) : '';
      const svcDuration = parseInt(s.duration_min, 10) || 30;
      const staffMode = s.staff_mode === 'any' ? 'any' : 'choose';
      return `<div class="svc-item">
        <div class="svc-item-body">
          <div class="svc-name">${svcName}</div>
          <div class="svc-desc">${svcDuration} min</div>
          ${svcDepositLabel(s) ? `<div class="svc-desc wcz-deposit-note">${esc(svcDepositLabel(s))}</div>` : ''}
        </div>
        ${svcPrice ? `<div class="svc-price">${svcPrice}</div>` : ''}
        <button type="button" class="wcz-slot-book-trigger wcz-slot-book-standalone" data-service-id="${esc(s.service_id)}" data-service-name="${svcName}" data-duration-min="${svcDuration}" data-price="${svcPrice}" data-staff-mode="${staffMode}" ${svcDepositAttrs(s)}>Book</button>
      </div>`;
    }).join('');

    extras.has_bookable_services = syncedBookableServices.length > 0 ? 'true' : '';

    const gallery = Array.isArray(c.gallery) ? c.gallery : [];
    extras.gallery_html = gallery.map((url, gi) =>
      `<img src="${esc(typeof url === 'string' ? url : url.url || '')}" alt="Gallery photo ${gi + 1}" loading="lazy">`
    ).join('');

    const teamMembers = Array.isArray(c.team) ? c.team : [];
    extras.team_html = teamMembers.map(member => {
      const name = esc(member.name || member.title || '');
      const role = esc(member.role || member.description || member.body || '');
      const bio = esc(member.bio || '');
      const photo = member.photo || member.image_url || '';
      const photoEl = photo ?
        `<img class="team-photo" src="${esc(photo)}" alt="${name}" loading="lazy">` :
        `<div class="team-photo-placeholder"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#C96A7E" stroke-width="1.5"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg></div>`;
      return `<div class="team-card">
        ${photoEl}
        <div class="team-name">${name}</div>
        ${role ? `<div class="team-role">${role}</div>` : ''}
        ${bio ? `<div class="team-bio">${bio}</div>` : ''}
      </div>`;
    }).join('');

    extras.hours_html = c.hours ? buildHoursGridHtml(c.hours) : '';
    const logoUrl = c.images?.logo || c.logo_url || '';
    extras.logo_img = logoUrl ? `<img class="logo-img" src="${esc(logoUrl)}" alt="${esc(c.name || 'Logo')}">` : '';
    const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
    extras.wa_phone = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';
    extras.site_name = c.business_name || c.name || '';
    extras.tagline = c.tagline || '';
    extras.phone = c.phone || c.contact?.phone || '';
    extras.address = c.address || c.location || c.contact?.address || '';
    extras.hours_text = c.hours_text || '';
    extras.hero_image_url = c.hero_image_url || c.hero_image || c.images?.hero || '';
    extras.hero_eyebrow = c.hero_eyebrow || c.tagline || 'Hair . Nails . Skin';
    extras.hero_headline = c.hero_headline || 'Where you leave feeling beautiful.';
    extras.hero_subtext = c.hero_subtext || (c._personalized?'':'Expert stylists, honest prices, same-day bookings on WhatsApp.');
    extras.hero_badge = c.hero_badge || (c._personalized?'':'Walk-ins welcome . Mon-Sat');
    extras.services_intro = c.services_intro || (c._personalized?'':'Honest prices, no surprises. Walk-ins welcome when we have space.');
    extras.team_heading = c.team_heading || 'Meet the team';
    extras.team_subtext = c.team_subtext || (c._personalized?'':'Every stylist is trained, certified and passionate about their craft.');
    extras.cta_heading = c.cta_heading || 'Ready to treat yourself?';
    extras.cta_subtext = c.cta_subtext || "Book on WhatsApp and we'll confirm your slot right away.";
    extras.map_embed_url = c.map_embed_url || c.contact?.map_embed_url || '';
    // Was hardcoded to beauty-salon's own default (#C96A7E) regardless of
    // templateId -- harmless while this block only served beauty-salon, but
    // once beauty-atelier/beauty-maison started sharing it, any site on
    // those skins without an explicit primary_color would silently render
    // in beauty-salon's pink instead of its own template's accent. Branch
    // the fallback by templateId so each skin's own default actually holds.
    const BEAUTY_PRIMARY_DEFAULTS = {
      'beauty-salon': '#C96A7E',
      'beauty-atelier': '#B5502E',
      'beauty-maison': '#C97B54',
    };
    extras.primary_color = c.primary_color || c.theme?.accent || BEAUTY_PRIMARY_DEFAULTS[templateId] || '#C96A7E';
    extras.has_gallery = gallery.length > 0 ? 'true' : '';
    extras.has_team = teamMembers.length > 0 ? 'true' : '';
    extras.has_map = extras.map_embed_url ? 'true' : '';

    // Shop / Products
    const shopProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    const hasShop = shopProducts.length > 0;
    extras.show_shop = hasShop ? 'true' : '';

    if (hasShop) {
      const shopCtx = {
        waNum: extras.wa_phone || '',
        bizName: c.business_name || c.name || '',
        addonActive: whatsappStoreActive,
        storePaymentsEnabled,
        siteId: site.id,
        checkoutApiBase
      };

      const commerce = env && env.COMMERCE_SDK ?
        await callCommerceSDK(env, shopProducts, templateId, c.theme || {}, shopCtx) :
        buildCommerceModule(shopProducts, templateId, c.theme || {}, shopCtx);

      extras.bs_shop_products_html = commerce.gridHtml;
      extras.bs_shop_filters_html = commerce.filterHtml;
      extras.wcz_qv_drawer_html = commerce.drawerHtml;
      extras.wcz_lb_html = commerce.lbHtml;
      extras.wcz_products_script = commerce.scriptHtml;
      extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
        await callCommerceCSS(env) :
        buildCommerceCSS();
    } else {
      extras.bs_shop_products_html = '';
      extras.bs_shop_filters_html = '';
    }

    // Toggle + reorder — previously nothing here read content.theme.sections.
    const { sectionOn: bsSectionOn, orderOf: bsOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'services', 'book-appointment', 'gallery', 'team', 'shop', 'reviews', 'press', 'visit'],
      ['hero', 'services', 'visit']);
    extras.has_gallery = (extras.has_gallery === 'true' && bsSectionOn('gallery')) ? 'true' : '';
    extras.has_team = (extras.has_team === 'true' && bsSectionOn('team')) ? 'true' : '';
    extras.show_shop = (extras.show_shop === 'true' && bsSectionOn('shop')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && bsSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && bsSectionOn('press')) ? 'true' : '';
    extras.order_services = String(bsOrderOf('services'));
    extras.order_book_appointment = String(bsOrderOf('book-appointment'));
    extras.order_gallery = String(bsOrderOf('gallery'));
    extras.order_team = String(bsOrderOf('team'));
    extras.order_shop = String(bsOrderOf('shop'));
    extras.order_reviews = String(bsOrderOf('reviews'));
    extras.order_press = String(bsOrderOf('press'));
    extras.order_visit = String(bsOrderOf('visit'));

    // Dynamic nav — previously fully static (Gallery/Team always shown
    // regardless of content), Reviews/Press never linked.
    const bsNavItems = [
      { on: true, href: '#services', label: 'Services' },
      { on: extras.has_gallery === 'true', href: '#gallery', label: 'Gallery' },
      { on: extras.has_team === 'true', href: '#team', label: 'Team' },
      { on: extras.show_shop === 'true', href: '#shop', label: 'Shop' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: true, href: '#visit', label: 'Visit' },
    ];
    extras.nav_links_html = bsNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n      ');
  }

  // -- MEDICAL-CLINIC ----------------------------------------------------------
  if (templateId === 'medical-clinic' || templateId === 'clinic') {
    const bookableServices = Array.isArray(c.booking_services) ? c.booking_services : [];
    const syncedBookableServices = bookableServices.filter(s => s && s.service_id);

    extras.bookable_services_html = syncedBookableServices.map(s => {
      const svcName = esc(s.name || '');
      const svcPrice = s.price ? esc(String(s.price)) : '';
      const svcDuration = parseInt(s.duration_min, 10) || 30;
      const staffMode = s.staff_mode === 'any' ? 'any' : 'choose';
      return `<div class="mc-book-card">
      <h3>${svcName}</h3>
      <p>${svcDuration} min${svcPrice ? ` &middot; ${svcPrice}` : ''}</p>
      ${svcDepositLabel(s) ? `<p class="wcz-deposit-note">${esc(svcDepositLabel(s))}</p>` : ''}
      <button type="button" class="wcz-slot-book-trigger" data-service-id="${esc(s.service_id)}" data-service-name="${svcName}" data-duration-min="${svcDuration}" data-price="${svcPrice}" data-staff-mode="${staffMode}" ${svcDepositAttrs(s)}>Book Appointment</button>
    </div>`;
    }).join('');

    extras.has_bookable_services = syncedBookableServices.length > 0 ? 'true' : '';

    // These were previously "list_present" conditionals reading raw
    // content directly (config.json), bypassing extras entirely -- which
    // meant there was no way to also gate them on the Page Sections
    // toggle. Computed explicitly here instead so they can be ANDed with
    // sectionOn() below, same as every other template in this batch.
    extras.has_services = (Array.isArray(c.services) && c.services.length > 0) ? 'true' : '';
    extras.has_team = (Array.isArray(c.team) && c.team.length > 0) ? 'true' : '';
    extras.has_testimonials = (Array.isArray(c.testimonials) && c.testimonials.length > 0) ? 'true' : '';
    extras.has_gallery = (Array.isArray(c.gallery) && c.gallery.length > 0) ? 'true' : '';
    extras.has_insurance = (Array.isArray(c.insurance) && c.insurance.length > 0) ? 'true' : '';

    const { sectionOn: mcSectionOn, orderOf: mcOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'services', 'team', 'insurance', 'testimonials', 'gallery', 'reviews', 'press', 'contact'],
      ['hero', 'contact']);
    extras.has_services = (extras.has_services === 'true' && mcSectionOn('services')) ? 'true' : '';
    extras.has_team = (extras.has_team === 'true' && mcSectionOn('team')) ? 'true' : '';
    extras.has_insurance = (extras.has_insurance === 'true' && mcSectionOn('insurance')) ? 'true' : '';
    extras.has_testimonials = (extras.has_testimonials === 'true' && mcSectionOn('testimonials')) ? 'true' : '';
    extras.has_gallery = (extras.has_gallery === 'true' && mcSectionOn('gallery')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && mcSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && mcSectionOn('press')) ? 'true' : '';
    extras.order_services = String(mcOrderOf('services'));
    extras.order_team = String(mcOrderOf('team'));
    extras.order_insurance = String(mcOrderOf('insurance'));
    extras.order_testimonials = String(mcOrderOf('testimonials'));
    extras.order_gallery = String(mcOrderOf('gallery'));
    extras.order_reviews = String(mcOrderOf('reviews'));
    extras.order_press = String(mcOrderOf('press'));
    extras.order_contact = String(mcOrderOf('contact'));

    // Dynamic nav — previously covered Services/Team/Insurance already,
    // but Testimonials/Gallery/Reviews/Press were never linked at all.
    const mcNavItems = [
      { on: extras.has_services === 'true', href: '#services', label: 'Services' },
      { on: extras.has_team === 'true', href: '#team', label: 'Our Team' },
      { on: extras.has_insurance === 'true', href: '#insurance', label: 'Insurance' },
      { on: extras.has_testimonials === 'true', href: '#testimonials', label: 'Testimonials' },
      { on: extras.has_gallery === 'true', href: '#gallery', label: 'Gallery' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: true, href: '#contact', label: 'Contact' },
    ];
    extras.nav_links_html = mcNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n      ');
    extras.mobile_nav_links_html = mcNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n  ');
  }

  // -- PERSONAL-PORTFOLIO -------------------------------------------------------
  if (templateId === 'personal-portfolio') {
    // Bookable services (speaking engagements, consulting sessions, etc.)
    const bookableServices = Array.isArray(c.booking_services) ? c.booking_services : [];
    const syncedBookableServices = bookableServices.filter(s => s && s.service_id);

    extras.bookable_services_html = syncedBookableServices.map(s => {
      const svcName = esc(s.name || '');
      const svcPrice = s.price ? esc(String(s.price)) : '';
      const svcDuration = parseInt(s.duration_min, 10) || 30;
      const staffMode = s.staff_mode === 'any' ? 'any' : 'choose';
      return `<div class="pp-book-card">
      <h3>${svcName}</h3>
      <p>${svcDuration} min${svcPrice ? ` &middot; ${svcPrice}` : ''}</p>
      ${svcDepositLabel(s) ? `<p class="wcz-deposit-note">${esc(svcDepositLabel(s))}</p>` : ''}
      <button type="button" class="wcz-slot-book-trigger" data-service-id="${esc(s.service_id)}" data-service-name="${svcName}" data-duration-min="${svcDuration}" data-price="${svcPrice}" data-staff-mode="${staffMode}" ${svcDepositAttrs(s)}>Book a Slot</button>
    </div>`;
    }).join('');
    extras.has_bookable_services = syncedBookableServices.length > 0 ? 'true' : '';

    // Socials — LinkedIn specifically has never had a home on any existing
    // template despite being a recognized key in the socials object already.
    const ppSocials = c.socials || {};
    extras.linkedin_url = ppSocials.linkedin || c.linkedin_url || '';
    extras.instagram_url = ppSocials.instagram || c.instagram_url || '';
    extras.facebook_url = ppSocials.facebook || c.facebook_url || '';
    extras.has_linkedin = extras.linkedin_url ? 'true' : '';
    extras.has_instagram = extras.instagram_url ? 'true' : '';
    extras.has_facebook = extras.facebook_url ? 'true' : '';
    extras.icon_linkedin = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M20.4 20.4h-3.5v-5.5c0-1.3 0-3-1.8-3s-2.1 1.4-2.1 2.9v5.6H9.5V9h3.4v1.6h.05c.5-.9 1.6-1.8 3.3-1.8 3.5 0 4.15 2.3 4.15 5.3v6.3zM5.7 7.4a2 2 0 110-4 2 2 0 010 4zM7.5 20.4H4V9h3.5v11.4z"/></svg>';
    extras.icon_instagram = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M12 2.16c3.2 0 3.58.01 4.85.07 3.25.15 4.77 1.69 4.92 4.92.06 1.27.07 1.65.07 4.85s-.01 3.58-.07 4.85c-.15 3.23-1.66 4.77-4.92 4.92-1.27.06-1.64.07-4.85.07s-3.58-.01-4.85-.07c-3.26-.15-4.77-1.7-4.92-4.92-.06-1.27-.07-1.65-.07-4.85s.01-3.58.07-4.85C2.38 3.86 3.9 2.31 7.15 2.16 8.42 2.1 8.8 2.16 12 2.16zM12 7a5 5 0 100 10 5 5 0 000-10zm0 8.2a3.2 3.2 0 110-6.4 3.2 3.2 0 010 6.4zm5.2-8.4a1.2 1.2 0 100-2.4 1.2 1.2 0 000 2.4z"/></svg>';
    extras.icon_facebook = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M13.5 21v-8h2.7l.4-3.1h-3.1V8c0-.9.25-1.5 1.55-1.5H16.7V3.7C16.3 3.65 15.2 3.55 13.9 3.55c-2.7 0-4.5 1.65-4.5 4.65v2.6H6.6v3.1h2.8v8h4.1z"/></svg>';

    // Shop — merch / digital products via the Universal Commerce SDK,
    // identical pattern to bold-retail/church's shop sections.
    const ppProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    if (ppProducts.length) {
      const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
      const waNum = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';
      const whatsappStoreActive = await checkAddonActive(env, site.id, 'whatsapp_store');
      const shopCtx = { waNum, bizName: c.business_name || c.name || '', addonActive: whatsappStoreActive, storePaymentsEnabled, siteId: site.id, checkoutApiBase };

      try {
        const commerce = env && env.COMMERCE_SDK ?
          await callCommerceSDK(env, ppProducts, templateId, c.theme || {}, shopCtx) :
          buildCommerceModule(ppProducts, templateId, c.theme || {}, shopCtx);

        extras.pp_products_html = commerce.gridHtml || '<p class="wcz-prod-empty">No products available.</p>';
        extras.fr_category_filters_html = commerce.filterHtml || '';
        extras.wcz_qv_drawer_html = commerce.drawerHtml || '';
        extras.wcz_lb_html = commerce.lbHtml || '';
        extras.wcz_products_script = commerce.scriptHtml || '';
        extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
          await callCommerceCSS(env).catch(() => buildCommerceCSS()) :
          buildCommerceCSS();
      } catch (err) {
        console.error('Commerce SDK error for personal-portfolio:', err);
        extras.pp_products_html = '<p class="wcz-prod-empty">Error loading products.</p>';
        extras.fr_category_filters_html = '';
      }
    } else {
      extras.pp_products_html = '';
      extras.fr_category_filters_html = '';
    }

    // These were previously "list_present" conditionals reading raw
    // content directly, bypassing extras -- computed explicitly here so
    // they can be gated by the Page Sections toggle like every other
    // template in this batch.
    extras.has_experience = (Array.isArray(c.experience) && c.experience.length > 0) ? 'true' : '';
    extras.has_awards = (Array.isArray(c.awards) && c.awards.length > 0) ? 'true' : '';
    extras.has_services = (Array.isArray(c.services) && c.services.length > 0) ? 'true' : '';
    extras.has_products = ppProducts.length > 0 ? 'true' : '';
    extras.has_testimonials = (Array.isArray(c.testimonials) && c.testimonials.length > 0) ? 'true' : '';
    extras.has_gallery = (Array.isArray(c.gallery) && c.gallery.length > 0) ? 'true' : '';
    extras.has_brands = (Array.isArray(c.brands) && c.brands.length > 0) ? 'true' : '';

    const { sectionOn: ppSectionOn, orderOf: ppOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'about', 'stats', 'experience', 'awards', 'services', 'shop', 'testimonials', 'gallery', 'reviews', 'press', 'contact'],
      ['hero', 'about', 'contact']);
    extras.has_stats = (Array.isArray(c.stats) && c.stats.length > 0 && ppSectionOn('stats')) ? 'true' : '';
    extras.order_stats = String(ppOrderOf('stats'));
    extras.has_experience = (extras.has_experience === 'true' && ppSectionOn('experience')) ? 'true' : '';
    extras.has_awards = (extras.has_awards === 'true' && ppSectionOn('awards')) ? 'true' : '';
    extras.has_services = (extras.has_services === 'true' && ppSectionOn('services')) ? 'true' : '';
    extras.has_products = (extras.has_products === 'true' && ppSectionOn('shop')) ? 'true' : '';
    extras.has_testimonials = (extras.has_testimonials === 'true' && ppSectionOn('testimonials')) ? 'true' : '';
    extras.has_gallery = (extras.has_gallery === 'true' && ppSectionOn('gallery')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && ppSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && ppSectionOn('press')) ? 'true' : '';
    extras.order_about = String(ppOrderOf('about'));
    extras.order_experience = String(ppOrderOf('experience'));
    extras.order_awards = String(ppOrderOf('awards'));
    extras.order_services = String(ppOrderOf('services'));
    extras.order_shop = String(ppOrderOf('shop'));
    extras.order_testimonials = String(ppOrderOf('testimonials'));
    extras.order_gallery = String(ppOrderOf('gallery'));
    extras.order_reviews = String(ppOrderOf('reviews'));
    extras.order_press = String(ppOrderOf('press'));
    extras.order_contact = String(ppOrderOf('contact'));

    // Dynamic nav — previously covered Experience/Awards/Shop already,
    // but Services/Testimonials/Gallery/Reviews/Press were never linked.
    const ppNavItems = [
      { on: extras.has_experience === 'true', href: '#experience', label: 'Experience' },
      { on: extras.has_awards === 'true', href: '#awards', label: 'Awards' },
      { on: extras.has_services === 'true', href: '#services', label: 'Services' },
      { on: extras.has_products === 'true', href: '#shop', label: 'Shop' },
      { on: extras.has_testimonials === 'true', href: '#testimonials', label: 'Testimonials' },
      { on: extras.has_gallery === 'true', href: '#gallery', label: 'Gallery' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: true, href: '#contact', label: 'Contact' },
    ];
    extras.nav_links_html = ppNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n      ');
    extras.mobile_nav_links_html = ppNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n  ');
  }

  // -- CREATIVE-STUDIO ----------------------------------------------------------
  if (templateId === 'creative-studio') {
    // Section toggle + reorder — the Design tab's checkboxes/arrows write
    // to content.theme.sections (an ordered array of active section keys),
    // but this template's conditionals used to check content presence
    // directly and never looked at that array at all, so the toggles were
    // a no-op. csSectionOn() now gates every optional section on both
    // "is it turned on" AND "is there content", and csOrderOf() drives the
    // actual on-page order via a flex `order` style (see page-sections
    // wrapper in the template) — sections never added to theme.sections
    // sort to the end in their default relative order rather than vanishing.
    const CS_DEFAULT_SECTIONS = ['hero', 'gallery', 'about', 'rooms', 'booking-services', 'testimonials', 'reviews', 'press', 'hours', 'contact'];
    const CS_REQUIRED = new Set(['hero', 'contact']);
    const csSections = (c.theme && Array.isArray(c.theme.sections) && c.theme.sections.length) ?
      c.theme.sections : CS_DEFAULT_SECTIONS;
    const csSectionOn = (key) => CS_REQUIRED.has(key) || csSections.includes(key);
    const csOrderOf = (key) => { const i = csSections.indexOf(key); return i === -1 ? 999 : i; };
    extras.order_gallery = String(csOrderOf('gallery'));
    extras.order_about = String(csOrderOf('about'));
    extras.order_packages = String(csOrderOf('rooms'));
    extras.order_sessions = String(csOrderOf('booking-services'));
    extras.order_testimonials = String(csOrderOf('testimonials'));
    extras.order_reviews = String(csOrderOf('reviews'));
    extras.order_press = String(csOrderOf('press'));
    extras.order_hours = String(csOrderOf('hours'));
    extras.order_contact = String(csOrderOf('contact'));

    // Reviews/Press are computed generically above (every template gets
    // them), but creative-studio ALSO has a real Page Sections reorder UI
    // — so here, unlike the other 14 templates, the toggle is a genuine
    // AND with the Design tab's own on/off switch, not just each panel's
    // own separate checkbox.
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && csSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && csSectionOn('press')) ? 'true' : '';

    extras.has_about = csSectionOn('about') ? 'true' : '';

    // Hours — the generic top-of-function block above already computed
    // open_badge_html/hours_grid_html for every template whenever c.hours
    // exists, with no way to hide them. Respect the toggle here: clear
    // them (and the section's own has_hours flag) if hours was turned off.
    if (!csSectionOn('hours')) {
      extras.open_badge_html = '';
      extras.hours_grid_html = '';
    }
    extras.has_hours = (csSectionOn('hours') && c.hours) ? 'true' : '';

    // Packages — full-day / multi-day coverage, date-range booking.
    // Reads from content.rooms (not content.packages) deliberately — this
    // lets creative-studio share the exact same editor UI, sync logic,
    // and bookings-worker resource machinery hospitality-inn's Rooms panel
    // already uses, relabeled "Packages" for this template. Using
    // content.packages here would collide with hospitality-inn's own
    // "packages" field, which means something different for that template
    // (bundled deals, not individually bookable).
    const packages = Array.isArray(c.rooms) ? c.rooms : [];
    extras.has_packages = (csSectionOn('rooms') && packages.length > 0) ? 'true' : '';
    extras.packages_html = packages.map((p) => {
      const resourceId = p.resource_id || p.resourceId || p.id || '';
      const tag = (p.tag || p.badge || '').trim();
      const featClass = p.featured ? ' featured' : '';
      const priceUnit = p.price_unit || p.unit || '';
      const bookBtn = resourceId
        ? `<button type="button" class="wcz-book-trigger">Check Availability</button>`
        : '';
      return `<div class="cs-pkg-card${featClass}" data-resource-id="${esc(resourceId)}" data-room-name="${esc(p.name || '')}">
      ${tag ? `<span class="cs-pkg-tag">${esc(tag)}</span>` : ''}
      <h3>${esc(p.name || '')}</h3>
      ${p.price ? `<div class="cs-pkg-price">${esc(p.price)}${priceUnit ? `<span>${esc(priceUnit)}</span>` : ''}</div>` : ''}
      ${p.description ? `<p class="cs-pkg-desc">${esc(p.description)}</p>` : ''}
      ${bookBtn}
    </div>`;
    }).join('');

    // Sessions — shorter, time-slot bookings.
    const bookableServices = Array.isArray(c.booking_services) ? c.booking_services : [];
    const syncedBookableServices = bookableServices.filter(s => s && s.service_id);
    extras.has_bookable_services = (csSectionOn('booking-services') && syncedBookableServices.length > 0) ? 'true' : '';
    extras.bookable_services_html = syncedBookableServices.map(s => {
      const svcName = esc(s.name || '');
      const svcPrice = s.price ? esc(String(s.price)) : '';
      const svcDuration = parseInt(s.duration_min, 10) || 30;
      const staffMode = s.staff_mode === 'any' ? 'any' : 'choose';
      return `<div class="cs-session-card">
      <h3>${svcName}</h3>
      <p>${svcDuration} min${svcPrice ? ` &middot; ${svcPrice}` : ''}</p>
      ${svcDepositLabel(s) ? `<p class="wcz-deposit-note">${esc(svcDepositLabel(s))}</p>` : ''}
      <button type="button" class="wcz-slot-book-trigger" data-service-id="${esc(s.service_id)}" data-service-name="${svcName}" data-duration-min="${svcDuration}" data-price="${svcPrice}" data-staff-mode="${staffMode}" ${svcDepositAttrs(s)}>Book Session</button>
    </div>`;
    }).join('');

    // Instagram — the one social platform that actually matters most for
    // this audience, surfaced as its own CTA rather than a small icon.
    const csSocials = c.socials || {};
    extras.instagram_url = csSocials.instagram || c.instagram_url || '';
    extras.has_instagram = extras.instagram_url ? 'true' : '';

    // NOTE ON NESTED {{#if}} — this template's conditionals must never be
    // nested inside one another. The engine's {{#if}}/{{/if}} matching is
    // a simple non-greedy regex per flag, processed one flag at a time —
    // it has no concept of matching pairs, so a nested {{#if inner}} steals
    // the outer flag's {{/if}}, silently truncating or deleting real
    // content (this is exactly what was deleting the whole gallery grid).
    // Every conditional block below is precomputed as a flat HTML string
    // here and emitted via a plain {{token}}, never a nested {{#if}}.

    // About section — photo, credentials, and Instagram link are each
    // optional; precomputed here instead of nested inside {{#if has_about}}.
    extras.about_photo_html = c.hero_image_url ?
      `<img src="${esc(c.hero_image_url)}" alt="${esc(c.business_name || c.name || '')}">` : '';
    extras.about_social_html = extras.instagram_url ?
      `<div class="cs-about-social"><a href="${esc(extras.instagram_url)}" target="_blank" rel="noopener">Follow on Instagram</a></div>` : '';

    const csTestimonials = Array.isArray(c.testimonials) ? c.testimonials : [];
    extras.has_testimonials = (csSectionOn('testimonials') && csTestimonials.length > 0) ? 'true' : '';

    // Hero — resolves to a playable embed (YouTube/Vimeo iframe, or a
    // direct file <video>) with autoplay/mute/loop so it behaves like a
    // silent looping background video either way. {{video_url}} in the
    // template previously had nothing promoting it into a real token, and
    // even when present a raw <video><source> tag can't play YouTube/Vimeo
    // links, which is what this audience will paste almost every time.
    // The whole hero <section> — video, image, or slim fallback — is built
    // as one block here rather than as nested {{#if}}s in the template.
    const csTypeLabel = (config.typeLabels || {})[templateId] || c.business_type_label || config.defaultTypeLabel || '';
    const csBizName = esc(c.business_name || c.name || '');
    let csHeroMediaHtml = '';
    if (c.video_url) {
      const heroInfo = hospVideoInfo(c.video_url);
      if (heroInfo.type === 'youtube') {
        const idMatch = heroInfo.embedUrl.match(/embed\/([A-Za-z0-9_-]+)/);
        const vid = idMatch ? idMatch[1] : '';
        const bg = `${heroInfo.embedUrl}?autoplay=1&mute=1&loop=1&controls=0&showinfo=0&rel=0&modestbranding=1&playsinline=1${vid ? '&playlist=' + vid : ''}`;
        csHeroMediaHtml = `<iframe src="${esc(bg)}" style="width:100%;height:100%;border:0;pointer-events:none" allow="autoplay; fullscreen" title="${csBizName}"></iframe>`;
      } else if (heroInfo.type === 'vimeo') {
        const bg = `${heroInfo.embedUrl}?autoplay=1&muted=1&loop=1&background=1`;
        csHeroMediaHtml = `<iframe src="${esc(bg)}" style="width:100%;height:100%;border:0;pointer-events:none" allow="autoplay; fullscreen" title="${csBizName}"></iframe>`;
      } else if (heroInfo.embedUrl) {
        csHeroMediaHtml = `<video autoplay muted loop playsinline poster="${esc(c.hero_image_url || '')}"><source src="${esc(heroInfo.embedUrl)}" type="video/mp4"></video>`;
      }
    }
    if (!csHeroMediaHtml && c.hero_image_url) {
      csHeroMediaHtml = `<img src="${esc(c.hero_image_url)}" alt="${csBizName}">`;
    }
    if (csHeroMediaHtml) {
      extras.hero_section_class = 'cs-hero';
      extras.hero_section_html = `<div class="cs-hero-media">${csHeroMediaHtml}</div>
  <div class="cs-hero-scrim"></div>
  <div class="wrap cs-hero-content">
    <div class="cs-hero-eyebrow">${esc(csTypeLabel)}</div>
    <h1 class="cs-hero-name">${csBizName}</h1>
  </div>
  <div class="cs-hero-scroll">Scroll<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg></div>`;
    } else {
      extras.hero_section_class = 'cs-hero-slim';
      extras.hero_section_html = `<div class="wrap">
    <div class="cs-hero-eyebrow">${esc(csTypeLabel)}</div>
    <h1 class="cs-hero-name">${csBizName}</h1>
  </div>`;
    }

    // Portfolio gallery — resolves each video item's pasted URL into a real
    // embed URL + type, so every gallery item can independently be a
    // YouTube, Vimeo, or direct-file video (not just one hero slot), and
    // builds the filter-chip bar from whatever categories the owner
    // actually used (skips the bar entirely below one real category).
    // The whole filter bar (or nothing) is precomputed as one block rather
    // than a nested {{#if has_gallery_filters}} inside {{#if has_gallery}}.
    const csGallery = Array.isArray(c.gallery) ? c.gallery : [];
    c.gallery = csGallery.map(item => {
      if (item && item.type === 'video' && item.video_url) {
        const info = hospVideoInfo(item.video_url);
        return { ...item, video_url: info.embedUrl || item.video_url, embed_type: info.type || 'file' };
      }
      return item;
    });
    extras.has_gallery = (csSectionOn('gallery') && c.gallery.length > 0) ? 'true' : '';

    const csCategories = [...new Set(c.gallery.map(i => (i && i.category || '').trim()).filter(Boolean))];
    extras.gallery_filters_bar_html = csCategories.length > 1 ?
      `<div class="cs-filters" id="cs-filters">
        <button type="button" class="cs-filter active" data-filter="">All</button>
        ${csCategories.map(cat => `<button type="button" class="cs-filter" data-filter="${esc(cat)}">${esc(cat)}</button>`).join('')}
      </div>` : '';
  }

  // -- SCHOOL-INSTITUTION -----------------------------------------------------
  if (
    templateId === 'school-institution' ||
    templateId === 'school' ||
    templateId === 'sports'
  ) {
    const theme = c.theme || {};
    const sections = Array.isArray(theme.sections) ? theme.sections :
      ['hero', 'about', 'programmes', 'team', 'events', 'gallery', 'testimonials', 'reviews', 'press', 'contact'];

    extras.show_programmes = (sections.includes('services') || sections.includes('programmes') || sections.includes('menu')) ? 'true' : '';
    extras.show_team = sections.includes('team') ? 'true' : '';
    extras.show_events = sections.includes('events') ? 'true' : '';
    extras.show_gallery = sections.includes('gallery') ? 'true' : '';
    extras.show_testimonials = sections.includes('testimonials') ? 'true' : '';
    extras.show_reviews = sections.includes('reviews') ? 'true' : '';
    extras.show_press = (sections.includes('press') && extras.show_press_section) ? 'true' : '';

    // Shop / Products
    const shopProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    const hasShop = shopProducts.length > 0 && sections.includes('shop');
    extras.school_shop_note = env.demoShop?'Preview the catalogue and try checkout without placing an order.':
      storePaymentsEnabled?'Choose an item to see available payment options.':whatsappStoreActive?'Order on WhatsApp to confirm availability.':'Contact the school for availability.';
    extras.show_shop = hasShop ? 'true' : '';

    if (hasShop) {
      const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
      const waNum = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';
      const shopCtx = {
        waNum: waNum || '',
        bizName: c.business_name || c.name || '',
        addonActive: whatsappStoreActive,
        storePaymentsEnabled,
        siteId: site.id,
        checkoutApiBase
      };

      const commerce = env && env.COMMERCE_SDK ?
        await callCommerceSDK(env, shopProducts, templateId, c.theme || {}, shopCtx) :
        buildCommerceModule(shopProducts, templateId, c.theme || {}, shopCtx);

      extras.si_shop_products_html = commerce.gridHtml;
      extras.si_shop_filters_html = commerce.filterHtml;
      extras.wcz_qv_drawer_html = commerce.drawerHtml;
      extras.wcz_lb_html = commerce.lbHtml;
      extras.wcz_products_script = commerce.scriptHtml;
      extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
        await callCommerceCSS(env) :
        buildCommerceCSS();
    } else {
      extras.si_shop_products_html = '';
      extras.si_shop_filters_html = '';
    }

    const _phone = c.phone || c.contact?.phone || '';
    const _email = c.email || c.contact?.email || '';
    const _address = c.address || c.location || c.contact?.address || '';
    const _wa = c.whatsapp || c.contact?.whatsapp || _phone;
    const _logo = c.images?.logo || c.logo_url || '';
    const _hero = c.images?.hero || c.hero_image_url || c.hero_image || '';

    extras.has_phone = _phone ? 'true' : '';
    extras.has_email = _email ? 'true' : '';
    extras.has_address = _address ? 'true' : '';
    extras.has_whatsapp = _wa ? 'true' : '';
    extras.has_logo = _logo ? 'true' : '';
    extras.has_hero = _hero ? 'true' : '';
    extras.has_facebook = c.facebook_url ? 'true' : '';
    extras.has_instagram = c.instagram_url ? 'true' : '';
    extras.has_twitter = c.twitter_url ? 'true' : '';

    extras.phone = _phone;
    extras.email = _email;
    extras.address = _address;
    extras.whatsapp = (() => { const d = _wa.replace(/\D/g, ''); return d.startsWith('263') ? d : d ? '263' + d.replace(/^0/, '') : ''; })();
    extras.logo_url = _logo;
    extras.hero_image_url = _hero;
    extras.facebook_url = c.facebook_url || '';
    extras.instagram_url = c.instagram_url || '';
    extras.twitter_url = c.twitter_url || '';

    const programmesHtml = buildSchoolProgrammesHtml(c);
    const teamHtml = buildSchoolTeamHtml(c);
    const eventsHtml = buildSchoolEventsHtml(c);
    const photos=schoolPhotos(c,sections);
    const galleryHtml = buildSchoolGalleryHtml({...c,gallery:photos.gallery});
    extras.school_story_image=photos.story?`<div class="si-about__img"><img src="${esc(photos.story)}" alt="About ${esc(c.business_name)}" loading="lazy"></div>`:'';
    extras.school_welcome_photo=photos.portrait?`<img class="school-portrait" alt="Head of school" src="${esc(photos.portrait)}" loading="lazy">`:'';
    const testiHtml = buildSchoolTestiHtml(c);

    // Render school sections directly. Reviews contain their own script tag,
    // which previously ended the surrounding injection script mid-string.
    extras.schoolSections = {
      siProgrammes: programmesHtml, siTeam: teamHtml, siEvents: eventsHtml,
      siGallery: galleryHtml, siTestimonials: testiHtml,
      siReviews: extras.reviews_section_html, siPress: extras.press_section_html
    };

    // Reorder — sections.indexOf gives each section's position directly
    // since `sections` is already the resolved theme.sections array above.
    const siOrderOf = (key) => { const i = sections.indexOf(key); return i === -1 ? 999 : i; };
    extras.order_about = String(siOrderOf('about'));
    extras.order_programmes = String(siOrderOf(sections.includes('services')?'services':'programmes'));
    extras.order_team = String(siOrderOf('team'));
    extras.order_events = String(siOrderOf('events'));
    extras.order_gallery = String(siOrderOf('gallery'));
    extras.order_shop = String(siOrderOf('shop'));
    extras.order_testimonials = String(siOrderOf('testimonials'));
    extras.order_reviews = String(siOrderOf('reviews'));
    extras.order_press = String(siOrderOf('press'));
    extras.order_contact = String(siOrderOf('contact'));

    // Dynamic nav — Programmes/Team/Events/Shop were already conditional;
    // Gallery, Testimonials, Reviews, and Press were never linked at all.
    if(!programmesHtml)extras.show_programmes='';
    if(!teamHtml)extras.show_team='';
    if(!eventsHtml)extras.show_events='';
    if(!galleryHtml)extras.show_gallery='';
    if(!testiHtml)extras.show_testimonials='';
    const siNavItems = [
      { on: extras.show_programmes === 'true', href: '#programmes', label: 'Programmes' },
      { on: extras.show_team === 'true', href: '#team', label: 'Our Team' },
      { on: extras.show_events === 'true', href: '#events', label: 'Events' },
      { on: extras.show_gallery === 'true', href: '#gallery', label: 'Gallery' },
      { on: extras.show_shop === 'true', href: '#shop', label: 'Shop' },
      { on: extras.show_testimonials === 'true', href: '#testimonials', label: 'Testimonials' },
      { on: extras.show_reviews === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
    ];
    extras.nav_links_html = siNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n    ');
    extras.mobile_nav_links_html = siNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}" onclick="closeMobileMenu()">${esc(i.label)}</a>`).join('\n  ');
    schoolExtras(c,site,extras,sections);
    for(const key of ['business_name','about_text','tagline','email','address','phone','logo_url','hero_image_url']){
      extras[key]=esc(({business_name:c.business_name,about_text:c.about,tagline:c.tagline})[key]??extras[key]);
    }
  }

  // -- CREATIVE-PERFORMER ------------------------------------------------------
  // Premium musician/performer template. Reuses the platform's real
  // socials object (c.socials.{platform}, fixed keys -- confirmed this is
  // the actual shape used elsewhere before writing this, not an array)
  // and gates the hero press pull-quote on actually having content, same
  // reasoning as press/reviews/tracks elsewhere -- an empty quote block
  // with nothing to show just looks broken, not minimal.
  if (templateId === 'creative-performer') {
    const perfSocials = c.socials || {};
    extras.facebook_url = perfSocials.facebook || '';
    extras.instagram_url = perfSocials.instagram || '';
    extras.youtube_url = perfSocials.youtube || '';
    extras.spotify_url = perfSocials.spotify || '';
    extras.has_facebook = extras.facebook_url ? 'true' : '';
    extras.has_instagram = extras.instagram_url ? 'true' : '';
    extras.has_youtube = extras.youtube_url ? 'true' : '';
    extras.has_spotify = extras.spotify_url ? 'true' : '';
    extras.icon_instagram = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 2.16c3.2 0 3.58.01 4.85.07 3.25.15 4.77 1.69 4.92 4.92.06 1.27.07 1.65.07 4.85s-.01 3.58-.07 4.85c-.15 3.23-1.66 4.77-4.92 4.92-1.27.06-1.64.07-4.85.07s-3.58-.01-4.85-.07c-3.26-.15-4.77-1.7-4.92-4.92-.06-1.27-.07-1.65-.07-4.85s.01-3.58.07-4.85C2.38 3.86 3.9 2.31 7.15 2.16 8.42 2.1 8.8 2.16 12 2.16zM12 7a5 5 0 100 10 5 5 0 000-10zm0 8.2a3.2 3.2 0 110-6.4 3.2 3.2 0 010 6.4zm5.2-8.4a1.2 1.2 0 100-2.4 1.2 1.2 0 000 2.4z"/></svg>';
    extras.icon_facebook = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M13.5 21v-8h2.7l.4-3.1h-3.1V8c0-.9.25-1.5 1.55-1.5H16.7V3.7C16.3 3.65 15.2 3.55 13.9 3.55c-2.7 0-4.5 1.65-4.5 4.65v2.6H6.6v3.1h2.8v8h4.1z"/></svg>';
    extras.icon_youtube = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M21.6 7.2a2.8 2.8 0 00-2-2C17.9 4.7 12 4.7 12 4.7s-5.9 0-7.6.5a2.8 2.8 0 00-2 2A28.9 28.9 0 002 12a28.9 28.9 0 00.4 4.8 2.8 2.8 0 002 2c1.7.5 7.6.5 7.6.5s5.9 0 7.6-.5a2.8 2.8 0 002-2 28.9 28.9 0 00.4-4.8 28.9 28.9 0 00-.4-4.8zM9.8 15.2V8.8l5.3 3.2-5.3 3.2z"/></svg>';
    extras.icon_spotify = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 2a10 10 0 100 20 10 10 0 000-20zm4.3 14.4a.6.6 0 01-.85.2c-2.3-1.4-5.3-1.75-8.7-1a.6.6 0 11-.27-1.2c3.75-.85 7-.45 9.6 1.1a.6.6 0 01.22.9zm1.2-2.75a.75.75 0 01-1.05.25c-2.65-1.6-6.7-2.1-9.8-1.15a.75.75 0 11-.45-1.45c3.55-1.05 8-.5 11 1.3a.75.75 0 01.3 1.05zm.1-2.85C14.8 8.9 9.3 8.7 6.1 9.7a.9.9 0 11-.55-1.7c3.7-1.15 9.8-.9 13.2 1.15a.9.9 0 01-.9 1.55z"/></svg>';

    extras.show_press_quote = (c.press_pull_quote || '').trim() ? 'true' : '';
    extras.press_pull_quote = c.press_pull_quote || '';
    extras.press_pull_source = c.press_pull_source || '';

    const perfProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    const perfRawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
    const perfWaNum = perfRawPhone.startsWith('263') ? perfRawPhone : perfRawPhone ? '263' + perfRawPhone.replace(/^0/, '') : '';
    const perfShopCtx = {
      waNum: perfWaNum, bizName: c.business_name || c.name || '',
      addonActive: whatsappStoreActive, storePaymentsEnabled,
      siteId: site.id, checkoutApiBase,
    };
    const perfCommerce = env && env.COMMERCE_SDK ?
      await callCommerceSDK(env, perfProducts, 'creative-performer', c.theme || {}, perfShopCtx) :
      buildCommerceModule(perfProducts, 'creative-performer', c.theme || {}, perfShopCtx);
    // Skip only empty non-demo storefronts. Keep all checkout resources for previews.
    const noStore=c.theme?.artist?.enabled && !perfProducts.length && !env.demoShop &&
      !site.draft_subdomain?.startsWith('demo-') && !/WCZ_(?:PROMPT|CLAIM)_REF\s*=\s*["'][^"']/.test(perfCommerce.scriptHtml||'');
    if(!noStore){
      extras.music_products_html = perfCommerce.gridHtml;
      extras.wcz_qv_drawer_html = perfCommerce.drawerHtml;
      extras.wcz_lb_html = perfCommerce.lbHtml;
      extras.wcz_products_script = perfCommerce.scriptHtml;
      extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
        await callCommerceCSS(env) :
        buildCommerceCSS();
    }
  }
  // -- CREATIVE-PHOTOGRAPHER ----------------------------------------------------
  // Premium photographer/visual-artist template. Category filter bar reuses
  // creative-studio's exact logic (confirmed the gallery item's category
  // field is real and editable before writing this) so a photographer's
  // "Weddings / Portraits / Events" categories work identically to how
  // creative-studio already filters its own gallery.
  if (templateId === 'creative-photographer') {
    const photoSocials = c.socials || {};
    extras.facebook_url = photoSocials.facebook || '';
    extras.instagram_url = photoSocials.instagram || '';
    extras.has_facebook = extras.facebook_url ? 'true' : '';
    extras.has_instagram = extras.instagram_url ? 'true' : '';
    extras.icon_instagram = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M12 2.16c3.2 0 3.58.01 4.85.07 3.25.15 4.77 1.69 4.92 4.92.06 1.27.07 1.65.07 4.85s-.01 3.58-.07 4.85c-.15 3.23-1.66 4.77-4.92 4.92-1.27.06-1.64.07-4.85.07s-3.58-.01-4.85-.07c-3.26-.15-4.77-1.7-4.92-4.92-.06-1.27-.07-1.65-.07-4.85s.01-3.58.07-4.85C2.38 3.86 3.9 2.31 7.15 2.16 8.42 2.1 8.8 2.16 12 2.16zM12 7a5 5 0 100 10 5 5 0 000-10zm0 8.2a3.2 3.2 0 110-6.4 3.2 3.2 0 010 6.4zm5.2-8.4a1.2 1.2 0 100-2.4 1.2 1.2 0 000 2.4z"/></svg>';
    extras.icon_facebook = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M13.5 21v-8h2.7l.4-3.1h-3.1V8c0-.9.25-1.5 1.55-1.5H16.7V3.7C16.3 3.65 15.2 3.55 13.9 3.55c-2.7 0-4.5 1.65-4.5 4.65v2.6H6.6v3.1h2.8v8h4.1z"/></svg>';

    extras.show_press_quote = (c.press_pull_quote || '').trim() ? 'true' : '';
    extras.press_pull_quote = c.press_pull_quote || '';
    extras.press_pull_source = c.press_pull_source || '';

    // Category filter bar -- identical logic to creative-studio's own
    // gallery_filters_bar_html, applied here since this template uses the
    // same category-tagged gallery items.
    const photoGallery = Array.isArray(c.gallery) ? c.gallery : [];
    const photoCategories = [...new Set(photoGallery.map(i => (i && i.category || '').trim()).filter(Boolean))];
    extras.gallery_filters_bar_html = photoCategories.length > 1 ?
      `<div class="cat-filter-bar" id="cs-filters">
        <button type="button" class="cs-filter cat-pill active" data-filter="">All</button>
        ${photoCategories.map(cat => `<button type="button" class="cs-filter cat-pill" data-filter="${esc(cat)}">${esc(cat)}</button>`).join('')}
      </div>` : '';

    // Bookable sessions -- same booking_services pattern as every other
    // template, styled as the dark "Book a Session" band's session cards.
    const photoBookable = (Array.isArray(c.booking_services) ? c.booking_services : []).filter(s => s && s.service_id);
    extras.bookable_services_html = photoBookable.map(s => {
      const svcName = esc(s.name || '');
      const svcPrice = s.price ? esc(String(s.price)) : '';
      const svcDuration = parseInt(s.duration_min, 10) || 60;
      const staffMode = s.staff_mode === 'any' ? 'any' : 'choose';
      return `<div class="session-card">
        <h4>${svcName}</h4>
        <p>${svcDuration} min${svcPrice ? ` &middot; ${svcPrice}` : ''}</p>
        ${svcDepositLabel(s) ? `<p class="wcz-deposit-note" style="color:rgba(246,244,240,.5);font-size:.78rem;margin-bottom:10px">${esc(svcDepositLabel(s))}</p>` : ''}
        <button type="button" class="wcz-slot-book-trigger btn-book" data-service-id="${esc(s.service_id)}" data-service-name="${svcName}" data-duration-min="${svcDuration}" data-price="${svcPrice}" data-staff-mode="${staffMode}" ${svcDepositAttrs(s)}>Enquire</button>
      </div>`;
    }).join('');

    // Prints -- Commerce SDK, same integration pattern as every other
    // shop-enabled template.
    const photoProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    const photoRawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
    const photoWaNum = photoRawPhone.startsWith('263') ? photoRawPhone : photoRawPhone ? '263' + photoRawPhone.replace(/^0/, '') : '';
    const photoShopCtx = {
      waNum: photoWaNum, bizName: c.business_name || c.name || '',
      addonActive: whatsappStoreActive, storePaymentsEnabled,
      siteId: site.id, checkoutApiBase,
    };
    const photoCommerce = env && env.COMMERCE_SDK ?
      await callCommerceSDK(env, photoProducts, 'creative-photographer', c.theme || {}, photoShopCtx) :
      buildCommerceModule(photoProducts, 'creative-photographer', c.theme || {}, photoShopCtx);
    extras.print_products_html = photoCommerce.gridHtml;
    extras.wcz_qv_drawer_html = photoCommerce.drawerHtml;
    extras.wcz_lb_html = photoCommerce.lbHtml;
    extras.wcz_products_script = photoCommerce.scriptHtml;
    extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
      await callCommerceCSS(env) :
      buildCommerceCSS();
  }

  // -- ELITE-BESPOKE ------------------------------------------------------------
  // Was previously using a raw {{#each products}} against the legacy
  // content.products array -- completely disconnected from the editor's
  // real "Products & Catalogue" panel, which manages the actual products
  // table via products-worker. getStoreProducts() below is the same call
  // every working template makes: tries the real table first, only falls
  // back to the legacy array if that's empty. This is what makes "add a
  // product in the editor" and "see it on the live site" the same action.
  if (templateId === 'elite-bespoke') {
    const eProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
    const waNum = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';
    const shopCtx = {
      waNum, bizName: c.business_name || c.name || '',
      addonActive: whatsappStoreActive, storePaymentsEnabled,
      siteId: site.id, checkoutApiBase,
    };
    // No 'elite-bespoke' entry in TEMPLATE_RENDERER_MAP -- resolveRenderer()
    // falls back to the default (fashion) card style, which works fine
    // against this template's dark/gold palette since buildCommerceCSS()
    // uses CSS custom properties with sane fallbacks, not hardcoded colors.
    const eCommerce = env && env.COMMERCE_SDK ?
      await callCommerceSDK(env, eProducts, 'elite-bespoke', c.theme || {}, shopCtx) :
      buildCommerceModule(eProducts, 'elite-bespoke', c.theme || {}, shopCtx);
    extras.elite_products_html = eCommerce.gridHtml;
    extras.wcz_qv_drawer_html = eCommerce.drawerHtml;
    extras.wcz_lb_html = eCommerce.lbHtml;
    extras.wcz_products_script = eCommerce.scriptHtml;
    extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
      await callCommerceCSS(env) :
      buildCommerceCSS();
  }

  // -- BOUTIQUE-FASHION -------------------------------------------------------
  if (templateId === 'boutique-fashion' || templateId === 'boutique' || templateId === 'fashion') {
    const bSocials = c.socials || {};

    const bName = (c.business_name || c.name || '').trim();
    const bWords = bName.split(/\s+/);
    const bHalf = Math.ceil(bWords.length / 2);
    const line1 = bWords.slice(0, bHalf).join(' ');
    const line2 = bWords.slice(bHalf).join(' ');
    extras.bf_hero_headline_html = line2 ?
      `${esc(line1)}<br><em>${esc(line2)}</em>` :
      esc(line1);

    extras.facebook_url = bSocials.facebook || c.facebook_url || '';
    extras.instagram_url = bSocials.instagram || c.instagram_url || '';
    extras.tiktok_url = bSocials.tiktok || c.tiktok_url || '';
    extras.has_facebook = extras.facebook_url ? 'true' : '';
    extras.has_instagram = extras.instagram_url ? 'true' : '';
    extras.has_tiktok = extras.tiktok_url ? 'true' : '';
    extras.has_whatsapp_social = !!(bSocials.whatsapp || c.whatsapp_social) ? 'true' : '';

    extras.has_logo = (c.images?.logo || c.logo_url) ? 'true' : '';
    extras.logo_url = c.images?.logo || c.logo_url || '';
    extras.hero_image_url = c.images?.hero || c.hero_image_url || c.hero_image || '';

    const bGallery = Array.isArray(c.gallery) ? c.gallery : [];
    const bGal0 = bGallery[0];
    extras.gallery_0_url = typeof bGal0 === 'string' ? bGal0 : (bGal0?.url || bGal0?.src || '');

    extras.phone = c.phone || c.contact?.phone || '';
    extras.email = c.email || c.contact?.email || '';
    extras.address = c.address || c.location || c.contact?.address || '';

    const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
    const waNum = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';
    extras.whatsapp_clean = waNum;

    if (waNum) {
      extras.wa_href_general = `https://wa.me/${waNum}?text=${encodeURIComponent('Hello, I found you on websites.co.zw!')}`;
      extras.wa_href_order = `https://wa.me/${waNum}?text=${encodeURIComponent('Hello, I would like to place an order.')}`;
    } else {
      extras.wa_href_general = '#';
      extras.wa_href_order = '#';
    }

    const bProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    const bServices = fashionGroups(c,bProducts);
    const bTestimonials = Array.isArray(c.testimonials) ? c.testimonials : [];
    extras.has_services = bServices.length ? 'true' : '';
    extras.has_products = bProducts.length ? 'true' : '';
    extras.has_gallery = bGallery.length && (!Array.isArray(c.theme?.sections)||c.theme.sections.includes('gallery')) ? 'true' : '';
    extras.has_testimonials = bTestimonials.length ? 'true' : '';
    extras.services_intro = c.services_intro || '';

    extras.bf_collections_html = bServices.map((s, i) => {
      const num = String(i + 1).padStart(2, '0');
      const name = esc(s.name || s.title || '');
      const body = esc(s.body || s.description || '');
      const cover=String(s.photo||s.image_url||'');
      const linked=bProducts.some(p=>c.theme?.productCollections?.[p.id]===String(s.name||s.title||'').trim());
      return `<div class="col-card reveal">
  ${/^https:\/\//i.test(cover)?`<img alt="" src="${esc(cover)}" loading="lazy" style="width:100%;aspect-ratio:4/5;object-fit:cover;margin-bottom:18px">`:''}
  <div class="col-num">${num}</div>
  <div class="col-name">${linked?`<a href="#drops" data-shop-collection="${name}" style="color:inherit;text-decoration:underline">${name} →</a>`:name}</div>
  ${body ? `<div class="col-body">${body}</div>` : ''}
</div>`;
    }).join('');

    const shopCtx = { waNum, bizName: bName, addonActive: whatsappStoreActive, storePaymentsEnabled, siteId: site.id, checkoutApiBase };
    const commerce = env && env.COMMERCE_SDK ?
      await callCommerceSDK(env, bProducts, 'boutique-fashion', c.theme || {}, shopCtx) :
      buildCommerceModule(bProducts, 'boutique-fashion', c.theme || {}, shopCtx);
    extras.bf_products_html = commerce.gridHtml;
    extras.fr_category_filters_html = commerce.filterHtml;
    extras.wcz_qv_drawer_html = commerce.drawerHtml;
    extras.wcz_lb_html = commerce.lbHtml;
    extras.wcz_products_script = commerce.scriptHtml;
    extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
      await callCommerceCSS(env) :
      buildCommerceCSS();

    extras.bf_gallery_html = bGallery.map((img) => {
      const src = typeof img === 'string' ? img : (img.url || img.src || '');
      const alt = typeof img === 'object' ? (img.alt || img.caption || '') : '';
      if (!src) return '';
      return `<div class="g-item"><img src="${esc(src)}" alt="${esc(alt)}" loading="lazy"></div>`;
    }).filter(Boolean).join('');

    const STAR_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" fill="#c8a24a" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    extras.bf_testimonials_html = bTestimonials.map((t) => {
      const text = esc(t.text || t.quote || t.review || '');
      const name = esc(t.name || '');
      const role = esc(t.role || t.position || '');
      const photo = t.photo || t.avatar || '';
      const avatarEl = photo ?
        `<div class="testi-avatar"><img src="${esc(photo)}" alt="${name}" loading="lazy"></div>` :
        `<div class="testi-avatar">${name ? name.charAt(0).toUpperCase() : '?'}</div>`;
      return `<div class="testi-card reveal">
  <div class="testi-stars">${STAR_SVG.repeat(5)}</div>
  ${text ? `<p class="testi-text">"${text}"</p>` : ''}
  <div class="testi-author">
    ${avatarEl}
    <div>
      ${name ? `<div class="testi-name">${name}</div>` : ''}
      ${role ? `<div class="testi-role">${role}</div>` : ''}
    </div>
  </div>
</div>`;
    }).join('');

    // Toggle + reorder — previously nothing here read content.theme.sections.
    const { sectionOn: bfSectionOn, orderOf: bfOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'about', 'services', 'products', 'gallery', 'testimonials', 'reviews', 'press', 'contact'],
      ['hero', 'contact']);
    extras.has_services = (extras.has_services === 'true' && bfSectionOn('services')) ? 'true' : '';
    extras.has_products = (extras.has_products === 'true' && bfSectionOn('products')) ? 'true' : '';
    extras.has_gallery = (extras.has_gallery === 'true' && bfSectionOn('gallery')) ? 'true' : '';
    extras.has_testimonials = (extras.has_testimonials === 'true' && bfSectionOn('testimonials')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && bfSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && bfSectionOn('press')) ? 'true' : '';
    extras.order_about = String(bfOrderOf('about'));
    extras.order_services = String(bfOrderOf('services'));
    extras.order_products = String(bfOrderOf('products'));
    extras.order_gallery = String(bfOrderOf('gallery'));
    extras.order_testimonials = String(bfOrderOf('testimonials'));
    extras.order_reviews = String(bfOrderOf('reviews'));
    extras.order_press = String(bfOrderOf('press'));
    extras.order_contact = String(bfOrderOf('contact'));

    // Dynamic nav — previously fully static (Collections/Drops/Gallery/
    // Contact always shown regardless of whether there was content),
    // Testimonials/Reviews/Press never linked at all.
    const bfNavItems = [
      {on:extras.has_products==='true',href:'#drops',label:'Shop now'},
      {on:extras.has_services==='true',href:'#collections',label:'Collections'},
      {on:extras.has_gallery==='true',href:'#gallery',label:'Lookbook'},
      {on:!!c.about,href:'#about',label:'Our story'},
      {on:true,href:'#contact',label:'Get in touch'}
    ];
    extras.bf_bag = extras.has_products==='true'&&(env.demoShop||whatsappStoreActive)?'true':'';
    extras.nav_links_html = bfNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n    ');
    extras.mobile_nav_links_html = bfNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}" class="mob-link">${esc(i.label)}</a>`).join('\n  ');
  }

  // -- FASHION-RETAIL ---------------------------------------------------------
  if (templateId === 'fashion-retail') {
    const frSocials = c.socials || {};

    extras.fr_announce = (c.deal?.text || c.badge) ? esc(c.deal?.text || c.badge) : '';

    extras.has_logo = (c.images?.logo || c.logo_url) ? 'true' : '';
    extras.logo_url = c.images?.logo || c.logo_url || '';
    extras.phone = c.phone || c.contact?.phone || '';
    extras.email = c.email || c.contact?.email || '';
    extras.address = c.address || c.location || c.contact?.address || '';

    const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
    const waNum = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';
    extras.whatsapp_clean = waNum;
    extras.wa_href_general = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent('Hello, I found you on websites.co.zw!')}` : '#';
    extras.wa_href_order = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent('Hello, I would like to place an order.')}` : '#';

    extras.instagram_url = frSocials.instagram || c.instagram_url || '';
    extras.facebook_url = frSocials.facebook || c.facebook_url || '';
    extras.has_instagram = extras.instagram_url ? 'true' : '';
    extras.has_facebook = extras.facebook_url ? 'true' : '';

    const frGallery = Array.isArray(c.gallery) ? c.gallery : [];
    const frGal0 = frGallery[0];
    extras.gallery_0_url = typeof frGal0 === 'string' ? frGal0 : (frGal0?.url || frGal0?.src || '');

    const frProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    const retailGroups=fashionGroups(c,frProducts);
    if(c.theme?.fashion?.collections!==false)c.retailGroups=retailGroups;
    const shopCtx = { waNum, bizName: c.business_name || c.name || '', addonActive: whatsappStoreActive, storePaymentsEnabled, siteId: site.id, checkoutApiBase };
    const commerce = env && env.COMMERCE_SDK ?
      await callCommerceSDK(env, frProducts, templateId, c.theme || {}, shopCtx) :
      buildCommerceModule(frProducts, templateId, c.theme || {}, shopCtx);

    extras.fr_products_html = commerce.gridHtml;
    extras.fr_category_filters_html = commerce.filterHtml;
    extras.wcz_qv_drawer_html = commerce.drawerHtml;
    extras.wcz_lb_html = commerce.lbHtml;
    extras.wcz_products_script = commerce.scriptHtml;
    extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
      await callCommerceCSS(env) :
      buildCommerceCSS();

    // Toggle + reorder — previously nothing here read content.theme.sections.
    const { sectionOn: frSectionOn, orderOf: frOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'shop', 'about', 'reviews', 'press', 'contact'],
      ['hero', 'shop', 'contact']);
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && frSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && frSectionOn('press')) ? 'true' : '';
    extras.order_shop = String(frOrderOf('shop'));
    extras.order_about = String(frOrderOf('about'));
    extras.order_reviews = String(frOrderOf('reviews'));
    extras.order_press = String(frOrderOf('press'));
    extras.order_contact = String(frOrderOf('contact'));

    // Dynamic nav — Reviews/Press were never linked at all.
    const frNavItems = [
      { on: true, href: '#fr-shop', label: 'Shop' },
      { on: true, href: '#fr-about', label: 'About' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: true, href: '#fr-contact', label: 'Contact' },
    ];
    extras.nav_links_html = frNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n    ');
    extras.mobile_nav_links_html = frNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n  ');
  }

  // -- GROCERY-STORE ------------------------------------------------------
  if (templateId === 'grocery-fmcg' || templateId === 'grocery') {
    const bizName = c.business_name || c.name || '';
    const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
    const waNum = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';

    extras.hero_eyebrow = c.hero_eyebrow || (c.location ? c.location + ' · Open Daily' : 'Open Daily');
    extras.hero_headline = c.hero_headline || 'Fresh today. Family priced.';
    extras.hero_subtext = c.hero_subtext || c.about || (c._personalized?'':'Vegetables, groceries and household essentials, stocked daily.');

    const products = await getStoreProducts(env, site.id, c.products,c.theme);
    const cats = Array.isArray(c.categories) && c.categories.length ?
      c.categories :
      [...new Set(products.map(p => (p.category || '').trim()).filter(Boolean))];
    extras.has_categories = cats.length ? 'true' : '';
    extras.category_pills_html = cats.map((cat, i) =>
      `<button class="cat-pill${i === 0 ? ' on' : ''}" data-cat="${esc(cat)}">${esc(cat)}</button>`
    ).join('');

    const specials = Array.isArray(c.specials) ? c.specials : [];
    extras.has_specials = specials.length ? 'true' : '';
    extras.grocery_specials_html = specials.map(s => {
      const name = esc(s.name || '');
      const was = s.price_was ? `<div class="was">${esc(s.price_was)}</div>` : '';
      const now = esc(s.price_now || s.price || '');
      const unit = esc(s.unit || '');
      return `<div class="board-item"><div class="name">${name}</div>${was}<div class="now">${now}</div>${unit ? `<div class="unit">${unit}</div>` : ''}</div>`;
    }).join('');
    extras.specials_note = esc(c.specials_note || "Specials refresh regularly — WhatsApp us to reserve before they're gone.");

    extras.delivery_note = c.delivery_note || '';
    extras.delivery_areas = c.delivery_areas || '';
    extras.has_delivery = (c.delivery_note || c.delivery_areas) ? 'true' : '';

    const shopCtx = { waNum, bizName, addonActive: whatsappStoreActive, storePaymentsEnabled, siteId: site.id, checkoutApiBase };
    const commerce = env && env.COMMERCE_SDK ?
      await callCommerceSDK(env, products, templateId, c.theme || {}, shopCtx) :
      buildCommerceModule(products, templateId, c.theme || {}, shopCtx);

    extras.gs_products_html = commerce.gridHtml;
    extras.gs_category_filters_html = commerce.filterHtml;
    extras.wcz_qv_drawer_html = commerce.drawerHtml;
    extras.wcz_lb_html = commerce.lbHtml;
    extras.wcz_products_script = commerce.scriptHtml;
    extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
      await callCommerceCSS(env) :
      buildCommerceCSS();

    extras.has_logo = (c.images?.logo || c.logo_url) ? 'true' : '';

    // Toggle + reorder — previously nothing here read content.theme.sections.
    const { sectionOn: grSectionOn, orderOf: grOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'specials', 'products', 'reviews', 'press', 'visit'],
      ['hero', 'products', 'visit']);
    extras.has_specials = (extras.has_specials === 'true' && grSectionOn('specials')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && grSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && grSectionOn('press')) ? 'true' : '';
    extras.order_specials = String(grOrderOf('specials'));
    extras.order_products = String(grOrderOf('products'));
    extras.order_reviews = String(grOrderOf('reviews'));
    extras.order_press = String(grOrderOf('press'));
    extras.order_visit = String(grOrderOf('visit'));

    // Dynamic nav — Reviews/Press were never linked at all.
    const grNavItems = [
      { on: extras.has_specials === 'true', href: '#specials', label: 'Specials' },
      { on: true, href: '#products', label: 'Shop' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: true, href: '#visit', label: 'Visit' },
    ];
    extras.nav_links_html = grNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n    ');
  }

  // -- HARDWARE-STORE ------------------------------------------------------
  if (templateId === 'hardware-store' || templateId === 'hardware' || templateId === 'retail-hardware') {
    console.log('✅ Hardware template detected:', templateId);

    const bizName = c.business_name || c.name || '';
    const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
    const waNum = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';

    extras.hero_eyebrow = c.hero_eyebrow || 'Premium Hardware Solutions';
    extras.hero_headline = c.hero_headline || 'Quality Tools & Hardware';
    extras.hero_subtext = c.hero_subtext || c.about || (c._personalized?'':'Professional-grade hardware and tools for every project.');
    extras.hero_cta_label = c.hero_cta_label || 'Shop Now';
    extras.hero_secondary_label = c.hero_secondary_label || 'View Specials';

    extras.nav_shop_label = c.nav_shop_label || 'Shop';
    extras.nav_specials_label = c.nav_specials_label || 'Specials';
    extras.nav_about_label = c.nav_about_label || 'About';
    extras.nav_contact_label = c.nav_contact_label || 'Contact';
    extras.nav_cta_label = c.nav_cta_label || (config.navCtaLabel || 'Order Now');

    extras.topbar_left = c.topbar_left || (c.location ? c.location + ' · Premium Hardware Solutions' : 'Premium Hardware Solutions');

    extras.about_eyebrow = c.about_eyebrow || 'About Us';
    extras.about_heading = c.about_heading || (bizName ? 'About ' + bizName : 'About Us');
    extras.about_text = c.about || '';
    extras.about_image = c.about_image || c.hero_image || '';

    extras.products_heading = c.products_heading || 'Shop Our Range';

    extras.sort_featured = c.sort_featured || 'Featured';
    extras.sort_price_low = c.sort_price_low || 'Price: Low to High';
    extras.sort_price_high = c.sort_price_high || 'Price: High to Low';

    extras.hours_heading = c.hours_heading || 'Opening Hours';
    extras.location_heading = c.location_heading || 'Visit Us';
    extras.cta_heading = c.cta_heading || 'Order Online';
    extras.cta_subtext = c.cta_subtext || "Send your list, we'll confirm availability and delivery";
    extras.cta_button_label = c.cta_button_label || 'Order on WhatsApp';

    extras.footer_nav_title = c.footer_nav_title || 'Quick Links';
    extras.footer_contact_title = c.footer_contact_title || 'Contact';
    extras.footer_reserve_title = c.footer_reserve_title || 'Order';
    extras.footer_order_label = c.footer_order_label || 'Order Online';
    extras.footer_contact_label = c.footer_contact_label || 'Get in Touch';
    extras.footer_credit = c.footer_credit || 'Built with websites.co.zw';

    const initials = bizName.trim().split(/\s+/).map(w => w[0] || '').join('').toUpperCase().slice(0, 2);
    extras.logo_initials = initials || 'HW';

    extras.has_logo = (c.images?.logo || c.logo_url) ? 'true' : '';
    extras.has_facebook = c.facebook_url ? 'true' : '';
    extras.has_instagram = c.instagram_url ? 'true' : '';
    extras.has_twitter = c.twitter_url ? 'true' : '';
    extras.has_whatsapp = waNum ? 'true' : '';
    extras.has_specials = (Array.isArray(c.specials) && c.specials.length) ? 'true' : '';
    extras.has_hero = (c.images?.hero || c.hero_image_url || c.hero_image) ? 'true' : '';

    const products = await getStoreProducts(env, site.id, c.products,c.theme);
    console.log('📦 Hardware products count:', products.length);

    const shopCtx = { waNum, bizName, addonActive: whatsappStoreActive, storePaymentsEnabled, siteId: site.id, checkoutApiBase };

    let commerce;
    try {
      if (env && env.COMMERCE_SDK) {
        commerce = await callCommerceSDK(env, products, templateId, c.theme || {}, shopCtx);
      } else {
        commerce = buildCommerceModule(products, templateId, c.theme || {}, shopCtx);
      }
    } catch (err) {
      console.error('❌ Commerce SDK error for hardware:', err);
      commerce = {
        gridHtml: '<p class="wcz-prod-empty">Error loading products. Please try again.</p>',
        filterHtml: '',
        drawerHtml: '',
        lbHtml: '',
        scriptHtml: ''
      };
    }

    extras.hw_products_html = commerce.gridHtml || '<p class="wcz-prod-empty">No products available.</p>';
    extras.hw_category_filters_html = commerce.filterHtml || '';
    extras.wcz_qv_drawer_html = commerce.drawerHtml || '';
    extras.wcz_lb_html = commerce.lbHtml || '';
    extras.wcz_products_script = commerce.scriptHtml || '';
    extras.wcz_commerce_css = env && env.COMMERCE_SDK ?
      await callCommerceCSS(env).catch(() => buildCommerceCSS()) :
      buildCommerceCSS();

    console.log('✅ hw_products_html length:', extras.hw_products_html ? extras.hw_products_html.length : 0);

    const specials = Array.isArray(c.specials) ? c.specials : [];
    extras.has_specials = specials.length ? 'true' : '';
    extras.specials_eyebrow = c.specials_eyebrow || 'Limited Time Offers';
    extras.specials_heading = c.specials_heading || 'Flash Sales & Deals';

    extras.hw_specials_html = specials.length ? specials.map(s => `
      <div class="special-card">
        <div class="special-badge">${esc(s.discount || s.badge || 'SALE')}</div>
        <h3>${esc(s.name || s.title || '')}</h3>
        <p>${esc(s.description || s.body || '')}</p>
        <a href="${extras.wa_href_order || '#'}" class="btn btn-primary" target="_blank" rel="noopener">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
          Shop Now
        </a>
      </div>
    `).join('') : '';

    const stats = Array.isArray(c.stats) ? c.stats : [];
    extras.hw_stats_html = stats.slice(0, 3).map(s => `
      <div class="stat-item">
        <span class="stat-number">${esc(String(s.value || s.number || '0'))}${esc(String(s.suffix || ''))}</span>
        <span class="stat-label">${esc(s.label || '')}</span>
      </div>
    `).join('');

    if (!extras.hw_stats_html) {
      extras.hw_stats_html = `
        <div class="stat-item">
          <span class="stat-number">100+</span>
          <span class="stat-label">Products</span>
        </div>
        <div class="stat-item">
          <span class="stat-number">15+</span>
          <span class="stat-label">Years Experience</span>
        </div>
        <div class="stat-item">
          <span class="stat-number">500+</span>
          <span class="stat-label">Happy Customers</span>
        </div>
      `;
    }

    if (c.hours) {
      extras.open_badge_html = openClosedBadge(c.hours);
      extras.hours_grid_html = buildHoursGridHtml(c.hours);
    }

    if (waNum) {
      extras.wa_href_order = `https://wa.me/${waNum}?text=${encodeURIComponent('Hello, I would like to place an order.')}`;
      extras.wa_href_general = `https://wa.me/${waNum}?text=${encodeURIComponent('Hello, I found you on websites.co.zw!')}`;
    } else {
      extras.wa_href_order = '#';
      extras.wa_href_general = '#';
    }

    // Toggle + reorder — previously nothing here read content.theme.sections.
    const { sectionOn: hwSectionOn, orderOf: hwOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'products', 'specials', 'about', 'reviews', 'press', 'contact'],
      ['hero', 'products', 'contact']);
    extras.has_specials = (extras.has_specials === 'true' && hwSectionOn('specials')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && hwSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && hwSectionOn('press')) ? 'true' : '';
    extras.order_products = String(hwOrderOf('products'));
    extras.order_specials = String(hwOrderOf('specials'));
    extras.order_about = String(hwOrderOf('about'));
    extras.order_reviews = String(hwOrderOf('reviews'));
    extras.order_press = String(hwOrderOf('press'));
    extras.order_contact = String(hwOrderOf('contact'));

    // Dynamic nav — Reviews/Press were never linked at all.
    const hwNavItems = [
      { on: true, href: '#products', label: 'Products' },
      { on: extras.has_specials === 'true', href: '#specials', label: 'Specials' },
      { on: true, href: '#about', label: 'About' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: true, href: '#contact', label: 'Contact' },
    ];
    extras.nav_links_html = hwNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n      ');
  }

  // -- HOSPITALITY-INN (Lodges, B&Bs, Hotels) ---------------------------------
  // hospitality-sands and hospitality-wild are premium skins ($15 one-time,
  // see addons table) -- same content schema, same buildHospitalityExtras(),
  // different index.html/config.json folder. Do NOT resolve these as aliases
  // of 'hospitality-inn' anywhere else (e.g. TEMPLATE_ID_ALIASES) -- that
  // would collapse the Pages fetch onto hospitality-inn's own HTML instead of
  // each skin's real folder.
  if (templateId === 'hospitality-inn' || templateId === 'hospitality-in' ||
    templateId === 'lodge' || templateId === 'lodges' ||
    templateId === 'hotel' || templateId === 'accommodation' ||
    templateId === 'hospitality-sands' || templateId === 'hospitality-wild') {
    Object.assign(extras, buildHospitalityExtras(c, site, config));

    // Toggle + reorder — previously nothing here read content.theme.sections,
    // so the Page Sections list had no effect despite this template already
    // having the most thorough hand-built dynamic nav in the codebase.
    const { sectionOn: hiSectionOn, orderOf: hiOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'about', 'video', 'rooms', 'amenities', 'conference', 'packages', 'dining',
       'menu', 'experiences', 'gallery', 'testimonials', 'reviews', 'press', 'hours', 'contact'],
      ['hero', 'contact']);
    for (const key of ['about', 'video', 'rooms', 'amenities', 'conference', 'packages', 'dining', 'menu', 'experiences', 'gallery', 'testimonials', 'hours']) {
      const flag = 'has_' + key;
      extras[flag] = (extras[flag] === 'true' && hiSectionOn(key)) ? 'true' : '';
    }
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && hiSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && hiSectionOn('press')) ? 'true' : '';
    extras.order_about = String(hiOrderOf('about'));
    extras.order_video = String(hiOrderOf('video'));
    extras.order_rooms = String(hiOrderOf('rooms'));
    extras.order_amenities = String(hiOrderOf('amenities'));
    extras.order_conference = String(hiOrderOf('conference'));
    extras.order_packages = String(hiOrderOf('packages'));
    extras.order_dining = String(hiOrderOf('dining'));
    extras.order_menu = String(hiOrderOf('menu'));
    extras.order_experiences = String(hiOrderOf('experiences'));
    extras.order_gallery = String(hiOrderOf('gallery'));
    extras.order_testimonials = String(hiOrderOf('testimonials'));
    extras.order_reviews = String(hiOrderOf('reviews'));
    extras.order_press = String(hiOrderOf('press'));
    extras.order_hours = String(hiOrderOf('hours'));
    extras.order_contact = String(hiOrderOf('contact'));

    // The existing Testimonials section used id="reviews" (a naming mix-up
    // predating the real Reviews feature), which collided with the new
    // review section's own id="reviews" once both existed on the same
    // page -- duplicate ids break anchor links. Real fix lives in the
    // template (id renamed to "testimonials"); these two flags let the
    // template point Reviews/Press nav links at the right anchors.
    extras.reviews_press_nav_html = [
      extras.show_reviews_section === 'true' ? `<a href="#reviews">Reviews</a>` : '',
      extras.show_press_section === 'true' ? `<a href="#press">Press</a>` : '',
      extras.has_blog === 'true' ? `<a href="/blog">Blog</a>` : '',
    ].filter(Boolean).join('\n      ');
  }

  // ── BOLD-RETAIL (General Business) ──────────────────────────────────────
  if (templateId === 'bold-retail' || templateId === 'retail' || templateId === 'general' || templateId === 'general-business' || templateId === 'elite-bespoke') {
    const sectionOrder = (c.theme && Array.isArray(c.theme.sections)) ?
      c.theme.sections :
      ['hero', 'about', 'services', 'products', 'video', 'team', 'testimonials', 'gallery', 'reviews', 'press', 'contact'];

    const nameParts = (c.business_name || c.name || '').trim().split(/\s+/);
    const half = Math.ceil(nameParts.length / 2);
    const line1 = nameParts.slice(0, half).join(' ');
    const line2 = nameParts.slice(half).join(' ');
    extras.br_hero_headline_html = line2 ?
      `${esc(line1)}<br><em>${esc(line2)}</em>` :
      esc(line1 || 'Your Business');

    const brServices = Array.isArray(c.services) ? c.services : [];
    const hasServices = brServices.length > 0;
    extras.has_services = hasServices ? 'true' : '';
    extras.services_eyebrow = c.services_eyebrow || 'Services';
    extras.services_heading = c.services_heading || 'What we do';
    extras.services_intro = c.services_intro || '';

    const { sorted: sortedSvcs, hasFeatured: hasFeatSvc } = extractFeatured(brServices);
    extras.br_services_html = sortedSvcs.map((s, i) => {
      const isFeat = hasFeatSvc && i === 0;
      const tag = (s.tag || s.badge || '').trim();
      const badge = isFeat && tag ? featBadgeHtml(tag) : '';
      const hlCls = isFeat ? ' highlighted' : '';
      const name = esc(s.name || s.title || '');
      const note = esc(s.description || s.body || '');
      const cat = esc(s.category || '');
      const price = esc(s.price || '');
      return `<div class="ledger-row${hlCls}" style="position:relative">
        ${badge}
        <span class="ledger-num mono">${String(i + 1).padStart(2, '0')}</span>
        <span class="ledger-name">${name}</span>
        <span class="ledger-note">${note}${cat ? ` <span style="color:var(--ink3);font-size:.78rem">— ${cat}</span>` : ''}</span>
        <span class="ledger-tag">${price ? `<b>${price}</b>` : ''}</span>
      </div>`;
    }).join('');

    const brProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    const hasProducts = brProducts.length > 0;
    extras.has_products = hasProducts ? 'true' : '';

    if (hasProducts) {
      const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
      const waNum = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';
      const shopCtx = {
        waNum: waNum || '',
        bizName: c.business_name || c.name || '',
        addonActive: whatsappStoreActive,
        storePaymentsEnabled,
        siteId: site.id,
        checkoutApiBase
      };

      try {
        const commerce = env && env.COMMERCE_SDK ?
          await callCommerceSDK(env, brProducts, templateId, c.theme || {}, shopCtx) :
          buildCommerceModule(brProducts, templateId, c.theme || {}, shopCtx);

        extras.br_products_html = commerce.gridHtml || '<p class="wcz-prod-empty">No products available.</p>';
        extras.fr_category_filters_html = commerce.filterHtml || '';
        extras.wcz_qv_drawer_html = commerce.drawerHtml || '';
        extras.wcz_lb_html = commerce.lbHtml || '';
        extras.wcz_products_script = commerce.scriptHtml || '';
        extras.wcz_commerce_css = (env && env.COMMERCE_SDK) ?
          await callCommerceCSS(env).catch(() => buildCommerceCSS()) :
          buildCommerceCSS();
      } catch (err) {
        console.error('Commerce SDK error for bold-retail:', err);
        extras.br_products_html = '<p class="wcz-prod-empty">Error loading products.</p>';
        extras.fr_category_filters_html = '';
      }
    } else {
      extras.br_products_html = '<p class="wcz-prod-empty">No products listed yet.</p>';
      extras.fr_category_filters_html = '';
    }

    const brGallery = Array.isArray(c.gallery) ? c.gallery : [];
    const hasGallery = brGallery.length > 0;
    extras.has_gallery = hasGallery ? 'true' : '';
    extras.gallery_0_url = hasGallery ? (typeof brGallery[0] === 'string' ? brGallery[0] : (brGallery[0]?.url || brGallery[0]?.src || '')) : '';

    extras.br_gallery_html = brGallery.map(img => {
      const src = typeof img === 'string' ? img : (img.url || img.src || '');
      const alt = typeof img === 'object' ? (img.alt || img.caption || '') : '';
      if (!src) return '';
      return `<div class="g-item"><img src="${esc(src)}" alt="${esc(alt)}" loading="lazy"></div>`;
    }).filter(Boolean).join('');

    const brTeam = Array.isArray(c.team) ? c.team : [];
    const hasTeam = brTeam.length > 0;
    extras.has_team = hasTeam ? 'true' : '';
    extras.team_subtext = c.team_subtext || 'The people behind the work.';

    extras.br_team_html = brTeam.map(member => {
      const name = esc(member.name || member.title || '');
      const role = esc(member.role || member.position || '');
      const bio = esc(member.bio || member.description || '');
      const photo = member.photo || member.image_url || '';
      const photoEl = photo ?
        `<img src="${esc(photo)}" alt="${name}" loading="lazy">` :
        `<div style="width:100%;height:100%;background:var(--ink);display:flex;align-items:center;justify-content:center;font-size:2rem;color:rgba(255,255,255,.1)">?</div>`;
      return `<div class="team-card">
        <div class="team-photo">${photoEl}</div>
        <div class="team-info">
          <div class="team-name">${name}</div>
          ${role ? `<div class="team-role">${role}</div>` : ''}
          ${bio ? `<div class="team-bio">${bio}</div>` : ''}
        </div>
      </div>`;
    }).join('');

    const brTestimonials = Array.isArray(c.testimonials) ? c.testimonials : [];
    const hasTestimonials = brTestimonials.length > 0;
    extras.has_testimonials = hasTestimonials ? 'true' : '';

    const STAR_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="#2451ff" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';

    extras.br_testimonials_html = brTestimonials.map(t => {
      const name = esc(t.name || t.author || '');
      const role = esc(t.role || t.position || '');
      const text = esc(t.text || t.quote || t.review || '');
      const photo = t.photo || t.avatar || '';
      const avatarEl = photo ?
        `<div class="testi-avatar"><img src="${esc(photo)}" alt="${name}" loading="lazy"></div>` :
        `<div class="testi-avatar">${name ? name.charAt(0).toUpperCase() : '?'}</div>`;
      const rating = Math.max(1, Math.min(5, parseInt(t.rating, 10) || 5));
      const stars = STAR_SVG.repeat(rating);
      return `<div class="testi-card">
        <div class="testi-mark">&ldquo;</div>
        <div style="display:flex;gap:2px;margin-bottom:12px">${stars}</div>
        <p class="testi-text">${text}</p>
        <div class="testi-author">
          ${avatarEl}
          <div>
            <div class="testi-name">${name}</div>
            ${role ? `<div class="testi-role">${role}</div>` : ''}
          </div>
        </div>
      </div>`;
    }).join('');

    const video = (c.video && typeof c.video === 'object') ? c.video : null;
    const hasVideo = !!video;
    extras.has_video = hasVideo ? 'true' : '';

    if (video) {
      const vLabel = video.label || 'Our Story';
      const vHeading = video.heading || 'Experience the difference';
      const vTitle = video.title || '';
      const vSubtitle = video.subtitle || '';
      const vBody = video.body || '';
      const vRuntime = video.runtime || '';
      const vThumb = video.thumbnail || c.hero_image_url || '';
      const vType = video.embedType || 'unknown';
      const vSrc = video.embedUrl || video.url || '';

      extras.video_eyebrow = esc(vLabel);
      extras.video_heading = esc(vHeading);
      extras.video_title = esc(vTitle);
      extras.video_subtitle = esc(vSubtitle);
      extras.video_body = esc(vBody);
      extras.video_runtime = esc(vRuntime);
      extras.video_embed_type = esc(vType);
      extras.video_embed_url = esc(vSrc);
      extras.video_thumbnail_url = esc(vThumb);
    } else {
      extras.video_eyebrow = '';
      extras.video_heading = '';
      extras.video_title = '';
      extras.video_subtitle = '';
      extras.video_body = '';
      extras.video_runtime = '';
      extras.video_embed_type = '';
      extras.video_embed_url = '';
      extras.video_thumbnail_url = '';
    }

    extras.contact_heading = c.contact_heading || 'Let\'s talk.';
    extras.contact_intro = c.contact_intro || (c._personalized?'':'We reply the same day — drop us a message.');
    extras.unique_selling_point = c.unique_selling_point || c.usp || '';

    // Build ordered sections HTML
    let orderedSectionsHtml = '';

    for (const sectionKey of sectionOrder) {
      switch (sectionKey) {
        case 'hero':
          orderedSectionsHtml += `
<!-- HERO -->
<section id="hero">
  <div class="wrap">
    <div class="hero-grid">
      <div class="hero-copy">
        <div class="hero-index mono">{{business_type_label}} &middot; {{location}}</div>
        <h1 class="hero-h1">{{br_hero_headline_html}}</h1>
        <p class="hero-sub">{{tagline}}</p>
        <div class="hero-actions">
          <a href="{{wa_href_order}}" class="btn-primary" target="_blank" rel="noopener">Get a quote</a>
          <a href="#services" class="btn-ghost">See what we do</a>
        </div>
      </div>
      <div class="hero-media">
        <div class="hero-media-frame">
          {{#if has_hero_image}}<img src="{{hero_image_url}}" alt="{{business_name}}">{{/if}}
        </div>
        <div class="hero-tag"><b>Why {{business_name}}</b>{{unique_selling_point}}</div>
      </div>
    </div>
  </div>
  <div class="hero-rule"></div>
</section>`;
          break;

        case 'about':
          orderedSectionsHtml += `
<!-- ABOUT -->
<section id="about" class="pane">
  <div class="wrap">
    <div class="about-grid">
      <div class="about-img reveal">
        {{#if gallery_0_url}}<img src="{{gallery_0_url}}" alt="{{business_name}}">{{/if}}
      </div>
      <div class="about-text reveal">
        <div class="eyebrow">About us</div>
        <h2 class="sec-h2">{{business_name}}</h2>
        <p class="about-body">{{about}}</p>
        <div class="about-socials">
          {{#if has_facebook}}<a href="{{facebook_url}}" class="soc-link" target="_blank" rel="noopener" aria-label="Facebook">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="none"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>
          </a>{{/if}}
          {{#if has_instagram}}<a href="{{instagram_url}}" class="soc-link" target="_blank" rel="noopener" aria-label="Instagram">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>
          </a>{{/if}}
          {{#if has_tiktok}}<a href="{{tiktok_url}}" class="soc-link" target="_blank" rel="noopener" aria-label="TikTok">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="none"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.33 6.33 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.17 8.17 0 0 0 4.77 1.52V6.77a4.85 4.85 0 0 1-1-.08z"/></svg>
          </a>{{/if}}
          {{#if has_whatsapp_social}}<a href="{{wa_href_general}}" class="soc-link" target="_blank" rel="noopener" aria-label="WhatsApp">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="none"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347"/></svg>
          </a>{{/if}}
        </div>
      </div>
    </div>
  </div>
</section>`;
          break;

        case 'services':
          if (hasServices) {
            orderedSectionsHtml += `
<!-- SERVICES -->
<section id="services" class="pane">
  <div class="wrap">
    <div class="sec-head reveal">
      <div>
        <div class="eyebrow">{{services_eyebrow}}</div>
        <h2 class="sec-h2">{{services_heading}}</h2>
        <p class="sec-sub">{{services_intro}}</p>
      </div>
      <div class="sec-index mono">Register of services</div>
    </div>
    <div class="ledger reveal" id="br-ledger">
      {{br_services_html}}
    </div>
  </div>
</section>`;
          }
          break;

        case 'products':
          if (hasProducts) {
            orderedSectionsHtml += `
<!-- PRODUCTS -->
<section id="work" class="pane">
  <div class="wrap">
    <div class="sec-head reveal">
      <div>
        <div class="eyebrow">Catalogue</div>
        <h2 class="sec-h2">What we supply</h2>
        <p class="sec-sub">Message us on WhatsApp with what you need — we'll confirm price and availability the same day.</p>
      </div>
    </div>
    <div class="cat-filter-bar" id="wcz-cat-filters">
      {{fr_category_filters_html}}
    </div>
    <div id="wcz-products">
      {{br_products_html}}
    </div>
  </div>
</section>`;
          }
          break;

        case 'video':
          if (hasVideo) {
            orderedSectionsHtml += `
<!-- VIDEO -->
<section id="video" class="pane">
  <div class="wrap">
    <div class="video-grid">
      <div class="video-stage reveal" id="br-video-stage" data-embed-type="{{video_embed_type}}" data-embed-url="{{video_embed_url}}">
        {{#if video_thumbnail_url}}<img src="{{video_thumbnail_url}}" alt="{{video_title}}">{{/if}}
        <div class="video-play" id="br-video-play">
          <div class="video-play-btn">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="var(--ink)"><path d="M8 5v14l11-7z"/></svg>
          </div>
        </div>
        {{#if video_runtime}}<span class="video-runtime mono">{{video_runtime}}</span>{{/if}}
      </div>
      <div class="video-copy reveal">
        <div class="eyebrow video-label">{{video_eyebrow}}</div>
        <h2 class="sec-h2">{{video_heading}}</h2>
        <p class="video-body">{{video_body}}</p>
      </div>
    </div>
  </div>
</section>`;
          }
          break;

        case 'team':
          if (hasTeam) {
            orderedSectionsHtml += `
<!-- TEAM -->
<section id="team" class="pane">
  <div class="wrap">
    <div class="sec-head reveal">
      <div>
        <div class="eyebrow">The people</div>
        <h2 class="sec-h2">Meet the team</h2>
        <p class="sec-sub">{{team_subtext}}</p>
      </div>
    </div>
    <div class="team-grid reveal" id="br-team">
      {{br_team_html}}
    </div>
  </div>
</section>`;
          }
          break;

        case 'testimonials':
          if (hasTestimonials) {
            orderedSectionsHtml += `
<!-- TESTIMONIALS -->
<section id="testimonials" class="pane">
  <div class="wrap">
    <div class="sec-head reveal">
      <div>
        <div class="eyebrow">On record</div>
        <h2 class="sec-h2">What clients say</h2>
      </div>
    </div>
    <div class="testi-grid reveal" id="br-testimonials">
      {{br_testimonials_html}}
    </div>
  </div>
</section>`;
          }
          break;

        case 'gallery':
          if (hasGallery) {
            orderedSectionsHtml += `
<!-- GALLERY -->
<section id="gallery" class="pane">
  <div class="wrap">
    <div class="sec-head reveal">
      <div>
        <div class="eyebrow">The work</div>
        <h2 class="sec-h2">Gallery</h2>
      </div>
    </div>
  </div>
  <div class="wrap">
    <div class="gallery-grid" id="br-gallery">
      {{br_gallery_html}}
    </div>
  </div>
</section>`;
          }
          break;

        case 'reviews':
          orderedSectionsHtml += `
<!-- REVIEWS -->
<section id="reviews" class="pane">
  <div class="wrap">
    ${extras.reviews_section_html}
  </div>
</section>`;
          break;

        case 'press':
          if (extras.show_press_section) {
            orderedSectionsHtml += `
<!-- PRESS -->
<section id="press" class="pane">
  <div class="wrap">
    ${extras.press_section_html}
  </div>
</section>`;
          }
          break;

        case 'contact':
          orderedSectionsHtml += `
<!-- CONTACT -->
<section id="contact" class="pane">
  <div class="wrap">
    <div class="sec-head reveal">
      <div>
        <div class="eyebrow">Get in touch</div>
        <h2 class="sec-h2">{{contact_heading}}</h2>
        <p class="sec-sub">{{contact_intro}}</p>
      </div>
    </div>
    <div class="contact-grid">
      <div class="contact-info reveal">
        {{#if phone}}<div class="cinfo-item">
          <div class="cinfo-icon">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.6 1.27h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L7.91 8.91a16 16 0 0 0 6.18 6.18l.91-.91a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
          </div>
          <div><div class="cinfo-label">Phone</div><div class="cinfo-val">{{phone}}</div></div>
        </div>{{/if}}
        {{#if email}}<div class="cinfo-item">
          <div class="cinfo-icon">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
          </div>
          <div><div class="cinfo-label">Email</div><div class="cinfo-val">{{email}}</div></div>
        </div>{{/if}}
        {{#if address}}<div class="cinfo-item">
          <div class="cinfo-icon">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>
          </div>
          <div><div class="cinfo-label">Location</div><div class="cinfo-val">{{address}}</div></div>
        </div>{{/if}}
        {{#if has_map}}<div class="cinfo-item" style="margin-top:6px">
          <iframe src="{{map_embed_url}}" width="100%" height="220" style="border:1px solid var(--line2);border-radius:var(--r)" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>
        </div>{{/if}}
      </div>
      <div class="contact-cta reveal">
        <div class="eyebrow">Fastest reply</div>
        <h3>Talk to us on<br><span style="color:#9fb2ff">WhatsApp</span></h3>
        <p>Tell us what you need — quotes, availability, or a call-back — and we'll respond the same day.</p>
        <a href="{{wa_href_order}}" class="wa-btn" target="_blank" rel="noopener">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="#fff" stroke="none"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg>
          Message us now
        </a>
      </div>
    </div>
  </div>
</section>`;
          break;
      }
    }

    extras.br_ordered_sections_html = orderedSectionsHtml;

    // Real toggle + reorder. The switch-statement machinery above
    // (orderedSectionsHtml) was built to drive this, but the template file
    // never actually references {{br_ordered_sections_html}} anywhere --
    // it has its own fixed, hardcoded section order (Hero, About, Services,
    // Products, Video, Team, Testimonials, Gallery, Contact), so that whole
    // computation was dead code and reordering never worked regardless of
    // what the Design tab said. This uses the same proven flex-order
    // pattern as every other template instead.
    const { sectionOn: brSectionOn, orderOf: brOrderOf } = buildSectionOrderHelpers(c,
      ['hero', 'about', 'services', 'products', 'video', 'team', 'testimonials', 'gallery', 'reviews', 'press', 'contact'],
      ['hero', 'contact']);
    extras.has_about = brSectionOn('about') ? 'true' : '';
    extras.has_services = (extras.has_services === 'true' && brSectionOn('services')) ? 'true' : '';
    extras.has_products = (extras.has_products === 'true' && brSectionOn('products')) ? 'true' : '';
    extras.has_video = (extras.has_video === 'true' && brSectionOn('video')) ? 'true' : '';
    extras.has_team = (extras.has_team === 'true' && brSectionOn('team')) ? 'true' : '';
    extras.has_testimonials = (extras.has_testimonials === 'true' && brSectionOn('testimonials')) ? 'true' : '';
    extras.has_gallery = (extras.has_gallery === 'true' && brSectionOn('gallery')) ? 'true' : '';
    extras.show_reviews_section = (extras.show_reviews_section === 'true' && brSectionOn('reviews')) ? 'true' : '';
    extras.show_press_section = (extras.show_press_section === 'true' && brSectionOn('press')) ? 'true' : '';
    extras.order_about = String(brOrderOf('about'));
    extras.order_hero = String(brOrderOf('hero'));
    extras.order_services = String(brOrderOf('services'));
    extras.order_products = String(brOrderOf('products'));
    extras.order_video = String(brOrderOf('video'));
    extras.order_team = String(brOrderOf('team'));
    extras.order_testimonials = String(brOrderOf('testimonials'));
    extras.order_gallery = String(brOrderOf('gallery'));
    extras.order_reviews = String(brOrderOf('reviews'));
    extras.order_press = String(brOrderOf('press'));
    extras.order_contact = String(brOrderOf('contact'));

    // Dynamic nav — previously only Products/Team were ever linked.
    const brNavItems = [
      { on: extras.has_about === 'true', href: '#about', label: 'About' },
      { on: extras.has_services === 'true', href: '#services', label: 'Services' },
      { on: extras.has_products === 'true', href: '#work', label: 'Work' },
      { on: extras.has_video === 'true', href: '#video', label: 'Video' },
      { on: extras.has_team === 'true', href: '#team', label: 'Team' },
      { on: extras.has_testimonials === 'true', href: '#testimonials', label: 'Testimonials' },
      { on: extras.has_gallery === 'true', href: '#gallery', label: 'Gallery' },
      { on: extras.show_reviews_section === 'true', href: '#reviews', label: 'Reviews' },
      { on: extras.show_press_section === 'true', href: '#press', label: 'Press' },
      { on: extras.has_blog === 'true', href: '/blog', label: 'Blog' },
      { on: true, href: '#contact', label: 'Contact' },
    ];
    extras.nav_links_html = brNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}">${esc(i.label)}</a>`).join('\n    ');
    extras.mobile_nav_links_html = brNavItems.filter(i => i.on)
      .map(i => `<a href="${esc(i.href)}" class="mob-link">${esc(i.label)}</a>`).join('\n  ');
  }

  // ── CHURCH ──────────────────────────────────────────────────────────────────
  // Supports: church (dedicated church template)
  if (templateId === 'church' || templateId === 'church-institution' || templateId === 'faith') {

    const sectionOrder = (c.theme && Array.isArray(c.theme.sections)) ?
      c.theme.sections :
      ['hero', 'about', 'services', 'ministries', 'events', 'give', 'products', 'team', 'testimonials', 'gallery', 'reviews', 'press', 'contact'];

    const churchName = c.business_name || c.name || '';
    const nameParts = churchName.trim().split(/\s+/);
    const half = Math.ceil(nameParts.length / 2);
    const line1 = nameParts.slice(0, half).join(' ');
    const line2 = nameParts.slice(half).join(' ');
    extras.br_hero_headline_html = line2 ?
      `${esc(line1)}<br><em style="font-weight:600;color:var(--amber2)">${esc(line2)}</em>` :
      esc(line1 || 'Welcome');

    extras.hero_eyebrow = c.hero_eyebrow || (c.location ? c.location + ' · Est. ' + (c.established_year || '') : '');
    extras.hero_subtext = c.hero_subtext || c.tagline || 'A community of faith growing together in love.';

    const serviceTimes = Array.isArray(c.service_times) ? c.service_times : [];
    extras.has_service_times = serviceTimes.length > 0 ? 'true' : '';
    extras.br_service_times_html = serviceTimes.map(st => {
      const label = esc(st.label || '');
      const time = esc(st.time || '');
      return `<div class="time-item"><span class="label">${label}</span><span class="val">${time}</span></div>`;
    }).join('');

    const values = Array.isArray(c.services) ? c.services : [];
    const hasValues = values.length > 0;
    extras.has_services = hasValues ? 'true' : '';
    extras.services_eyebrow = c.services_eyebrow || 'Who We Are';
    extras.services_heading = c.services_heading || 'What we believe';
    extras.services_intro = c.services_intro || 'These values shape everything we do.';

    const { sorted: sortedValues, hasFeatured: hasFeatVal } = extractFeatured(values);
    const defaultIcons = ['🙏', '❤️', '🌍', '🤝', '✨', '🕊️', '📖', '🎵'];
    extras.br_services_html = sortedValues.map((v, i) => {
      const isFeat = hasFeatVal && i === 0;
      const tag = (v.tag || v.badge || '').trim();
      const badge = isFeat && tag ? featBadgeHtml(tag) : '';
      const hlCls = isFeat ? ' highlighted' : '';
      const name = esc(v.name || v.title || '');
      const desc = esc(v.description || v.body || '');
      const icon = v.icon || defaultIcons[i % defaultIcons.length] || '🙏';
      return `<div class="vcard${hlCls}" style="position:relative">
        ${badge}
        <div class="icon">${icon}</div>
        <h3>${name}</h3>
        <p>${desc}</p>
      </div>`;
    }).join('');

    const ministries = Array.isArray(c.ministries) ? c.ministries : [];
    extras.has_ministries = ministries.length > 0 ? 'true' : '';
    extras.ministries_eyebrow = c.ministries_eyebrow || 'Ministries';
    extras.ministries_heading = c.ministries_heading || 'There is a place for you';
    extras.ministries_intro = c.ministries_intro || '';

    const ministryIcons = ['👦', '🎸', '👩', '🤲', '📚', '🎨', '🏃', '🧘', '👴', '👶', '🎤', '📖'];
    extras.br_ministries_html = ministries.map((m, i) => {
      const name = esc(m.name || m.title || '');
      const desc = esc(m.description || m.body || '');
      const icon = m.icon || ministryIcons[i % ministryIcons.length] || '🙏';
      return `<div class="mcard">
        <div class="ico">${icon}</div>
        <div>
          <h3>${name}</h3>
          <p>${desc}</p>
        </div>
      </div>`;
    }).join('');

    const events = Array.isArray(c.events) ? c.events : [];
    extras.has_events = events.length > 0 ? 'true' : '';
    extras.events_eyebrow = c.events_eyebrow || 'Coming Up';
    extras.events_heading = c.events_heading || 'Events & Gatherings';
    extras.events_intro = c.events_intro || '';

    const eventColors = ['var(--warm)', 'var(--amber)', 'var(--warm2)'];
    extras.br_events_html = events.map((e, i) => {
      const name = esc(e.name || e.title || '');
      const desc = esc(e.description || e.details || '');
      const tag = esc(e.tag || e.category || '');
      const date = e.date || '';
      let day = '',
        month = '';
      if (date) {
        try {
          const d = new Date(date);
          if (!isNaN(d)) {
            day = d.getDate();
            month = d.toLocaleString('en-GB', { month: 'short' }).toUpperCase();
          }
        } catch (err) { /* skip */ }
      }
      if (!day && e.day) day = e.day;
      if (!month && e.month) month = e.month;
      const dateColor = eventColors[i % eventColors.length] || 'var(--warm)';
      const dateHtml = (day && month) ?
        `<div class="event-date" style="background:${dateColor}"><div class="day">${day}</div><div class="month">${month}</div></div>` :
        `<div class="event-date" style="background:${dateColor}"><div class="day" style="font-size:.8rem;padding:4px 0">${tag || '—'}</div></div>`;
      return `<div class="event-item">
        ${dateHtml}
        <div class="event-info">
          <h3>${name}</h3>
          ${desc ? `<p>${desc}</p>` : ''}
        </div>
        ${tag ? `<span class="event-tag">${tag}</span>` : ''}
      </div>`;
    }).join('');

    extras.has_give = true;
    extras.give_eyebrow = c.give_eyebrow || 'Partner With Us';
    extras.give_heading = c.give_heading || 'Your giving changes lives';
    extras.give_text = c.give_text || (c._personalized?'':'Every contribution supports our feeding programme, school bursaries, and community outreach. Give once or set up a monthly partnership.');
    extras.give_button_label = c.give_button_label || 'Give Online →';
    extras.give_wa_number = c.give_wa_number || c.whatsapp || c.phone || '';

    const team = Array.isArray(c.team) ? c.team : [];
    const pastor = team.length > 0 ? team[0] : null;
    extras.has_pastor = pastor ? 'true' : '';

    if (pastor) {
      extras.pastor_name = esc(pastor.name || pastor.title || '');
      extras.pastor_role = esc(pastor.role || pastor.position || 'Lead Pastor');
      extras.pastor_bio = esc(pastor.bio || pastor.description || '');
      extras.pastor_photo = pastor.photo || pastor.image_url || '';
      extras.pastor_eyebrow = c.pastor_eyebrow || 'Lead Pastor';
      extras.pastor_heading = c.pastor_heading || 'A message from our pastor';
      extras.pastor_cta = c.pastor_cta || 'Join Us This Sunday →';
    } else {
      extras.pastor_name = '';
      extras.pastor_role = '';
      extras.pastor_bio = '';
      extras.pastor_photo = '';
      extras.pastor_eyebrow = '';
      extras.pastor_heading = '';
      extras.pastor_cta = '';
    }

    const teamRest = team.length > 1 ? team.slice(1) : [];
    extras.has_team = teamRest.length > 0 ? 'true' : '';
    extras.team_eyebrow = c.team_eyebrow || 'Our Team';
    extras.team_heading = c.team_heading || 'Meet the leadership';
    extras.team_subtext = c.team_subtext || '';

    extras.br_team_html = teamRest.map(member => {
      const name = esc(member.name || member.title || '');
      const role = esc(member.role || member.position || '');
      const bio = esc(member.bio || member.description || '');
      const photo = member.photo || member.image_url || '';
      const photoEl = photo ?
        `<img src="${esc(photo)}" alt="${name}" loading="lazy">` :
        `<div style="width:100%;height:100%;background:var(--warm);display:grid;place-items:center;font-size:2.4rem;color:rgba(255,255,255,.2)">🙏</div>`;
      return `<div class="team-card">
        <div class="team-photo">${photoEl}</div>
        <div class="team-info">
          <div class="team-name">${name}</div>
          ${role ? `<div class="team-role">${role}</div>` : ''}
          ${bio ? `<div class="team-bio">${bio}</div>` : ''}
        </div>
      </div>`;
    }).join('');

    const testimonials = Array.isArray(c.testimonials) ? c.testimonials : [];
    extras.has_testimonials = testimonials.length > 0 ? 'true' : '';
    extras.testimonials_eyebrow = c.testimonials_eyebrow || 'On Record';
    extras.testimonials_heading = c.testimonials_heading || 'What people say';

    const STAR_SVG_CHURCH = '<svg viewBox="0 0 24 24" width="14" height="14" fill="var(--amber)" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
    extras.br_testimonials_html = testimonials.map(t => {
      const name = esc(t.name || t.author || '');
      const role = esc(t.role || t.position || '');
      const text = esc(t.text || t.quote || t.review || '');
      const photo = t.photo || t.avatar || '';
      const avatarEl = photo ?
        `<div class="testi-avatar"><img src="${esc(photo)}" alt="${name}" loading="lazy"></div>` :
        `<div class="testi-avatar">${name ? name.charAt(0).toUpperCase() : '?'}</div>`;
      const rating = Math.max(1, Math.min(5, parseInt(t.rating, 10) || 5));
      const stars = STAR_SVG_CHURCH.repeat(rating);
      return `<div class="testi-card">
        <div class="testi-stars">${stars}</div>
        <p class="testi-text">"${text}"</p>
        <div class="testi-author">
          ${avatarEl}
          <div>
            <div class="testi-name">${name}</div>
            ${role ? `<div class="testi-role">${role}</div>` : ''}
          </div>
        </div>
      </div>`;
    }).join('');

    const gallery = Array.isArray(c.gallery) ? c.gallery : [];
    extras.has_gallery = gallery.length > 0 ? 'true' : '';
    extras.gallery_eyebrow = c.gallery_eyebrow || 'The Work';
    extras.gallery_heading = c.gallery_heading || 'Gallery';
    extras.gallery_0_url = gallery.length ? (typeof gallery[0] === 'string' ? gallery[0] : (gallery[0]?.url || gallery[0]?.src || '')) : '';

    extras.br_gallery_html = gallery.map(img => {
      const src = typeof img === 'string' ? img : (img.url || img.src || '');
      const alt = typeof img === 'object' ? (img.alt || img.caption || '') : '';
      if (!src) return '';
      return `<div class="g-item"><img src="${esc(src)}" alt="${esc(alt)}" loading="lazy"></div>`;
    }).filter(Boolean).join('');

    const brProducts = await getStoreProducts(env, site.id, c.products,c.theme);
    const hasProducts = brProducts.length > 0;
    extras.has_products = hasProducts ? 'true' : '';

    if (hasProducts) {
      const rawPhone = (c.phone || c.contact?.phone || '').replace(/\D/g, '');
      const waNum = rawPhone.startsWith('263') ? rawPhone : rawPhone ? '263' + rawPhone.replace(/^0/, '') : '';
      const shopCtx = {
        waNum: waNum || '',
        bizName: c.business_name || c.name || '',
        addonActive: whatsappStoreActive,
        storePaymentsEnabled,
        siteId: site.id,
        checkoutApiBase
      };

      try {
        const commerce = env && env.COMMERCE_SDK ?
          await callCommerceSDK(env, brProducts, templateId, c.theme || {}, shopCtx) :
          buildCommerceModule(brProducts, templateId, c.theme || {}, shopCtx);

        extras.br_products_html = commerce.gridHtml || '<p class="wcz-prod-empty">No products available.</p>';
        extras.fr_category_filters_html = commerce.filterHtml || '';
        extras.wcz_qv_drawer_html = commerce.drawerHtml || '';
        extras.wcz_lb_html = commerce.lbHtml || '';
        extras.wcz_products_script = commerce.scriptHtml || '';
        extras.wcz_commerce_css = (env && env.COMMERCE_SDK) ?
          await callCommerceCSS(env).catch(() => buildCommerceCSS()) :
          buildCommerceCSS();
      } catch (err) {
        console.error('Commerce SDK error for church:', err);
        extras.br_products_html = '<p class="wcz-prod-empty">Error loading products.</p>';
        extras.fr_category_filters_html = '';
      }
    } else {
      extras.br_products_html = '<p class="wcz-prod-empty">No products listed yet.</p>';
      extras.fr_category_filters_html = '';
    }

    extras.contact_eyebrow = c.contact_eyebrow || 'Get In Touch';
    extras.contact_heading = c.contact_heading || 'Visit this Sunday';
    extras.contact_intro = c.contact_intro || 'We\'d love to welcome you in person.';
    extras.phone = c.phone || c.contact?.phone || '';
    extras.email = c.email || c.contact?.email || '';
    extras.address = c.address || c.location || c.contact?.address || '';
    extras.has_map = extras.address ? 'true' : '';

    const socials = c.socials || {};
    extras.facebook_url = socials.facebook || c.facebook_url || '';
    extras.instagram_url = socials.instagram || c.instagram_url || '';
    extras.youtube_url = socials.youtube || c.youtube_url || '';
    extras.has_facebook = extras.facebook_url ? 'true' : '';
    extras.has_instagram = extras.instagram_url ? 'true' : '';
    extras.has_youtube = extras.youtube_url ? 'true' : '';
    extras.icon_facebook = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M13.5 21v-8h2.7l.4-3.1h-3.1V8c0-.9.25-1.5 1.55-1.5H16.7V3.7C16.3 3.65 15.2 3.55 13.9 3.55c-2.7 0-4.5 1.65-4.5 4.65v2.6H6.6v3.1h2.8v8h4.1z"/></svg>';
    extras.icon_instagram = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M12 2.16c3.2 0 3.58.01 4.85.07 3.25.15 4.77 1.69 4.92 4.92.06 1.27.07 1.65.07 4.85s-.01 3.58-.07 4.85c-.15 3.23-1.66 4.77-4.92 4.92-1.27.06-1.64.07-4.85.07s-3.58-.01-4.85-.07c-3.26-.15-4.77-1.7-4.92-4.92-.06-1.27-.07-1.65-.07-4.85s.01-3.58.07-4.85C2.38 3.86 3.9 2.31 7.15 2.16 8.42 2.1 8.8 2.16 12 2.16zM12 7a5 5 0 100 10 5 5 0 000-10zm0 8.2a3.2 3.2 0 110-6.4 3.2 3.2 0 010 6.4zm5.2-8.4a1.2 1.2 0 100-2.4 1.2 1.2 0 000 2.4z"/></svg>';
    extras.icon_youtube = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M21.6 7.2a2.8 2.8 0 00-2-2C17.9 4.7 12 4.7 12 4.7s-5.9 0-7.6.5a2.8 2.8 0 00-2 2A28.9 28.9 0 002 12a28.9 28.9 0 00.4 4.8 2.8 2.8 0 002 2c1.7.5 7.6.5 7.6.5s5.9 0 7.6-.5a2.8 2.8 0 002-2 28.9 28.9 0 00.4-4.8 28.9 28.9 0 00-.4-4.8zM9.8 15.2V8.8l5.3 3.2-5.3 3.2z"/></svg>';

    // Hero video -- added directly to the base church template (not a
    // separate premium variant -- confirmed zero real customers were on
    // this template, so upgrading it in place was safe).
    const churchHeroVideoUrl = c.hero_video || '';
    const churchHeroVideoInfo = churchHeroVideoUrl ? hospVideoInfo(churchHeroVideoUrl) : { type: '', embedUrl: '' };
    extras.has_hero_video = churchHeroVideoInfo.type === 'file' ? 'true' : '';
    extras.hero_video_embed_url = churchHeroVideoInfo.type === 'file' ? churchHeroVideoInfo.embedUrl : '';

    // Sermons / media -- same list-of-videos pattern as the platform's
    // other video features, using hospVideoInfo per item.
    const sermons = Array.isArray(c.sermons) ? c.sermons : [];
    extras.has_sermons = sermons.length > 0 ? 'true' : '';
    const sermonInfos = sermons.map(s => ({ ...s, info: hospVideoInfo(s.url || s.video_url || '') })).filter(s => s.info.embedUrl);
    extras.sermon_featured_embed_url = sermonInfos.length ? sermonInfos[0].info.embedUrl : '';
    extras.br_sermons_html = sermonInfos.map(s => {
      const title = esc(s.title || s.name || '');
      const date = esc(s.date || '');
      const thumb = s.thumbnail || '';
      const thumbEl = thumb ? `<img src="${esc(thumb)}" alt="${title}" loading="lazy">` : '';
      return `<div class="sermon-item" data-embed="${esc(s.info.embedUrl)}">
        <div class="sermon-thumb">${thumbEl}</div>
        <div class="sermon-info"><h4>${title}</h4>${date ? `<p>${date}</p>` : ''}</div>
      </div>`;
    }).join('');

    const waPhone = (c.whatsapp || c.contact?.whatsapp || c.phone || '').replace(/\D/g, '');
    const waNum = waPhone.startsWith('263') ? waPhone : waPhone ? '263' + waPhone.replace(/^0/, '') : '';
    extras.whatsapp_clean = waNum;
    extras.has_whatsapp = waNum ? 'true' : '';
    extras.wa_href_general = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent('Hello, I found you on websites.co.zw!')}` : '#';
    extras.wa_href_order = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent('Hello, I would like to place an order.')}` : '#';
    extras.wa_href_visit = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent('Hello, I\'d like to plan a visit to your church.')}` : '#';

    extras.unique_selling_point = c.unique_selling_point || c.usp || '';
    extras.established_year = c.established_year || '';

    // Build ordered sections HTML for church
    let orderedSectionsHtml = '';

    for (const sectionKey of sectionOrder) {
      switch (sectionKey) {
        case 'hero':
          orderedSectionsHtml += `
<!-- HERO -->
<section id="hero">
  ${extras.hero_image_url ? `<img class="hero-bg" src="${esc(extras.hero_image_url || '')}" alt="${esc(extras.business_name || '')}">` : `<div class="hero-bg" style="background:linear-gradient(135deg,var(--warm),var(--warm2));"></div>`}
  <div class="wrap hero-wrap">
    ${extras.hero_eyebrow ? `<p class="hero-eyebrow">${esc(extras.hero_eyebrow)}</p>` : ''}
    <h1 class="hero-h1">${extras.br_hero_headline_html || ''}</h1>
    ${extras.hero_subtext ? `<p class="hero-sub">${esc(extras.hero_subtext)}</p>` : ''}
    <div class="hero-actions">
      <a href="#contact" class="btn btn-primary">Plan Your Visit →</a>
      ${extras.has_products ? `<a href="#shop" class="btn btn-ghost">Shop Online</a>` : ''}
      ${extras.has_events ? `<a href="#events" class="btn btn-ghost">View Events</a>` : ''}
    </div>
  </div>
</section>`;
          break;

        case 'about':
          if (hasValues) {
            orderedSectionsHtml += `
<!-- ABOUT / VALUES -->
<section id="about" class="pane">
  <div class="wrap">
    <div class="sec-head reveal">
      <div class="eyebrow eyebrow-center">${esc(extras.services_eyebrow || 'Who We Are')}</div>
      <h2>${esc(extras.services_heading || 'What we believe')}</h2>
      ${extras.services_intro ? `<p>${esc(extras.services_intro)}</p>` : ''}
    </div>
    <div class="values-grid reveal">
      ${extras.br_services_html || ''}
    </div>
  </div>
</section>`;
          }
          break;

        case 'services':
          if (extras.has_service_times) {
            orderedSectionsHtml += `
<!-- SERVICE TIMES BAR -->
<div class="times-bar">
  <div class="wrap">
    <div class="times-grid">
      ${extras.br_service_times_html || ''}
      ${extras.has_whatsapp ? `<div class="time-item"><span class="label">WhatsApp Updates</span><span class="val">${esc(extras.whatsapp_clean)}</span></div>` : ''}
    </div>
  </div>
</div>`;
          }
          break;

        case 'ministries':
          if (extras.has_ministries) {
            orderedSectionsHtml += `
<!-- MINISTRIES -->
<section id="ministries" class="pane">
  <div class="wrap">
    <div class="sec-head reveal">
      <div class="eyebrow eyebrow-center">${esc(extras.ministries_eyebrow || 'Ministries')}</div>
      <h2>${esc(extras.ministries_heading || 'There is a place for you')}</h2>
      ${extras.ministries_intro ? `<p>${esc(extras.ministries_intro)}</p>` : ''}
    </div>
    <div class="min-grid reveal">
      ${extras.br_ministries_html || ''}
    </div>
  </div>
</section>`;
          }
          break;

        case 'events':
          if (extras.has_events) {
            orderedSectionsHtml += `
<!-- EVENTS -->
<section id="events" class="pane pane-alt">
  <div class="wrap">
    <div class="sec-head reveal">
      <div class="eyebrow eyebrow-center">${esc(extras.events_eyebrow || 'Coming Up')}</div>
      <h2>${esc(extras.events_heading || 'Events & Gatherings')}</h2>
      ${extras.events_intro ? `<p>${esc(extras.events_intro)}</p>` : ''}
    </div>
    <div class="events-list reveal">
      ${extras.br_events_html || ''}
    </div>
  </div>
</section>`;
          }
          break;

        case 'give':
          orderedSectionsHtml += `
<!-- GIVE / DONATIONS -->
<section id="give" class="pane">
  <div class="wrap">
    <div class="give-band reveal">
      <div class="eyebrow">${esc(extras.give_eyebrow || 'Partner With Us')}</div>
      <h2>${esc(extras.give_heading || 'Your giving changes lives')}</h2>
      <p>${esc(extras.give_text || (c._personalized?'Giving information':'Every contribution supports our feeding programme, school bursaries, and community outreach. Give once or set up a monthly partnership.'))}</p>
      ${extras.has_whatsapp ? `<a href="${esc(extras.wa_href_general)}?text=${encodeURIComponent('Hello, I would like to give to the church.')}" class="btn btn-white" target="_blank" rel="noopener">${esc(extras.give_button_label || 'Give via WhatsApp →')}</a>` : `<a href="#contact" class="btn btn-white">${esc(extras.give_button_label || 'Give Online →')}</a>`}
    </div>
  </div>
</section>`;
          break;

        case 'products':
          if (hasProducts) {
            orderedSectionsHtml += `
<!-- SHOP / PRODUCTS -->
<section id="shop" class="pane pane-alt">
  <div class="wrap">
    <div class="sec-head reveal">
      <div class="eyebrow eyebrow-center">Shop</div>
      <h2>Resources &amp; Merchandise</h2>
      <p>Books, devotionals, and church merchandise — order directly on WhatsApp.</p>
    </div>
    <div class="cat-filter-bar" id="wcz-cat-filters">
      ${extras.fr_category_filters_html || ''}
    </div>
    <div id="wcz-products">
      ${extras.br_products_html || ''}
    </div>
  </div>
</section>`;
          }
          break;

        case 'team':
          if (extras.has_pastor || extras.has_team) {
            orderedSectionsHtml += `
<!-- PASTOR / LEADERSHIP -->
<section id="about" class="pane">
  <div class="wrap">
    ${extras.has_pastor ? `
    <div class="pastor-grid reveal">
      <div class="pastor-img-wrap">
        ${extras.pastor_photo ? `<img class="pastor-img" src="${esc(extras.pastor_photo)}" alt="${esc(extras.pastor_name)}">` : `<div class="pastor-img" style="background:var(--cream);display:grid;place-items:center;font-size:4rem;color:var(--ink3)">🙏</div>`}
      </div>
      <div>
        <p class="pastor-kicker">${esc(extras.pastor_eyebrow || 'Lead Pastor')}</p>
        <h2>${esc(extras.pastor_heading || 'A message from our pastor')}</h2>
        ${extras.pastor_bio ? `<p>${esc(extras.pastor_bio)}</p>` : ''}
        ${extras.pastor_cta ? `<a href="#contact" class="btn btn-primary" style="margin-top:20px">${esc(extras.pastor_cta)}</a>` : ''}
      </div>
    </div>` : ''}
    
    ${extras.has_team ? `
    <div style="margin-top:${extras.has_pastor ? '56px' : '0'}">
      <div class="sec-head reveal" style="margin-bottom:32px">
        <div class="eyebrow eyebrow-center">${esc(extras.team_eyebrow || 'Our Team')}</div>
        <h2>${esc(extras.team_heading || 'Meet the leadership')}</h2>
        ${extras.team_subtext ? `<p>${esc(extras.team_subtext)}</p>` : ''}
      </div>
      <div class="team-grid reveal">
        ${extras.br_team_html || ''}
      </div>
    </div>` : ''}
  </div>
</section>`;
          }
          break;

        case 'testimonials':
          if (extras.has_testimonials) {
            orderedSectionsHtml += `
<!-- TESTIMONIALS -->
<section id="testimonials" class="pane pane-alt">
  <div class="wrap">
    <div class="sec-head reveal">
      <div class="eyebrow eyebrow-center">${esc(extras.testimonials_eyebrow || 'On Record')}</div>
      <h2>${esc(extras.testimonials_heading || 'What people say')}</h2>
    </div>
    <div class="testi-grid reveal">
      ${extras.br_testimonials_html || ''}
    </div>
  </div>
</section>`;
          }
          break;

        case 'gallery':
          if (extras.has_gallery) {
            orderedSectionsHtml += `
<!-- GALLERY -->
<section id="gallery" class="pane">
  <div class="wrap">
    <div class="sec-head reveal">
      <div class="eyebrow eyebrow-center">${esc(extras.gallery_eyebrow || 'The Work')}</div>
      <h2>${esc(extras.gallery_heading || 'Gallery')}</h2>
    </div>
  </div>
  <div class="wrap">
    <div class="gallery-grid" id="br-gallery">
      ${extras.br_gallery_html || ''}
    </div>
  </div>
</section>`;
          }
          break;

        case 'reviews':
          orderedSectionsHtml += `
<!-- REVIEWS -->
<section id="reviews" class="pane pane-alt">
  <div class="wrap">
    ${extras.reviews_section_html}
  </div>
</section>`;
          break;

        case 'press':
          if (extras.show_press_section) {
            orderedSectionsHtml += `
<!-- PRESS -->
<section id="press" class="pane pane-alt">
  <div class="wrap">
    ${extras.press_section_html}
  </div>
</section>`;
          }
          break;

        case 'contact':
          orderedSectionsHtml += `
<!-- CONTACT -->
<section id="contact" class="pane pane-alt">
  <div class="wrap">
    <div class="sec-head reveal">
      <div class="eyebrow eyebrow-center">${esc(extras.contact_eyebrow || 'Get In Touch')}</div>
      <h2>${esc(extras.contact_heading || 'Visit this Sunday')}</h2>
      ${extras.contact_intro ? `<p>${esc(extras.contact_intro)}</p>` : ''}
    </div>
    <div class="location-grid reveal">
      <div class="location-map">
        ${extras.address ? `<div class="location-directions"><p class="location-address-text">📍 ${esc(extras.address)}</p><a href="${esc(buildDirectionsHref(extras.address))}" class="btn btn-wa" target="_blank" rel="noopener">Get Directions</a></div>` : ''}
      </div>
      <div class="address-box">
        <h3>Plan your visit</h3>
        ${extras.address ? `<div class="addr-row"><span class="ico">📍</span><p>${esc(extras.address)}</p></div>` : ''}
        ${extras.has_service_times ? `<div class="addr-row"><span class="ico">🕖</span><p>${extras.br_service_times_html ? esc(extras.br_service_times_html.replace(/<div class="time-item">/g, '').replace(/<\/div>/g, ' • ').replace(/<span class="label">/g, '').replace(/<\/span><span class="val">/g, ': ')) : ''}</p></div>` : ''}
        ${extras.phone ? `<div class="addr-row"><span class="ico">📞</span><p>${esc(extras.phone)}</p></div>` : ''}
        ${extras.email ? `<div class="addr-row"><span class="ico">✉️</span><p>${esc(extras.email)}</p></div>` : ''}
        ${extras.has_whatsapp ? `<a href="${esc(extras.wa_href_visit)}" class="btn btn-wa" style="margin-top:16px" target="_blank" rel="noopener">💬 WhatsApp Us</a>` : ''}
      </div>
    </div>
  </div>
</section>`;
          break;
      }
    }

    extras.br_ordered_sections_html = orderedSectionsHtml;
  }

  return extras;
}

// --- SCHOOL HTML BUILDERS -----------------------------------------------------


// Keep photos in their saved slots. A hidden gallery may supply an unused story photo.
function schoolPhotos(c,sections){
  const url=v=>typeof v==='string'&&/^https:\/\//i.test(v.trim())?v.trim():'';
  const images=c.images||{},hero=url(images.hero||c.hero_image_url);
  const seen=new Set([hero,url(images.logo)]);
  const take=v=>{const src=url(v);if(!src||seen.has(src))return '';seen.add(src);return src};
  const portrait=c.schoolFields?.welcome?take(images.schoolPortrait):'';
  const team=sections.includes('team')&&Array.isArray(c.team)?c.team:[];
  for(const m of team)if(m?.photo)seen.add(url(m.photo));
  const gallery=Array.isArray(c.gallery)?c.gallery:[];
  const src=item=>typeof item==='string'?item:item?.url||item?.src;
  let story=take(images.schoolStory);
  if(!story&&!sections.includes('gallery')&&!c.schoolFields?.storyTextOnly){
    for(const item of gallery){story=take(src(item));if(story)break}
  }
  return {story,portrait,gallery:gallery.filter(item=>take(src(item)))};
}

// Only render owner-supplied facts. Older schools stored four numbered pairs.
function schoolExtras(c, site, extras, sections){
  const s=c.schoolFields||{};
  const text=k=>typeof s[k]==='string'?esc(s[k].trim()):'';
  const modern=s.layout==='School & Academy';
  const heading=(k,fallback)=>text(k+'Title')||fallback;
  const rows=c.schoolStats??[1,2,3,4].map(i=>({value:c['stat_'+i+'_number'],label:c['stat_'+i+'_label']}));
  const figures=rows.filter(v=>v&&String(v.value??v.number??'').trim()&&String(v.label||'').trim());
  extras.show_stats=figures.length&&(!Array.isArray(c.theme?.sections)||sections.includes('stats'))?'true':'';
  extras.school_stats_html=extras.show_stats?figures.map(v=>`<div class="si-stat"><div class="si-stat__num">${esc(String(v.value??v.number))}${esc(v.suffix)}</div><div class="si-stat__lbl">${esc(v.label)}</div></div>`).join(''):'';
  const safeUrl=v=>{try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?esc(u.href):''}catch{return ''}};
  const wa=extras.whatsapp?'https://wa.me/'+extras.whatsapp:'';
  const meta=[text('schoolType'),text('levels'),text('curriculum'),text('boarding'),text('gender'),/^\d{4}$/.test(s.established)?'Est. '+text('established'):''].filter(Boolean);
  const intro=text('introduction')||meta.join(' · ')||esc(c.about);
  const docs=Array.isArray(s.schoolDocs)?s.schoolDocs.filter(d=>d&&/^[a-f0-9]{32}$/.test(d.key)&&d.title).slice(0,8):[];
  const details=[/^(open|closed|waiting list)$/i.test(s.status)?text('status'):'',text('intake')].filter(Boolean).join(' · ');
  const parts=(keys)=>keys.filter(k=>text(k)).map(k=>`<article><h3>${({welcome:'Welcome',mission:'Our values',activities:'Sports & clubs',achievements:'Achievements',facilities:'Facilities & boarding',fees:'Fees',notice:'Notice',admissions:'How to apply'})[k]}</h3><p>${text(k)}</p></article>`).join('');
  const info=parts(['welcome','mission','facilities','activities','achievements']).replace('<article>',()=>'<article>'+extras.school_welcome_photo);
  const hours=buildHoursGridHtml(c.hours);
  extras.school_hours=hours?'<div class="school-hours"><strong>Operating hours</strong>'+hours+'</div>':'';
  const shopName=text('shopTitle')||'School shop';
  extras.school_shop_title=shopName;
  for(const field of ['nav_links_html','mobile_nav_links_html'])extras[field]=extras[field].replace('>Shop<',()=>'>'+shopName+'<');
  const admissions=parts(['admissions','fees']);
  const steps=text('steps').split('\n').filter(x=>x.trim()).map(x=>'<li>'+x+'</li>').join('');
  const hasAdmissions=details||admissions||steps;
  const action=(key,label,href,style)=>{
    const dest=s[key];
    if(dest==='whatsapp')href=wa;
    else if(/^#(contact|admissions|events|gallery|programmes|about|downloads|shop)$/.test(dest))href=dest;
    else if(dest)href=safeUrl(dest);
    if(!href||!label)return '';
    if(href.startsWith('#')&&!({contact:true,about:true,downloads:docs.length,admissions:hasAdmissions,events:extras.show_events,gallery:extras.show_gallery,programmes:extras.show_programmes,shop:extras.show_shop})[href.slice(1)])href='#contact';
    return `<a class="si-btn si-btn--${style}" href="${href}">${label}</a>`;
  };
  const open=/^open$/i.test(s.status||'');
  const primary=open?'Apply'+(text('intake')?' for '+text('intake'):' now'):hasAdmissions?'Admissions':modern?'Enquire now':extras.show_programmes?'View Programmes':'Contact us';
  extras.school_actions_html=action('destination',text('action')||primary,hasAdmissions?'#admissions':!modern&&extras.show_programmes?'#programmes':'#contact','gold')+
    action('tourLink',text('tour')||(modern?'Book a campus tour':extras.show_shop?'Shop Merch':''),modern?(wa?wa+'?text=Please%20arrange%20a%20campus%20tour':'#contact'):'#shop','outline');
  extras.school_intro=intro;
  extras.school_motto=text('motto')?'<small style="display:block;margin-top:5px">'+text('motto')+'</small>':'';
  extras.school_profile_html=(meta.length?'<p>'+meta.join(' · ')+'</p>':'')+(info?'<div class="school-cards">'+info+'</div>':'');
  extras.school_admissions_html=hasAdmissions?`<section class="si-section" id="admissions" style="order:${extras.order_programmes}"><h2 class="si-h2">${heading('admissions','Admissions & fees')}</h2><p>${details}</p><div class="school-cards">${admissions}</div>${steps?'<ol class="school-cards">'+steps+'</ol>':''}${wa?'<a class="si-btn si-btn--gold" href="'+wa+'?text=Admissions%20enquiry">Chat with admissions</a>':''}</section>`:'';
  extras.school_docs_html=docs.length?`<section class="si-section" id="downloads" style="order:${extras.order_events}"><h2 class="si-h2">${heading('documents','Downloads')}</h2><div class="school-cards">${docs.map(d=>'<a href="https://app.websites.co.zw/api/sites/'+encodeURIComponent(site.id)+'/school-pdf/'+d.key+'">'+esc(d.title)+' ↓ PDF</a>').join('')}</div></section>`:'';
  extras.school_note=text('notice')?'<aside class="school-note"><strong>Notice</strong> '+text('notice')+'</aside>':'';
  for(const [k,label] of Object.entries({about:'Welcome to '+esc(c.business_name),services:modern?'Academics':'Our Programmes',team:'Leadership & staff',events:'Term dates & notices',gallery:'Campus life',testimonials:'What people say',contact:'Contact us'}))extras['school_'+k+'_title']=heading(k,label);
  const portal=safeUrl(s.portal);
  const utility=[extras.phone?'<span>'+esc(extras.phone)+'</span>':'',extras.email?'<span>'+esc(extras.email)+'</span>':'',extras.show_events?'<a href="#events">Term calendar</a>':'',portal?'<a href="'+portal+'">Parent portal</a>':''].filter(Boolean);
  extras.school_strip=modern&&utility.length?'<div class="school-strip">'+utility.join('')+'</div>':portal?'<div class="school-strip"><a href="'+portal+'">Parent portal</a></div>':'';
  const links=[hasAdmissions?'<a href="#admissions">Admissions</a>':'',docs.length?'<a href="#downloads">Downloads</a>':''].join('');
  extras.nav_links_html+=links;
  extras.mobile_nav_links_html+=links.replaceAll('<a ','<a onclick="closeMobileMenu()" ');
  if(modern){
    extras.nav_links_html=extras.nav_links_html.replace('>Programmes<','>Academics<').replace('>Events<','>Term dates<');
    extras.mobile_nav_links_html=extras.mobile_nav_links_html.replace('>Programmes<','>Academics<').replace('>Events<','>Term dates<');
    const events=(Array.isArray(c.events)?c.events:[]).filter(e=>e?.title||e?.name).sort((a,b)=>String(a.date||'').localeCompare(String(b.date||'')));
    extras.schoolSections.siEvents=events.length?'<table class="school-calendar"><thead><tr><th>Date</th><th>Event</th></tr></thead><tbody>'+events.map(e=>'<tr><td>'+esc(e.date||e.event_date)+'</td><td><strong>'+esc(e.title||e.name)+'</strong><br>'+esc(e.description)+'</td></tr>').join('')+'</tbody></table>':'';
  }
}
function schoolStyle(html,c,editor){
  const s=c.schoolFields;
  if(!s)return html;
  const modern=s.layout==='School & Academy';
  const hex=(x,f)=>/^#[0-9a-f]{6}$/i.test(String(x))?String(x):f;
  const primary=hex(s.primary,hex(c.theme?.custom_accent,'#1E3A8A')),accent=hex(s.secondary,'#D97706');
  const rgb=[1,3,5].map(i=>parseInt(primary.slice(i,i+2),16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
  const contrast=rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722>.179?'#000':'#fff';
  const photo=['Top','Bottom','Left','Right'].includes(s.position)?s.position:'center';
  const header=s.header==='School colour';
  const css=`
  .si-mobile-menu{overflow-y:auto}
  .si-about__text:only-child{grid-column:1/-1;max-width:800px;margin:auto;width:100%}
  .si-about .si-about__img,.si-prog .si-prog__img{aspect-ratio:auto}
  .si-about .si-about__img img,.si-prog .si-prog__img img{display:block;height:auto;object-fit:contain;transform:none}
  .school-portrait{width:clamp(72px,20vw,116px);aspect-ratio:4/5;object-fit:cover;object-position:top;border-radius:12px;float:left;margin:0 18px 12px 0}
  .si-member__photo img{object-position:top}
  .school-hours{margin:16px 0}.school-hours .hours-row{display:flex;justify-content:space-between;border-bottom:1px solid #8995a540;padding:6px 0}
  .school-hours .today-pill{display:none}
  #siGallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));grid-auto-rows:auto;align-items:center}
  #siGallery .si-gallery__item{grid-row:auto;grid-column:auto}
  #siGallery .si-gallery__item img{height:auto;display:block;object-fit:contain;transform:none}
  .si-prog__index{display:inline-block;font-size:.9rem;color:var(--gold);margin:20px 24px 0;font-weight:700}
  .si-shop .si-section__head{overflow-wrap:anywhere}
  .si-nav__name{overflow-wrap:anywhere}.si-nav__logo{min-width:0}
  .si-nav__links{flex-wrap:wrap}
  .si-stats{grid-template-columns:repeat(auto-fit,minmax(min(165px,100%),1fr))}
  .school-cards,.school-strip{display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin:18px 0;padding:0}
  .school-cards>*{flex:1 1 200px;padding:22px;border:1px solid #8591a54d;border-radius:15px;list-style-position:inside;overflow-wrap:anywhere;white-space:pre-line}
  .school-strip{margin:0;min-height:36px;padding:6px 5%;font-size:.83rem;justify-content:center;background:${primary};color:${contrast};overflow-wrap:anywhere}
  .school-note{padding:16px 5%;white-space:pre-line;overflow-wrap:anywhere;border-inline-start:5px solid ${accent}}
  .school-calendar{width:100%;border-collapse:collapse;table-layout:fixed}
  .school-calendar td,.school-calendar th{padding:16px 8px;border-bottom:1px solid #8995a566;text-align:left;overflow-wrap:anywhere}
  .si-nav__logo img{max-width:clamp(64px,18vw,190px);height:${s.crest==='Large'?56:s.crest==='Small'?32:44}px;object-fit:contain}
  .si-hero__bg img{object-position:${photo};filter:brightness(${s.brightness==='85'?'.85':s.brightness==='115'?'1.15':'1'})}
  .si-btn{border-radius:${s.shape==='Pill'?40:s.shape==='Square'?0:10}px}
  @media(max-width:1200px){.si-nav__links{display:none}.si-hamburger{display:flex}}
  ${modern||s.primary||s.secondary?`
  :root{--primary-color:${primary};--accent-color:${accent};--gold:var(--accent-color);--ap-brand:color-mix(in srgb,var(--primary-color) 45%,var(--ap-fg,#16243a))}
  .si-nav__links .si-nav__cta,.si-btn.si-btn--gold,.si-nav__links .si-nav__cta:hover{background:var(--primary-color)!important;color:${contrast}!important}
  .si-nav{background:${header?primary:'#fff'};height:auto;min-height:76px;padding-block:10px;border-bottom:2px solid var(--accent-color)}
  .si-nav__name,.si-nav__links a{color:${header?contrast:'#1e293b'}}
  .si-hamburger span{background:${header?contrast:'#1e293b'}}
  .si-nav__logo img{background:white;border-radius:5px}
  .si-nav__links{gap:14px}.si-nav__links a{font-size:.74rem}
  `:''}
  ${modern?`
  .si-hero#hero{display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:5%;min-height:0;padding:6% 5%;background:var(--ap-page,#fff)}
  .si-hero__bg{position:relative;order:2;border-radius:24px;overflow:hidden;aspect-ratio:5/4;background:transparent}
  .si-hero#hero .si-hero__bg{aspect-ratio:auto;width:100%}.si-hero#hero .si-hero__bg img{display:block;height:auto;object-fit:contain;opacity:1}.si-hero__bg::after,.si-hero__stripe{display:none}
  .si-hero__bg:not(:has(img)){display:none}.si-hero:not(:has(.si-hero__bg img)) .si-hero__content{grid-column:1/-1}
  .si-hero__content{padding:0;min-width:0;overflow-wrap:anywhere}
  .si-hero__title{font-size:clamp(2rem,4vw,4.5rem);color:var(--ap-fg,#172337)}
  .si-hero__sub{color:var(--ap-muted,#505762)}
  .si-stats{gap:14px;padding:18px 5%;background:var(--ap-page,#fff)}
  .si-stat{border:1px solid #8995a53d;border-radius:15px;box-shadow:0 6px 18px #17233708;background:var(--ap-card,#fff)}
  .si-footer{background:var(--ap-card,#f8fafc)}
  @media(max-width:760px){.si-hero#hero{grid-template-columns:1fr;gap:24px;padding-block:36px}.si-hero__bg{width:100%}}
  `:''}`;
  html=html.replace('</head>',()=>'<style id="school-design">'+css+'</style></head>');
  if(editor)html=html.replace('</body>',()=>`<script>
  for(const [selector,schoolTab] of Object.entries({'.si-hero':'basics','.si-stats':'stats','#about':'basics','#programmes':'services','#team':'team','#events':'events','#gallery':'images','#admissions':'basics','#testimonials':'testimonials'})){
    document.querySelector(selector)?.addEventListener('click',e=>{if(!e.target.closest('a,button,input'))parent.postMessage({schoolTab},'https://www.websites.co.zw')});
  }</script></body>`);
  return html;
}


function buildSchoolProgrammesHtml(c) {
  const items = c.services || c.programmes || c.menu || [];
  if (!Array.isArray(items) || !items.length) return '';
  const { sorted, hasFeatured } = extractFeatured(items);
  return sorted.map((s, i) => {
    const isFeat = hasFeatured && i === 0;
    const tag = (s.tag || s.badge || '').trim();
    const badge = isFeat && tag ? featBadgeHtml(tag) : '';
    const hlCls = isFeat ? ' highlighted' : '';
    const photo = s.photo ? `<div class="si-prog__img"><img src="${esc(s.photo)}" alt="${esc(s.name || '')}" loading="lazy"></div>` : `<span class="si-prog__index">${String(i+1).padStart(2,"0")}</span>`;
    const cat = s.category ? `<div class="si-prog__cat">${esc(s.category)}</div>` : '';
    const price = s.price ? `<div class="si-prog__price">${esc(s.price)}</div>` : '';
    return `<div class="si-prog${hlCls}" style="position:relative">${badge}${photo}<div class="si-prog__body">${cat}<div class="si-prog__name">${esc(s.name || '')}</div><div class="si-prog__desc">${esc(s.description || s.desc || '')}</div>${price}</div></div>`;
  }).join('');
}

function buildSchoolTeamHtml(c) {
  const team = c.team || c.staff || [];
  if (!Array.isArray(team) || !team.length) return '';
  return team.map(m => {
    const photo = m.photo ?
      `<div class="si-member__photo"><img src="${esc(m.photo)}" alt="${esc(m.name || '')}" loading="lazy"></div>` :
      `<div class="si-member__photo" style="background:var(--surface);display:flex;align-items:center;justify-content:center;max-width:140px;aspect-ratio:1;border-radius:50%;margin:0 auto 14px;font-size:2.5rem;"><\/div>`;
    return `<div class="si-member">${photo}<div class="si-member__name">${esc(m.name || '')}</div><div class="si-member__role">${esc(m.role || m.position || '')}</div><div class="si-member__bio">${esc(m.bio || m.description || '')}</div></div>`;
  }).join('');
}

function buildSchoolEventsHtml(c) {
  const events = c.events || c.products || [];
  if (!Array.isArray(events) || !events.length) return '';
  return events.slice(0, 6).map(ev => {
    let day = '',
      month = '';
    const rawDate = ev.date || ev.event_date || '';
    if (rawDate) {
      try {
        const d = new Date(rawDate);
        if (!isNaN(d)) { day = d.getDate();
          month = d.toLocaleString('en-GB', { month: 'short' }).toUpperCase(); }
      } catch (e) { /* skip */ }
    }
    const dateBlock = day ?
      `<div class="si-event__date"><div class="si-event__day">${day}</div><div class="si-event__month">${month}</div></div>` :
      `<div class="si-event__date" style="background:var(--gold);display:flex;align-items:center;justify-content:center;"><span style="font-size:1.8rem;">-</span></div>`;
    const meta = ev.time || ev.location || ev.venue || '';
    return `<div class="si-event">${dateBlock}<div><div class="si-event__title">${esc(ev.name || ev.title || '')}</div>${meta ? `<div class="si-event__meta">${esc(meta)}</div>` : ''}<div class="si-event__desc">${esc(ev.description || ev.desc || '')}</div></div></div>`;
  }).join('');
}

function buildSchoolGalleryHtml(c) {
  const gallery = c.gallery || [];
  if (!Array.isArray(gallery) || !gallery.length) return '';
  return gallery.map(img => {
    const src = typeof img === 'string' ? img : (img.url || img.src || '');
    const alt = typeof img === 'object' ? (img.alt || img.caption || '') : '';
    return src ? `<div class="si-gallery__item"><img src="${esc(src)}" alt="${esc(alt)}" loading="lazy"></div>` : '';
  }).filter(Boolean).join('');
}

function buildSchoolTestiHtml(c) {
  const testimonials = c.testimonials || [];
  if (!Array.isArray(testimonials) || !testimonials.length) return '';
  return testimonials.map(t => {
    const photo = t.photo ?
      `<div class="si-testi__avatar"><img src="${esc(t.photo)}" alt="${esc(t.name || '')}" loading="lazy"></div>` :
      `<div class="si-testi__avatar" style="background:rgba(201,154,46,.2);"></div>`;
    return `<div class="si-testi"><div class="si-testi__text">${esc(t.text || t.quote || t.review || '')}</div><div class="si-testi__author">${photo}<div><div class="si-testi__name">${esc(t.name || '')}</div><div class="si-testi__role">${esc(t.role || t.position || '')}</div></div></div></div>`;
  }).join('');
}

// --- GRILL EXTRAS -------------------------------------------------------------

function buildGrillExtras(c, config) {
  const extras = {};
  const menu = Array.isArray(c.menu) ? c.menu : [];

  const palette = config.paletteTokens || {};
  extras.ember_color = palette.ember_color || '#D2541F';
  extras.amber_color = palette.amber_color || '#E0A12E';

  for (const [k, v] of Object.entries(config.extraTokens || {})) { extras[k] = v; }

  extras.has_menu = menu.length > 0 ? 'true' : '';
  extras.has_team = (Array.isArray(c.team) && c.team.length > 0) ? 'true' : '';
  extras.has_gallery = (Array.isArray(c.gallery) && c.gallery.length > 0) ? 'true' : '';
  extras.has_testimonials = (Array.isArray(c.testimonials) && c.testimonials.length > 0) ? 'true' : '';
  extras.has_hours = c.hours ? 'true' : '';

  if (!menu.length) return extras;

  const getcat = item => (item.category && item.category.trim()) ? item.category.trim() : 'Menu';
  const categories = [...new Set(menu.map(getcat))];
  const ICONS = ['', '', '', '', '', ''];

  extras.menu_categories_html = categories
    .map((cat, i) => `<button class="cat-tab${i === 0 ? ' on' : ''}" data-cat="${esc(cat)}">${esc(cat)}</button>`)
    .join('');

  extras.menu_by_category_html = categories.map((catName, catIdx) => {
    const items = menu.filter(item => getcat(item) === catName);
    const featuredIdx = items.findIndex(item => (item.tag || item.badge || '').trim());
    const hasFeatured = featuredIdx >= 0;
    const sorted = hasFeatured ?
      [items[featuredIdx], ...items.filter((_, i) => i !== featuredIdx)] :
      items;

    const itemsHtml = sorted.map((item, i) => {
      const isFeatured = hasFeatured && i === 0;
      const photo = item.photo || item.image || item.photo_url || '';
      const tag = item.tag || item.badge || '';
      const sn = (item.name || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const sp = (item.price || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const sd = (item.description || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
      const onclickArg = `{name:'${sn}',price:'${sp}'}`;
      const lbData = `{name:'${sn}',price:'${sp}',photo:'${esc(photo)}',desc:'${sd}'}`;
      const STAR_SVG = `<svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
      const badgeHtml = isFeatured ? `<span class="dish-badge">${STAR_SVG}${esc(tag)}</span>` : '';
      const highlightClass = isFeatured ? ' highlighted' : '';

      return `<div class="dish reveal${highlightClass}">
  <div class="dish-photo" onclick="lbOpen(${lbData})">${photo ?
        `<img src="${esc(photo)}" alt="${esc(item.name || '')}" loading="lazy">` :
        `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:2.5rem">${ICONS[i % ICONS.length]}</div>`
      }${badgeHtml}<span class="expand-hint"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg></span></div>
  <div class="dish-body"${isFeatured && tag ? ` data-badge="* ${esc(tag)}"` : ""}>
    <div class="dish-title-row">
      <span class="dish-name">${esc(item.name || '')}</span>
      ${item.price ? `<span class="dish-price">${esc(item.price)}</span>` : ''}
    </div>
    ${item.description ? `<p class="dish-desc">${esc(item.description)}</p>` : ''}
    <div class="dish-footer"><span></span><button class="add-btn" onclick="ghAddToOrder(${onclickArg},this)">+ Add to order</button></div>
  </div>
</div>`;
    }).join('');

    return `<div class="menu-cat reveal${hasFeatured ? ' has-featured' : ''}" data-cat="${esc(catName)}"${catIdx > 0 ? ' style="display:none"' : ''}>
  <div class="menu-grid">${itemsHtml}</div>
</div>`;
  }).join('');

  return extras;
}

// --- SHELL WRAPPER ------------------------------------------------------------

// Shared between the bespoke-template branch and wrapWithShell so demo
// vs. real-owner-preview wording never drifts apart. Demo banner names
// the business (matches the "clearly labelled concept" requirement) and
// links to WhatsApp instead of a dashboard the prospect doesn't have.
function buildPreviewBanner(isDemo, businessName, token) {
  if (isDemo) {
    const claimUrl = '/claim?ref='+encodeURIComponent(token || '');
    return `<div style="position:fixed;bottom:0;left:0;right:0;z-index:9999;background:linear-gradient(135deg,#1a1a2e,#e94560);color:#fff;text-align:center;padding:.75rem 1rem;font-size:.85rem;font-weight:600">PRIVATE WEBSITE CONCEPT -- prepared for ${esc(businessName || 'this business')} by websites.co.zw, not the official website -- <a href="${claimUrl}" style="color:#fff;text-decoration:underline">Claim this website on WhatsApp</a></div>`;
  }
  return `<div style="position:fixed;bottom:0;left:0;right:0;z-index:9999;background:linear-gradient(135deg,#1a1a2e,#e94560);color:#fff;text-align:center;padding:.75rem;font-size:.85rem;font-weight:600">Preview mode -- <a href="https://app.websites.co.zw" style="color:#fff;text-decoration:underline">Go to dashboard</a> to publish</div>`;
}

function wrapWithShell(body, c, site, config, isPreview, isDemo, demoToken) {
  const phone = c.phone || c.contact?.phone || '';
  const digits = phone.replace(/\D/g, '');
  const waNum = digits.startsWith('263') ? digits : '263' + digits.replace(/^0/, '');
  const waHref = phone ? `https://wa.me/${waNum}?text=${encodeURIComponent('Hello!')}` : '#';
  const skipNav = !!config.selfContainedNav || /<nav[\s>]|<header[\s>]/i.test(body);

  const navLinks = (config.navLinks || ['#services:Services', '#contact:Contact'])
    .map(l => { const [href, label] = l.split(':'); return `<a href="${esc(href)}">${esc(label)}</a>`; })
    .join('');

  const nav = skipNav ? '' : `
<nav class="wcz-nav" id="wcz-nav" style="--nav-text:${esc(config.navTextColor || '#fff')}">
  <div class="wcz-nav-inner">
    <div class="wcz-nav-logo">${esc(c.business_name || c.name || '')}</div>
    <div class="wcz-nav-links">${navLinks}
      ${phone ? `<a href="${esc(waHref)}" class="wcz-nav-cta" target="_blank" rel="noopener">${config.navCtaLabel || 'WhatsApp Us'}</a>` : ''}
    </div>
    <div class="wcz-hamburger" id="wcz-hamburger"><span></span><span></span><span></span></div>
  </div>
</nav>
<div class="wcz-mobile-menu" id="wcz-mobile-menu">
  <span class="wcz-mobile-close" id="wcz-mobile-close">x</span>
  ${navLinks}
  ${phone ? `<a href="${esc(waHref)}" target="_blank" rel="noopener" style="background:#25d366;color:#fff;padding:.75rem 2rem;border-radius:999px;font-weight:700">WhatsApp</a>` : ''}
</div>`;

  const previewBanner = isPreview ? buildPreviewBanner(isDemo, c.business_name || c.name || '', demoToken) : '';

  const shellJs = skipNav ? '' : `<script>
(function(){
  var nav=document.getElementById('wcz-nav');
  function s(){if(nav)nav.classList.toggle('scrolled',window.scrollY>60);}
  window.addEventListener('scroll',s,{passive:true});s();
  var btn=document.getElementById('wcz-hamburger'),menu=document.getElementById('wcz-mobile-menu'),close=document.getElementById('wcz-mobile-close');
  if(btn&&menu){btn.addEventListener('click',function(){menu.classList.add('open');});if(close)close.addEventListener('click',function(){menu.classList.remove('open');});menu.querySelectorAll('a').forEach(function(a){a.addEventListener('click',function(){menu.classList.remove('open');});}); }
})();
<\/script>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(c.seo?.meta_title || c.business_name || c.name || '')}</title>
<meta name="description" content="${esc(c.seo?.meta_description || c.about || '')}">
${isPreview ? '<meta name="robots" content="noindex,nofollow">' : ''}
<meta property="og:title" content="${esc(c.business_name || c.name || '')}">
<meta property="og:description" content="${esc(c.about || '')}">
${c.hero_image_url || c.hero_image ? `<meta property="og:image" content="${esc(c.hero_image_url || c.hero_image)}">` : ''}
${config.googleFonts ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="${esc(config.googleFonts)}" rel="stylesheet">` : ''}
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html{scroll-behavior:smooth;-webkit-font-smoothing:antialiased}
img{max-width:100%;height:auto;display:block}
a{color:inherit;text-decoration:none}
button{cursor:pointer;border:none;background:none;font:inherit}
ul{list-style:none}
</style>
</head>
<body class="${esc(config.bodyClass || '')}">
${previewBanner}
${nav}
${body}
${shellJs}
</body>
</html>`;
}

// --- ICON SYSTEM --------------------------------------------------------------

const ICONS = {
  menu: `<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>`,
  x: `<path d="M18 6 6 18"/><path d="m6 6 12 12"/>`,
  chevronLeft: `<path d="m15 18-6-6 6-6"/>`,
  chevronRight: `<path d="m9 18 6 6-6-6"/>`,
  chevronDown: `<path d="m6 9 6 6 6-6"/>`,
  phone: `<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.6 1.27h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L7.91 8.91a16 16 0 0 0 6.18 6.18l.91-.91a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>`,
  mail: `<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>`,
  mapPin: `<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>`,
  clock: `<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>`,
  facebook: `<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>`,
  instagram: `<rect x="2" y="2" width="20" height="20" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/>`,
  twitter: `<path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>`,
  whatsapp: `<path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/>`,
  star: `<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>`,
  check: `<polyline points="20 6 9 17 4 12"/>`,
  zap: `<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>`,
  shoppingCart: `<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>`,
  utensils: `<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>`,
};

const FILLED_ICONS = new Set(['facebook', 'instagram', 'twitter', 'whatsapp', 'star', 'zap']);

function icon(name, size = 20, color = 'currentColor') {
  const paths = ICONS[name] || '';
  const filled = FILLED_ICONS.has(name);
  const attrs = filled ?
    `fill="${color}" stroke="none"` :
    `fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" ${attrs} aria-hidden="true">${paths}</svg>`;
}

// --- PALETTE RESOLUTION -------------------------------------------------------

const SITE_PALETTES = {
  'black-white-gold': { primary: '#0c0c0c', accent1: '#c8a24a', accent2: '#a87030', bg: '#f5f5f5', surface: '#fff' },
  'midnight-purple': { primary: '#0d0a14', accent1: '#a855f7', accent2: '#7c3aed', bg: '#f8f5ff', surface: '#fff' },
  'deep-teal': { primary: '#061a1a', accent1: '#14b8a6', accent2: '#0891b2', bg: '#f0fafa', surface: '#fff' },
  'sky-blue': { primary: '#0f1b2d', accent1: '#3da5e0', accent2: '#1d7cb8', bg: '#f0f7ff', surface: '#fff' },
  'elite-sports': { primary: '#0a0a0a', accent1: '#16a34a', accent2: '#15803d', bg: '#f4faf5', surface: '#fff' },
  'rose-noir': { primary: '#0e0b0d', accent1: '#e8a0b0', accent2: '#c96a7e', bg: '#fff5f7', surface: '#fff' },
  'clean-white': { primary: '#1a1a1a', accent1: '#1a1a1a', accent2: '#3d3d3d', bg: '#ffffff', surface: '#f6f6f4' },
  'warm-terracotta': { primary: '#3a1606', accent1: '#c0440e', accent2: '#a03a0a', bg: '#fdf6f0', surface: '#fff' },
  'ember-cream': { primary: '#221A14', accent1: '#D2541F', accent2: '#E0A12E', bg: '#FBF4E9', surface: '#fff' },
  'onyx-gold': { primary: '#0a0908', accent1: '#c9a961', accent2: '#8a6d3b', bg: '#0a0908', surface: '#141210' },
  'blush-plum': { primary: '#2d1620', accent1: '#c96a7e', accent2: '#B08D57', bg: '#ffffff', surface: '#F7ECEC' },
  'soft-pink': { primary: '#3a0f24', accent1: '#e91e8c', accent2: '#c0156e', bg: '#fff9fb', surface: '#fdeef3' },
  'navy-gold': { primary: '#0a2540', accent1: '#C99A2E', accent2: '#a87d1a', bg: '#ffffff', surface: '#EAF1F9' },
  'slate-gold': { primary: '#20262f', accent1: '#C08A2D', accent2: '#a87020', bg: '#ffffff', surface: '#F4F6FA' },
  'medical-teal': { primary: '#063a3f', accent1: '#0891b2', accent2: '#0e7490', bg: '#f4fbfb', surface: '#e8f6f6' },
  'forest-cream': { primary: '#1f3320', accent1: '#B0852F', accent2: '#8a6520', bg: '#F6F1E7', surface: '#fff' },
  'market-fresh': { primary: '#0f3d1a', accent1: '#1e8c3a', accent2: '#166e2c', bg: '#ffffff', surface: '#f4faf5' },
  'bright-orange': { primary: '#2b1400', accent1: '#ea580c', accent2: '#c04800', bg: '#ffffff', surface: '#fff8f3' },
  'utility-slate': { primary: '#0f1729', accent1: '#1a56db', accent2: '#1447b8', bg: '#f7f8fa', surface: '#ffffff' },
  'warm-cream': { primary: '#2C1A0E', accent1: '#C07A2B', accent2: '#E09A3B', bg: '#FAF5EE', surface: '#ffffff' },
  'sand-clay': { primary: '#2A2521', accent1: '#A87F52', accent2: '#8C6A42', bg: '#FAF6EF', surface: '#F0E6D6' },
  'void-ember': { primary: '#0E0D0C', accent1: '#C4472A', accent2: '#DD6644', bg: '#0E0D0C', surface: '#1A1815' },
  'stone-terracotta': { primary: '#1C1A17', accent1: '#B5502E', accent2: '#8C3D22', bg: '#F7F4EF', surface: '#EFE9DF' },
  'rose-clay': { primary: '#2E1B14', accent1: '#C97B54', accent2: '#A85D3A', bg: '#FBF3EA', surface: '#F3E4D6' },
  'trattoria-terracotta': { primary: '#2B1F16', accent1: '#B23A2E', accent2: '#6B7A4F', bg: '#FAF3E8', surface: '#FFFFFF' },
  'market-citrus': { primary: '#2B1B0E', accent1: '#E8871E', accent2: '#5FA05C', bg: '#FFF8ED', surface: '#FFFFFF' },
  'noir-chartreuse': { primary: '#0A0A0A', accent1: '#D8FF3D', accent2: '#FF3B30', bg: '#0A0A0A', surface: '#141414' },
};

function paletteFor(t) {
  const m = {
    'bold-retail': 'clean-white',
    'grill-house': 'ember-cream',
    'restaurant': 'ember-cream',
    'beauty-salon': 'blush-plum',
    'salon': 'blush-plum',
    'school-institution': 'navy-gold',
    'school': 'navy-gold',
    'church': 'warm-cream',
    'advisory-firm': 'slate-gold',
    'consultant': 'slate-gold',
    'property-estate': 'forest-cream',
    'realestate': 'forest-cream',
    'boutique-fashion': 'rose-noir',
    'boutique': 'rose-noir',
    'fashion': 'rose-noir',
    'grocery-fmcg': 'market-fresh',
    'grocery': 'market-fresh',
    'spaza': 'market-fresh',
    'fmcg': 'market-fresh',
    'hardware-store': 'utility-slate',
    'hardware': 'utility-slate',
    'retail': 'utility-slate',
    'hospitality-inn': 'navy-gold',
    'lodge': 'navy-gold',
    'hotel': 'navy-gold',
    'accommodation': 'navy-gold',
    'hospitality-sands': 'sand-clay',
    'hospitality-wild': 'void-ember',
    'beauty-atelier': 'stone-terracotta',
    'beauty-maison': 'rose-clay',
    'grill-noir': 'trattoria-terracotta',
    'grill-market': 'market-citrus',
    'grill-frame': 'noir-chartreuse',
    'faith': 'warm-cream',
    'church-institution': 'warm-cream',
    'medical-clinic': 'medical-teal',
    'personal-portfolio': 'deep-teal',
    'creative-studio': 'onyx-gold',
  };
  return m[t] || 'clean-white';
}

function fontFor(t) {
  const m = {
    'bold-retail': 'clean-sans',
    'grill-house': 'playfair-jakarta',
    'restaurant': 'playfair-jakarta',
    'beauty-salon': 'garamond-jost',
    'salon': 'garamond-jost',
    'school-institution': 'grotesk-serif',
    'school': 'grotesk-serif',
    'church': 'playfair-jakarta',
    'advisory-firm': 'grotesk-serif',
    'consultant': 'grotesk-serif',
    'property-estate': 'grotesk-serif',
    'realestate': 'grotesk-serif',
    'boutique-fashion': 'garamond-jost',
    'boutique': 'garamond-jost',
    'fashion': 'garamond-jost',
    'grocery-fmcg': 'clean-sans',
    'grocery': 'clean-sans',
    'spaza': 'clean-sans',
    'fmcg': 'clean-sans',
    'hardware-store': 'display-mono',
    'hardware': 'display-mono',
    'retail': 'display-mono',
    'sports': 'sports-sans',
    'hospitality-inn': 'playfair-jakarta',
    'lodge': 'playfair-jakarta',
    'hotel': 'playfair-jakarta',
    'hospitality-sands': 'fraunces-work',
    'hospitality-wild': 'bricolage-inter',
    'beauty-atelier': 'instrument-manrope',
    'beauty-maison': 'caslon-sora',
    'grill-noir': 'bodoni-nunito',
    'grill-market': 'fredoka-inter',
    'grill-frame': 'bebas-inter',
    'faith': 'playfair-jakarta',
    'church-institution': 'playfair-jakarta',
    'medical-clinic': 'grotesk-serif',
    'personal-portfolio': 'grotesk-serif',
    'creative-studio': 'garamond-jost',
  };
  return m[t] || 'grotesk-serif';
}

// ── PALETTE RESOLUTION (continued) ──────────────────────────────────────────

const TEMPLATE_VAR_MAP = {
  'grill-house': { primary: '--char', accent1: '--ember', accent2: '--amber', bg: '--cream', brand: '--char' },
  'restaurant': { primary: '--char', accent1: '--ember', accent2: '--amber', bg: '--cream', brand: '--char' },
  'grill-noir': { primary: '--char', accent1: '--ember', accent2: '--amber', bg: '--cream', brand: '--char' },
  'grill-market': { primary: '--char', accent1: '--ember', accent2: '--amber', bg: '--cream', brand: '--char' },
  'grill-frame': { primary: '--char', accent1: '--ember', accent2: '--amber', bg: '--cream', brand: '--char' },
  'beauty-salon': { primary: '--primary-color', accent1: '--primary-color', accent2: '--accent-color', brand: '--primary-color' },
  'school-institution': { primary: '--navy', accent1: '--gold', accent2: '--gold-lt', brand: '--navy' },
  'church': { primary: '--warm', accent1: '--amber', accent2: '--amber2', bg: '--cream', brand: '--amber' },
  'faith': { primary: '--warm', accent1: '--amber', accent2: '--amber2', bg: '--cream', brand: '--amber' },
  'church-institution': { primary: '--warm', accent1: '--amber', accent2: '--amber2', bg: '--cream', brand: '--amber' },
  'advisory-firm': { primary: '--slate', accent1: '--gold', accent2: '--gold-lt', brand: '--slate' },
  'property-estate': { primary: '--forest', accent1: '--gold', accent2: '--gold-lt', brand: '--forest' },
  'boutique-fashion': { primary: '--ink', accent1: '--gold', accent2: '--gold2', brand: '--ink' },
  'boutique': { primary: '--ink', accent1: '--gold', accent2: '--gold2', brand: '--ink' },
  'fashion': { primary: '--ink', accent1: '--gold', accent2: '--gold2', brand: '--ink' },
  'fashion-retail': { primary: '--text', accent1: '--sand', accent2: '--sand2', brand: '--text' },
  'hospitality-inn': { primary: '--ink', accent1: '--gold', accent2: '--gold-light', bg: '--cream', brand: '--gold' },
  'hospitality-in': { primary: '--ink', accent1: '--gold', accent2: '--gold-light', bg: '--cream', brand: '--gold' },
  'lodge': { primary: '--ink', accent1: '--gold', accent2: '--gold-light', bg: '--cream', brand: '--gold' },
  'hotel': { primary: '--ink', accent1: '--gold', accent2: '--gold-light', bg: '--cream', brand: '--gold' },
  // hospitality-sands is always light -- primary maps to its ink/text color, not a dark bg.
  'hospitality-sands': { primary: '--ink', accent1: '--clay', accent2: '--clay', bg: '--paper', brand: '--clay' },
  // hospitality-wild is deliberately always dark -- no light background to swap, so bg is
  // omitted (buildPaletteOverride skips any unset slot rather than writing an empty rule).
  'hospitality-wild': { primary: '--void', accent1: '--ember', accent2: '--ember-light', brand: '--ember' },
  'grocery-fmcg': { primary: '--green', accent1: '--sun', accent2: '--green2', brand: '--green' },
  'grocery': { primary: '--green', accent1: '--sun', accent2: '--green2', brand: '--green' },
  'hardware-store': { primary: '--primary', accent1: '--accent', accent2: '--accent-light', brand: '--accent' },
  'hardware': { primary: '--primary', accent1: '--accent', accent2: '--accent-light', brand: '--accent' },
  'bold-retail': { primary: '--ink', accent1: '--signal', accent2: '--signal-deep', bg: '--paper', brand: '--signal' },
  'retail': { primary: '--ink', accent1: '--signal', accent2: '--signal-deep', bg: '--paper', brand: '--signal' },
  'general': { primary: '--ink', accent1: '--signal', accent2: '--signal-deep', bg: '--paper', brand: '--signal' },
  'general-business': { primary: '--ink', accent1: '--signal', accent2: '--signal-deep', bg: '--paper', brand: '--signal' },
  'medical-clinic': { primary: '--ink', accent1: '--teal', accent2: '--teal-dk', bg: '--bg', brand: '--teal' },
  'personal-portfolio': { primary: '--ink', accent1: '--teal', accent2: '--teal-dk', bg: '--bg', brand: '--teal' },
  'creative-studio': { primary: '--ink', accent1: '--gold', accent2: '--bronze', bg: '--bg', brand: '--gold' },
  'beauty-atelier': { primary: '--ink', accent1: '--terracotta', accent2: '--terracotta', bg: '--paper', brand: '--terracotta' },
  'beauty-maison': { primary: '--espresso', accent1: '--clay', accent2: '--clay2', bg: '--cream', brand: '--clay' },
};

function resolvePalette(paletteKey, customAccent) {
  const p = SITE_PALETTES[paletteKey] || SITE_PALETTES['ember-cream'];
  return {
    primary: p.primary,
    accent1: customAccent || p.accent1,
    accent2: p.accent2,
    bg: p.bg,
    surface: p.surface,
  };
}

// Template variables have different meanings (e.g. ink is Boutique's background).
// Groups are page, raised surface, main text, secondary text.
const APPEARANCE_VARS = {
  'school-institution':['white','surface navy-mid','ink navy','muted'],
  'boutique-fashion':['ink','ink2 ink3','paper mist','dim dim2'],
  'fashion-retail':['white','off','text','text2 mid'],
  'church':['navy','navy-2 navy-3','paper','paper-dim paper-faint'],
  'creative-performer':['stage-black','stage-black-2 stage-black-3','paper','paper-dim paper-faint'],
  'personal-portfolio':['ink','ink-2','paper','paper-dim paper-faint'],
  'creative-studio':['bg','paper paper2','text','muted'],
  'creative-photographer':['wall','wall-2 wall-3','ink','ink-soft ink-faint'],
  'elite-bespoke':['black','','white','text-muted'],
  'grill-frame':['void','panel','ink','ink-soft'],
  'hospitality-wild':['void','char','bone','ash'],
  'advisory-firm':['paper','bg bg2','ink','ink2'],
  'beauty-atelier':['paper','paper2','ink','stone'],
  'beauty-maison':['cream','cream2','espresso',''],
  'beauty-salon':['paper','blush','ink','mink'],
  'bold-retail':['paper','paper2','ink','ink2 ink3'],
  'grill-house':['cream','paper','ink','ink2'],
  'grill-market':['cream','paper','ink','ink-soft'],
  'grill-noir':['cream','paper cream2','ink','ink-soft'],
  'grocery-fmcg':['cream','paper','ink','muted'],
  'hardware-store':['','','',''],
  'hospitality-inn':['cream','cream-2','ink','ink-2 ink-3'],
  'hospitality-sands':['paper','plaster','ink','stone'],
  'medical-clinic':['bg','paper','','muted'],
  'property-estate':['cream','paper','ink','ink2']
};

function applyAppearance(html, id, mode, accent) {
  const backgrounds = {white:'#ffffff',ivory:'#faf8f4',cool:'#f5f7fa',dark:'#101010'};
  if (typeof mode !== 'string' || !Object.hasOwn(backgrounds,mode) || !Object.hasOwn(APPEARANCE_VARS,id)) return html;
  const dark = mode === 'dark';
  const roles = ['page','card','fg','muted'];
  const vars = APPEARANCE_VARS[id].map((group,i)=>group.split(' ').filter(Boolean)
    .map(name=>`--${name}:var(--ap-${roles[i]});`).join('')).join('');
  let css = `:root{
    --ap-page:${backgrounds[mode]};--ap-card:${dark?'#222225':mode==='white'?'#f6f7f9':'#fff'};
    --ap-fg:${dark?'#f7f7f7':mode==='ivory'?'#302820':'#172337'};
    --ap-muted:${dark?'#cdcdd2':'#505762'};
    --line:${dark?'#ffffff38':'#17233726'};${vars}
  }
  html,body{background-color:var(--ap-page);color:var(--ap-fg)}
  body .wcz-prod-card{background-color:var(--ap-card);color:var(--ap-fg);border-color:var(--line)}
  body .wcz-prod-name,body .wcz-prod-price{color:var(--ap-fg)}`;
  if (['church','creative-performer','personal-portfolio','creative-studio','grill-frame','hospitality-wild','elite-bespoke'].includes(id)) {
    css+=`
    .bar,.bar.scrolled,.nav-bar,.nav,.nav.scrolled,.cs-nav,.cs-nav.scrolled,.mobile-nav{background:var(--ap-page);color:var(--ap-fg)}
    .cs-nav-links a,.bar-links a,.nav-links a:not(.nav-cta),.hero-sub,.cs-hero-sub{color:var(--ap-fg)}
    .hero-media::after,.hero-bg::after,.cs-hero-scrim,.hero-overlay{
      background:linear-gradient(to top,var(--ap-page),color-mix(in srgb,var(--ap-page) 80%,transparent) 55%,transparent)}`;
  } else if (dark) {
    css+=`
    .nav-bar,.bar,header,#nav,#nav.scrolled{background-color:var(--ap-page);color:var(--ap-fg)}
    .nav-links a:not(.nav-cta),.nav-logo,.bar-links a{color:var(--ap-fg)}`;
  }
  if (id==='school-institution' || id==='boutique-fashion') {
    const brand = typeof accent==='string' && /^#[0-9a-f]{6}$/i.test(accent) ? accent : 'var(--gold)';
    css+=`
    :root{--ap-brand:color-mix(in srgb,${brand} 38%,var(--ap-fg))}
    .si-hero__bg,.hero-bg,#hero{background-color:var(--ap-page)}
    .si-hero__bg img,.hero-bg img{opacity:1}
    .si-hero__bg::after,.hero-bg::after{content:"";position:absolute;inset:0;
      background:linear-gradient(100deg,var(--ap-page),color-mix(in srgb,var(--ap-page) 90%,transparent) 38%,transparent 98%)}
    @media(max-width:950px){.si-hero__bg::after,.hero-bg::after{
      background:linear-gradient(to top,var(--ap-page),color-mix(in srgb,var(--ap-page) 87%,transparent) 60%,transparent)}}
    .si-nav,.si-mobile-menu,.si-contact,.si-footer,#nav,#nav.scrolled,#nav-mob{background:var(--ap-page);color:var(--ap-fg)}
    .si-nav,#nav{border-bottom:1px solid var(--line)}
    .si-stats,.si-testi,.si-about__crest,.si-event__date,.si-prog,.si-contact__map{background:var(--ap-card);color:var(--ap-fg)}
    .si-hamburger span{background:var(--ap-fg)}
    .si-nav__name,.si-nav__links a,.si-mobile-menu a,.si-hero__title,.si-hero__sub,.si-stat__lbl,
    .si-testi__text,.si-testi__name,.si-about__crest-text,.si-event__month,.si-contact__head .si-h2,
    .si-contact__sub,.si-contact__detail span,.si-footer__copy,.si-footer__social a,.hero-sub{color:var(--ap-fg);opacity:1}
    .si-hero__title em,.si-hero__eyebrow,.si-stat__num,.si-label,.si-prog__cat,.si-member__role,.si-testi__role,
    .cinfo-label,.contact-cta h3 span,.si-contact__detail strong,.si-event__day,.si-about__crest-text strong,.hero-h1 em,.hero-eyebrow,.sec-eyebrow,.gold,.nav-wa{
      color:var(--ap-brand)}
    .si-nav__links .si-nav__cta,.si-nav__cta,.si-btn--gold,.btn-primary,.nav-wa:hover{
      background:var(--ap-brand)!important;color:var(--ap-page)!important}
    .si-btn--outline,.btn-ghost{background:var(--ap-page);color:var(--ap-fg)!important;border-color:var(--ap-fg)!important}
    .si-btn--wa{color:#082614}
    .si-contact .si-btn--outline{color:var(--ap-fg)!important}`;
  }
  if (id==='hardware-store') css+=`
    header,.about,.stat-item{background:var(--ap-page)}
    .logo,.nav-links a,.about h2,.about p,.stat-item,.section-title{color:var(--ap-fg)}`;
  return html.replace('</head>',()=>`<style id="wcz-appearance">${css}</style></head>`);
}


function buildPaletteOverride(templateId, paletteKey, customAccent) {
  if (!paletteKey && !customAccent) return '';
  const colors = resolvePalette(paletteKey || 'ember-cream', null);
  const map = TEMPLATE_VAR_MAP[templateId];

  if (map) {
    const overrides = [];
    if (map.primary) overrides.push(`${map.primary}:${colors.primary}`);
    if (map.accent1) overrides.push(`${map.accent1}:${colors.accent1}`);
    if (map.accent2 && map.accent2 !== map.accent1) overrides.push(`${map.accent2}:${colors.accent2}`);
    if (map.bg) overrides.push(`${map.bg}:${colors.bg}`);
    if (customAccent && map.brand) overrides.push(`${map.brand}:${customAccent}`);
    if (!overrides.length) return '';
    return `<style>:root{${overrides.join(';')}}</style>`;
  }

  const fallbackColors = resolvePalette(paletteKey || 'ember-cream', customAccent);
  return `<style>:root{--accent:${fallbackColors.accent1};--primary:${fallbackColors.primary};--bg:${fallbackColors.bg}}</style>`;
}

// --- FONT MAP -----------------------------------------------------------------

const FONT_MAP = {
  'school-classic':{url:'https://fonts.googleapis.com/css2?family=Merriweather:wght@400;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap',head:"'Merriweather',serif",body:"'Plus Jakarta Sans',sans-serif"},
  'clean-sans': { url: 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap', body: '"Space Grotesk",system-ui,sans-serif', head: '"Space Grotesk",system-ui,sans-serif' },
  'grotesk-serif': { url: 'https://fonts.googleapis.com/css2?family=Fraunces:ital,wght@0,700;0,800;1,700&family=Hanken+Grotesk:wght@400;500;600;700&display=swap', body: '"Hanken Grotesk",system-ui,sans-serif', head: '"Fraunces",Georgia,serif' },
  'playfair-jakarta': { url: 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700;800;900&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap', body: '"Plus Jakarta Sans",system-ui,sans-serif', head: '"Playfair Display",Georgia,serif' },
  'garamond-jost': { url: 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,600;0,700;1,600&family=Jost:wght@400;500;600;700&display=swap', body: '"Jost",system-ui,sans-serif', head: '"Cormorant Garamond",Georgia,serif' },
  'sports-sans': { url: 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800&family=Barlow:wght@400;500;600&display=swap', body: '"Barlow",system-ui,sans-serif', head: '"Barlow Condensed",system-ui,sans-serif' },
  'display-mono': { url: 'https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=DM+Sans:wght@400;500;600;700&display=swap', body: '"DM Sans",system-ui,sans-serif', head: '"DM Mono",monospace' },
  'fraunces-work': { url: 'https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,500;1,9..144,400;1,9..144,500&family=Work+Sans:wght@300;400;500&display=swap', body: '"Work Sans",system-ui,sans-serif', head: '"Fraunces",Georgia,serif' },
  'bricolage-inter': { url: 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,500;12..96,700;12..96,800&family=Inter:wght@300;400;500;600&display=swap', body: '"Inter",system-ui,sans-serif', head: '"Bricolage Grotesque",system-ui,sans-serif' },
  'instrument-manrope': { url: 'https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Manrope:wght@300;400;500;600;700&display=swap', body: '"Manrope",system-ui,sans-serif', head: '"Instrument Serif",Georgia,serif' },
  'caslon-sora': { url: 'https://fonts.googleapis.com/css2?family=Libre+Caslon+Display&family=Sora:wght@300;400;500;600;700&display=swap', body: '"Sora",system-ui,sans-serif', head: '"Libre Caslon Display",Georgia,serif' },
  'fredoka-inter': { url: 'https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap', body: '"Inter",system-ui,sans-serif', head: '"Fredoka",system-ui,sans-serif' },
  'bodoni-nunito': { url: 'https://fonts.googleapis.com/css2?family=Bodoni+Moda:ital,wght@0,500;0,600;1,500;1,600;1,700&family=Nunito+Sans:wght@300;400;600;700;800&display=swap', body: '"Nunito Sans",system-ui,sans-serif', head: '"Bodoni Moda",Georgia,serif' },
  'bebas-inter': { url: 'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Inter:wght@300;400;500;600;700;800&display=swap', body: '"Inter",system-ui,sans-serif', head: '"Bebas Neue",Impact,sans-serif' },
};

// Templates whose CSS drives typography through custom properties (e.g.
// var(--display)) rather than plain element selectors need those specific
// variables overridden too -- a class rule like .hero-h1{font-family:
// var(--display)} always beats a plain "h1{font-family:...}" override on
// specificity alone, regardless of source order, so the generic override
// below silently loses to the template's own CSS. Add an entry here for
// any template where the font selector doesn't visibly take effect.
const FONT_VAR_MAP = {
  'school-institution':{body:'--ff-body',head:'--ff-display'},
  'bold-retail': { body: '--sans', head: '--display' },
  'retail': { body: '--sans', head: '--display' },
  'general': { body: '--sans', head: '--display' },
  'general-business': { body: '--sans', head: '--display' },
  'hospitality-inn': { body: '--font-body', head: '--font-display' },
  'hospitality-sands': { body: '--font-body', head: '--font-display' },
  'hospitality-wild': { body: '--font-body', head: '--font-display' },
  'beauty-atelier': { body: '--font-body', head: '--font-display' },
  'beauty-maison': { body: '--font-body', head: '--font-display' },
};

function buildFontOverride(fontPairKey, templateId, custom=false) {
  if (!fontPairKey) return { styleBlock: '', fontsUrl: '' };
  const f = Object.hasOwn(FONT_MAP,fontPairKey) ? FONT_MAP[fontPairKey] : null;
  if (!f) return { styleBlock: '', fontsUrl: '' };
  // Keep automatic legacy template choices intact. Academic on non-school sites
  // was only selectable manually, before the editor recorded explicit choices.
  if(custom||(fontPairKey==='school-classic'&&templateId!=='school-institution')){
    const tokens=(names,value)=>names.map(n=>'--'+n+':'+value+'!important').join(';');
    const body=tokens(['font-body','ff-body','sans','mono','font-mono'],f.body);
    const head=tokens(['font-display','ff-display','display','serif'],f.head);
    // Supply the actual stylesheet even when a template has no Google Fonts link.
    return {fontsUrl:'',styleBlock:`<link rel="stylesheet" href="${esc(f.url)}" data-site-font>
<style id="site-typography">
html:root{${body};${head}}
html body,body :is(p,li,label,input,select,textarea,button,.btn,.wcz-prod-name,.fr-body,.hero-sub){font-family:${f.body}!important}
body :is(h1,h2,h3,h4,h5,h6,[role=heading],.hero-h1,.sec-h2,.col-name,.svc-name,.fr-h2,.hero-title,.section-title,.si-hero__title,.logo-text,.nav-logo,.si-nav__name){font-family:${f.head}!important;overflow-wrap:anywhere}
body :is(h1,h2,h3,h4,h5,h6,[role=heading]) :is(span,em,strong,b,i:not([class]),a){font-family:inherit!important}
</style>`};
  }
  const varMap = FONT_VAR_MAP[templateId];
  const varOverride = varMap ? `:root{${varMap.body}:${f.body};${varMap.head}:${f.head}}` : '';
  return {
    styleBlock: `<style>body,button,input,select,textarea{font-family:${f.body}}h1,h2,h3,h4{font-family:${f.head}}${varOverride}</style>`,
    fontsUrl: f.url,
  };
}

// --- SHARED HELPERS -----------------------------------------------------------

function esc(s) {
  if (!s) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// --- STRUCTURED DATA (SEO) ------------------------------------------------------
//
// One generic builder used by every template rather than per-template
// authored schema -- keeps this working for private/bespoke templates too
// (elite-bespoke, and anything added later) without extra wiring. Maps
// template_id to a more specific schema.org type where it's an easy, safe
// call; falls back to LocalBusiness otherwise. Deliberately conservative
// with fields -- only emits what the site actually has, never invents
// placeholder data (a schema field pointing at empty/fake data is worse
// than the field being absent, for search engines and for the client).
const SCHEMA_TYPE_BY_TEMPLATE = {
  'grill-house': 'Restaurant', 'restaurant': 'Restaurant', 'grill-noir': 'Restaurant',
  'grill-market': 'Restaurant', 'grill-frame': 'Restaurant',
  'beauty-salon': 'BeautySalon', 'beauty-atelier': 'BeautySalon', 'beauty-maison': 'BeautySalon',
  'school-institution': 'EducationalOrganization', 'school': 'EducationalOrganization', 'sports': 'SportsActivityLocation',
  'church': 'Church',
  'advisory-firm': 'ProfessionalService', 'consultant': 'ProfessionalService',
  'property-estate': 'RealEstateAgent', 'realestate': 'RealEstateAgent',
  'boutique-fashion': 'ClothingStore', 'boutique': 'ClothingStore', 'fashion-retail': 'ClothingStore',
  'grocery-fmcg': 'GroceryStore', 'grocery': 'GroceryStore',
  'hardware-store': 'HardwareStore', 'hardware': 'HardwareStore',
  'hospitality-inn': 'LodgingBusiness', 'hospitality-sands': 'LodgingBusiness', 'hospitality-wild': 'LodgingBusiness',
  'medical-clinic': 'MedicalClinic', 'clinic': 'MedicalClinic',
};

function buildLocalBusinessJsonLd(content, baseUrl, templateId) {
  const name = content.business_name || content.name || '';
  if (!name) return null;

  const type = SCHEMA_TYPE_BY_TEMPLATE[templateId] || 'LocalBusiness';
  const data = { '@context': 'https://schema.org', '@type': type, name, url: baseUrl + '/' };

  const image = content.images?.logo || content.logo_url || content.images?.hero || content.hero_image_url || '';
  if (image) data.image = image;

  const phone = content.phone || content.contact?.phone || '';
  if (phone) data.telephone = phone;

  const address = content.address || content.location || content.contact?.address || '';
  if (address) data.address = { '@type': 'PostalAddress', addressLocality: address, addressCountry: 'ZW' };

  const about = content.about || content.tagline || '';
  if (about) data.description = String(about).slice(0, 300);

  const sameAs = [
    content.socials?.facebook, content.socials?.instagram, content.socials?.twitter,
    content.facebook_url, content.instagram_url,
  ].filter(Boolean);
  if (sameAs.length) data.sameAs = sameAs;

  return JSON.stringify(data);
}

// --- VIDEO NORMALISATION -------------------------------------------------------

function hospVideoInfo(url) {
  url = String(url || '').trim();
  if (!url) return { type: '', embedUrl: '' };
  if (/\/embed\//.test(url)) return { type: 'youtube', embedUrl: url };
  if (/player\.vimeo\.com/.test(url)) return { type: 'vimeo', embedUrl: url };
  let m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
  if (m) return { type: 'youtube', embedUrl: 'https://www.youtube.com/embed/' + m[1] };
  m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (m) return { type: 'vimeo', embedUrl: 'https://player.vimeo.com/video/' + m[1] };
  if (/\.(mp4|webm|ogg|mov)(\?|$)/i.test(url)) return { type: 'file', embedUrl: url };
  return { type: 'unknown', embedUrl: url };
}

function normalizeVideoObj(v) {
  if (!v) return null;
  const raw = (typeof v === 'string') ? { url: v } : (typeof v === 'object' ? v : null);
  if (!raw) return null;
  const url = raw.url || raw.embedUrl || '';
  if (!url) return null;
  const info = (raw.embedUrl && raw.embedType) ?
    { type: raw.embedType, embedUrl: raw.embedUrl } :
    hospVideoInfo(url);
  return {
    url: url,
    embedUrl: info.embedUrl || url,
    embedType: info.type || 'unknown',
    thumbnail: raw.thumbnail || '',
    title: raw.title || '',
    subtitle: raw.subtitle || '',
    label: raw.label || '',
    heading: raw.heading || '',
    body: raw.body || '',
    runtime: raw.runtime || '',
  };
}

function wa(phone, msg) {
  const p = String(phone || '').replace(/\D/g, '');
  const m = encodeURIComponent(msg || 'Hello, I found you on websites.co.zw');
  return `https://wa.me/${p}?text=${m}`;
}

function getImage(obj, ...extraFields) {
  if (!obj || typeof obj !== 'object') return '';
  const fields = ['photo', 'image', 'image_url', 'photo_url', 'img', 'picture', 'thumbnail', ...extraFields];
  for (const key of fields) { if (obj[key]) return obj[key]; }
  return '';
}

function normalizeItemImages(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(item => {
    if (!item || typeof item !== 'object') return item;
    const resolved = getImage(item);
    if (!resolved) return item;
    return { ...item, photo: item.photo || resolved, image: item.image || resolved };
  });
}

function normalizeServices(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(item => {
    if (!item || typeof item !== 'object') return item;
    return {
      ...item,
      title: item.title || item.name || '',
      name: item.name || item.title || '',
      body: item.body || item.description || '',
      description: item.description || item.body || '',
    };
  });
}

// --- HOURS HELPERS ------------------------------------------------------------

function normalizeHours(hours) {
  if (!hours) return null;
  if (typeof hours === 'string') return hours.trim();
  if (typeof hours !== 'object' || Array.isArray(hours)) return null;
  const DAY_KEYS = new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
  const hasDay = Object.keys(hours).some(k => DAY_KEYS.has(k));
  let h = hours;
  if (!hasDay) {
    let found = null;
    for (const v of Object.values(hours)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).some(k => DAY_KEYS.has(k))) { found = v; break; }
    }
    if (!found) return null;
    h = found;
  }
  function slotToStr(val) {
    if (!val) return null;
    if (typeof val === 'string') return val.trim();
    if (typeof val === 'number') return String(val).padStart(2, '0') + ':00';
    if (typeof val === 'object') {
      const hr = String(val.hour ?? val.h ?? val.hours ?? 0).padStart(2, '00');
      const min = String(val.minute ?? val.m ?? val.minutes ?? 0).padStart(2, '00');
      return `${hr}:${min}`;
    }
    return null;
  }
  const normalized = {};
  for (const d of DAY_KEYS) {
    const slot = h[d];
    if (!slot || typeof slot !== 'object') continue;
    if (slot.closed) { normalized[d] = { closed: true }; continue; }
    const open = slotToStr(slot.open ?? slot.opens ?? slot.from ?? slot.start);
    const close = slotToStr(slot.close ?? slot.closes ?? slot.to ?? slot.end);
    if (open || close) normalized[d] = { open: open || '?', close: close || '?' };
  }
  return Object.keys(normalized).length ? normalized : null;
}

function isOpenNow(hours) {
  const h = normalizeHours(hours);
  if (!h || typeof h === 'string') return null;
  const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const day = days[new Date().getDay()];
  const slot = h[day];
  if (!slot || typeof slot !== 'object' || slot.closed) return false;
  const [oh, om] = (slot.open || '00:00').split(':').map(Number);
  const [ch, cm] = (slot.close || '00:00').split(':').map(Number);
  const mins = new Date().getHours() * 60 + new Date().getMinutes();
  return mins >= oh * 60 + om && mins < ch * 60 + cm;
}

function openClosedBadge(hours) {
  const open = isOpenNow(hours);
  if (open === null) return '';
  return open ?
    `<span class="badge-open"><span class="badge-dot"></span>Open Now</span>` :
    `<span class="badge-closed"><span class="badge-dot"></span>Closed</span>`;
}

function buildHoursGridHtml(hours) {
  const h = normalizeHours(hours);
  if (!h || typeof h === 'string') return '';
  const order = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const labels = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
  const today = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date().getDay()];
  return order.map(d => {
    const slot = h[d];
    if (!slot || typeof slot !== 'object') return null;
    const isToday = d === today;
    const isClosed = slot.closed;
    const timeStr = isClosed ? 'Closed' : `${slot.open || '?'} - ${slot.close || '?'}`;
    return `<div class="hours-row${isToday ? ' today' : ''}">
      <span class="day">${labels[d]}${isToday ? '<span class="today-pill">Today</span>' : ''}</span>
      <span class="time">${esc(timeStr)}</span>
    </div>`;
  }).filter(Boolean).join('');
}

// --- PRESS MENTIONS SECTION (self-contained) ----------------------------------
// =============================================================================
// ARTICLES / BLOG
// =============================================================================
//
// Same design as Reviews/Press: no new D1 table, articles live in
// content.articles (owner-authored, so no public write endpoint needed --
// moderation isn't a concern here, just the normal authenticated save flow).
// The blog pages themselves are deliberately template-independent: one
// clean, self-contained layout using the site's own resolved palette,
// logo, and business name, served at /blog and /blog/:slug regardless of
// which of the 15 templates the site is built on. This avoids needing to
// retrofit blog markup into every template individually, and gives every
// site a consistent, readable article layout out of the box.

function paragraphsHtml(body) {
  const text = String(body || '').trim();
  if (!text) return '';
  return text.split(/\n\s*\n/).map(para =>
    `<p>${esc(para.trim()).replace(/\n/g, '<br>')}</p>`
  ).join('\n');
}

function formatArticleDate(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch (err) {
    return '';
  }
}

function handlePrivacyPolicy(site, content, baseUrl) {
  const businessName = content.business_name || content.name || 'This business';
  const email = content.email || content.contact?.email || '';
  const phone = content.phone || content.contact?.phone || '';
  const address = content.address || content.location || content.contact?.address || '';
  const hasStore = STORE_TEMPLATE_IDS.has(site.template_id) || (Array.isArray(content.products) && content.products.length > 0);
  const hasBookings = !!(content.services && content.services.length) || site.template_id === 'beauty-salon' || site.template_id?.startsWith('beauty-');

  const contactLine = [email, phone].filter(Boolean).join(' or ') || 'the contact details on this site';

  const bodyHtml = `
<article class="wrap" style="max-width:760px">
  <div class="article-date">Last updated ${new Date().toISOString().slice(0,10)}</div>
  <h1 class="article-title">Privacy Policy</h1>
  <div class="article-body">
    <p>${esc(businessName)} ("we", "us", "our") respects your privacy. This page explains what personal information we collect through this website, why, and what you can do about it.</p>

    <h3 style="margin:28px 0 10px">What we collect</h3>
    <p>Depending on how you use this site, we may collect: your name, phone number, and/or email address when you submit a contact form or message us on WhatsApp${hasBookings ? '; appointment or booking details (date, time, service requested)' : ''}${hasStore ? '; order details such as items purchased and delivery information' : ''}. We do not knowingly collect sensitive personal information (such as health, biometric, or financial account data) beyond what you choose to share with us directly.</p>

    <h3 style="margin:28px 0 10px">Payments</h3>
    <p>${hasStore ? `Payments made through this site are processed directly by Paynow and/or EcoCash. We do not receive, store, or have access to your card or mobile money account credentials — that information stays with the payment provider, never with us.` : `This site does not currently process online payments directly.`}</p>

    <h3 style="margin:28px 0 10px">How we use it</h3>
    <p>We use the information you provide to respond to your enquiries, fulfil${hasBookings ? ' bookings and' : ''}${hasStore ? ' orders and' : ''} communicate with you about your relationship with us — nothing more. We do not sell your personal information to third parties.</p>

    <h3 style="margin:28px 0 10px">Cookies</h3>
    <p>This site does not currently use tracking or advertising cookies. If that changes, this page will be updated and, where required, you will be asked for consent before any non-essential cookie is set.</p>

    <h3 style="margin:28px 0 10px">Your rights</h3>
    <p>You may ask us what personal information we hold about you, request that we correct it, or request that we delete it. To do so, contact us at ${esc(contactLine)}.</p>

    <h3 style="margin:28px 0 10px">This website's platform</h3>
    <p>This site is built and hosted on websites.co.zw, which provides the underlying technology. Questions about your relationship with ${esc(businessName)} specifically should go to ${esc(businessName)} directly, using the contact details above.</p>
  </div>
</article>`;

  const html = buildBlogLayout(site, content, {
    pageTitle: `Privacy Policy — ${businessName}`,
    metaDescription: `How ${businessName} collects, uses, and protects your personal information.`,
    canonical: baseUrl ? `${baseUrl}/privacy` : '',
    bodyHtml,
  });
  return new Response(html, { headers: { 'Content-Type': 'text/html;charset=UTF-8' } });
}

function buildBlogLayout(site, content, opts) {
  const pal = resolvePalette(content.theme?.palette || '', content.theme?.custom_accent || '');
  const businessName = esc(content.business_name || content.name || 'Blog');
  const logoUrl = content.images?.logo || content.logo_url || '';
  const siteHref = '/';
  const pageTitle = esc(opts.pageTitle || businessName);
  const metaDescription = esc(opts.metaDescription || `Articles from ${businessName}`);
  const cards=opts.canonical&&['published','grace'].includes(site.status)
    ?socialTags(site,content,opts.canonical,opts.pageTitle,opts.metaDescription,opts.ogImage,!!opts.article):'';
  const canonical = esc(opts.canonical || '');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${pageTitle}</title>
<meta name="description" content="${metaDescription}">
${cards}
${canonical ? `<link rel="canonical" href="${canonical}">` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,wght@0,600;0,700;1,600&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{--primary:${pal.primary};--accent:${pal.accent1};--bg:${pal.bg};--surface:${pal.surface}}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Inter",system-ui,sans-serif;background:var(--bg,#fafafa);color:#1a1a1a;line-height:1.65}
a{color:inherit;text-decoration:none}
img{max-width:100%;display:block}
.wrap{max-width:760px;margin:0 auto;padding:0 24px}
header.blog-hdr{padding:26px 0;border-bottom:1px solid rgba(0,0,0,.08)}
.blog-hdr .wrap{max-width:900px;display:flex;align-items:center;gap:12px}
.blog-hdr img{height:32px;width:auto}
.blog-hdr .name{font-weight:700;font-size:1.05rem}
.blog-crumb{font-size:.8rem;opacity:.55;margin-left:auto}
.blog-crumb a{color:var(--accent,#333);font-weight:600}
main{padding:56px 0 90px}
.blog-index-head{max-width:900px;margin:0 auto 44px;padding:0 24px}
.blog-index-head h1{font-family:"Fraunces",Georgia,serif;font-size:clamp(2rem,4vw,2.8rem);font-weight:700;margin-bottom:10px}
.blog-index-head p{opacity:.6;font-size:1rem}
.blog-grid{max-width:900px;margin:0 auto;padding:0 24px;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:28px}
.blog-card{display:block}
.blog-card-img{width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:10px;background:var(--surface,#eee);margin-bottom:16px}
.blog-card-date{font-size:.75rem;letter-spacing:.06em;text-transform:uppercase;opacity:.5;margin-bottom:8px}
.blog-card h2{font-family:"Fraunces",Georgia,serif;font-size:1.3rem;font-weight:700;line-height:1.3;margin-bottom:8px}
.blog-card p{font-size:.92rem;opacity:.65}
.blog-empty{max-width:900px;margin:0 auto;padding:0 24px;opacity:.55}
.article-cover{width:100%;max-height:440px;object-fit:cover;border-radius:12px;margin-bottom:36px}
.article-date{font-size:.8rem;letter-spacing:.06em;text-transform:uppercase;opacity:.5;margin-bottom:14px}
.article-title{font-family:"Fraunces",Georgia,serif;font-size:clamp(1.9rem,4vw,2.7rem);font-weight:700;line-height:1.15;margin-bottom:28px}
.article-body p{margin-bottom:22px;font-size:1.05rem}
.article-image-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin:32px 0}
.article-image-grid img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px}
.article-back{display:inline-block;margin-top:48px;font-weight:600;color:var(--accent,#333)}
footer.blog-ftr{border-top:1px solid rgba(0,0,0,.08);padding:28px 0;text-align:center;font-size:.8rem;opacity:.5}
</style>
</head>
<body>
<header class="blog-hdr">
  <div class="wrap">
    ${logoUrl ? `<img src="${esc(logoUrl)}" alt="${businessName}">` : ''}
    <span class="name">${businessName}</span>
    <span class="blog-crumb"><a href="${siteHref}">&larr; Back to site</a></span>
  </div>
</header>
<main>
${opts.bodyHtml}
</main>
<footer class="blog-ftr">&copy; ${new Date().getFullYear()} ${businessName} &middot; Built with websites.co.zw</footer>
</body>
</html>`;
}

function handleBlogIndex(site, content, baseUrl) {
  const articles = (Array.isArray(content.articles) ? content.articles : [])
    .filter(a => a && a.status === 'published')
    .sort((a, b) => (b.published_at || 0) - (a.published_at || 0));

  const businessName = content.business_name || content.name || 'Blog';
  const bodyHtml = `
<div class="blog-index-head">
  <h1>Articles</h1>
  <p>News, updates, and stories from ${esc(businessName)}.</p>
</div>
${articles.length ? `<div class="blog-grid">${articles.map(a => `
  <a class="blog-card" href="/blog/${esc(a.slug || a.id)}">
    ${a.cover_image ? `<img class="blog-card-img" src="${esc(a.cover_image)}" alt="${esc(a.title || '')}">` : `<div class="blog-card-img"></div>`}
    <div class="blog-card-date">${esc(formatArticleDate(a.published_at))}</div>
    <h2>${esc(a.title || 'Untitled')}</h2>
    <p>${esc(a.excerpt || '')}</p>
  </a>`).join('')}</div>` :
    `<div class="blog-empty"><p>No articles published yet — check back soon.</p></div>`}`;

  const html = buildBlogLayout(site, content, {
    pageTitle: `Articles — ${businessName}`,
    metaDescription: `Articles and updates from ${businessName}.`,
    canonical: baseUrl ? `${baseUrl}/blog` : '',
    bodyHtml,
  });
  return new Response(html, { headers: { 'Content-Type': 'text/html;charset=UTF-8' } });
}

function handleBlogArticle(site, content, slug, baseUrl) {
  const articles = Array.isArray(content.articles) ? content.articles : [];
  const article = articles.find(a => a && a.status === 'published' && (a.slug === slug || a.id === slug));
  if (!article) return render404();

  const businessName = content.business_name || content.name || 'Blog';
  const articleUrl = baseUrl ? `${baseUrl}/blog/${encodeURIComponent(article.slug || article.id)}` : '';
  const extraImages = Array.isArray(article.images) ? article.images.filter(Boolean) : [];
  const imagesGridHtml = extraImages.length
    ? `<div class="article-image-grid">${extraImages.map(url =>
        `<img src="${esc(url)}" alt="${esc(article.title || '')}" loading="lazy">`).join('')}</div>`
    : '';
  const bodyHtml = `
<article class="wrap">
  ${article.cover_image ? `<img class="article-cover" src="${esc(article.cover_image)}" alt="${esc(article.title || '')}">` : ''}
  <div class="article-date">${esc(formatArticleDate(article.published_at))}</div>
  <h1 class="article-title">${esc(article.title || 'Untitled')}</h1>
  <div class="article-body">${paragraphsHtml(article.body)}</div>
  ${imagesGridHtml}
  <a class="article-back" href="/blog">&larr; All articles</a>
</article>`;

  let html = buildBlogLayout(site, content, {
    pageTitle: `${article.seo_title || article.title || 'Article'} — ${businessName}`,
    metaDescription: article.seo_description || article.excerpt || '',
    article:true,
    ogImage: article.cover_image || '',
    canonical: articleUrl,
    bodyHtml,
  });

  if (articleUrl && html.includes('</head>')) {
    const articleLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: article.title || 'Untitled',
      datePublished: article.published_at ? new Date(article.published_at).toISOString() : undefined,
      dateModified: article.updated_at ? new Date(article.updated_at).toISOString() : undefined,
      image: article.cover_image || undefined,
      author: businessName ? { '@type': 'Organization', name: businessName } : undefined,
      url: articleUrl,
    });
    html = html.replace('</head>', `<script type="application/ld+json">${articleLd}</script></head>`);
  }

  return new Response(html, { headers: { 'Content-Type': 'text/html;charset=UTF-8' } });
}

// =============================================================================
// END ARTICLES / BLOG
// =============================================================================

function buildPressSectionHtml(mentions) {
  if (!mentions.length) return '';
  const itemsHtml = mentions.map(m => {
    const outlet = esc(m.outlet || '');
    const url = m.url ? esc(m.url) : '#';
    const titleAttr = esc(m.title || outlet);
    const inner = m.logo_url ?
      `<img src="${esc(m.logo_url)}" alt="${outlet}">` :
      `<span>${outlet}</span>`;
    return `<a class="wcz-press-item" href="${url}" target="_blank" rel="noopener nofollow" title="${titleAttr}">${inner}</a>`;
  }).join('');

  return `<div class="wcz-press-section">
<style>
.wcz-press-section{max-width:1080px;margin:0 auto;text-align:center}
.wcz-press-eyebrow{font-size:.72rem;letter-spacing:.2em;text-transform:uppercase;font-weight:600;color:var(--gold,#c9a961);margin-bottom:24px}
.wcz-press-row{display:flex;flex-wrap:wrap;gap:36px;justify-content:center;align-items:center;opacity:.85}
.wcz-press-item{display:inline-flex;align-items:center}
.wcz-press-item img{max-height:32px;width:auto;filter:grayscale(1) brightness(1.4);transition:filter .2s,opacity .2s;opacity:.75}
.wcz-press-item:hover img{filter:grayscale(0) brightness(1);opacity:1}
.wcz-press-item span{font-weight:700;font-size:.95rem;letter-spacing:.02em;color:inherit;opacity:.8;transition:opacity .2s}
.wcz-press-item:hover span{opacity:1;color:var(--gold,#c9a961)}
</style>
<div class="wcz-press-eyebrow">As Featured In</div>
<div class="wcz-press-row">${itemsHtml}</div>
</div>`;
}

// --- REVIEWS SECTION (grid + form, self-contained) ----------------------------
function buildReviewsSectionHtml(siteId, reviews, businessName) {
  const starSvg = (filled) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="${filled ? 'currentColor' : 'rgba(140,140,140,.35)'}" stroke="none" style="display:inline-block"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 6.91-1.01L12 2z"/></svg>`;
  const cardsHtml = reviews.map(r => {
    const n = Math.max(1, Math.min(5, parseInt(r.rating, 10) || 5));
    let stars = '';
    for (let i = 0; i < 5; i++) stars += starSvg(i < n);
    return `<div class="wcz-rev-card">
      <div class="wcz-rev-card-stars">${stars}</div>
      <p class="wcz-rev-card-text">&ldquo;${esc(r.text || '')}&rdquo;</p>
      <div class="wcz-rev-card-name">${esc(r.name || 'Anonymous')}</div>
    </div>`;
  }).join('');
  const gridOrEmpty = reviews.length ?
    `<div class="wcz-rev-grid">${cardsHtml}</div>` :
    `<p class="wcz-rev-empty">Be the first to share your experience with ${esc(businessName || 'us')}.</p>`;

  return `<div class="wcz-rev-section">
<style>
.wcz-rev-section{max-width:1080px;margin:0 auto}
.wcz-rev-section .wcz-rev-eyebrow{font-size:.72rem;letter-spacing:.2em;text-transform:uppercase;font-weight:600;color:var(--gold,#c9a961);margin-bottom:8px}
.wcz-rev-section .wcz-rev-heading{font-size:clamp(1.7rem,3vw,2.3rem);font-weight:700;margin:0 0 32px}
.wcz-rev-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px;margin-bottom:44px}
.wcz-rev-card{padding:22px;border-radius:10px;border:1px solid var(--line,rgba(0,0,0,.1));background:var(--paper,rgba(0,0,0,.02))}
.wcz-rev-card-stars{display:flex;gap:2px;margin-bottom:10px;color:var(--gold,#c9a961)}
.wcz-rev-card-text{font-size:.92rem;line-height:1.6;opacity:.85;margin:0 0 12px}
.wcz-rev-card-name{font-size:.85rem;font-weight:700}
.wcz-rev-empty{opacity:.6;font-size:.9rem;margin-bottom:32px}
</style>
<div class="wcz-rev-eyebrow">Client Reviews</div>
<h2 class="wcz-rev-heading">What People Are Saying</h2>
${gridOrEmpty}
${buildReviewFormHtml(siteId)}
</div>`;
}

// --- REVIEW SUBMISSION FORM ---------------------------------------------------
// Self-contained on purpose: its own scoped <style> (falls back to sensible
// colors via var(--gold,#c9a961) etc. so it looks reasonable even on a
// template with no matching CSS variables) and its own inline <script>, so
// any template can drop it in with just {{review_form_html}} — no template-
// specific CSS or JS wiring required.
function buildReviewFormHtml(siteId) {
  const sid = esc(siteId);
  return `<div class="wcz-rev-form-wrap">
<style>
.wcz-rev-form-wrap{max-width:520px}
.wcz-rev-star-row{display:flex;gap:6px;margin:6px 0 16px}
.wcz-rev-star{width:34px;height:34px;cursor:pointer;color:rgba(150,150,150,.4);transition:color .15s,transform .1s;background:none;border:none;padding:0}
.wcz-rev-star:hover{transform:scale(1.1)}
.wcz-rev-star.on{color:var(--gold,#c9a961)}
.wcz-rev-field{margin-bottom:14px}
.wcz-rev-field label{display:block;font-size:.78rem;font-weight:600;letter-spacing:.04em;text-transform:uppercase;opacity:.6;margin-bottom:6px}
.wcz-rev-field input[type=text],.wcz-rev-field textarea{width:100%;padding:11px 13px;border-radius:6px;border:1.5px solid var(--line,rgba(0,0,0,.15));background:var(--paper,rgba(0,0,0,.03));color:inherit;font:inherit;font-size:.9rem;box-sizing:border-box}
.wcz-rev-field textarea{resize:vertical;min-height:90px}
.wcz-rev-field input:focus,.wcz-rev-field textarea:focus{outline:none;border-color:var(--gold,#c9a961)}
.wcz-rev-hp{position:absolute;left:-9999px;opacity:0;height:0;width:0}
.wcz-rev-submit{padding:12px 24px;border-radius:999px;border:none;background:var(--gold,#c9a961);color:var(--bg,#1a1a1a);font-weight:700;font-size:.85rem;cursor:pointer;transition:opacity .2s}
.wcz-rev-submit:hover{opacity:.88}
.wcz-rev-submit:disabled{opacity:.5;cursor:not-allowed}
.wcz-rev-msg{margin-top:12px;font-size:.85rem;padding:10px 13px;border-radius:6px;display:none}
.wcz-rev-msg.show{display:block}
.wcz-rev-msg.ok{background:rgba(34,197,94,.14);color:#1a8a4c}
.wcz-rev-msg.err{background:rgba(220,38,38,.12);color:#c0392b}
</style>
<div class="wcz-rev-star-row" id="wcz-rev-stars" role="radiogroup" aria-label="Rating">
  <button type="button" class="wcz-rev-star" data-val="1" aria-label="1 star"><svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" stroke="none"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 6.91-1.01L12 2z"/></svg></button>
  <button type="button" class="wcz-rev-star" data-val="2" aria-label="2 stars"><svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" stroke="none"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 6.91-1.01L12 2z"/></svg></button>
  <button type="button" class="wcz-rev-star" data-val="3" aria-label="3 stars"><svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" stroke="none"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 6.91-1.01L12 2z"/></svg></button>
  <button type="button" class="wcz-rev-star" data-val="4" aria-label="4 stars"><svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" stroke="none"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 6.91-1.01L12 2z"/></svg></button>
  <button type="button" class="wcz-rev-star" data-val="5" aria-label="5 stars"><svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" stroke="none"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 6.91-1.01L12 2z"/></svg></button>
</div>
<div class="wcz-rev-field"><label>Your name</label><input type="text" id="wcz-rev-name" maxlength="80" placeholder="Jane Moyo"></div>
<div class="wcz-rev-field"><label>Your review</label><textarea id="wcz-rev-text" maxlength="600" placeholder="Tell us about your experience…"></textarea></div>
<input type="text" id="wcz-rev-hp" class="wcz-rev-hp" tabindex="-1" autocomplete="off" aria-hidden="true">
<button type="button" class="wcz-rev-submit" id="wcz-rev-submit">Submit Review</button>
<div class="wcz-rev-msg" id="wcz-rev-msg"></div>
</div>
<script>
(function(){
  var siteId = "${sid}";
  var rating = 0;
  var stars = document.querySelectorAll('#wcz-rev-stars .wcz-rev-star');
  stars.forEach(function(btn){
    btn.addEventListener('click', function(){
      rating = parseInt(btn.getAttribute('data-val'), 10);
      stars.forEach(function(s){ s.classList.toggle('on', parseInt(s.getAttribute('data-val'),10) <= rating); });
    });
  });
  var submitBtn = document.getElementById('wcz-rev-submit');
  var msg = document.getElementById('wcz-rev-msg');
  if (!submitBtn) return;
  submitBtn.addEventListener('click', function(){
    var nameEl = document.getElementById('wcz-rev-name');
    var textEl = document.getElementById('wcz-rev-text');
    var hpEl = document.getElementById('wcz-rev-hp');
    var name = nameEl ? nameEl.value.trim() : '';
    var text = textEl ? textEl.value.trim() : '';
    if (!name) { msg.className = 'wcz-rev-msg err show'; msg.textContent = 'Please add your name.'; return; }
    if (!rating) { msg.className = 'wcz-rev-msg err show'; msg.textContent = 'Please select a star rating.'; return; }
    if (text.length < 10) { msg.className = 'wcz-rev-msg err show'; msg.textContent = 'Please write a little more detail.'; return; }
    submitBtn.disabled = true; submitBtn.textContent = 'Sending…';
    msg.className = 'wcz-rev-msg'; msg.textContent = '';
    fetch('/api/reviews/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ site_id: siteId, name: name, rating: rating, text: text, website: hpEl ? hpEl.value : '' })
    }).then(function(r){ return r.json().then(function(d){ return { ok: r.ok, data: d }; }); })
      .then(function(res){
        if (!res.ok || !res.data || !res.data.ok) {
          msg.className = 'wcz-rev-msg err show';
          msg.textContent = (res.data && res.data.error) || "Couldn't submit your review — please try again.";
          submitBtn.disabled = false; submitBtn.textContent = 'Submit Review';
          return;
        }
        msg.className = 'wcz-rev-msg ok show';
        msg.textContent = 'Thank you! Your review has been submitted and will appear once approved.';
        submitBtn.textContent = 'Submitted ✓';
        if (nameEl) nameEl.value = '';
        if (textEl) textEl.value = '';
        rating = 0;
        stars.forEach(function(s){ s.classList.remove('on'); });
      })
      .catch(function(){
        msg.className = 'wcz-rev-msg err show';
        msg.textContent = 'Network error — please try again.';
        submitBtn.disabled = false; submitBtn.textContent = 'Submit Review';
      });
  });
})();
</script>`;
}

// --- CONTENT NORMALIZATION ----------------------------------------------------

const HOSP_TEMPLATE_IDS = new Set([
  'hospitality-inn', 'hospitality-in', 'lodge', 'lodges', 'hotel', 'accommodation',
  'hospitality-sands', 'hospitality-wild'
]);

const DAY_BOOKING_TEMPLATE_IDS = new Set(['hospitality-inn', 'creative-studio', 'hospitality-sands', 'hospitality-wild']);

const SLOT_BOOKING_TEMPLATE_IDS = new Set(['beauty-salon', 'beauty-atelier', 'beauty-maison', 'advisory-firm', 'medical-clinic', 'personal-portfolio', 'creative-studio']);

const SLOT_BOOKING_CONFIG = {
  'beauty-salon':   { accentColor: '#C96A7E', resourceLabel: 'stylist' },
  'beauty-atelier': { accentColor: '#B5502E', resourceLabel: 'stylist' },
  'beauty-maison':  { accentColor: '#C97B54', resourceLabel: 'stylist' },
  'advisory-firm':  { accentColor: '#C08A2D', resourceLabel: 'advisor' },
  'medical-clinic': { accentColor: '#0891b2', resourceLabel: 'practitioner' },
  'creative-studio': { accentColor: '#c9a961', resourceLabel: 'time slot' },
  'personal-portfolio': { accentColor: '#0891b2', resourceLabel: 'time slot' },
};

const GROCERY_TEMPLATE_IDS = new Set(['grocery-fmcg', 'grocery']);
const GROCERY_EXTRA_KEYS = [
  'categories', 'specials', 'specials_note',
  'delivery_note', 'delivery_areas',
  'hero_eyebrow', 'hero_headline', 'hero_subtext'
];

// Self-contained CSS + JS for hospitality templates
function buildHospAssets() {
  const css = `<style>
.hosp-slider{position:relative;width:100%;height:100%;overflow:hidden}
.hosp-slider .hosp-slide{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .35s ease;pointer-events:none}
.hosp-slider .hosp-slide.active{opacity:1;position:relative;pointer-events:auto}
.hosp-slide-btn{position:absolute;top:50%;transform:translateY(-50%);width:30px;height:30px;border-radius:50%;background:rgba(0,0,0,.45);color:#fff;border:none;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:2;font-size:18px;line-height:1;padding:0}
.hosp-slide-btn:hover{background:rgba(0,0,0,.7)}
.hosp-slide-prev{left:8px}.hosp-slide-next{right:8px}
.hosp-slide-dots{position:absolute;bottom:8px;left:0;right:0;display:flex;gap:5px;justify-content:center;z-index:2}
.hosp-slide-dot{width:6px;height:6px;border-radius:50%;background:rgba(255,255,255,.55);cursor:pointer;padding:0;border:none}
.hosp-slide-dot.active{background:#fff}
.video-stage{position:relative;border-radius:14px;overflow:hidden;cursor:pointer;aspect-ratio:16/9;background:#0c0c0c;outline:none}
.video-stage img{width:100%;height:100%;object-fit:cover;display:block;opacity:.85;transition:opacity .3s}
.video-stage:hover img,.video-stage:focus-visible img{opacity:1}
.video-stage-ph{width:100%;height:100%;background:linear-gradient(135deg,#1a1a2e,#0c0c0c)}
.video-play-btn{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:64px;height:64px;border-radius:50%;background:rgba(255,255,255,.92);color:#111;border:none;display:flex;align-items:center;justify-content:center;cursor:pointer}
.hosp-video-modal{position:fixed;inset:0;background:rgba(0,0,0,.9);display:none;align-items:center;justify-content:center;z-index:99999;padding:20px}
.hosp-video-modal.open{display:flex}
.hosp-video-modal .hosp-video-inner{position:relative;width:100%;max-width:960px;aspect-ratio:16/9;background:#000}
.hosp-video-modal iframe,.hosp-video-modal video{width:100%;height:100%;border:0;display:block}
.hosp-video-close{position:absolute;top:-40px;right:0;background:none;border:none;color:#fff;font-size:28px;line-height:1;cursor:pointer;padding:6px}
</style>`;

  const js = `<script>(function(){
function q(s,c){return (c||document).querySelector(s)}
function qa(s,c){return Array.prototype.slice.call((c||document).querySelectorAll(s))}
function openHospVideo(src,type){
  if(!src) return;
  var modal=q('.hosp-video-modal');
  if(!modal){
    modal=document.createElement('div');
    modal.className='hosp-video-modal';
    modal.innerHTML='<div class="hosp-video-inner"><button class="hosp-video-close" type="button" aria-label="Close">&times;</button><div class="hosp-video-media"></div></div>';
    document.body.appendChild(modal);
    modal.addEventListener('click',function(e){ if(e.target===modal) closeHospVideo(); });
    q('.hosp-video-close',modal).addEventListener('click',closeHospVideo);
  }
  var media=q('.hosp-video-media',modal);
  if(type==='youtube'||type==='vimeo'){
    var sep = src.indexOf('?')>-1 ? '&' : '?';
    media.innerHTML='<iframe src="'+src+sep+'autoplay=1" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen title="Video"></iframe>';
  } else {
    media.innerHTML='<video src="'+src+'" controls autoplay playsinline></video>';
  }
  modal.classList.add('open');
}
function closeHospVideo(){
  var modal=q('.hosp-video-modal');
  if(!modal) return;
  modal.classList.remove('open');
  var media=q('.hosp-video-media',modal);
  if(media) media.innerHTML='';
}
document.addEventListener('click',function(e){
  var t=e.target;
  var prev=t.closest && t.closest('.hosp-slide-prev');
  var next=t.closest && t.closest('.hosp-slide-next');
  var dot =t.closest && t.closest('.hosp-slide-dot');
  if(prev||next||dot){
    e.preventDefault();
    var slider=(prev||next||dot).closest('.hosp-slider');
    if(!slider) return;
    var slides=qa('.hosp-slide',slider);
    var dots  =qa('.hosp-slide-dot',slider);
    var idx=parseInt(slider.getAttribute('data-idx')||'0',10);
    if(prev) idx=(idx-1+slides.length)%slides.length;
    else if(next) idx=(idx+1)%slides.length;
    else if(dot) idx=dots.indexOf(dot);
    slider.setAttribute('data-idx',idx);
    slides.forEach(function(s,i){ s.classList.toggle('active',i===idx); });
    dots.forEach(function(d,i){ d.classList.toggle('active',i===idx); });
    return;
  }
  var stage=t.closest && t.closest('.video-stage');
  if(stage){
    e.preventDefault();
    openHospVideo(stage.getAttribute('data-src'),stage.getAttribute('data-type'));
  }
});
document.addEventListener('keydown',function(e){
  var active=document.activeElement;
  if(active && active.classList && active.classList.contains('video-stage') && (e.key==='Enter'||e.key===' ')){
    e.preventDefault();
    openHospVideo(active.getAttribute('data-src'),active.getAttribute('data-type'));
  }
  if(e.key==='Escape') closeHospVideo();
});
})();</script>`;

  return { css, js };
}

// Booking-engine step 2: customer-facing calendar widget
function buildBookingWidgetAssets(site) {
  const siteIdJson = JSON.stringify((site && site.id) || '');

  const css = `<style>
.wcz-book-trigger{margin-top:10px;width:100%;padding:11px 18px;border-radius:2px;border:1.5px solid var(--gold,#c8a24a);background:transparent;color:var(--gold,#c8a24a);font-family:inherit;font-size:.78rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;cursor:pointer;transition:background .2s,color .2s}
.wcz-book-trigger:hover{background:var(--gold,#c8a24a);color:#0c0c0c}
#wcz-book-overlay{display:none;position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.7);backdrop-filter:blur(3px)}
#wcz-book-overlay.open{display:block}
#wcz-book-modal{display:none;position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:401;width:min(420px,92vw);max-height:88vh;overflow-y:auto;background:#141414;color:#fff;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.5);font-family:inherit}
#wcz-book-modal.open{display:block}
.wcz-book-hdr{padding:18px 20px 14px;border-bottom:1px solid rgba(255,255,255,.08);display:flex;align-items:flex-start;justify-content:space-between;gap:10px;position:sticky;top:0;background:#141414;z-index:1}
.wcz-book-hdr h3{font-size:1.05rem;font-weight:600;margin:0 0 3px}
.wcz-book-hdr p{font-size:.72rem;letter-spacing:.08em;text-transform:uppercase;opacity:.5;margin:0}
.wcz-book-close{background:rgba(255,255,255,.08);border:none;color:#fff;width:30px;height:30px;border-radius:50%;font-size:1rem;cursor:pointer;flex-shrink:0;display:flex;align-items:center;justify-content:center}
.wcz-book-close:hover{background:rgba(255,255,255,.18)}
.wcz-book-body{padding:16px 20px 20px}
.wcz-book-cal-hdr{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}
.wcz-book-cal-hdr span{font-size:.85rem;font-weight:600}
.wcz-book-nav{background:rgba(255,255,255,.08);border:none;color:#fff;width:28px;height:28px;border-radius:50%;cursor:pointer;font-size:.9rem;display:flex;align-items:center;justify-content:center}
.wcz-book-nav:hover{background:rgba(255,255,255,.18)}
.wcz-book-nav:disabled{opacity:.25;cursor:not-allowed}
.wcz-book-weekdays{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;margin-bottom:4px}
.wcz-book-weekdays span{text-align:center;font-size:.62rem;letter-spacing:.06em;text-transform:uppercase;opacity:.4;padding:4px 0}
.wcz-book-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px}
.wcz-book-day{aspect-ratio:1;display:flex;align-items:center;justify-content:center;font-size:.78rem;border-radius:6px;cursor:pointer;background:rgba(255,255,255,.04);transition:background .15s,color .15s;border:none;color:#fff;font-family:inherit}
.wcz-book-day.empty{background:transparent;cursor:default}
.wcz-book-day.past,.wcz-book-day.booked{opacity:.25;cursor:not-allowed;text-decoration:line-through}
.wcz-book-day:hover:not(.past):not(.booked):not(.empty){background:rgba(200,162,74,.25)}
.wcz-book-day.today{box-shadow:inset 0 0 0 1px rgba(255,255,255,.3)}
.wcz-book-day.sel-start,.wcz-book-day.sel-end{background:var(--gold,#c8a24a);color:#0c0c0c;font-weight:700}
.wcz-book-day.in-range{background:rgba(200,162,74,.35)}
.wcz-book-legend{display:flex;gap:14px;margin-top:12px;flex-wrap:wrap}
.wcz-book-legend span{display:flex;align-items:center;gap:5px;font-size:.68rem;opacity:.6}
.wcz-book-legend i{width:10px;height:10px;border-radius:3px;display:inline-block}
.wcz-book-summary{margin-top:16px;padding:12px 14px;background:rgba(255,255,255,.04);border-radius:8px;font-size:.82rem;display:none}
.wcz-book-summary.show{display:block}
.wcz-book-summary strong{color:var(--gold,#c8a24a)}
.wcz-book-form{margin-top:14px;display:none;flex-direction:column;gap:10px}
.wcz-book-form.show{display:flex}
.wcz-book-form input{width:100%;padding:10px 12px;border-radius:6px;border:1.5px solid rgba(255,255,255,.15);background:rgba(255,255,255,.05);color:#fff;font-size:.85rem;font-family:inherit;box-sizing:border-box}
.wcz-book-form input::placeholder{color:rgba(255,255,255,.35)}
.wcz-book-form input:focus{outline:none;border-color:var(--gold,#c8a24a)}
.wcz-book-submit{margin-top:4px;padding:12px 18px;border-radius:6px;border:none;background:var(--gold,#c8a24a);color:#0c0c0c;font-weight:700;font-size:.8rem;letter-spacing:.04em;text-transform:uppercase;cursor:pointer;transition:background .2s}
.wcz-book-submit:hover{background:var(--gold2,#a87030)}
.wcz-book-submit:disabled{opacity:.5;cursor:not-allowed}
.wcz-book-msg{margin-top:12px;font-size:.78rem;padding:10px 12px;border-radius:6px;display:none}
.wcz-book-msg.show{display:block}
.wcz-book-msg.err{background:rgba(220,38,38,.15);color:#fca5a5}
.wcz-book-msg.ok{background:rgba(34,197,94,.15);color:#86efac}
.wcz-book-loading{text-align:center;padding:30px 0;font-size:.8rem;opacity:.5}
</style>`;

  const js = `<script>(function(){
'use strict';
var WCZ_BOOK_API = "https://bookings.websites.co.zw";
var WCZ_BOOK_SITE_ID = ${siteIdJson};

var MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];
var DAY_LABELS = ["Su","Mo","Tu","We","Th","Fr","Sa"];

var bookState = { resourceId:null, roomName:'', cache:{}, viewYear:0, viewMonth:0, selStart:null, selEnd:null };

function pad2(n){ return n < 10 ? '0'+n : ''+n; }
function fmtDate(d){ return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate()); }
function parseDate(s){ var p=s.split('-'); return new Date(parseInt(p[0],10),parseInt(p[1],10)-1,parseInt(p[2],10)); }
function addDays(d,n){ var r=new Date(d); r.setDate(r.getDate()+n); return r; }
function todayDate(){ var t=new Date(); return new Date(t.getFullYear(),t.getMonth(),t.getDate()); }

function ensureModal(){
  if (document.getElementById('wcz-book-overlay')) return;
  var overlay = document.createElement('div');
  overlay.id = 'wcz-book-overlay';
  document.body.appendChild(overlay);
  var modal = document.createElement('div');
  modal.id = 'wcz-book-modal';
  modal.innerHTML =
    '<div class="wcz-book-hdr">' +
      '<div><h3 id="wcz-book-room-name">Room</h3><p>Check availability</p></div>' +
      '<button type="button" class="wcz-book-close" id="wcz-book-close" aria-label="Close">&#x2715;</button>' +
    '</div>' +
    '<div class="wcz-book-body">' +
      '<div id="wcz-book-loading" class="wcz-book-loading">Loading availability&hellip;</div>' +
      '<div id="wcz-book-cal-wrap" style="display:none">' +
        '<div class="wcz-book-cal-hdr">' +
          '<button type="button" class="wcz-book-nav" id="wcz-book-prev" aria-label="Previous month">&#8249;</button>' +
          '<span id="wcz-book-month-label"></span>' +
          '<button type="button" class="wcz-book-nav" id="wcz-book-next" aria-label="Next month">&#8250;</button>' +
        '</div>' +
        '<div class="wcz-book-weekdays">' + DAY_LABELS.map(function(d){return '<span>'+d+'</span>';}).join('') + '</div>' +
        '<div class="wcz-book-grid" id="wcz-book-grid"></div>' +
        '<div class="wcz-book-legend">' +
          '<span><i style="background:var(--gold,#c8a24a)"></i>Selected</span>' +
          '<span><i style="background:rgba(255,255,255,.15);text-decoration:line-through"></i>Booked</span>' +
          '<span><i style="background:rgba(255,255,255,.04)"></i>Available</span>' +
        '</div>' +
        '<div class="wcz-book-summary" id="wcz-book-summary"></div>' +
        '<div class="wcz-book-form" id="wcz-book-form">' +
          '<input type="text" id="wcz-book-name" placeholder="Your full name" maxlength="80">' +
          '<input type="tel" id="wcz-book-phone" placeholder="WhatsApp / phone number" maxlength="30">' +
          '<button type="button" class="wcz-book-submit" id="wcz-book-submit">Request booking</button>' +
        '</div>' +
        '<div class="wcz-book-msg" id="wcz-book-msg"></div>' +
      '</div>' +
    '</div>';
  document.body.appendChild(modal);
}

function openBooking(resourceId, roomName){
  ensureModal();
  bookState.resourceId = resourceId;
  bookState.roomName = roomName || 'Room';
  bookState.selStart = null;
  bookState.selEnd = null;
  var t = todayDate();
  bookState.viewYear = t.getFullYear();
  bookState.viewMonth = t.getMonth();
  document.getElementById('wcz-book-room-name').textContent = bookState.roomName;
  document.getElementById('wcz-book-overlay').classList.add('open');
  document.getElementById('wcz-book-modal').classList.add('open');
  document.body.style.overflow = 'hidden';
  resetFormState();
  loadAvailability(resourceId);
}

function closeBooking(){
  var ov=document.getElementById('wcz-book-overlay'), md=document.getElementById('wcz-book-modal');
  if(ov) ov.classList.remove('open');
  if(md) md.classList.remove('open');
  document.body.style.overflow = '';
}

function resetFormState(){
  var sum=document.getElementById('wcz-book-summary'); if(sum){ sum.classList.remove('show'); sum.textContent=''; }
  var form=document.getElementById('wcz-book-form'); if(form) form.classList.remove('show');
  var msg=document.getElementById('wcz-book-msg'); if(msg){ msg.className='wcz-book-msg'; msg.textContent=''; }
  var nameEl=document.getElementById('wcz-book-name'); if(nameEl) nameEl.value='';
  var phoneEl=document.getElementById('wcz-book-phone'); if(phoneEl) phoneEl.value='';
  var submitBtn=document.getElementById('wcz-book-submit'); if(submitBtn){ submitBtn.disabled=false; submitBtn.textContent='Request booking'; }
}

function loadAvailability(resourceId){
  var loading=document.getElementById('wcz-book-loading');
  var calWrap=document.getElementById('wcz-book-cal-wrap');
  if (bookState.cache[resourceId]) {
    if(loading) loading.style.display='none';
    if(calWrap) calWrap.style.display='block';
    renderCalendar();
    return;
  }
  if(loading){ loading.style.display='block'; loading.textContent='Loading availability\u2026'; }
  if(calWrap) calWrap.style.display='none';
  var from = fmtDate(todayDate());
  var to = fmtDate(addDays(todayDate(), 365));
  var url = WCZ_BOOK_API + '/availability?resource_id=' + encodeURIComponent(resourceId) + '&from=' + from + '&to=' + to;
  fetch(url).then(function(r){ return r.json(); }).then(function(data){
    bookState.cache[resourceId] = (data && data.booked_ranges) ? data.booked_ranges : [];
    if(loading) loading.style.display='none';
    if(calWrap) calWrap.style.display='block';
    renderCalendar();
  }).catch(function(){
    if(loading) loading.textContent = "Couldn't load availability \u2014 please try again or contact us directly.";
  });
}

function isDateBooked(dateStr){
  var ranges = bookState.cache[bookState.resourceId] || [];
  for (var i=0;i<ranges.length;i++){
    if (dateStr >= ranges[i].start_date && dateStr < ranges[i].end_date) return true;
  }
  return false;
}

function rangeHasBookedDay(startStr, endStr){
  var d = parseDate(startStr);
  var end = parseDate(endStr);
  while (d < end) {
    if (isDateBooked(fmtDate(d))) return true;
    d = addDays(d,1);
  }
  return false;
}

function renderCalendar(){
  var label = document.getElementById('wcz-book-month-label');
  var grid = document.getElementById('wcz-book-grid');
  var prevBtn = document.getElementById('wcz-book-prev');
  if (!grid) return;
  var y = bookState.viewYear, m = bookState.viewMonth;
  if (label) label.textContent = MONTH_NAMES[m] + ' ' + y;
  var today = todayDate();
  var isCurrentMonth = (y === today.getFullYear() && m === today.getMonth());
  if (prevBtn) prevBtn.disabled = isCurrentMonth;

  var firstDay = new Date(y, m, 1);
  var startOffset = firstDay.getDay();
  var daysInMonth = new Date(y, m+1, 0).getDate();

  var cells = [];
  for (var i=0;i<startOffset;i++) cells.push(null);
  for (var d=1; d<=daysInMonth; d++) cells.push(d);

  var html = '';
  cells.forEach(function(dayNum){
    if (dayNum === null) { html += '<div class="wcz-book-day empty"></div>'; return; }
    var dateObj = new Date(y, m, dayNum);
    var dateStr = fmtDate(dateObj);
    var classes = ['wcz-book-day'];
    var isPast = dateObj < today;
    var isToday = dateObj.getTime() === today.getTime();
    var booked = isDateBooked(dateStr);
    if (isPast) classes.push('past');
    else if (booked) classes.push('booked');
    if (isToday) classes.push('today');
    if (bookState.selStart && dateStr === bookState.selStart) classes.push('sel-start');
    if (bookState.selEnd && dateStr === bookState.selEnd) classes.push('sel-end');
    if (bookState.selStart && bookState.selEnd && dateStr > bookState.selStart && dateStr < bookState.selEnd) classes.push('in-range');
    var disabledAttr = (isPast || booked) ? ' disabled' : '';
    html += '<button type="button" class="'+classes.join(' ')+'" data-date="'+dateStr+'"'+disabledAttr+'>'+dayNum+'</button>';
  });
  grid.innerHTML = html;
  updateSummary();
}

function updateSummary(){
  var sum = document.getElementById('wcz-book-summary');
  var form = document.getElementById('wcz-book-form');
  if (!sum || !form) return;
  if (bookState.selStart && bookState.selEnd) {
    var nights = Math.round((parseDate(bookState.selEnd) - parseDate(bookState.selStart)) / 86400000);
    sum.innerHTML = '<strong>'+bookState.selStart+'</strong> \u2192 <strong>'+bookState.selEnd+'</strong> \u00b7 ' + nights + ' night' + (nights===1?'':'s');
    sum.classList.add('show');
    form.classList.add('show');
    refreshRoomQuote(false);
  } else if (bookState.selStart) {
    sum.innerHTML = 'Check-in: <strong>'+bookState.selStart+'</strong> \u2014 now pick a check-out date';
    sum.classList.add('show');
    form.classList.remove('show');
  } else {
    sum.classList.remove('show');
    form.classList.remove('show');
  }
}

function refreshRoomQuote(force) {
  var quoteKey = [bookState.resourceId, bookState.selStart, bookState.selEnd].join(':');
  var summary = document.getElementById('wcz-book-summary');
  var button = document.getElementById('wcz-book-submit');
  if (!force && bookState.quoteKey === quoteKey && bookState.quote) {
    appendRoomQuote(summary, bookState.quote);
    return;
  }
  bookState.quoteKey = quoteKey;
  bookState.quote = null;
  if (button) button.disabled = true;
  var query = new URLSearchParams({ site_id: WCZ_BOOK_SITE_ID, resource_id: bookState.resourceId,
    start_date: bookState.selStart, end_date: bookState.selEnd });
  fetch(WCZ_BOOK_API + '/bookings/room-quote?' + query.toString())
    .then(async function(response) {
      var quote = await response.json();
      if (bookState.quoteKey !== quoteKey || !bookState.selEnd) return;
      if (!response.ok) throw new Error(quote.error || 'Could not quote those dates.');
      bookState.quote = quote;
      appendRoomQuote(summary, quote);
      if (button) { button.disabled = false; button.textContent = quote.deposit_amount ? 'Pay deposit with EcoCash' : 'Request booking'; }
    })
    .catch(function(error) {
      if (bookState.quoteKey === quoteKey && summary) summary.append(' · ' + error.message);
    });
}

function appendRoomQuote(summary, quote) {
  if (!summary) return;
  if (quote.total != null) summary.append(' · ' + quote.currency + ' ' + Number(quote.total).toFixed(2) + ' total');
  if (quote.deposit_amount) summary.append(' · ' + quote.currency + ' ' + Number(quote.deposit_amount).toFixed(2) + ' deposit');
}

function pollRoomPayment(reference, attempt) {
  var message = document.getElementById('wcz-book-msg');
  if (!message || bookState.paymentReference !== reference) return;
  if (attempt >= 35) {
    message.textContent = 'Payment is still pending. Contact the property with reference ' + reference + ' for help.';
    return;
  }
  fetch(WCZ_BOOK_API + '/bookings/deposit-status?ref=' + encodeURIComponent(reference))
    .then(function(response) { return response.json(); })
    .then(function(data) {
      if (data.status === 'paid') {
        message.className = 'wcz-book-msg ok show';
        message.textContent = data.booking_status === 'cancelled'
          ? 'Payment arrived after the hold expired. Contact the property with reference ' + reference + '.'
          : 'Deposit received. The property will confirm your booking request.';
      } else if (['failed','cancelled'].includes(data.status)) {
        message.className = 'wcz-book-msg err show';
        message.textContent = 'Payment was not completed. Choose your dates to try again.';
      } else {
        setTimeout(function() { pollRoomPayment(reference, attempt + 1); }, 3000);
      }
    }).catch(function() { setTimeout(function() { pollRoomPayment(reference, attempt + 1); }, 3000); });
}

function handleDayClick(dateStr){
  var msg = document.getElementById('wcz-book-msg');
  if (!bookState.selStart || (bookState.selStart && bookState.selEnd)) {
    bookState.selStart = dateStr;
    bookState.selEnd = null;
    if (msg) { msg.className='wcz-book-msg'; msg.textContent=''; }
  } else {
    if (dateStr <= bookState.selStart) {
      bookState.selStart = dateStr;
      bookState.selEnd = null;
    } else if (rangeHasBookedDay(bookState.selStart, dateStr)) {
      if (msg) { msg.className='wcz-book-msg err show'; msg.textContent='Those dates include an unavailable night \u2014 pick a shorter range.'; }
      bookState.selStart = dateStr;
      bookState.selEnd = null;
    } else {
      bookState.selEnd = dateStr;
      if (msg) { msg.className='wcz-book-msg'; msg.textContent=''; }
    }
  }
  renderCalendar();
}

function submitBooking(){
  if (!bookState.quote) return;
  var nameEl = document.getElementById('wcz-book-name');
  var phoneEl = document.getElementById('wcz-book-phone');
  var msg = document.getElementById('wcz-book-msg');
  var submitBtn = document.getElementById('wcz-book-submit');
  var name = nameEl ? nameEl.value.trim() : '';
  var phone = phoneEl ? phoneEl.value.trim() : '';
  if (!name || !phone) {
    if (msg) { msg.className='wcz-book-msg err show'; msg.textContent='Please add your name and phone number.'; }
    return;
  }
  if (!bookState.selStart || !bookState.selEnd) return;
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Sending\u2026'; }
  if (msg) { msg.className='wcz-book-msg'; msg.textContent=''; }
  fetch(WCZ_BOOK_API + '/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      site_id: WCZ_BOOK_SITE_ID,
      resource_id: bookState.resourceId,
      start_date: bookState.selStart,
      end_date: bookState.selEnd,
      customer_name: name,
      customer_phone: phone, expected_deposit: bookState.quote.deposit_amount, expected_currency: bookState.quote.currency
    })
  }).then(function(r){
    return r.json().then(function(data){ return { ok: r.ok, status: r.status, data: data }; });
  }).then(function(res){
    if (!res.ok) {
      if (res.status === 409) {
        if (msg) { msg.className='wcz-book-msg err show'; msg.textContent='Those dates were just booked by someone else \u2014 please pick different dates.'; }
        delete bookState.cache[bookState.resourceId];
        bookState.selStart = null; bookState.selEnd = null;
        loadAvailability(bookState.resourceId);
      } else {
        if (msg) { msg.className='wcz-book-msg err show'; msg.textContent=(res.data && res.data.error) || "Couldn't send your request \u2014 please try again."; }
      }
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Request booking'; }
      return;
    }
    if (res.data.payment && res.data.payment.reference) {
      bookState.paymentReference = res.data.payment.reference;
      if (msg) { msg.className='wcz-book-msg ok show'; msg.textContent='Approve the EcoCash prompt on your phone.'; }
      pollRoomPayment(bookState.paymentReference, 0);
      return;
    }
    if (msg) { msg.className='wcz-book-msg ok show'; msg.textContent='Request sent! We will confirm your booking shortly \u2014 keep an eye on WhatsApp.'; }
    if (msg && res.data.demo) msg.textContent = 'Demo complete. No booking was saved or charged.';
    if (msg && res.data.manage_path && res.data.manage_path.startsWith('/manage-booking?')) {
      var manage = document.createElement('a');
      manage.href = WCZ_BOOK_API + res.data.manage_path;
      manage.textContent = 'Manage this booking';
      msg.append(' ', manage);
    }
    if (res.data.demo) { if (submitBtn) submitBtn.disabled = false; return; }
    if (submitBtn) { submitBtn.textContent = 'Requested \u2713'; }
    var range = bookState.cache[bookState.resourceId] || [];
    range.push({ start_date: bookState.selStart, end_date: bookState.selEnd });
    bookState.cache[bookState.resourceId] = range;
  }).catch(function(){
    if (msg) { msg.className='wcz-book-msg err show'; msg.textContent='Network error \u2014 please try again.'; }
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Request booking'; }
  });
}

document.addEventListener('click', function(e){
  var trigger = e.target.closest && e.target.closest('.wcz-book-trigger');
  if (trigger) {
    var card = trigger.closest('[data-resource-id]');
    if (card) {
      var rid = card.getAttribute('data-resource-id');
      var rname = card.getAttribute('data-room-name') || 'Room';
      if (rid) openBooking(rid, rname);
    }
    return;
  }
  if (e.target.id === 'wcz-book-close' || e.target.id === 'wcz-book-overlay') { closeBooking(); return; }
  if (e.target.id === 'wcz-book-prev') {
    bookState.viewMonth--; if (bookState.viewMonth<0){bookState.viewMonth=11;bookState.viewYear--;}
    renderCalendar(); return;
  }
  if (e.target.id === 'wcz-book-next') {
    bookState.viewMonth++; if (bookState.viewMonth>11){bookState.viewMonth=0;bookState.viewYear++;}
    renderCalendar(); return;
  }
  if (e.target.id === 'wcz-book-submit') { submitBooking(); return; }
  var dayBtn = e.target.closest && e.target.closest('.wcz-book-day');
  if (dayBtn && !dayBtn.disabled && !dayBtn.classList.contains('empty')) {
    handleDayClick(dayBtn.getAttribute('data-date'));
  }
});

document.addEventListener('keydown', function(e){
  if (e.key === 'Escape') {
    var md = document.getElementById('wcz-book-modal');
    if (md && md.classList.contains('open')) closeBooking();
  }
});
})();</script>`;

  return { css, js };
}

// Slot booking widget
function buildSlotBookingWidgetAssets(site, options) {
  options = options || {};
  const accent = options.accentColor || '#7c3aed';
  const resourceLabel = options.resourceLabel || 'provider';
  const siteIdJson = JSON.stringify((site && site.id) || '');
  const resourceLabelJson = JSON.stringify(resourceLabel);

  const css = `<style>
.wcz-slot-book-trigger{cursor:pointer}
.wcz-slot-book-standalone{margin-top:10px;width:100%;padding:11px 18px;border-radius:6px;border:1.5px solid ${accent};background:transparent;color:${accent};font-family:inherit;font-size:.8rem;font-weight:700;letter-spacing:.02em;cursor:pointer;transition:background .2s,color .2s}
.wcz-slot-book-standalone:hover{background:${accent};color:#fff}
#wcz-sb-overlay{display:none;position:fixed;inset:0;z-index:400;background:rgba(20,10,14,.55);backdrop-filter:blur(3px)}
#wcz-sb-overlay.open{display:block}
#wcz-sb-modal{display:none;position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:401;width:min(420px,92vw);max-height:88vh;overflow-y:auto;background:#fff;color:#2a1c20;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.25);font-family:inherit}
#wcz-sb-modal.open{display:block}
.wcz-sb-hdr{padding:18px 20px 14px;border-bottom:1px solid rgba(0,0,0,.08);display:flex;align-items:flex-start;justify-content:space-between;gap:10px;position:sticky;top:0;background:#fff;z-index:1}
.wcz-sb-hdr h3{font-size:1.05rem;font-weight:600;margin:0 0 3px}
.wcz-sb-hdr p{font-size:.72rem;letter-spacing:.06em;text-transform:uppercase;opacity:.5;margin:0}
.wcz-sb-close{background:rgba(0,0,0,.06);border:none;color:#2a1c20;width:30px;height:30px;border-radius:50%;font-size:1rem;cursor:pointer;flex-shrink:0;display:flex;align-items:center;justify-content:center}
.wcz-sb-close:hover{background:rgba(0,0,0,.12)}
.wcz-sb-body{padding:16px 20px 20px}
.wcz-sb-back{background:none;border:none;color:${accent};font-size:.82rem;font-weight:600;cursor:pointer;padding:0 0 14px;display:flex;align-items:center;gap:5px}
.wcz-sb-crumb{font-size:.68rem;letter-spacing:.06em;text-transform:uppercase;opacity:.45;margin-bottom:12px}
.wcz-sb-grid{display:grid;grid-template-columns:1fr;gap:8px}
.wcz-sb-svc-card,.wcz-sb-stylist-card{border:1.5px solid rgba(0,0,0,.08);border-radius:10px;padding:12px 14px;cursor:pointer;transition:border-color .15s,background .15s;display:flex;align-items:center;justify-content:space-between;gap:10px}
.wcz-sb-svc-card:hover,.wcz-sb-stylist-card:hover{border-color:${accent};background:rgba(0,0,0,.03)}
.wcz-sb-svc-name,.wcz-sb-stylist-name{font-weight:600;font-size:.92rem}
.wcz-sb-svc-meta{font-size:.76rem;opacity:.55;margin-top:2px}
.wcz-sb-svc-price{font-weight:700;font-size:.92rem;color:${accent};white-space:nowrap}
.wcz-sb-days{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;margin-bottom:14px}
.wcz-sb-day{flex:0 0 auto;width:56px;padding:10px 0;border-radius:10px;border:1.5px solid rgba(0,0,0,.08);background:#fff;cursor:pointer;text-align:center;font-family:inherit}
.wcz-sb-day:hover{border-color:${accent}}
.wcz-sb-day.active{background:${accent};border-color:${accent};color:#fff}
.wcz-sb-day-dow{font-size:.62rem;letter-spacing:.04em;text-transform:uppercase;opacity:.6}
.wcz-sb-day.active .wcz-sb-day-dow{opacity:.85}
.wcz-sb-day-num{font-size:1rem;font-weight:700;margin-top:2px}
.wcz-sb-times{display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:8px}
.wcz-sb-time{padding:9px 0;border-radius:8px;border:1.5px solid rgba(0,0,0,.08);background:#fff;font-family:inherit;font-size:.82rem;font-weight:600;cursor:pointer}
.wcz-sb-time:hover{border-color:${accent}}
.wcz-sb-time.sel{background:${accent};border-color:${accent};color:#fff}
.wcz-sb-empty{font-size:.85rem;opacity:.55;padding:20px 0;text-align:center}
.wcz-sb-summary{margin:4px 0 16px;padding:12px 14px;background:rgba(0,0,0,.04);border-radius:10px;font-size:.85rem;line-height:1.6}
.wcz-sb-summary strong{color:${accent}}
.wcz-sb-form{display:flex;flex-direction:column;gap:10px}
.wcz-sb-form input{width:100%;padding:10px 12px;border-radius:8px;border:1.5px solid rgba(0,0,0,.12);background:#fff;color:#2a1c20;font-size:.85rem;font-family:inherit;box-sizing:border-box}
.wcz-sb-form input:focus{outline:none;border-color:${accent}}
.wcz-sb-submit{margin-top:4px;padding:12px 18px;border-radius:8px;border:none;background:${accent};color:#fff;font-weight:700;font-size:.85rem;cursor:pointer;transition:opacity .2s}
.wcz-sb-submit:disabled{opacity:.5;cursor:not-allowed}
.wcz-sb-msg{margin-top:12px;font-size:.78rem;padding:10px 12px;border-radius:8px;display:none}
.wcz-sb-msg.show{display:block}
.wcz-sb-msg.err{background:#fdecea;color:#a83226}
.wcz-sb-msg.ok{background:#e8f5ee;color:#146c3c}
.wcz-sb-loading{text-align:center;padding:30px 0;font-size:.82rem;opacity:.5}
.wcz-sb-continue{margin-top:4px;padding:12px 18px;border-radius:8px;border:none;background:${accent};color:#fff;font-weight:700;font-size:.85rem;cursor:pointer;width:100%}
.wcz-sb-continue:disabled{opacity:.4;cursor:not-allowed}
.wcz-sb-deposit-badge{margin:0 0 14px;padding:10px 12px;border-radius:8px;background:rgba(0,0,0,.04);border:1px dashed rgba(0,0,0,.15);font-size:.8rem;font-weight:600}
.wcz-sb-pay-wait{text-align:center;padding:24px 4px 8px}
.wcz-sb-pay-spinner{width:34px;height:34px;margin:0 auto 16px;border:3px solid rgba(0,0,0,.1);border-top-color:${accent};border-radius:50%;animation:wczsbspin .8s linear infinite}
@keyframes wczsbspin{to{transform:rotate(360deg)}}
.wcz-sb-pay-wait h4{font-size:.98rem;font-weight:700;margin-bottom:6px}
.wcz-sb-pay-wait p{font-size:.82rem;opacity:.6;line-height:1.5;margin-bottom:16px}
.wcz-sb-pay-recheck{background:none;border:1.5px solid rgba(0,0,0,.15);border-radius:8px;padding:9px 16px;font-size:.8rem;font-weight:600;cursor:pointer;color:inherit;display:none}
.wcz-sb-pay-recheck.show{display:inline-block}
</style>`;

  const js = `<script>(function(){
'use strict';
var WCZ_SB_API = "https://bookings.websites.co.zw";
var WCZ_SB_SITE_ID = ${siteIdJson};
var WCZ_SB_LABEL = ${resourceLabelJson};
var DOW = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
var DAY_COUNT = 14;

var sb = { service:null, stylist:null, resourceId:null, resources:[], date:null, time:null, slot:null };
var sbPollTimer = null;
var sbPollAttempts = 0;
var SB_POLL_MAX_ATTEMPTS = 20;
var wczSbCurrency = 'USD';
var wczSbCurrencyFetched = false;

// Lazily fetches which currency the owner's connected Paynow account is in
// (USD or ZiG) -- only called when a service actually requires payment, so
// a customer browsing a site with no paid services never triggers this
// extra request. This is a DISPLAY hint only; the authoritative currency
// is whatever payments-worker actually charges in (see POST /bookings/slot
// response), which submitBooking() also picks up once available.
function ensureCurrency(cb){
  if (wczSbCurrencyFetched) { cb(); return; }
  var done = false;
  function finish(currency){
    if (done) return; // guards against both the fetch AND the timeout firing
    done = true;
    wczSbCurrency = currency === 'ZIG' ? 'ZIG' : 'USD';
    wczSbCurrencyFetched = true;
    cb();
  }
  // Hard 2.5s ceiling -- this is a DISPLAY hint only (see comment above),
  // never worth blocking the entire booking flow over. Whatever goes
  // wrong -- the route missing, a slow network, anything -- the modal
  // must still be usable, just defaulting to USD until the real
  // authoritative currency comes back from payments-worker at charge time.
  var timeoutId = setTimeout(function(){ finish('USD'); }, 2500);
  fetch(WCZ_SB_API + '/bookings/currency?site_id=' + encodeURIComponent(WCZ_SB_SITE_ID))
    .then(function(r){ return r.json(); })
    .then(function(d){
      clearTimeout(timeoutId);
      finish(d && d.currency);
    })
    .catch(function(){
      clearTimeout(timeoutId);
      finish('USD');
    });
}

function depositLabelFor(svc){
  if (!svc) return '';
  var symbol = wczSbCurrency === 'ZIG' ? 'ZiG ' : String.fromCharCode(36);
  if (svc.commitmentLevel === 'full') {
    return svc.price ? ('Full payment (' + svc.price + ') required to book') : 'Full payment required to book';
  }
  if (svc.commitmentLevel === 'deposit') {
    if (svc.depositAmount) return 'Deposit required: ' + symbol + svc.depositAmount;
    if (svc.depositPercent && svc.price) return 'Deposit required: ' + svc.depositPercent + '% of ' + svc.price;
    if (svc.depositPercent) return 'Deposit required: ' + svc.depositPercent + '%';
    return 'Deposit required to book';
  }
  return '';
}

function pad2(n){ return n < 10 ? '0'+n : ''+n; }
function fmtDate(d){ return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate()); }
function todayDate(){ var t=new Date(); return new Date(t.getFullYear(),t.getMonth(),t.getDate()); }
function addDays(d,n){ var r=new Date(d); r.setDate(r.getDate()+n); return r; }
function h(s){ return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); }

function ensureModal(){
  if (document.getElementById('wcz-sb-overlay')) return;
  var overlay = document.createElement('div');
  overlay.id = 'wcz-sb-overlay';
  document.body.appendChild(overlay);
  var modal = document.createElement('div');
  modal.id = 'wcz-sb-modal';
  modal.innerHTML =
    '<div class="wcz-sb-hdr">' +
      '<div><h3 id="wcz-sb-title">Book</h3><p id="wcz-sb-subtitle">Choose a time</p></div>' +
      '<button type="button" class="wcz-sb-close" id="wcz-sb-close" aria-label="Close">&#x2715;</button>' +
    '</div>' +
    '<div class="wcz-sb-body" id="wcz-sb-body"></div>';
  document.body.appendChild(modal);
}

function openBooking(trigger){
  ensureModal();
  var serviceId = trigger.getAttribute('data-service-id');
  if (!serviceId) {
    sb.service = null; sb.stylist = null; sb.resourceId = null; sb.resources = []; sb.date = null; sb.time = null; sb.slot = null;
    document.getElementById('wcz-sb-title').textContent = 'Book an appointment';
    document.getElementById('wcz-sb-subtitle').textContent = 'Choose a service';
    document.getElementById('wcz-sb-overlay').classList.add('open');
    document.getElementById('wcz-sb-modal').classList.add('open');
    document.body.style.overflow = 'hidden';
    renderServiceBrowseStep();
    return;
  }
  sb.service = {
    id: serviceId,
    name: trigger.getAttribute('data-service-name') || 'Service',
    durationMin: parseInt(trigger.getAttribute('data-duration-min'), 10) || 30,
    price: trigger.getAttribute('data-price') || '',
    staffMode: trigger.getAttribute('data-staff-mode') || 'choose',
    commitmentLevel: trigger.getAttribute('data-commitment-level') || 'none',
    depositAmount: trigger.getAttribute('data-deposit-amount') || '',
    depositPercent: trigger.getAttribute('data-deposit-percent') || '',
  };
  sb.stylist = null; sb.resourceId = null; sb.resources = []; sb.date = null; sb.time = null; sb.slot = null;
  document.getElementById('wcz-sb-title').textContent = sb.service.name;
  document.getElementById('wcz-sb-subtitle').textContent = sb.service.durationMin + ' min' + (sb.service.price ? ' \\u00b7 ' + sb.service.price : '');
  document.getElementById('wcz-sb-overlay').classList.add('open');
  document.getElementById('wcz-sb-modal').classList.add('open');
  document.body.style.overflow = 'hidden';
  if (sb.service.commitmentLevel !== 'none') { ensureCurrency(resolveStaffStep); } else { resolveStaffStep(); }
}

function renderServiceBrowseStep(){
  var body = document.getElementById('wcz-sb-body');
  body.innerHTML = '<div class="wcz-sb-loading">Loading services\\u2026</div>';
  // Currency is fetched alongside the service list (not after) so the very
  // first render of the browse list already shows the right symbol, rather
  // than USD flashing before a re-render.
  ensureCurrency(function(){
  fetch(WCZ_SB_API + '/services?include_staff=1&site_id=' + encodeURIComponent(WCZ_SB_SITE_ID))
    .then(function(r){ if (!r.ok) throw new Error("Could not load services"); return r.json(); })
    .then(function(data){
      var services = (data && data.services) ? data.services : [];
      if (!services.length) {
        body.innerHTML = '<div class="wcz-sb-empty">No bookable services yet \\u2014 please contact us directly.</div>';
        return;
      }
      var html = '<div class="wcz-sb-crumb">' + (data.demo ? 'Try an appointment · Demo' : 'Choose a service') + '</div><div class="wcz-sb-grid">';
      services.forEach(function(s){
        var priceLabel = s.price ? ' \\u00b7 ' + s.price : '';
        var depositLabel = depositLabelFor({ commitmentLevel: s.commitment_level, depositAmount: s.deposit_amount, depositPercent: s.deposit_percent, price: s.price });
        html += '<div class="wcz-sb-svc-card" data-sid="' + h(s.id) + '" data-staff="' + h(s.resource_id || '') + '" data-sname="' + h(s.name) + '" data-sdur="' + s.duration_min + '" data-sprice="' + (s.price || '') + '" data-smode="' + s.staff_mode + '" data-scommit="' + (s.commitment_level || 'none') + '" data-sdepamt="' + (s.deposit_amount || '') + '" data-sdeppct="' + (s.deposit_percent || '') + '">' +
          '<div><div class="wcz-sb-svc-name">' + h(s.name) + '</div><div class="wcz-sb-svc-meta">' + (s.staff_name ? h(s.staff_name) + ' · ' : '') + s.duration_min + ' min' + priceLabel + (depositLabel ? ' \\u00b7 ' + depositLabel : '') + '</div></div>' +
          '</div>';
      });
      html += '</div>';
      body.innerHTML = html;
      body.querySelectorAll('.wcz-sb-svc-card').forEach(function(card){
        card.addEventListener('click', function(){
          sb.service = {
            id: card.getAttribute('data-sid'),
            staffId: card.getAttribute('data-staff'),
            name: card.getAttribute('data-sname'),
            durationMin: parseInt(card.getAttribute('data-sdur'), 10) || 30,
            price: card.getAttribute('data-sprice') || '',
            staffMode: card.getAttribute('data-smode') || 'choose',
            commitmentLevel: card.getAttribute('data-scommit') || 'none',
            depositAmount: card.getAttribute('data-sdepamt') || '',
            depositPercent: card.getAttribute('data-sdeppct') || '',
          };
          document.getElementById('wcz-sb-title').textContent = sb.service.name;
          document.getElementById('wcz-sb-subtitle').textContent = sb.service.durationMin + ' min' + (sb.service.price ? ' \\u00b7 ' + sb.service.price : '');
          resolveStaffStep();
        });
      });
    })
    .catch(function(){
      body.innerHTML = '<div class="wcz-sb-empty">Could not load services \\u2014 please try again.</div>';
    });
  });
}

function closeBooking(){
  var ov=document.getElementById('wcz-sb-overlay'), md=document.getElementById('wcz-sb-modal');
  if(ov) ov.classList.remove('open');
  if(md) md.classList.remove('open');
  document.body.style.overflow = '';
}

function resolveStaffStep(){
  var body = document.getElementById('wcz-sb-body');
  body.innerHTML = '<div class="wcz-sb-loading">Loading\\u2026</div>';
  if (sb.service.staffId) {
    sb.resourceId = sb.service.staffId;
    renderDateStep();
    return;
  }
  if (sb.service.staffMode === 'any') {
    sb.resourceId = null;
    renderDateStep();
    return;
  }
  fetch(WCZ_SB_API + '/resources?site_id=' + encodeURIComponent(WCZ_SB_SITE_ID))
    .then(function(r){ return r.json(); })
    .then(function(data){
      sb.resources = (data && data.resources) ? data.resources : [];
      if (sb.resources.length <= 1) {
        sb.resourceId = sb.resources.length === 1 ? sb.resources[0].id : null;
        sb.stylist = sb.resources.length === 1 ? sb.resources[0] : null;
        renderDateStep();
      } else {
        renderStylistStep();
      }
    })
    .catch(function(){
      sb.resourceId = null;
      renderDateStep();
    });
}

function renderStylistStep(){
  var body = document.getElementById('wcz-sb-body');
  var html = '<div class="wcz-sb-crumb">Choose a ' + WCZ_SB_LABEL + '</div><div class="wcz-sb-grid">';
  sb.resources.forEach(function(r){
    html += '<div class="wcz-sb-stylist-card" data-rid="' + r.id + '"><span class="wcz-sb-stylist-name">' + r.name + '</span></div>';
  });
  html += '</div>';
  body.innerHTML = html;
  body.querySelectorAll('.wcz-sb-stylist-card').forEach(function(card){
    card.addEventListener('click', function(){
      var rid = card.getAttribute('data-rid');
      sb.resourceId = rid;
      sb.stylist = sb.resources.filter(function(r){ return r.id === rid; })[0] || null;
      renderDateStep();
    });
  });
}

function renderDateStep(){
  var body = document.getElementById('wcz-sb-body');
  var backHtml = (sb.service.staffMode === 'choose' && sb.resources.length > 1)
    ? '<button type="button" class="wcz-sb-back" id="wcz-sb-back-1">&#8249; Back</button>' : '';
  body.innerHTML = backHtml +
    '<div class="wcz-sb-crumb">Choose a day</div>' +
    '<div class="wcz-sb-days" id="wcz-sb-days"></div>' +
    '<div id="wcz-sb-times-wrap"></div>';
  var backBtn = document.getElementById('wcz-sb-back-1');
  if (backBtn) backBtn.addEventListener('click', renderStylistStep);

  var daysEl = document.getElementById('wcz-sb-days');
  var today = todayDate();
  for (var i = 0; i < DAY_COUNT; i++) {
    var d = addDays(today, i);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wcz-sb-day';
    btn.setAttribute('data-date', fmtDate(d));
    btn.innerHTML = '<div class="wcz-sb-day-dow">' + DOW[d.getDay()] + '</div><div class="wcz-sb-day-num">' + d.getDate() + '</div>';
    btn.addEventListener('click', function(){
      daysEl.querySelectorAll('.wcz-sb-day').forEach(function(x){ x.classList.remove('active'); });
      this.classList.add('active');
      sb.date = this.getAttribute('data-date');
      sb.time = null;
      loadTimes();
    });
    daysEl.appendChild(btn);
  }
  daysEl.firstChild.click();
}

function loadTimes(){
  var wrap = document.getElementById('wcz-sb-times-wrap');
  wrap.innerHTML = '<div class="wcz-sb-loading">Loading times\\u2026</div>';
  var url = WCZ_SB_API + '/available-slots?service_id=' + encodeURIComponent(sb.service.id) + '&date=' + encodeURIComponent(sb.date);
  url += sb.resourceId ? '&resource_id=' + encodeURIComponent(sb.resourceId) : '&site_id=' + encodeURIComponent(WCZ_SB_SITE_ID);
  fetch(url).then(function(r){ return r.json(); }).then(function(data){
    var slots = (data && data.slots) ? data.slots : [];
    if (!slots.length) {
      wrap.innerHTML = '<div class="wcz-sb-empty">No times available this day \\u2014 try another date.</div>';
      return;
    }
    var html = '<div class="wcz-sb-times">';
    slots.forEach(function(s){
      html += '<button type="button" class="wcz-sb-time" data-time="' + s.start_time + '">' + s.start_time + '</button>';
    });
    html += '</div><button type="button" class="wcz-sb-continue" id="wcz-sb-continue" disabled>Continue</button>';
    wrap.innerHTML = html;
    var continueBtn = document.getElementById('wcz-sb-continue');
    wrap.querySelectorAll('.wcz-sb-time').forEach(function(btn){
      btn.addEventListener('click', function(){
        wrap.querySelectorAll('.wcz-sb-time').forEach(function(x){ x.classList.remove('sel'); });
        this.classList.add('sel');
        sb.time = this.getAttribute('data-time');
        continueBtn.disabled = false;
      });
    });
    continueBtn.addEventListener('click', renderConfirmStep);
  }).catch(function(){
    wrap.innerHTML = '<div class="wcz-sb-empty">Could not load times \\u2014 please try again.</div>';
  });
}

function renderConfirmStep(){
  var body = document.getElementById('wcz-sb-body');
  var withWhom = sb.stylist ? sb.stylist.name : ('our next available ' + WCZ_SB_LABEL);
  var depositLabel = depositLabelFor(sb.service);
  var submitLabel = depositLabel ? 'Continue to payment' : 'Request booking';
  body.innerHTML =
    '<button type="button" class="wcz-sb-back" id="wcz-sb-back-2">&#8249; Back</button>' +
    '<div class="wcz-sb-summary"><strong>' + h(sb.service.name) + '</strong><br>With ' + h(withWhom) + '<br>' + sb.date + ' at ' + sb.time + '</div>' +
    (depositLabel ? '<div class="wcz-sb-deposit-badge">' + depositLabel + '</div>' : '') +
    '<div class="wcz-sb-form">' +
      '<input type="text" id="wcz-sb-name" placeholder="Your full name" maxlength="80">' +
      '<input type="tel" id="wcz-sb-phone" placeholder="' + (depositLabel ? 'EcoCash / WhatsApp number' : 'WhatsApp / phone number') + '" maxlength="30">' +
      '<input type="email" id="wcz-sb-email" placeholder="' + (depositLabel ? 'Email for your payment receipt' : 'Email for confirmation (optional)') + '" maxlength="120">' +
      '<button type="button" class="wcz-sb-submit" id="wcz-sb-submit">' + submitLabel + '</button>' +
    '</div>' +
    '<div class="wcz-sb-msg" id="wcz-sb-msg"></div>';
  document.getElementById('wcz-sb-back-2').addEventListener('click', function(){
    sb.time = null;
    renderDateStep();
    var dayBtn = document.querySelector('.wcz-sb-day[data-date="' + sb.date + '"]');
    if (dayBtn) dayBtn.click();
  });
  document.getElementById('wcz-sb-submit').addEventListener('click', submitBooking);
}

function submitBooking(){
  var nameEl = document.getElementById('wcz-sb-name');
  var phoneEl = document.getElementById('wcz-sb-phone');
  var emailEl = document.getElementById('wcz-sb-email');
  var msg = document.getElementById('wcz-sb-msg');
  var submitBtn = document.getElementById('wcz-sb-submit');
  var name = nameEl ? nameEl.value.trim() : '';
  var phone = phoneEl ? phoneEl.value.trim() : '';
  var email = emailEl ? emailEl.value.trim() : '';
  var depositLabel = depositLabelFor(sb.service);
  if (!name || !phone) {
    if (msg) { msg.className = 'wcz-sb-msg err show'; msg.textContent = 'Please add your name and phone number.'; }
    return;
  }
  // Email is only shown (and only required) when a payment is actually
  // needed -- Paynow needs a real authemail to send the EcoCash push and
  // the payment receipt to. A no-payment booking never asked for one.
  if (depositLabel && (!email || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))) {
    if (msg) { msg.className = 'wcz-sb-msg err show'; msg.textContent = 'Please add a valid email \\u2014 needed to send your payment receipt.'; }
    return;
  }
  submitBtn.disabled = true; submitBtn.textContent = 'Sending\\u2026';
  if (msg) { msg.className = 'wcz-sb-msg'; msg.textContent = ''; }
  var payload = {
    site_id: WCZ_SB_SITE_ID,
    service_id: sb.service.id,
    date: sb.date,
    start_time: sb.time,
    customer_name: name,
    customer_phone: phone,
  };
  if (email) payload.customer_email = email;
  if (sb.resourceId) payload.resource_id = sb.resourceId;
  fetch(WCZ_SB_API + '/bookings/slot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(function(r){
    return r.json().then(function(data){ return { ok: r.ok, status: r.status, data: data }; });
  }).then(function(res){
    if (!res.ok) {
      if (res.status === 409 && res.data && res.data.error === 'that time slot is no longer available') {
        if (msg) { msg.className = 'wcz-sb-msg err show'; msg.textContent = 'That time was just taken \\u2014 pick another.'; }
        sb.time = null;
        renderDateStep();
        var dayBtn = document.querySelector('.wcz-sb-day[data-date="' + sb.date + '"]');
        if (dayBtn) dayBtn.click();
      } else {
        // Show the real underlying reason (res.data.detail) when present,
        // not just the generic error code -- "paynow_error" alone tells a
        // customer (or a developer testing this) nothing actionable.
        var errText = (res.data && (res.data.detail || res.data.message || res.data.error)) || "Couldn't send your request \\u2014 please try again.";
        if (msg) { msg.className = 'wcz-sb-msg err show'; msg.textContent = errText; }
        submitBtn.disabled = false; submitBtn.textContent = 'Request booking';
      }
      return;
    }
    if (res.data && res.data.payment && res.data.payment.reference && res.data.payment.poll_url) {
      // Deposit/full payment required — bookings-worker already fired the
      // EcoCash push via payments-worker using the OWNER's own connected
      // Paynow account (see bookings-worker v1.17 createSlotBooking()).
      // payments-worker's charge response is the AUTHORITATIVE currency
      // (the pre-submit label was only ever a display estimate) — reconcile
      // in case it differs for any reason before showing the wait screen.
      if (res.data.payment.currency === 'ZIG' || res.data.payment.currency === 'USD') {
        wczSbCurrency = res.data.payment.currency;
      }
      // Switch to a waiting screen instead of the plain "request sent"
      // message, and poll GET /bookings/deposit-status until it resolves.
      renderPayWaitStep(res.data.payment.reference, phone);
      return;
    }
    if (msg) { msg.className = 'wcz-sb-msg ok show'; msg.textContent = res.data.demo ? 'Demo complete. No booking was saved or charged.' : 'Request sent. The business will contact you to confirm.'; }
    if (msg && res.data.manage_path && res.data.manage_path.startsWith('/manage-booking?')) {
      var manage = document.createElement('a');
      manage.href = WCZ_SB_API + res.data.manage_path;
      manage.textContent = 'Manage this booking';
      msg.append(' ', manage);
    }
    submitBtn.textContent = 'Requested \\u2713';
  }).catch(function(){
    if (msg) { msg.className = 'wcz-sb-msg err show'; msg.textContent = 'Network error \\u2014 please try again.'; }
    submitBtn.disabled = false; submitBtn.textContent = depositLabelFor(sb.service) ? 'Continue to payment' : 'Request booking';
  });
}

function renderPayWaitStep(reference, phone){
  var body = document.getElementById('wcz-sb-body');
  document.getElementById('wcz-sb-subtitle').textContent = 'Approve the payment prompt';
  body.innerHTML =
    '<div class="wcz-sb-pay-wait" id="wcz-sb-pay-wait">' +
      '<div class="wcz-sb-pay-spinner"></div>' +
      '<h4>Check your phone</h4>' +
      '<p>We sent an EcoCash approval prompt to ' + h(phone) + '.<br>Approve it, then wait a moment here.</p>' +
      '<button type="button" class="wcz-sb-pay-recheck" id="wcz-sb-pay-recheck">Check again</button>' +
    '</div>' +
    '<div class="wcz-sb-msg" id="wcz-sb-msg"></div>';
  sbPollAttempts = 0;
  var recheckBtn = document.getElementById('wcz-sb-pay-recheck');
  recheckBtn.addEventListener('click', function(){ pollPaymentStatus(reference, true); });
  pollPaymentStatus(reference, false);
  sbPollTimer = setInterval(function(){ pollPaymentStatus(reference, false); }, 3000);
}

function pollPaymentStatus(reference, manual){
  sbPollAttempts++;
  fetch(WCZ_SB_API + '/bookings/deposit-status?ref=' + encodeURIComponent(reference))
    .then(function(r){ return r.json(); })
    .then(function(data){
      var status = data && data.status;
      if (status === 'paid') {
        if (sbPollTimer) { clearInterval(sbPollTimer); sbPollTimer = null; }
        showPayResult(true, data.booking_status === 'cancelled' || data.booking_status === 'declined'
          ? 'Payment received after the booking closed. Contact the business with reference ' + reference + ' to resolve it.'
          : 'Payment received. The business will review and confirm your request.');
        return;
      }
      if (status === 'cancelled' || status === 'failed') {
        if (sbPollTimer) { clearInterval(sbPollTimer); sbPollTimer = null; }
        showPayResult(false, 'The payment was cancelled or failed. Please try booking again.');
        return;
      }
      // still pending
      if (sbPollAttempts >= SB_POLL_MAX_ATTEMPTS) {
        if (sbPollTimer) { clearInterval(sbPollTimer); sbPollTimer = null; }
        var wait = document.getElementById('wcz-sb-pay-wait');
        if (wait) {
          var p = wait.querySelector('p');
          if (p) p.innerHTML = "Taking longer than expected. If you haven't approved the prompt on your phone yet, do that now, then tap below.";
          var btn = document.getElementById('wcz-sb-pay-recheck');
          if (btn) btn.classList.add('show');
        }
      }
    })
    .catch(function(){
      if (manual) {
        var wait = document.getElementById('wcz-sb-pay-wait');
        if (wait) {
          var p = wait.querySelector('p');
          if (p) p.textContent = "Couldn't check just now \\u2014 please try again.";
        }
      }
    });
}

function showPayResult(ok, text){
  var body = document.getElementById('wcz-sb-body');
  body.innerHTML =
    '<div class="wcz-sb-pay-wait">' +
      '<h4>' + (ok ? 'Payment received' : '\\u26a0\\ufe0f Payment not completed') + '</h4>' +
      '<p>' + h(text) + '</p>' +
    '</div>';
}

document.addEventListener('click', function(e){
  var trigger = e.target.closest && e.target.closest('.wcz-slot-book-trigger');
  if (trigger) { openBooking(trigger); return; }
  if (e.target.id === 'wcz-sb-close' || e.target.id === 'wcz-sb-overlay') { closeBooking(); return; }
});
})();</script>`;

  return { css: css, js: js };
}

const HOSP_TEXT_KEYS = [
  'nav_rooms_label', 'nav_about_label', 'nav_amenities_label', 'nav_conference_label',
  'nav_packages_label', 'nav_dining_label', 'nav_gallery_label', 'nav_reviews_label',
  'nav_contact_label', 'nav_cta_label', 'hero_headline', 'hero_subtext', 'hi_hero_headline',
  'hi_hero_subtext', 'hero_cta_label', 'hero_secondary_label', 'about_eyebrow',
  'about_heading', 'rooms_eyebrow', 'rooms_heading', 'amenities_eyebrow', 'amenities_heading',
  'conference_eyebrow', 'conference_heading', 'packages_eyebrow', 'packages_heading',
  'dining_eyebrow', 'dining_name', 'dining_description', 'dining_cta_label',
  'experiences_eyebrow', 'experiences_heading', 'gallery_eyebrow', 'gallery_heading',
  'reviews_eyebrow', 'reviews_heading', 'hours_heading', 'location_eyebrow',
  'location_heading', 'location_cta_label', 'cta_eyebrow', 'cta_heading', 'cta_button_label',
  'sticky_label', 'featured_eyebrow', 'room_price_unit', 'venue_price_unit', 'amenities_sub',
  'conference_sub', 'packages_sub', 'experiences_sub', 'gallery_sub', 'location_body',
  'cta_body', 'cta_note'
];

function normalizeContent(raw, templateId) {
  if (!raw) return {};

  const inner = (raw.content && typeof raw.content === 'object' && !Array.isArray(raw.content)) ?
    raw.content : raw;
  const theme = raw.theme || {};
  const images = inner.images || {};

  const gallery = Array.isArray(inner.gallery) && inner.gallery.length ?
    inner.gallery.map(g => (typeof g === 'string' ?
      { url: g, thumbnail: g, caption: '' } :
      { ...g, thumbnail: g.thumbnail || g.url || '' })) :
    Array.isArray(images.gallery) ?
    images.gallery.map(u => (typeof u === 'string' ?
      { url: u, thumbnail: u, caption: '' } :
      { ...u, thumbnail: u.thumbnail || u.url || '' })) :
    [];

  const normalized = {
    reviews_enabled:inner.reviews_enabled!==false,press_enabled:inner.press_enabled!==false,
    articles_enabled:inner.articles_enabled!==false,newsletter_enabled:inner.newsletter_enabled!==false,
    newsletter_url:inner.newsletter_url||'',
    theme,
    social_title: inner.seo_title || '',
    social_description: inner.seo_description || '',
    business_name: inner.business_name || inner.name || '',
    name: inner.business_name || inner.name || '',
    tagline: inner.tagline || '',
    about: inner.about || '',
    phone: inner.contact?.phone || inner.contact?.whatsapp || inner.phone || inner._brief?.phone || '',
    email: inner.contact?.email || inner.email || inner._brief?.email || '',
    address: inner.contact?.address || inner.address || inner.location || '',
    location: inner.location || inner.contact?.address || '',
    hero_image: images.hero || inner.hero_image || '',
    hero_image_url: images.hero || inner.hero_image_url || inner.hero_image || '',
    logo_url: images.logo || inner.logo_url || '',
    primary_color: inner.primary_color || theme.accent || '',
    images,
    gallery,
    services: normalizeServices(normalizeItemImages(inner.services||(templateId==='school-institution'?inner.programmes:null))),
    services_intro: inner.services_intro || '',
    booking_services: Array.isArray(inner.booking_services) ? inner.booking_services : [],
    menu: normalizeItemImages(inner.menu),
    products: normalizeItemImages(inner.products),
    rooms: normalizeItemImages(inner.rooms),
    amenities: Array.isArray(inner.amenities) ? inner.amenities : [],
    experiences: normalizeItemImages(inner.experiences),
    conference: normalizeItemImages(inner.conference || inner.conferencing || inner.venues),
    packages: Array.isArray(inner.packages) ? inner.packages : [],
    dining: (inner.dining && typeof inner.dining === 'object') ? inner.dining : null,
    about_image: inner.about_image || '',
    listings: normalizeItemImages(inner.listings),
    team: normalizeItemImages(inner.team),
    testimonials: inner.testimonials || [],
    reviews: Array.isArray(inner.reviews) ? inner.reviews : [],
    tracks: templateId==='creative-performer'&&Array.isArray(inner.tracks)?inner.tracks:[],
    press_mentions: Array.isArray(inner.press_mentions) ? inner.press_mentions : [],
    articles: Array.isArray(inner.articles) ? inner.articles : [],
    schoolFields: templateId==='school-institution'?inner:null,
    schoolStats: Array.isArray(inner.stats)?inner.stats:null,
    stats: inner.stats || [],
    events: inner.events || inner.schedule || [],
    hours: normalizeHours(inner.hours) || null,
    socials: inner.socials || {},
    seo: inner.seo || {},
    contact: inner.contact || {},
    map_embed_url: inner.map_embed_url || inner.contact?.map_embed_url || null,
    before_after: inner.before_after || [],
    credentials: inner.credentials || [],
    brands: inner.brands || [],
    clients: inner.clients || inner.partners || [],
    experience: Array.isArray(inner.experience) ? inner.experience : [],
    awards: normalizeItemImages(inner.awards),
    deal: inner.deal || null,
    badge: inner.badge || null,
    video_url: (typeof inner.video === 'string' ? inner.video : inner.video?.url) || inner.video_url || null,
    video: normalizeVideoObj(inner.video || (inner.video_url ? { url: inner.video_url } : null)),
    stat_1_number: inner.stat_1_number || '',
    stat_1_label: inner.stat_1_label || '',
    stat_2_number: inner.stat_2_number || '',
    stat_2_label: inner.stat_2_label || '',
    stat_3_number: inner.stat_3_number || '',
    stat_3_label: inner.stat_3_label || '',
    stat_4_number: inner.stat_4_number || '',
    stat_4_label: inner.stat_4_label || '',
    students_count: inner.students_count || '',
    pass_rate: inner.pass_rate || '',
    years_open: inner.years_open || '',
    staff_count: inner.staff_count || '',
  };

  if(inner._brief?.personalized_version===1){
    normalized._personalized=true;
    for(const k of ['hero_headline','hi_hero_headline','hero_eyebrow','hero_subtext'])if(typeof inner[k]==='string')normalized[k]=inner[k];
  }
  // hospitality-inn / lodge / hotel: layer in tenant-set text overrides
  if (HOSP_TEMPLATE_IDS.has(templateId)) {
    for (const _k of HOSP_TEXT_KEYS) {
      if (inner[_k] != null && inner[_k] !== '') normalized[_k] = inner[_k];
    }
  }

  if (GROCERY_TEMPLATE_IDS.has(templateId)) {
    for (const _k of GROCERY_EXTRA_KEYS) {
      if (inner[_k] != null && inner[_k] !== '') normalized[_k] = inner[_k];
    }
  }

  return normalized;
}

// --- DB QUERIES ---------------------------------------------------------------

async function getSiteBySlug(db, slug) {
  const r = await db.prepare('SELECT * FROM sites WHERE draft_subdomain = ? LIMIT 1').bind(slug).first();
  return r || null;
}

async function getSiteByDomain(db, domain) {
  const r = await db.prepare(`SELECT * FROM sites WHERE custom_domain=?1 AND custom_domain_status='active'
    UNION ALL SELECT s.* FROM sites s JOIN domains d ON d.site_id=s.id
      WHERE d.hostname=?1 AND d.verified=1 AND d.ssl_status='active' LIMIT 1`).bind(domain).first();
  return r || null;
}

async function checkPreviewToken(db, token, siteId) {
  const row = await db.prepare('SELECT site_id, expires_at, purpose FROM preview_tokens WHERE token = ?1 LIMIT 1').bind(token).first();
  if (!row) return false;
  if (row.site_id !== siteId) return false;
  if (row.expires_at < Math.floor(Date.now() / 1000)) return false;
  // purpose='demo' distinguishes a prospect-facing sales demo (minted by
  // us, no account behind it) from a real customer's own draft preview.
  // Both use the identical unauthenticated preview_token mechanism --
  // only the banner/CTA wording downstream needs to differ.
  return { valid: true, isDemo: row.purpose === 'demo' };
}

function render404() {
  return new Response(`<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><title>Not Found - websites.co.zw</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font-family:system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;background:#f5f5f5}
h1{font-size:4rem;margin:0;color:#1a1a2e}p{color:#666;margin:.5rem 0}a{color:#e94560;font-weight:600}</style>
</head><body><h1>404</h1><p>This website or preview is no longer available.</p><a href="https://wa.me/263791121374?text=I%20would%20like%20a%20new%20website%20preview">Request a new preview on WhatsApp &rarr;</a></body></html>`, { status: 404, headers: { 'Content-Type': 'text/html;charset=UTF-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex' } });
}

// =============================================================================
// HOSPITALITY-INN EXTRAS
// =============================================================================

const HOSP_ICONS = {
  wifi: '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/>',
  pool: '<path d="M2 12h20"/><path d="M2 17h20"/><path d="M6 12V5a2 2 0 0 1 4 0v12"/><path d="M14 12V5a2 2 0 0 1 4 0v12"/>',
  swim: '<path d="M2 12h20"/><path d="M2 17h20"/><path d="M6 12V5a2 2 0 0 1 4 0v12"/><path d="M14 12V5a2 2 0 0 1 4 0v12"/>',
  park: '<rect x="1" y="3" width="15" height="13" rx="2"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  breakfast: '<path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/>',
  restaurant: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  bar: '<path d="M8 22h8"/><path d="M12 11v11"/><path d="m19 3-7 8-7-8Z"/>',
  security: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  spa: '<path d="M12 22c4.97 0 9-4.03 9-9-4.97 0-9 4.03-9 9Z"/><path d="M12 22c0-4.97-4.03-9-9-9 0 4.97 4.03 9 9 9Z"/><path d="M12 13a8.5 8.5 0 0 0 4-7 8.5 8.5 0 0 0-4-3 8.5 8.5 0 0 0-4 3 8.5 8.5 0 0 0 4 7Z"/>',
  gym: '<path d="m6.5 6.5 11 11"/><path d="m21 21-1-1"/><path d="m3 3 1 1"/><path d="m18 22 4-4"/><path d="m2 6 4-4"/><path d="m3 10 7-7"/><path d="m14 21 7-7"/>',
  ac: '<path d="M2 12h20"/><path d="M4 8h16"/><path d="M6 16h12"/>',
  tv: '<rect width="20" height="15" x="2" y="3" rx="2"/><path d="m8 21 4-4 4 4"/>',
  laundry: '<path d="M3 6h3"/><path d="M17 6h.01"/><rect width="18" height="20" x="3" y="2" rx="2"/><circle cx="12" cy="13" r="5"/>',
  shuttle: '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><circle cx="16" cy="18" r="2"/>',
  garden: '<path d="M12 10a6 6 0 0 0-6-6c0 4 2 6 6 6Z"/><path d="M12 10a6 6 0 0 1 6-6c0 4-2 6-6 6Z"/><path d="M12 22V10"/>',
  fire: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  coffee: '<path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/>',
  pet: '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  default: '<path d="M20 6 9 17l-5-5"/>',
};

function hospIcon(name) {
  const k = String(name || '').toLowerCase();
  for (const key of Object.keys(HOSP_ICONS)) {
    if (key !== 'default' && k.indexOf(key) !== -1) return HOSP_ICONS[key];
  }
  return HOSP_ICONS.default;
}

function hospIconSvg(name, w) {
  const s = w || 20;
  return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${hospIcon(name)}</svg>`;
}

function hospStatus(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'limited' || s === 'few') return { cls: 'limited', label: 'Limited Availability', row: 'Limited' };
  if (s === 'booked' || s === 'full' || s === 'unavailable' || s === 'sold' || s === 'soldout')
    return { cls: 'booked', label: 'Fully Reserved', row: 'Booked' };
  return { cls: 'available', label: 'Available', row: 'Available' };
}

function hospWa(num, msg) {
  if (!num) return '#';
  return `https://wa.me/${num}?text=${encodeURIComponent(msg)}`;
}

const HOSP_ARROW = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>';
const HOSP_CHECK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
const HOSP_DOT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>';
const HOSP_BED = '<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 10v4"/><path d="M2 18h20"/></svg>';
const HOSP_BED_D = '<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 10v4"/><path d="M2 18h20"/></svg>';
const HOSP_USERS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';

function hospStrList(v) {
  if (Array.isArray(v)) return v.map(x => String(x)).filter(Boolean);
  if (typeof v === 'string') return v.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
  return [];
}

function hospPhotoStage(item, altBase, phHtml) {
  const raw = Array.isArray(item.photos) ? item.photos.filter(Boolean) : [];
  const photos = raw.length ? raw : ((item.photo || item.image) ? [item.photo || item.image] : []);
  if (!photos.length) return phHtml;
  if (photos.length === 1) {
    return `<img src="${esc(photos[0])}" alt="${esc(altBase)}" loading="lazy">`;
  }
  const slides = photos.map((u, i) =>
    `<img class="hosp-slide${i === 0 ? ' active' : ''}" src="${esc(u)}" alt="${esc(altBase + ' photo ' + (i + 1))}" loading="lazy">`
  ).join('');
  const dots = photos.map((_, i) =>
    `<span class="hosp-slide-dot${i === 0 ? ' active' : ''}"></span>`
  ).join('');
  return `<div class="hosp-slider" data-idx="0">${slides}<button type="button" class="hosp-slide-btn hosp-slide-prev" aria-label="Previous photo">&lsaquo;</button><button type="button" class="hosp-slide-btn hosp-slide-next" aria-label="Next photo">&rsaquo;</button><div class="hosp-slide-dots">${dots}</div></div>`;
}

function buildHospitalityExtras(c, site, config) {
  const extras = {};
  const cfgTokens = (config && config.extraTokens) || {};
  for (const [k, v] of Object.entries(cfgTokens)) extras[k] = v;

  const biz = c.business_name || c.name || '';
  const phone = c.phone || c.contact?.phone || '';
  const waRaw = (c.whatsapp || c.contact?.whatsapp || phone).replace(/\D/g, '');
  const waNum = waRaw.startsWith('263') ? waRaw : waRaw ? '263' + waRaw.replace(/^0/, '') : '';
  const waLink = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent('Hello ' + biz + ', I would like to make a booking.')}` : '#';
  extras.whatsapp_clean = waNum;
  extras.whatsapp_wa_link = waLink;

  const logo = c.logo_url || c.images?.logo || site.logo_url || '';
  const hero = c.hero_image_url || c.hero_image || c.images?.hero || site.hero_image_url || '';
  const address = c.address || c.location || c.contact?.address || '';
  const email = c.email || c.contact?.email || '';
  const fb = c.socials?.facebook || c.facebook_url || '';
  const ig = c.socials?.instagram || c.instagram_url || '';

  const rooms = Array.isArray(c.rooms) ? c.rooms : [];
  const amenities = Array.isArray(c.amenities) ? c.amenities : [];
  const conference = Array.isArray(c.conference) ? c.conference : [];
  const packages = Array.isArray(c.packages) ? c.packages : [];
  const experiences = Array.isArray(c.experiences) ? c.experiences : [];
  const gallery = Array.isArray(c.gallery) ? c.gallery : [];
  const testimonials = Array.isArray(c.testimonials) ? c.testimonials : [];
  const stats = Array.isArray(c.stats) ? c.stats : [];
  const dining = (c.dining && typeof c.dining === 'object') ? c.dining : null;
  const diningHi = dining ? (Array.isArray(dining.highlights) ? dining.highlights : []) : [];

  const t = b => (b ? 'true' : '');
  extras.has_logo = t(logo);
  extras.has_hero = t(hero);
  extras.has_whatsapp = t(waNum);
  extras.has_address = t(address);
  extras.has_phone = t(phone);
  extras.has_email = t(email);
  extras.has_map = t(address);
  extras.has_facebook = t(fb);
  extras.has_instagram = t(ig);
  extras.has_rooms = t(rooms.length);
  extras.has_multiple_rooms = t(rooms.length > 1);
  extras.has_amenities = t(amenities.length);
  extras.has_conference = t(conference.length);
  extras.has_packages = t(packages.length);
  extras.has_dining = t(dining && (dining.name || dining.description || diningHi.length || dining.image));
  extras.has_experiences = t(experiences.length);
  extras.has_gallery = t(gallery.length);
  extras.has_testimonials = t(testimonials.length);
  extras.has_about = t(c.about);
  extras.has_hours = t(c.hours);
  extras.has_menu = t(Array.isArray(c.menu) && c.menu.length > 0);

  const L = (key, def) => (c[key] != null && c[key] !== '' ? c[key] : def);
  extras.nav_rooms_label = L('nav_rooms_label', 'Rooms');
  extras.nav_about_label = L('nav_about_label', 'About');
  extras.nav_amenities_label = L('nav_amenities_label', 'Amenities');
  extras.nav_conference_label = L('nav_conference_label', 'Conferencing');
  extras.nav_packages_label = L('nav_packages_label', 'Packages');
  extras.nav_dining_label = L('nav_dining_label', 'Dining');
  extras.nav_gallery_label = L('nav_gallery_label', 'Gallery');
  extras.nav_reviews_label = L('nav_reviews_label', 'Reviews');
  extras.nav_contact_label = L('nav_contact_label', 'Contact');
  extras.nav_cta_label = L('nav_cta_label', (config && config.navCtaLabel) || 'Reserve');

  extras.hi_hero_headline = L('hero_headline', L('hi_hero_headline', cfgTokens.hi_hero_headline || 'Your Private Retreat'));
  extras.hi_hero_subtext = L('hero_subtext', L('hi_hero_subtext', c._personalized?'':cfgTokens.hi_hero_subtext || 'A calm, comfortable stay — book directly with us on WhatsApp.'));
  extras.hero_cta_label = L('hero_cta_label', 'Reserve Your Stay');
  extras.hero_secondary_label = L('hero_secondary_label', 'Explore Rooms');
  extras.scroll_label = 'Scroll';

  extras.about_eyebrow = L('about_eyebrow', 'Our Story');
  extras.about_heading = L('about_heading', biz ? ('Welcome to ' + biz) : 'Welcome');
  extras.about_text = c.about || '';

  extras.rooms_eyebrow = L('rooms_eyebrow', 'Accommodation');
  extras.rooms_heading = L('rooms_heading', 'Rooms & Suites');
  extras.amenities_eyebrow = L('amenities_eyebrow', 'The Property');
  extras.amenities_heading = L('amenities_heading', 'Amenities & Facilities');
  extras.conference_eyebrow = L('conference_eyebrow', 'Meetings & Events');
  extras.conference_heading = L('conference_heading', 'Conferencing & Venues');
  extras.packages_eyebrow = L('packages_eyebrow', 'Special Offers');
  extras.packages_heading = L('packages_heading', 'Packages & Deals');
  extras.dining_eyebrow = L('dining_eyebrow', 'Cuisine');
  extras.dining_name = (dining && dining.name) || L('dining_name', 'Dining');
  extras.dining_description = (dining && dining.description) || L('dining_description', '');
  extras.dining_cta_label = L('dining_cta_label', 'Enquire About Dining');
  extras.experiences_eyebrow = L('experiences_eyebrow', 'Experiences');
  extras.experiences_heading = L('experiences_heading', 'Things to Do');
  extras.gallery_eyebrow = L('gallery_eyebrow', 'Gallery');
  extras.gallery_heading = L('gallery_heading', 'A Visual Journey');
  extras.reviews_eyebrow = L('reviews_eyebrow', 'Guest Voices');
  extras.reviews_heading = L('reviews_heading', 'What Our Guests Say');
  extras.hours_eyebrow = 'Hours';
  extras.hours_heading = L('hours_heading', 'Reception & Check-In');
  extras.location_eyebrow = L('location_eyebrow', 'Find Us');
  extras.location_heading = L('location_heading', 'Getting Here');
  extras.location_cta_label = L('location_cta_label', 'Message Us');
  extras.cta_eyebrow = L('cta_eyebrow', 'Reserve Your Stay');
  extras.cta_heading = L('cta_heading', 'Ready to Book Your Stay?');
  extras.cta_button_label = L('cta_button_label', 'Reserve via WhatsApp');
  extras.sticky_label = L('sticky_label', 'Now Booking');
  extras.footer_nav_title = 'Navigate';
  extras.footer_contact_title = 'Contact';
  extras.footer_reserve_title = 'Reserve';

  const priceUnit = L('room_price_unit', '/ night');
  const subP = (txt, cls) => (txt ? `<p class="section-body ${cls || ''}">${esc(String(txt))}</p>` : '');
  extras.amenities_sub_html = subP(c.amenities_sub);
  extras.conference_sub_html = subP(c.conference_sub);
  extras.packages_sub_html = subP(c.packages_sub);
  extras.experiences_sub_html = subP(c.experiences_sub);
  extras.gallery_sub_html = subP(c.gallery_sub);
  extras.location_body_html = subP(c.location_body);
  extras.cta_body_html = c.cta_body ? `<p class="booking-cta-body">${esc(String(c.cta_body))}</p>` : '';
  extras.cta_note_html = c.cta_note ? `<p class="booking-cta-note">${esc(String(c.cta_note))}</p>` : '';

  extras.hero_location_html = address ?
    `<div class="hero-location"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>${esc(address)}</div>` :
    '';

  const aboutImg = c.about_image || hero || '';
  extras.about_image_html = aboutImg ?
    `<img src="${esc(aboutImg)}" alt="${esc(biz)}" loading="lazy">` :
    '';
  extras.about_stats_html = stats.length ?
    `<div class="stat-row">${stats.slice(0, 4).map(s =>
        `<div class="stat-item"><span class="stat-number">${esc(String(s.value ?? s.number ?? ''))}${esc(String(s.suffix || ''))}</span><span class="stat-label">${esc(s.label || '')}</span></div>`
      ).join('')}</div>` :
    '';

  const fr = extractFeatured(rooms);
  const sortedRooms = fr.sorted;
  const featured = sortedRooms[0];

  if (featured) {
    const st = hospStatus(featured.status);
    const name = featured.name || featured.title || 'Suite';
    const desc = featured.description || featured.body || '';
    const price = featured.price || '';
    const feats = hospStrList(featured.amenities || featured.features);
    const link = hospWa(waNum, `Hello ${biz}, I would like to book the ${name}.`);
    const photoEl = hospPhotoStage(featured, name, `<div class="suite-photo-ph">${HOSP_BED}</div>`);
    const detailRows = feats.map(f =>
      `<div class="suite-detail-row">${HOSP_CHECK}${esc(f)}</div>`).join('');
    const cta = st.cls === 'booked' ?
      `<span class="btn-reserve-dark booked-state">Currently Unavailable</span>` :
      `<a href="${esc(link)}" class="btn-reserve-dark" target="_blank" rel="noopener">Reserve This Room ${HOSP_ARROW}</a>`;
    const resourceId = featured.resource_id || featured.resourceId || featured.id || '';
    const bookTrigger = resourceId ?
      `<button type="button" class="wcz-book-trigger">Check availability &amp; book</button>` :
      '';
    extras.rooms_featured_html =
      `<div class="suite-editorial" data-resource-id="${esc(resourceId)}" data-room-name="${esc(name)}">
  <div class="suite-photo">${photoEl}</div>
  <div class="suite-info">
    <span class="label-eyebrow">${esc(L('featured_eyebrow', 'Featured'))}</span>
    <h2 class="suite-name">${esc(name)}</h2>
    ${desc ? `<p class="suite-desc">${esc(desc)}</p>` : ''}
    ${detailRows ? `<div class="suite-details">${detailRows}</div>` : ''}
    <div>
      ${price ? `<div class="suite-price-row"><span class="suite-price">${esc(price)}</span><span class="suite-price-unit">${esc(priceUnit)}</span></div>` : ''}
      <span class="suite-status ${st.cls}">${st.label}</span>
    </div>
    ${cta}
    ${bookTrigger}
  </div>
</div>`;
  } else {
    extras.rooms_featured_html = '';
  }

  extras.rooms_collection_html = sortedRooms.slice(1).map((room, i) => {
    const st = hospStatus(room.status);
    const name = room.name || room.title || 'Room';
    const desc = room.description || room.body || '';
    const price = room.price || '';
    const tag = room.tag || room.category || room.badge || '';
    const feats = hospStrList(room.amenities || room.features);
    const link = hospWa(waNum, `Hello ${biz}, I would like to book the ${name}.`);
    const reverse = (i % 2 === 1) ? ' row-reverse' : '';
    const photoEl = hospPhotoStage(room, name, `<div class="room-row-photo-ph">${HOSP_BED_D}</div>`);
    const featRows = feats.map(f =>
      `<div class="room-feature-item">${HOSP_DOT}${esc(f)}</div>`).join('');
    const cta = st.cls === 'booked' ?
      `<span class="btn-reserve-outline disabled">Currently Unavailable</span>` :
      `<a href="${esc(link)}" class="btn-reserve-outline" target="_blank" rel="noopener">Reserve Stay ${HOSP_ARROW}</a>`;
    const resourceId = room.resource_id || room.resourceId || room.id || '';
    const bookTrigger = resourceId ?
      `<button type="button" class="wcz-book-trigger">Check availability &amp; book</button>` :
      '';
    return `<div class="room-row${reverse} reveal" data-resource-id="${esc(resourceId)}" data-room-name="${esc(name)}">
  <div class="room-row-photo">${photoEl}<span class="room-row-status ${st.cls}">${st.row}</span></div>
  <div class="room-row-info">
    ${tag ? `<span class="label-eyebrow">${esc(tag)}</span>` : ''}
    <h3 class="room-row-name">${esc(name)}</h3>
    ${desc ? `<p class="room-row-desc">${esc(desc)}</p>` : ''}
    ${featRows ? `<div class="room-row-features">${featRows}</div>` : ''}
    ${price ? `<div class="room-row-price"><span class="room-price-fig">${esc(price)}</span><span class="room-price-unit">${esc(priceUnit)}</span></div>` : ''}
    ${cta}
    ${bookTrigger}
  </div>
</div>`;
  }).join('');

  extras.amenities_cards_html = amenities.map((a, i) => {
    const name = a.name || a.title || '';
    const desc = a.description || a.body || a.desc || '';
    return `<div class="amenity-card reveal reveal-delay-${i % 6}">
  <div class="amenity-icon">${hospIconSvg(name)}</div>
  <div class="amenity-name">${esc(name)}</div>
  ${desc ? `<div class="amenity-desc">${esc(desc)}</div>` : ''}
</div>`;
  }).join('');

  extras.conference_cards_html = conference.map(v => {
    const name = v.name || v.title || 'Venue';
    const desc = v.description || v.body || '';
    const price = v.price || '';
    const unit = v.price_unit || L('venue_price_unit', '/ day');
    const feats = hospStrList(v.features || v.amenities);
    const link = hospWa(waNum, `Hello ${biz}, I would like to enquire about the ${name} venue.`);
    let capStr = '';
    if (v.capacity != null && v.capacity !== '') {
      capStr = (typeof v.capacity === 'number') ? `Up to ${v.capacity} guests` : String(v.capacity);
    }
    const photoEl = hospPhotoStage(v, name, `<div class="venue-photo-ph">${hospIconSvg('users', 40)}</div>`);
    const capEl = capStr ? `<span class="venue-cap">${HOSP_USERS}${esc(capStr)}</span>` : '';
    const chips = feats.map(f => `<span class="venue-chip">${HOSP_CHECK}${esc(f)}</span>`).join('');
    return `<div class="venue-card reveal">
  <div class="venue-photo">${photoEl}${capEl}</div>
  <div class="venue-body">
    <div class="venue-name">${esc(name)}</div>
    ${desc ? `<p class="venue-desc">${esc(desc)}</p>` : ''}
    ${chips ? `<div class="venue-features">${chips}</div>` : ''}
    <div class="venue-footer">
      ${price ? `<div class="venue-price"><span class="venue-price-fig">${esc(price)}</span><span class="venue-price-unit">${esc(unit)}</span></div>` : '<span></span>'}
      <a href="${esc(link)}" class="btn-reserve-outline" target="_blank" rel="noopener">Enquire ${HOSP_ARROW}</a>
    </div>
  </div>
</div>`;
  }).join('');

  extras.packages_cards_html = packages.map(p => {
    const name = p.name || p.title || 'Package';
    const price = p.price || '';
    const unit = p.price_unit || p.unit || p.duration || '';
    const desc = p.description || p.body || '';
    const tag = p.tag || p.badge || '';
    const isFeat = p.featured === true || /featured|popular|best/i.test(String(tag));
    const inc = hospStrList(p.includes || p.features);
    const link = hospWa(waNum, `Hello ${biz}, I would like to book the ${name} package.`);
    const incEl = inc.map(it => `<div class="package-inc-item">${HOSP_CHECK}${esc(it)}</div>`).join('');
    return `<div class="package-card${isFeat ? ' featured' : ''} reveal">
  ${tag ? `<span class="package-tag">${esc(tag)}</span>` : ''}
  <div class="package-name">${esc(name)}</div>
  ${price ? `<div class="package-price-row"><span class="package-price">${esc(price)}</span>${unit ? `<span class="package-unit">${esc(unit)}</span>` : ''}</div>` : ''}
  ${desc ? `<p class="package-desc">${esc(desc)}</p>` : ''}
  ${incEl ? `<div class="package-includes">${incEl}</div>` : ''}
  <a href="${esc(link)}" class="package-cta" target="_blank" rel="noopener">Book This Package</a>
</div>`;
  }).join('');

  if (dining) {
    const di = dining.image || dining.photo || '';
    const di2 = dining.image_2 || dining.accent_image || dining.image2 || '';
    extras.dining_images_html =
      (di ? `<div class="dining-main-img"><img src="${esc(di)}" alt="${esc(extras.dining_name)}" loading="lazy"></div>` :
        `<div class="dining-main-ph"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--ink-3)" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg></div>`) +
      (di2 ? `<div class="dining-accent-img"><img src="${esc(di2)}" alt="Dining detail" loading="lazy"></div>` : '');
    extras.dining_highlights_html = diningHi.length ?
      `<div class="dining-highlight">${diningHi.map(h =>
          `<div class="dining-item"><div class="dining-item-name">${esc(h.name || h.title || '')}</div>${(h.description || h.body) ? `<div class="dining-item-desc">${esc(h.description || h.body)}</div>` : ''}</div>`
        ).join('')}</div>` :
      '';
  } else {
    extras.dining_images_html = '';
    extras.dining_highlights_html = '';
  }

  extras.experiences_cards_html = experiences.map((e, i) => {
    const name = e.name || e.title || '';
    const desc = e.description || e.body || '';
    const img = e.image || e.photo || '';
    return `<div class="experience-card reveal reveal-delay-${i % 4}">
  <div class="experience-card-img">${img ? `<img src="${esc(img)}" alt="${esc(name)}" loading="lazy">` : ''}</div>
  <div class="experience-card-body">
    <div class="experience-card-name">${esc(name)}</div>
    ${desc ? `<div class="experience-card-desc">${esc(desc)}</div>` : ''}
  </div>
</div>`;
  }).join('');

  const video = (c.video && typeof c.video === 'object' && (c.video.embedUrl || c.video.url)) ? c.video : null;
  extras.has_video = t(video);
  extras.nav_video_label = L('nav_video_label', 'Film');
  if (video) {
    const vLabel = video.label || 'Our Story';
    const vHeading = video.heading || 'Experience the Property';
    const vTitle = video.title || '';
    const vSubtitle = video.subtitle || '';
    const vBody = video.body || '';
    const vRuntime = video.runtime || '';
    const vThumb = video.thumbnail || hero || '';
    const vType = video.embedType || 'unknown';
    const vSrc = video.embedUrl || video.url || '';

    extras.video_eyebrow = esc(vLabel);
    extras.video_heading = esc(vHeading);
    extras.video_title_html = vTitle ? `<h3 class="video-title">${esc(vTitle)}</h3>` : '';
    extras.video_subtitle_html = vSubtitle ? `<p class="video-subtitle">${esc(vSubtitle)}</p>` : '';
    extras.video_body_html = vBody ? `<p class="video-body">${esc(vBody)}</p>` : '';
    extras.video_runtime_html = vRuntime ? `<span class="video-runtime">${esc(vRuntime)}</span>` : '';

    const thumbEl = vThumb ?
      `<img src="${esc(vThumb)}" alt="${esc(vTitle || biz)}" loading="lazy">` :
      `<div class="video-stage-ph"></div>`;

    extras.video_stage_html =
      `<div class="video-stage" data-src="${esc(vSrc)}" data-type="${esc(vType)}" role="button" tabindex="0" aria-label="Play video">
  ${thumbEl}
  <button class="video-play-btn" type="button" tabindex="-1" aria-hidden="true">
    <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
  </button>
</div>`;
  } else {
    extras.video_eyebrow = '';
    extras.video_heading = '';
    extras.video_title_html = '';
    extras.video_subtitle_html = '';
    extras.video_body_html = '';
    extras.video_runtime_html = '';
    extras.video_stage_html = '';
  }

  extras.gallery_items_html = gallery.map(g => {
    const url = (typeof g === 'string') ? g : (g.url || g.image || g.src || '');
    if (!url) return '';
    return `<div class="gallery-item" data-src="${esc(url)}"><img src="${esc(url)}" alt="${esc((typeof g === 'object' && g.caption) || 'Gallery')}" loading="lazy"></div>`;
  }).filter(Boolean).join('');

  const STAR = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>';
  extras.testimonials_cards_html = testimonials.map((r, i) => {
    const name = r.name || r.author || '';
    const text = r.text || r.quote || r.review || '';
    const role = r.role || r.position || '';
    const photo = r.photo || r.avatar || '';
    const rating = Math.max(1, Math.min(5, parseInt(r.rating, 10) || 5));
    const stars = STAR.repeat(rating);
    const av = photo ?
      `<div class="review-avatar"><img src="${esc(photo)}" alt="${esc(name)}" loading="lazy"></div>` :
      `<div class="review-avatar-init">${esc((name || '?').charAt(0).toUpperCase())}</div>`;
    return `<div class="review-card reveal reveal-delay-${i % 3}">
  <svg class="review-quote-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/></svg>
  <div class="review-stars">${stars}</div>
  <p class="review-text">"${esc(text)}"</p>
  <div class="review-author">${av}<div><div class="review-name">${esc(name)}</div>${role ? `<div class="review-role">${esc(role)}</div>` : ''}</div></div>
</div>`;
  }).join('');

  extras.hours_rows_html = buildHospHoursHtml(c.hours);

  const det = [];
  if (address) det.push(`<div class="location-detail"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg><span>${esc(address)}</span></div>`);
  if (phone) det.push(`<div class="location-detail"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.6 1.24h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L7.91 9a16 16 0 0 0 6 6l1.09-1.09a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 21.73 16l.2.92z"/></svg><a href="tel:${esc(phone)}">${esc(phone)}</a></div>`);
  if (email) det.push(`<div class="location-detail"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg><a href="mailto:${esc(email)}">${esc(email)}</a></div>`);
  extras.location_details_html = det.join('');
  extras.location_map_html = address ?
    `<div class="location-directions"><a href="${esc(buildDirectionsHref(address))}" class="btn-reserve-outline" target="_blank" rel="noopener">Get Directions ${HOSP_ARROW}</a></div>` :
    `<div class="location-map-ph"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg></div>`;

  extras.cta_bg_html = hero ? `<div class="booking-cta-bg" style="background-image: url('${esc(hero)}');"></div>` : '';

  const social = [];
  if (fb) social.push(`<a href="${esc(fb)}" target="_blank" rel="noopener" aria-label="Facebook"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg></a>`);
  if (ig) social.push(`<a href="${esc(ig)}" target="_blank" rel="noopener" aria-label="Instagram"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg></a>`);
  if (waNum) social.push(`<a href="${esc(waLink)}" target="_blank" rel="noopener" aria-label="WhatsApp"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347"/></svg></a>`);
  extras.footer_social_html = social.join('');

  const fc = [];
  if (phone) fc.push(`<div class="footer-contact-item"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.6 1.24h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L7.91 9a16 16 0 0 0 6 6l1.09-1.09a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 21.73 16l.2.92z"/></svg><a href="tel:${esc(phone)}">${esc(phone)}</a></div>`);
  if (email) fc.push(`<div class="footer-contact-item"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg><a href="mailto:${esc(email)}">${esc(email)}</a></div>`);
  if (address) fc.push(`<div class="footer-contact-item"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg><span>${esc(address)}</span></div>`);
  extras.footer_contact_html = fc.join('');

  const fr2 = [`<a href="${esc(waLink)}" target="_blank" rel="noopener">Book via WhatsApp</a>`];
  if (phone) fr2.push(`<a href="tel:${esc(phone)}">Call to Reserve</a>`);
  if (email) fr2.push(`<a href="mailto:${esc(email)}">Email Enquiry</a>`);
  extras.footer_reserve_html = fr2.join('');

  return extras;
}

function buildHospHoursHtml(hours) {
  const h = normalizeHours(hours);
  if (!h || typeof h === 'string') return '';
  const order = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const labels = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
  const today = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date().getDay()];
  return order.map(d => {
    const slot = h[d];
    if (!slot || typeof slot !== 'object') return null;
    const isToday = d === today;
    const time = slot.closed ? 'Closed' : `${slot.open || '?'} - ${slot.close || '?'}`;
    return `<div class="hours-row${isToday ? ' today' : ''}"><span class="hours-day">${labels[d]}${isToday ? '<span class="today-pill">Today</span>' : ''}</span><span class="hours-time">${esc(time)}</span></div>`;
  }).filter(Boolean).join('');
}

// Performer Studio uses the existing premium template ID, content and commerce modules.
function artistURL(value) {
  try {
    const u = new URL(value);
    return u.protocol==='https:' && !u.username && !u.password ? u.href : '';
  } catch { return ''; }
}
function artistModel(c, url, preview) {
  const a=c.theme.artist, e=esc;
  const data=x=>Array.isArray(x)?x.filter(Boolean):[];
  const tracks=c.theme.musicEnabled===false?[]:data(c.tracks).map(t=>typeof t==='string'?{url:t}:t)
    .filter(t=>t.authorized!==false&&musicLink(t.url)&&artistURL(t.url)).sort((x,y)=>Number(!!y.featured)-Number(!!x.featured));
  const shows=data(c.events).filter(x=>x.title||x.name).sort((x,y)=>String(x.date).localeCompare(String(y.date)));
  const today=new Date(Date.now()+7200000).toISOString().slice(0,10);
  const next=shows.filter(x=>!x.date||x.date>=today);
  const past=shows.filter(x=>x.date&&x.date<today&&x.status!=='Cancelled').reverse();
  const assets=data(a.assets).filter(x=>artistURL(x.url));
  const videos=data(a.videos).filter(x=>artistURL(x.url));
  const press=c.press_enabled===false?[]:data(c.press_mentions);
  const lang='';
  const query=new URLSearchParams();
  if(preview) for(const k of ['preview_token','editor_draft','appearance'])if(url.searchParams.has(k))query.set(k,url.searchParams.get(k));

  const path=p=>e(p+(query.size?'?'+query:''));
  const name=e(c.business_name), intro=e(a[lang]||a.short||c.about||c.tagline);
  const meta=[a.genre,c.location,a.management].filter(Boolean).map(e).join(' · ');
  const link=(u,label)=>artistURL(u)?`<a href="${e(artistURL(u))}" target="_blank" rel="noopener noreferrer">${e(label)} ↗</a>`:e(label);
  const photo=(src,alt)=>artistURL(src)?`<img loading="lazy" src="${e(artistURL(src))}" alt="${e(alt)}">`:'';
  const card=(title,body,img='')=>`<article>${img}<h3>${e(title)}</h3>${body}</article>`;
  const group=(title,body,grid=false)=>body?`<section class="record"><h2>${e(title)}</h2><div class="${grid?'sleeves':'notes'}">${body}</div></section>`:'';
  const lines=s=>e(s).replace(/\n/g,'<br>');
  const smart=t=>t.id?`<button data-smart="${e(t.id)}">Copy release link</button>`:'';
  const release=t=>card(t.title||'Release',`<p>${[t.date,t.subtitle,t.producer].filter(Boolean).map(e).join(' · ')}</p>${link(t.url,'Listen')} ${smart(t)} ${['Spotify','Apple Music','Audiomack','Boomplay','SoundCloud','YouTube','Buy','Pre-save'].map(k=>t[k]?link(t[k],k):'').join(' ')}${t.lyrics?`<details><summary>Lyrics</summary>${lines(t.lyrics)}</details>`:''}`,photo(t.cover,t.title));
  const show=(x,old)=>card(x.title||x.name,`<p>${[x.date,x.venue,x.city,x.description,!old&&x.price,!old&&x.status].filter(Boolean).map(e).join(' · ')}</p>${old||x.status==='Cancelled'?'':(x.tickets&&x.status!=='Sold out'?link(x.tickets,'Buy tickets'):'')+' '+(x.map?link(x.map,'Directions'):'')}`,photo(x.poster,x.title));
  const history=group('Performance history',past.map(x=>show(x,true)).join(''),true);
  const coverage=group('In the press',press.map(x=>card(x.outlet,link(x.url,x.title||x.date||x.outlet))).join(''));
  const icon=kind=>{
    const paths={
      instagram:'<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".6"/>',
      facebook:'<path fill="currentColor" stroke="none" d="M14 22v-9h3l.6-3.6H14v-2c0-1 .3-1.8 1.8-1.8H18V2.3L15 2c-3.1 0-5 1.9-5 5v2.4H7V13h3v9z"/>',
      audiomack:'<path d="M2 14v-3m4 6V7m4 13V4m4 13V9m4 6v-5m4 4v-2"/>',
      disc:'<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/><path d="M5 12a7 7 0 0 1 7-7m7 7a7 7 0 0 1-7 7"/>',
      play:'<path fill="currentColor" d="M7 4l12 8-12 8z"/>'
    };
    return `<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">${paths[kind]||paths.disc}</svg>`;
  };
  const films=group('Watch',videos.map(x=>{
    const media=musicLink(x.url);
    const yt=media?.provider==='YouTube',id=yt&&media.src.match(/embed\/([\w-]{11})\?/);
    const label=yt?'YouTube':/^(www\.)?tiktok\.com$/.test(new URL(x.url).hostname)?'TikTok':'Video';
    const poster=artistURL(x.cover)||(id?'https://i.ytimg.com/vi/'+id[1]+'/hqdefault.jpg':c.hero_image_url);
    const watch=`<a class="poster" href="${e(artistURL(x.url))}" target="_blank" rel="noopener" ${yt?'data-embed="'+e(media.src)+'"':''} aria-label="Play video · ${e(x.title)}">${photo(poster,x.title)}<span>${icon('play')}</span><b>${label}</b></a>`;
    return `<article class="film">${watch}<h3>${e(x.title)}</h3>${link(x.url,'Watch on '+label)}</article>`;
  }).join(''),true);
  const files=group('Press assets',assets.map(x=>card(x.title,`<p>${e(x.credit)}</p>${link(x.url,'Open original')}`,x.kind==='Photo'?photo(x.url,x.title):'')).join(''),true);
  const credits=String(a.highlights||'').split(/\n/).filter(x=>x.trim()).map(line=>{
    const hit=line.match(/^[“"](.+?)[”"]\s+(.*)$/);
    const t=hit&&tracks.find(t=>t.title?.toLowerCase()===hit[1].toLowerCase());
    return `<div class="credit">${icon('disc')}<div><strong>${e(hit?hit[1]:line)}</strong>${hit?'<span>'+e(hit[2])+'</span>':''}</div>${t?link(t.url,'Listen'):''}</div>`;
  }).join('');
  const notes=[],metrics=[];
  for(const line of String(a.stats||'').split(/[·\n]/).filter(x=>x.trim())){
    const hit=line.trim().match(/^([\d,.]+[kKmM+]*?)\s+([\w ]+?)(?:\s+(followers|listeners|streams|views|subscribers))(?=\s|$|\.)(.*)$/i);
    if(!hit){notes.push(line);continue}
    metrics.push(`<div class="metric">${icon(hit[2].toLowerCase())}<strong>${e(hit[1])}</strong><span>${e(hit[2]+' '+hit[3])}</span></div>`);
    if(hit[4].trim())notes.push(hit[2]+' '+hit[3]+' counted '+hit[4].trim());
  }
  if(a.stats&&a.asof)notes.push('As of '+a.asof);
  const highlights=group('Career highlights',credits?'<div class="credits">'+credits+'</div>':'')+
    group('Audience',(metrics.length?'<div class="metrics">'+metrics.join('')+'</div>':'')+notes.map(n=>'<p class="stat-note">'+e(n)+'</p>').join(''));
  const bio=[a[lang]||a.short||c.about,a.medium,a.full].filter(Boolean).map((s,i)=>`<article><p>${lines(s)}</p><button type="button" data-copy>Copy biography ${i+1}</button></article>`).join('');
  const email=/^[\w.+-]+@[\w.-]+\.[a-z]+$/i.test(a.email||c.email)?a.email||c.email:'';
  const phone=String(a.whatsapp||c.phone||'').replace(/\D/g,'').replace(/^0/,'263');
  const wa=/^\d{8,15}$/.test(phone)?'https://wa.me/'+phone:'';
  const contacts=group('Bookings & management',[e(a.management),email?`<a href="mailto:${e(email)}">${e(email)}</a>`:'',wa?link(wa,'WhatsApp'):'',...Object.entries(c.socials||{}).map(([k,v])=>artistURL(v)?link(v,k):'')].filter(Boolean).join(' · '));
  const booking=`<form id="artist-request" data-wa="${wa}" data-mail="${e(email)}">
  ${['Organiser','Company','Email','WhatsApp','Event type','Date','City and country','Venue','Attendance','Duration','Budget','Travel and accommodation'].map(k=>`<label>${k}<input name="${k}" maxlength="240" type="${k==='Email'?'email':k==='Date'?'date':'text'}" ${['Organiser','Email','Date','Event type'].includes(k)?'required':''}></label>`).join('')}
  <p>Only share details needed for this enquiry. By sending, you agree to be contacted about this event.</p>
  <button ${preview?'disabled':''}>${preview?'Preview only':'Send enquiry'}</button><output role="status"></output></form>`;
  const selected=tracks.find(t=>t.id&&t.id===url.searchParams.get('release'));
  const profile=group('Biography',bio)+highlights;
  const epk=profile+group('Selected music',tracks.slice(0,3).map(release).join(''),true)+films+history+coverage+files+contacts;
  const quick=`<p>${intro}</p>`+group('Highlights',lines(String(a.highlights||'').slice(0,260)))+(tracks.length?link(tracks[0].url,tracks[0].title||'Listen'):'')+contacts;
  const pages={'/':'Home','/about':'Bio',...(tracks.length?{'/music':'Music'}:{}),...(shows.length?{'/tour':'Tour'}:{}),...(films||c.gallery?.length?{'/videos':'Media'}:{}),'/shop':'Shop','/book':'Bookings',...(a.visibility==='Off'?{}:{'/epk':'EPK','/press':'Press'})};
  const local=x=>x;
  return {lang,local,a:{...a,portrait:c.hero_image_url},selected,tracks,next,past,assets,meta,profile,epk,quick,name,intro,contacts,pages,path,photo,group,release,show,films,files,coverage,history,booking,wa,highlights};
}

async function artistSamples(m,cache){
  const list=new Map();
  for(const t of m.tracks){
    const id=new URL(t.url).searchParams.get('i');
    if(musicLink(t.url).provider==='Apple Music'&&/^\d{1,16}$/.test(id)&&list.size<30)list.set(id,t);
  }
  if(!list.size)return;
  const ids=[...list.keys()].join(','),key='artist/catalog/'+ids;
  let rows=[];
  try{
    const saved=await cache?.get(key);
    if(saved)rows=await saved.json();
    if(!saved||Date.now()-saved.uploaded.getTime()>86400000){
      const r=await fetch('https://itunes.apple.com/lookup?id='+ids,{signal:AbortSignal.timeout(2200)});
      const data=(await r.json()).results;
      if(data?.length){
        rows=data.map(({trackId,artworkUrl100,releaseDate,previewUrl})=>({trackId,artworkUrl100,releaseDate,previewUrl}));
        await cache?.put(key,JSON.stringify(rows));
      }
    }
  }catch{}
  for(const x of rows){
    const t=list.get(String(x.trackId));
    if(!t)continue;
    t.cover=artistURL(t.cover)||artistURL(x.artworkUrl100).replace('100x100bb','600x600bb');
    t.date=t.date||String(x.releaseDate||'').slice(0,4);
    t.sample=artistURL(t.sample)||artistURL(x.previewUrl);
  }
}

function artistDeck(m,c,route){
  const songs=m.selected?[m.selected]:m.tracks;
  if(!songs.length)return '';
  const video=t=>musicLink(t.url).src.match(/youtube-nocookie.com\/embed\/([\w-]{11})\?/i)?.[1];
  const art=t=>artistURL(t.cover)||(video(t)?'https://i.ytimg.com/vi/'+video(t)+'/hqdefault.jpg':artistURL(c.hero_image_url));
  const first=songs.find(t=>artistURL(t.sample))||songs[0];
  const tiles=songs.map(t=>{
    const x=musicLink(t.url), i=m.tracks.indexOf(t);
    return `<article><button class="cut" data-release="${i}" data-audio="${esc(artistURL(t.sample))}" data-frame="${esc(x.src)}" data-height="${x.height}" data-provider="${esc(x.provider)}">
      <span>${m.photo(art(t),t.title)}<i>▶</i></span>
      <strong>${esc(t.title||x.provider)}</strong></button>
      <a target="_blank" rel="noopener" href="${esc(t.url)}">${esc(x.provider)} ↗</a> ${esc(t.date)}
      ${route==='/music'&& (t.lyrics||t.id||t.producer||t.subtitle||t.Buy||t.Spotify||t['Apple Music'])?'<details><summary>Credits & links</summary>'+m.release({...t,cover:''})+'</details>':''}</article>`;
  }).join('');
  return `<section id="listen"><small>01 / ${m.name}</small><h2>${m.selected?'Selected release':route==='/music'?'Discography':'On rotation'}</h2>
  <div class="deck" data-first="${songs.indexOf(first)}">
    <div class="screen">${m.photo(art(first),first.title)}</div>
    <div class="mix"><small aria-live="polite"></small><h3></h3>
    <audio preload="none"></audio><div class="scrub"><input aria-label="Seek preview" type="range" min="0" max="1000" value="0"><output>0:00</output></div>
    <div class="keys"><button aria-label="Previous track">Prev</button><button class="spin">Play</button><button aria-label="Next track">Next</button></div>
    <a target="_blank" rel="noopener"></a></div></div><div class="cuts">${tiles}</div></section>`;
}

function artistPage(html,c,m,route,preview,extras){
  const {a,path,name,intro,meta,pages,photo,group}=m;
  const skin=['Velvet','Pulse'].includes(a.style)?a.style:'Stage';
  const action=(p,label)=>`<a class="artist-action" href="${path(p)}">${esc(m.local(label))}</a>`;
  const local=m.local;
  const previews=(Array.isArray(a.merch)?a.merch:[]).filter(x=>x?.name&&Number(x.price)>0&&Number.isFinite(Number(x.price)));
  const stocked=extras.music_products_html&&!extras.music_products_html.includes('wcz-prod-empty');
  const nav=Object.entries(pages).filter(([p])=>p!=='/press'&&(p!=='/shop'||stocked||previews.length)).map(([p,v])=>`<a href="${path(p)}" ${p===route?'aria-current="page"':''}>${p==='/shop'?'Merch':local(v)}</a>`).join('');
  const photos=(c.gallery||[]).filter(x=>artistURL(x.url||x.thumbnail));
  const gallery=photos.length?`<section class="record"><small>Photo journal / ${photos.length} images</small><div class="strip ${route==='/videos'?'wall':''}" data-album>${photos.map(x=>`<a href="${esc(artistURL(x.url||x.thumbnail))}">${photo(x.url||x.thumbnail,x.caption||c.business_name)}</a>`).join('')}</div></section>`:'';
  const merch=previews.length?`<section class="record collection"><small>${name} / Merch</small><h2>${esc(a.collection||'Coming soon')}</h2>
    <p>Preview the designs. Orders are not open yet.</p><div class="pieces">${previews.map(item=>{
      const views=[item.front,item.back].filter(u=>artistURL(u));
      const symbol=item.kind==='Hoodie'?'<path d="M31 29Q25 7 50 6Q75 7 69 29L84 38L96 84L82 89L72 59V94H28V59L18 89L4 84L16 38Z M31 29L50 41L69 29M45 38V55M55 38V55M34 78L40 66H60L66 78Z"/>':'<path d="M34 12Q50 26 66 12L95 30L82 53L72 47V90H28V47L18 53L5 30Z M34 12Q50 37 66 12"/>';
      const placeholder=item.kind?`<div class="fashion-icon"><svg viewBox="0 0 100 100" aria-hidden="true" width="70" height="70" fill="none" stroke="currentColor" stroke-width="2">${symbol}</svg></div>`:'';
      return `<article>${views.length?'':placeholder}<div class="views" data-album>${views.map((u,i)=>`<a href="${esc(artistURL(u))}">${photo(u,item.name+(i?' · Back':''))}${views.length>1?'<span>'+(i?'Back':'Front')+'</span>':''}</a>`).join('')}</div>
      <small>Coming soon</small><h3>${esc(item.name)}</h3><strong>US$${Number(item.price).toFixed(2)}</strong><p>${esc(item.description)}</p></article>`;
    }).join('')}</div>${route==='/'?action('/shop','View merch'):''}</section>`:'';
  const tour=group('Upcoming shows',m.next.map(x=>m.show(x,false)).join(''),true);
  const listen=['/','/music'].includes(route)?artistDeck(m,c,route):'';
  const store=merch+(stocked?`<section id="shop">${extras.music_products_html}</section>`:route==='/shop'&&!merch?action('/','Back home'):'');
  const press=m.coverage+m.files+(m.assets.some(x=>x.url.startsWith('https://assets.websites.co.zw/sites/'))?action('/press.zip','Download photos ZIP'):'');
  const downloads=`<div class="artist-tools">${action('/epk.pdf','Full PDF')}${action('/quick.pdf','One-page PDF')}${action('/press','Press assets')}${preview||a.visibility==='Protected'?'':'<button data-share>'+local('Share EPK')+'</button>'+action('/epk.svg','QR code')}</div>`;
  const film=m.tracks.find(t=>musicLink(t.url).provider==='YouTube');
  const clip=film&&musicLink(film.url).src.match(/embed\/([\w-]{11})\?/);
  const spotlight=clip?`<a class="premiere" href="${esc(film.url)}" target="_blank" rel="noopener"><img loading="lazy" src="https://i.ytimg.com/vi/${clip[1]}/hqdefault.jpg" alt=""><span><small>Official video</small><b>${esc(film.title)}</b>▶ Watch on YouTube</span></a>`:'';
  const story=intro?`<section class="story">${photo(photos[0]?.url,c.business_name)}<div><small>Behind the music</small><p>${intro}</p><a href="${path('/about')}">Read biography ↗</a></div></section>`:'';
  const booking=`<section class="booking"><small>Clubs • Universities • Festivals</small><h2>Book ${name}</h2>${action('/book','Booking enquiry ↗')} ${m.wa?'<a href="'+m.wa+'">WhatsApp ↗</a>':''}</section>`;
  const parts={Music:listen,Video:spotlight,Gallery:gallery,Profile:story,Shows:tour+m.history,Highlights:m.highlights,Booking:booking};
  const order=skin==='Velvet'?['Profile','Music','Gallery','Video','Highlights','Shows','Booking']:skin==='Pulse'?['Video','Music','Shows','Gallery','Profile','Highlights','Booking']:Object.keys(parts);
  const home=order.sort((x,y)=>Number(y===a.firstSection)-Number(x===a.firstSection)).filter(k=>a['hide'+k]!==true).map(k=>parts[k]).join('')+
    (extras.show_reviews_section?String(extras.reviews_section_html||'').replaceAll('Client Reviews','Fan Reviews'):'')+
    (extras.show_newsletter_section?extras.newsletter_signup_html:'')+store;
  const body={
    '/':home,'/music':listen+(m.selected?action('/music','All music'):''),
    '/videos':m.films+gallery,'/about':m.profile+m.coverage,'/tour':tour+m.history,
    '/book':m.contacts+m.booking,'/shop':store,'/press':press,'/epk':downloads+listen+m.epk
  }[route];
  const title=route==='/'?name:route==='/shop'?'Merch':local(route==='/epk'?'Electronic press kit':pages[route]);
  const art=photo(a.artwork||c.hero_image_url,c.business_name);
  const video=route==='/'&&artistURL(a.movie)?`<video muted loop playsinline preload="none" poster="${esc(artistURL(c.hero_image_url))}" controls src="${esc(artistURL(a.movie))}"></video>`:'';
  const promo=artistURL(a.promo)&&a.promoLabel?`<a href="${esc(a.promo)}">${esc(a.promoLabel)} ↗</a>`:'';
  const focus=Object.keys(pages).find(p=>pages[p]===a.focus&&(p!=='/shop'||stocked));
  const secondary=promo||(focus&&focus!='/book'?`<a href="${path(focus)}">${pages[focus]}</a>`:'');
  const hero=`<div class="headline">${video||art.replace('loading="lazy"','fetchpriority="high"')}<div><small>${meta}</small><h1>${skin==='Stage'&&name.split(' ').length===2?name.replace(' ','<wbr> '):name}</h1>
    <div class="hero-links">${action('/book','Book '+c.business_name)} ${secondary} ${pages['/epk']&&focus!=='/epk'?'<a href="'+path('/epk')+'">Press kit ↗</a>':''}</div></div></div>`;
  const markup=`<div class="artist ${skin}"><header id="siteBar"><a href="${path('/')}">${name}</a>
  <button aria-expanded="false" aria-controls="artist-links" id="artist-menu">Menu</button><nav id="artist-links">${nav}</nav></header>
  <main>${route==='/'?hero:'<div class="artist-lead">'+art+'<div><small>'+name+'</small><h1>'+title+'</h1></div></div>'}${body}
  ${['/epk','/book'].includes(route)?'':m.contacts}</main></div>${artistScript}`;
  html=html.replace(/<footer id="contact">[\s\S]*?<\/footer>/,()=>`<footer id="contact" class="artist-end">© ${new Date().getFullYear()} ${name} · <a href="https://websites.co.zw">websites.co.zw</a> &nbsp; <a href="/privacy">Privacy policy</a></footer>`);
  return html.replace('<html lang="en"',()=>'<html lang="'+(m.lang||'en')+'"').replace(/<header class="bar"[\s\S]*?(?=<footer id="contact")/,()=>markup)
    .replace(/<title>.*?<\/title>/,()=>`<title>${route==='/'?name+' | '+(meta||'Official artist site')+' · Music & bookings':name+' · '+title}</title>`)

    .replace('</head>',()=>artistCSS+(body.includes('data-album')?
      '<link rel="stylesheet" href="https://www.websites.co.zw/shared/photoswipe/photoswipe.css"><script defer src="https://www.websites.co.zw/shared/photoswipe/photoswipe.umd.min.js"></script>':'')+'</head>');
}
const artistCSS=`<style>
.artist{--ink:#f8f4ee;--base:#101011;--spot:var(--amber,#f4bc54);--face:'Bebas Neue',Impact,sans-serif;background:var(--base);color:var(--ink);font:17px/1.6 system-ui;overflow-wrap:anywhere}
.artist.Velvet{--base:#f7efe4;--ink:#351725;--spot:#902643;--face:Georgia,serif}
.artist.Pulse{--base:#151128;--ink:#faf7ff;--spot:#ceff48;--face:Arial,sans-serif}
.artist header,.artist-tools,.artist nav{display:flex;align-items:center;gap:1.3rem;flex-wrap:wrap}
.artist header{justify-content:space-between;padding:20px 5%;border-bottom:1px solid #8886;font:bold 14px system-ui}
.artist a{color:var(--spot);text-decoration:underline;text-underline-offset:5px}
.artist header a{color:inherit;text-decoration:none}
.artist a[aria-current]{color:var(--spot);border-bottom:2px solid}
.artist main{width:min(90%,1240px);margin:auto;padding:3rem 0}
.artist-lead{display:grid;grid-template-columns:1fr 2fr;align-items:center;gap:5%;padding-bottom:2rem}
.artist-lead>div:only-child{grid-column:1/-1}
.artist img,.artist video{display:block;width:100%;aspect-ratio:1;object-fit:cover}
.artist-lead img{height:clamp(130px,18vw,240px)}
.artist-lead.large{grid-template-columns:1fr 1fr}
.artist-lead.large img{height:clamp(360px,48vw,680px);object-position:50% 25%}
.Stage .large img,.Stage .large video{order:2}
.Velvet .large img{border-radius:50% 50% 0 0}
.Pulse .large{grid-template-columns:1fr;gap:0}
.Pulse .large img{height:44vh}
.Pulse h1{font-weight:1000;text-transform:uppercase;letter-spacing:-.065em}
.artist h1,.artist .record h2,.artist .record h3{font:normal clamp(40px,6vw,94px)/1 var(--face);color:inherit;margin:14px 0}
.artist .record h2{font-size:clamp(32px,4vw,56px)}
.artist .record h3{font-size:28px}
.artist small{font:bold 13px monospace;letter-spacing:.13em;text-transform:uppercase;color:var(--spot)}
.artist p{max-width:64ch;margin:1em 0}
.artist .record,.artist #listen,.artist #shop,.artist-tools{border-top:1px solid #8886;padding:36px 0}
.artist .record article{margin:16px 0}
.sleeves,#artist-request{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:24px}
.sleeves article{max-width:440px}
.artist .artist-action,.artist button:not(#shop *,#listen *){font:bold 14px system-ui;display:inline-block;padding:14px 20px;border:0;border-radius:4px;background:var(--spot);color:var(--base);text-decoration:none;cursor:pointer;margin:4px 0}
#artist-request input{display:block;width:100%;padding:12px;border:1px solid #888;background:transparent;color:inherit;font:inherit}
#artist-request p,#artist-request output{grid-column:1/-1}
.artist #artist-menu{display:none!important}
@media(max-width:860px){.artist #artist-menu{display:block!important}.artist nav{display:none;width:100%}.artist nav.open{display:flex}.artist-lead,.artist-lead.large{grid-template-columns:1fr;gap:20px}.Stage .large img,.Stage .large video{order:0}.artist main{padding-top:18px}.artist-lead.large img{height:46vh}}
.artist{--base:#0b090a;--spot:#ffc15b;overflow:clip}
.artist #siteBar{position:relative;z-index:3;background:var(--base);color:var(--ink);height:auto}
.artist #siteBar>a{font:900 24px var(--face);text-transform:uppercase}
.artist main{padding-top:0}
.artist .headline,.premiere,.story,.deck{position:relative;display:grid;align-items:center;isolation:isolate}
.artist .headline{width:100vw;margin-left:calc(50% - 50vw);min-height:82svh;padding:7vw 6vw;background:#210305;color:white}
.artist .headline>img,.artist .headline>video,.artist .premiere img{position:absolute;inset:0 0 0 auto;width:78%;height:100%;object-fit:cover;object-position:50% 23%;z-index:-2}
.headline:after,.premiere:after{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(90deg,#210305 22%,transparent 74%),linear-gradient(transparent 65%,#0b090aca);pointer-events:none}
.artist .headline>div{max-width:53%;pointer-events:none}
.artist .headline a{pointer-events:auto}
.artist .headline h1,.artist .booking h2,.premiere b,.artist #listen h2{display:block;font:900 clamp(64px,13vw,215px)/.86 var(--face);letter-spacing:-.04em;text-transform:uppercase;margin:24px 0}
.artist .headline h1{max-width:6ch;text-wrap:balance;overflow-wrap:anywhere}
.artist .hero-links{display:flex;flex-wrap:wrap;gap:22px;align-items:center;font-weight:bold}
.artist .hero-links a:not(.artist-action){color:inherit}
.artist .artist-action{border-radius:40px;padding:17px 28px}
.artist .artist-lead{padding:48px 0}
.artist .artist-lead img{width:100%;object-fit:cover;object-position:center 28%}
.artist .booking,.artist .record,.artist #listen,.story{padding:clamp(40px,6vw,96px) 0}
.artist .booking h2,.premiere b,.artist #listen h2{font-size:clamp(40px,7vw,112px)}
.artist .booking a{margin-right:20px}
.artist .deck{grid-template-columns:42% 1fr;gap:5%;background:linear-gradient(120deg,#39121a,#161316);color:white;padding:clamp(14px,3vw,48px);border-radius:22px}
.deck .screen{min-width:0}
.artist .deck img,.artist .deck iframe,.artist .strip img,.artist .story img,.artist .cut img{display:block;width:100%;aspect-ratio:1;height:auto;object-fit:cover;border:0;border-radius:10px}
.artist .deck iframe{min-height:204px}
.artist .mix h3{font:700 clamp(28px,4vw,68px)/1 var(--face);margin:18px 0;color:white}
.artist .mix a,.artist .mix small,.artist .premiere small{color:#ffce89}
.scrub:not([hidden]){display:flex;gap:10px;align-items:center;font:12px monospace}
.scrub input{flex:1;min-width:0;accent-color:#ffbf60;cursor:pointer}
.keys{display:flex;align-items:center;gap:12px;margin:20px 0}
.artist #listen button{background:none;border:none;color:inherit;padding:0;cursor:pointer;font:inherit}
.artist #listen .keys button{width:48px;height:48px;font-size:14px}
.artist #listen .keys .spin{width:68px;height:68px;background:#ffce89;color:#160709;border-radius:50%;font:bold 15px system-ui}
.playing .spin{box-shadow:0 0 0 8px #ffce8926}
.cuts,.strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px;margin-top:36px}
.cuts article{font-size:13px}
.artist #listen .cut{display:block;width:100%;text-align:left}
.cut span{position:relative;display:block;aspect-ratio:1;background:#8882}
.cut i{position:absolute;right:10px;bottom:10px;padding:10px 14px;border-radius:50%;background:#111c;color:white;font-style:normal}
.cut strong{display:block;margin:14px 0 5px;font-size:18px;line-height:1.2}
.cut[aria-pressed=true] strong,.cut:hover strong{color:var(--spot)}
.artist .premiere{padding:6%;min-height:45vw;background:#210305;color:white;text-decoration:none}
.story{grid-template-columns:1fr 1.3fr;gap:7%;font-size:clamp(20px,2.3vw,38px);line-height:1.24}
.story a{font-size:16px}
.strip,.Pulse .cuts{display:flex;overflow:auto;scroll-snap-type:x mandatory;gap:12px;padding-bottom:18px}
.strip a,.Pulse .cuts article{flex:0 0 28%;scroll-snap-align:start}
.artist .strip img{aspect-ratio:4/5;border-radius:0;transition:filter .3s}
.strip img:hover{filter:brightness(1.2)}
#artist-light{margin:auto;background:transparent;border:0}
#artist-light::backdrop{background:#000e}
#artist-light img{display:block;max-height:80vh;max-width:88vw}
footer.artist-end#contact{display:block;padding:32px 5%;background:#111;color:white;font:14px system-ui}
.artist-end a{color:inherit;text-decoration:underline}
.Velvet .headline{background:var(--base);color:var(--ink);grid-template-columns:1fr 1fr;gap:6%}
.Velvet .headline>img{position:static;width:100%;height:65vh;border-radius:50% 50% 0 0}
.Velvet .headline:after{display:none}
.Velvet .headline>div{max-width:none}
.Velvet .headline h1{font:italic clamp(52px,8vw,150px)/1 Georgia;text-transform:none;max-width:none}
.Pulse .headline{align-items:end;background:#151128}
.Pulse .headline>img{width:100%}
.Pulse .headline:after{background:linear-gradient(transparent,#151128)}
.Pulse .headline h1{max-width:none;font-style:italic;color:var(--spot);font-size:10vw}
.Pulse .headline>div{max-width:100%}
@media(max-width:760px){
.artist .headline{align-items:end;padding:38px 6%;min-height:79svh}
.artist .headline>img,.artist .headline>video{width:100%;object-position:center top}
.headline:after,.premiere:after{background:linear-gradient(transparent 24%,#090508f5)}
.artist .headline>div{max-width:100%}
.artist .headline h1{font-size:17vw;max-width:none;overflow-wrap:anywhere}
.artist .headline small{font-size:10px}
.artist .hero-links{gap:14px;font-size:13px}
.artist .deck,.story,.Velvet .headline{grid-template-columns:100%;gap:24px}
.artist .deck{padding:20px}
.artist .premiere{align-items:end;min-height:110vw}
.artist .premiere img{width:100%}
.cuts{grid-template-columns:repeat(2,minmax(0,1fr));gap:22px 12px}
.strip a,.Pulse .cuts article{flex-basis:70%}
.Velvet .headline>img{height:42vh}
}
.artist .record:has(.film) .sleeves,.artist .credits,.artist .metrics,.artist .pieces,.artist .wall{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(14px,2vw,32px)}
.artist .record:has(.film) .sleeves{grid-template-columns:repeat(2,minmax(0,1fr))}
.artist .sleeves .film{max-width:none;margin:0}
.artist .film iframe,.artist .poster{display:grid;position:relative;place-items:center;aspect-ratio:16/9;width:100%;border:0;overflow:hidden;background:#271e20;border-radius:12px}
.artist .poster img{position:absolute;width:100%;height:100%;object-fit:cover;object-position:center 45%;opacity:.8;transition:transform .4s}
.artist .poster:hover img{transform:scale(1.05)}
.artist .poster span{display:grid;place-items:center;position:relative;background:var(--spot);color:var(--base);width:64px;height:64px;border-radius:50%}
.poster b,.views span{position:absolute;bottom:14px;left:14px;background:#111d;color:white;padding:6px 12px;font:700 12px system-ui;border-radius:20px}
.artist .credits,.artist .metrics{margin-top:32px}
.artist .credit,.artist .metric{display:flex;flex-direction:column;align-items:flex-start;gap:18px;padding:clamp(18px,2vw,34px);border-top:2px solid var(--spot);background:color-mix(in srgb,var(--ink) 6%,var(--base));border-radius:0 0 12px 12px}
.artist .credit svg,.artist .metric svg,.artist .pieces strong{color:var(--spot)}
.artist .credit strong,.artist .metric strong{display:block;font:normal clamp(32px,3.2vw,54px)/1.08 var(--face);margin-bottom:8px}
.artist .metric strong{font-size:clamp(52px,5.8vw,94px);letter-spacing:-.025em;margin:0}
.artist .credit span,.artist .metric span{font:500 16px/1.5 system-ui}
.artist .credit a{margin-top:auto;font:bold 13px system-ui}
.artist .stat-note{font:14px/1.6 system-ui;max-width:none;opacity:.78}
.artist .wall{gap:10px;overflow:visible}
.artist .wall a:first-child{grid-area:span 2/span 2}
.artist .wall img{height:100%;aspect-ratio:4/5;object-fit:cover}
.artist [data-album] a{cursor:zoom-in;position:relative;display:block}
.artist .pieces article{padding:18px;background:color-mix(in srgb,var(--ink) 6%,var(--base));border-radius:16px}
.artist .fashion-icon{color:var(--spot);padding:12px 0;border-bottom:1px solid #8886}
.artist .views{position:relative;margin-bottom:22px}
.artist .views img{display:block;width:100%;height:auto;aspect-ratio:3/4;object-fit:cover;border-radius:10px}
.artist .views a+a{position:absolute;right:12px;bottom:12px;width:29%;border:2px solid white;border-radius:12px}
.artist .views a+a span{left:4px;bottom:4px}
.artist .pieces p{font-size:16px;line-height:1.6}
.artist .pieces h3{font-size:clamp(30px,2.6vw,46px)}
@media(max-width:740px){
.artist .record:has(.film) .sleeves,.artist .credits,.artist .metrics,.artist .pieces{grid-template-columns:1fr}
.artist .wall{grid-template-columns:repeat(2,minmax(0,1fr))}
.artist .metric,.artist .credit{display:grid;grid-template-columns:32px 1fr;align-items:center;gap:6px 14px}
.artist .metric span,.artist .credit a{grid-column:2}
.artist .credit a{margin-top:4px}
.artist .metric strong{font-size:48px}
}
</style>`;
const artistScript=`<script>
(()=>{
 const fallback=document.querySelector('.headline img,.artist-lead img,.strip img');
 function recover(img){
   if(fallback&&img!==fallback&&img.src!==fallback.src)img.src=fallback.src;
 }
 document.addEventListener('error',e=>{
   if(e.target.matches?.('.artist .cut img,.artist .premiere img,.artist .screen img,.artist .poster img'))recover(e.target);
 },true);
 document.querySelectorAll('.cut img,.premiere img,.poster img').forEach(img=>{
   if(img.complete&&!img.naturalWidth)recover(img);
 });
 const deck=document.querySelector('.deck');
 if(deck){
   const cuts=[...document.querySelectorAll('#listen .cut')],q=s=>deck.querySelector(s);
   const audio=q('audio'),play=q('.spin'),screen=q('.screen'),seek=q('input'),status=q('small');
   let index,track;
   function choose(n){
     audio.pause();audio.removeAttribute('src');audio.load();
     index=(n+cuts.length)%cuts.length;
     track=cuts[index];
     cuts.forEach(x=>x.setAttribute('aria-pressed',String(x===track)));
     const img=track.querySelector('img');
     screen.replaceChildren(...(img?[img.cloneNode()]:[]));
     q('h3').textContent=track.querySelector('strong').textContent;
     q('a').href=track.nextElementSibling.href;
     q('a').textContent='Open in '+track.dataset.provider+' ↗';
     status.textContent=track.dataset.audio?'Preview • Provided by iTunes':'Featured • '+track.dataset.provider;
     q('.scrub').hidden=!track.dataset.audio;
     seek.value=0;q('output').textContent='0:00';
     setPlay(false);
   }
   function setPlay(on){
     play.textContent=on?'Pause':'Play';
     play.setAttribute('aria-label',on?'Pause preview':track.dataset.audio?'Play preview':'Open player');
     deck.classList.toggle('playing',on);
   }
   function start(){
     if(!location.search.includes('preview_token')&&location.protocol==='https:')navigator.sendBeacon?.('/artist-listen?track='+track.dataset.release,'');
     if(track.dataset.audio){
       if(!audio.src)audio.src=track.dataset.audio;
       audio.play().catch(e=>{if(e.name!=='AbortError')status.textContent='Preview unavailable • use the link below'});
     }else{
       const frame=document.createElement('iframe');
       frame.referrerPolicy='strict-origin-when-cross-origin';frame.title=q('h3').textContent;frame.allow='autoplay; encrypted-media; fullscreen';
       frame.src=track.dataset.frame+(track.dataset.provider==='YouTube'?'&autoplay=1':'');
       frame.height=track.dataset.height;screen.replaceChildren(frame);
       play.textContent='■';play.setAttribute('aria-label','Close player');
     }
   }
   play.onclick=()=>screen.querySelector('iframe')?choose(index):audio.paused?start():audio.pause();
   audio.onplay=()=>setPlay(true);audio.onpause=()=>setPlay(false);
   audio.ontimeupdate=()=>{
     const time=n=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0');
     if(audio.duration){seek.value=1000*audio.currentTime/audio.duration;q('output').textContent=time(audio.currentTime)+' / '+time(audio.duration)}
   };
   seek.oninput=()=>{if(audio.duration)audio.currentTime=audio.duration*seek.value/1000};
   play.previousElementSibling.onclick=()=>{choose(index-1);start()};
   play.nextElementSibling.onclick=()=>{choose(index+1);start()};
   cuts.forEach((el,n)=>el.onclick=()=>{choose(n);start();deck.scrollIntoView({block:'center'})});
   choose(+deck.dataset.first);
 }
 document.querySelectorAll('[data-embed]').forEach(poster=>poster.onclick=ev=>{
   if(ev.ctrlKey||ev.metaKey||ev.shiftKey||location.protocol!=='https:')return;
   ev.preventDefault();
   const frame=document.createElement('iframe');
   frame.referrerPolicy='strict-origin-when-cross-origin';
   frame.allow='autoplay; encrypted-media; fullscreen; picture-in-picture';
   frame.title=poster.getAttribute('aria-label');
   frame.src=poster.dataset.embed+'&autoplay=1';
   poster.replaceWith(frame);
 });
 document.querySelectorAll('[data-album]').forEach(album=>{
   const links=[...album.querySelectorAll('a')];
   links.forEach((el,index)=>el.onclick=async event=>{
     if(event.ctrlKey||event.metaKey||event.shiftKey||!window.PhotoSwipe)return;
     event.preventDefault();
     const img=el.querySelector('img');
     try{await img.decode()}catch{return location.assign(el.href)}
     const dataSource=links.map(a=>{
       const i=a.querySelector('img');
       return {element:a,src:a.href,alt:i.alt,width:i.naturalWidth||img.naturalWidth,height:i.naturalHeight||img.naturalHeight};
     });
     const viewer=new window.PhotoSwipe({dataSource,index,bgOpacity:.97,showHideAnimationType:'zoom',arrowKeys:true});
     viewer.on('loadComplete',({content})=>{
       const image=content.element;
       if(!image?.naturalWidth||content.width===image.naturalWidth&&content.height===image.naturalHeight)return;
       const item=dataSource[content.index];
       item.width=image.naturalWidth;item.height=image.naturalHeight;
       viewer.refreshSlideContent(content.index);
     });
     viewer.on('destroy',()=>el.focus({preventScroll:true}));
     viewer.init();
   });
 });
 const menu=document.querySelector('#artist-menu');
 menu.onclick=()=>menu.setAttribute('aria-expanded',document.querySelector('#artist-links').classList.toggle('open'));
 document.querySelectorAll('[data-smart]').forEach(b=>b.onclick=async()=>{
   const value=location.origin+'/music?release='+encodeURIComponent(b.dataset.smart);
   try{await navigator.clipboard.writeText(value);b.textContent='Copied'}catch{prompt('Copy link',value)}
 });
 document.querySelectorAll('[data-copy],[data-share]').forEach(b=>b.onclick=async()=>{
   const value=b.hasAttribute('data-copy')?b.previousElementSibling.innerText:location.href;
   if(b.hasAttribute('data-share')&&navigator.share)return navigator.share({url:value}).catch(()=>{});
   try{await navigator.clipboard.writeText(value);b.textContent='Copied'}catch{prompt('Copy this text',value)}
 });
 const f=document.querySelector('#artist-request');
 if(f)f.onsubmit=async ev=>{
   ev.preventDefault();const output=f.querySelector('output'),btn=f.querySelector('button');btn.disabled=true;
   const data=Object.fromEntries(new FormData(f));
   try{
    const r=await fetch('/artist-enquiry',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(!r.ok)throw Error();output.textContent='Enquiry received. Your date is pending confirmation.';f.reset();
   }catch{
    output.textContent='Could not save your enquiry. ';
    if(f.dataset.wa||f.dataset.mail){
      const a=document.createElement('a');a.textContent='Send directly instead';
      a.href=(f.dataset.wa?f.dataset.wa+'?text=':'mailto:'+f.dataset.mail+'?subject=Booking&body=')+encodeURIComponent(Object.entries(data).map(x=>x.join(': ')).join('\\n'));output.append(a)
    }
   }finally{btn.disabled=false}
 };
})();
</script>`;


async function artistEnquiry(req,db,id,alerts){
  if(req.method!=='POST'||req.headers.get('origin')!==new URL(req.url).origin||
    !req.headers.get('content-type')?.startsWith('application/json')||Number(req.headers.get('content-length')||Infinity)>10000)return new Response(null,{status:400});
  const data=await req.json().catch(()=>null);
  if(!data||!['Organiser','Email','Date','Event type'].every(k=>typeof data[k]==='string'&&data[k].trim())||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.Email)||Object.values(data).some(v=>typeof v!=='string'||v.length>240))return new Response(null,{status:422});
  const sender=await cardKey('enquiry:'+id+req.headers.get('cf-connecting-ip')+new Date().toISOString().slice(0,10));
  const r=await db.prepare(`INSERT INTO artist_enquiries(site,sender,details)
    SELECT ?1,?2,?3 WHERE (SELECT count(*) FROM artist_enquiries WHERE site=?1 AND sender=?2 AND created>unixepoch()-3600)<5`)
    .bind(id,sender,JSON.stringify(data)).run();
  if(r.meta.changes&&alerts){
    try{await alerts.booking(id,r.meta.last_row_id)}catch{console.warn('Artist alert deferred')}
  }
  return new Response(null,{status:r.meta.changes?201:429});
}
async function artistAccess(req,a){
  try{
    const header=req.headers.get('authorization')||'';
    if(!header.startsWith('Basic ')||!a.salt||!a.digest)return false;
    const password=atob(header.slice(6)).split(':').slice(1).join(':');
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
    const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(a.salt),iterations:100000,hash:'SHA-256'},key,256);
    return btoa(String.fromCharCode(...new Uint8Array(bits)))===a.digest;
  }catch{return false}
}
async function artistFile(env,m,site,route,base,preview){

  const quick=route==='/quick.pdf', zip=route==='/press.zip', qr=route==='/epk.svg';
  const files=m.assets.filter(x=>x.kind==='Photo'&&artistURL(x.url).startsWith('https://assets.websites.co.zw/sites/'+site.id+'/')).map(x=>x.url);
  const accent=({Velvet:'#702842',Pulse:'#4328ab',Stage:'#975100'})[m.a.style]||'#975100';
  const html=`<!doctype html><meta charset="utf-8"><style>
  @page{size:A4;margin:16mm}body{font:11pt/1.5 Arial;color:#191624;overflow-wrap:anywhere}
  h1{font:700 36pt/1 Georgia;margin:0}h2{margin-top:26px;border-top:2px solid ${accent};padding-top:10px;break-after:avoid}
  .credit svg,.metric svg,.poster{display:none}.metric strong,.credit strong{margin-right:6px}.credit a{margin-left:6px}
  h3,p{margin:6px 0}article{break-inside:avoid;margin:14px 0}a{color:${accent}}img{width:110px;max-height:135px;object-fit:cover}
  header{display:flex;gap:18px;align-items:center}header img{width:145px;max-height:185px}
  button,details{display:none}footer{margin:20px 0;break-inside:avoid}footer img{vertical-align:middle}
  </style><header>${m.photo(m.a.artwork||m.a.portrait,m.name)}<div>OFFICIAL PRESS KIT<h1>${m.name}</h1>${m.meta}</div></header>
  ${quick?m.quick:m.epk}<footer><img id="qr"> <a href="${esc(base)}/epk">${esc(base)}/epk</a></footer>`.replaceAll('loading="lazy"','').replace(/<iframe[^>]*><\/iframe>/g,'');
  const body=JSON.stringify({html,quick,zip,qr,files,url:base+'/epk'});
  const key='artist/'+site.id+'/'+await cardKey(body);
  const bucket=!preview&&env.ARTIST_CACHE;
  const hit=bucket&&await bucket.get(key).catch(()=>null);
  const headers={'Content-Type':zip?'application/zip':qr?'image/svg+xml':'application/pdf',
    'Content-Disposition':'attachment; filename="'+site.draft_subdomain+'-'+route.slice(1)+'"','Cache-Control':'private, no-store'};
  if(hit)return new Response(hit.body,{headers});
  const latest='artist/'+site.id+'/last'+route+'-'+(m.a.visibility==='Protected'?'private':'public')+'-'+(m.lang||'en');
  let bytes;
  try{
    const result=await env.ARTIST_EXPORT.fetch('https://artist.internal/export',{method:'POST',body});
    if(!result.ok)throw Error('Export failed');
    bytes=await result.arrayBuffer();
    if(!qr&&!zip&&new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')throw Error('Invalid PDF');
  }catch{
    const old=bucket&&!qr&&!zip&&await bucket.get(latest).catch(()=>null);
    if(old)return new Response(old.body,{headers:{...headers,'X-Artist-Export':'previous','Content-Disposition':headers['Content-Disposition'].replace('.pdf','-previous.pdf')}});
    return new Response('Export unavailable. Please retry.',{status:503});
  }
  if(bucket){
    await bucket.put(key,bytes).catch(()=>{});
    if(!zip&&!qr)await bucket.put(latest,bytes).catch(()=>{});
  }
  return new Response(bytes,{headers});
}

async function artistStreams(content,cache){
  const id=String(content.theme.artist.audius||'').trim();
  if(!/^[a-zA-Z0-9_-]{3,40}$/.test(id))return '';
  const key='artist/plays/'+id;
  try{
    const obj=cache&&await cache.get(key);
    if(obj&&Date.now()-obj.uploaded.getTime()<86400000)return await obj.text();
    const res=await fetch('https://api.audius.co/v1/tracks/'+id+'?app_name=WebsitesZimbabwe',{signal:AbortSignal.timeout(3000)});
    const track=(await res.json()).data;
    if(!Number.isSafeInteger(track?.play_count))return '';
    const text=esc(track.title)+' · '+track.play_count.toLocaleString('en')+' Audius plays · '+new Date().toISOString().slice(0,10);
    if(cache)await cache.put(key,text);
    return text;
  }catch{return ''}
}

// BEGIN CUSTOMER PERSONALIZATION (generated)
// Canonical customer facts. This module is also embedded into the two standalone
// Workers by scripts/sync-personalization.mjs (manual dashboard deployments).
// No AI copy or sample business data is a source of customer facts.
function publicFact(value, max = 500) {
  if (typeof value !== 'string') return '';
  const s = value.trim().replace(/\s+/g, ' ');
  if (!s || s.length > max || /[<>"`{}\\\u0000-\u001f]|@|https?:|www\.|\[private\]|\b(?:password|passcode|otp|pin|secret)\b|(?:\d[ .-]?){7}/i.test(s)) return '';
  return s;
}
function validatedBrief(input = {}, template = input?.template) {
  if(!input||typeof input!=='object'||Array.isArray(input))input={};
  const text = (v, n) => publicFact(v, n);
  const list = a => Array.isArray(a) ? a.slice(0, 20).map(v => {
    const name = text(typeof v === 'string' ? v : v?.name || v?.title, 80);
    const price = String(v?.price ?? '');
    return name ? {name, price: /^\d{1,4}(?:\.\d{1,2})?$/.test(price) ? price : ''} : null;
  }).filter(Boolean) : [];
  let products = list(input.products), services = list(input.services);
  const retail = ['bold-retail','grocery-fmcg','hardware-store','fashion-retail','boutique-fashion'].includes(template);
  const legacy = list(input.items?.length ? input.items : text(input.offer, 500).split(/,|\s+and\s+/i));
  if (!products.length && !services.length) {
    if (input.itemType === 'products' || (!input.itemType && retail)) products = legacy;
    else services = legacy;
  }
  return {
    version: 1, business_name: text(input.brand || input.business_name, 120),
    industry: text(template, 60), city: text(input.city, 80),
    description: text(input.description, 1000), hours: text(input.hours, 150),
    channel: text(input.channel, 50), products, services,
    offer: text(input.offer, 500), onlineSelling: input.onlineSelling === true,
    accent: /^#[a-f0-9]{6}$/i.test(input.accent) ? input.accent : '',
  };
}
function personalizedContent(input, template, images = {gallery: []}) {
  const b = validatedBrief(input, template);
  const item = i => ({name:i.name,title:i.name,price:i.price ? '$'+i.price : ''});
  const services = b.services.map(item), products=b.products.map(item);
  const grill = ['grill-house','grill-market','grill-noir','grill-frame'].includes(template);
  const hospitality = ['hospitality-inn','hospitality-sands','hospitality-wild'].includes(template);
  const names = [...b.products,...b.services].map(i=>i.name);
  const about = b.description || (names.length ? names.join(', ') : '');
  return {
    business_name:b.business_name, name:b.business_name, location:b.city, address:b.city,
    about, tagline:b.business_name, hero_headline:b.business_name, hi_hero_headline:b.business_name,
    hero_eyebrow:b.city || b.business_name, hero_subtext:about,
    hours:b.hours, contact:{}, images, services, products,
    ...(grill ? {menu:[...products,...services]} : {}),
    ...(template==='school-institution' ? {programmes:services} : {}),
    ...(hospitality ? {experiences:services} : {}),
    reviews_enabled:false,press_enabled:false,articles_enabled:false,newsletter_enabled:false,
    _brief:{personalized_version:1,business_name:b.business_name,industry:template,city:b.city,
      description:b.description,services:b.services.map(i=>i.name),catalogue:b.products,
      service_items:b.services, hours:b.hours,channel:b.channel,online_selling:b.onlineSelling,offer:b.offer},
  };
}
// Only a presentation image may be borrowed from a public sample, never sample
// copy, logo, products, testimonials, addresses or staff. No external arbitrary URL.
function sampleIllustration(raw) {
  if (typeof raw === 'string') { try {raw=JSON.parse(raw)} catch {return ''} }
  const c=raw?.content || raw || {};
  const first=a=>Array.isArray(a)?a.map(x=>typeof x==='string'?x:x?.url||x?.thumbnail):[];
  return [c.images?.hero,c.hero_image,c.hero_image_url,c.about_image,...first(c.images?.gallery),...first(c.gallery)].find(u=>
    typeof u==='string' && /^https:\/\/(?:assets\.websites\.co\.zw|images\.unsplash\.com)\/[^\s<>"'`{}]+$/i.test(u)) || '';
}
// END CUSTOMER PERSONALIZATION
