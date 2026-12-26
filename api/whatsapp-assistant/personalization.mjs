// Canonical customer facts. This module is also embedded into the two standalone
// Workers by scripts/sync-personalization.mjs (manual dashboard deployments).
// No AI copy or sample business data is a source of customer facts.
export function publicFact(value, max = 500) {
  if (typeof value !== 'string') return '';
  const s = value.trim().replace(/\s+/g, ' ');
  if (!s || s.length > max || /[<>"`{}\\\u0000-\u001f]|@|https?:|www\.|\[private\]|\b(?:password|passcode|otp|pin|secret)\b|(?:\d[ .-]?){7}/i.test(s)) return '';
  return s;
}
export function validatedBrief(input = {}, template = input?.template) {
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
export function personalizedContent(input, template, images = {gallery: []}) {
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
export function sampleIllustration(raw) {
  if (typeof raw === 'string') { try {raw=JSON.parse(raw)} catch {return ''} }
  const c=raw?.content || raw || {};
  const first=a=>Array.isArray(a)?a.map(x=>typeof x==='string'?x:x?.url||x?.thumbnail):[];
  return [c.images?.hero,c.hero_image,c.hero_image_url,c.about_image,...first(c.images?.gallery),...first(c.gallery)].find(u=>
    typeof u==='string' && /^https:\/\/(?:assets\.websites\.co\.zw|images\.unsplash\.com)\/[^\s<>"'`{}]+$/i.test(u)) || '';
}
