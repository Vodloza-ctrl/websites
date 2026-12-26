import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { Script } from 'node:vm';

import render from '../api/websites-cozw-render.js';
import bookings from '../api/websites-bookings-worker.js';
import commerce from '../api/websites-commerce-sdk-worker.js';
import orders from '../api/websites-orders-worker.js';
import renewal from '../api/websites-cozw-renewal-cron.js';

// The public sales links go to the verified Websites Zimbabwe assistant.
// Merchant numbers stay independent. Lenni's line is available on handoff.
const salesWhatsApp = '263791121374';
for (const [path, count] of [['index.html', 4], ['marketing/index.html', 2], ['editor/index.html', 1]]) {
  const html = await readFile(new URL('../' + path, import.meta.url), 'utf8');
  const number = html.match(/\bconst\s+WHATSAPP_NUMBER\s*=\s*['"](\d+)['"]/)?.[1];
  const links = [...html.matchAll(/https:\/\/wa\.me\/(\d+|\$\{WHATSAPP_NUMBER\})\?text=/g)];
  const destinations = links.map(([, recipient]) => recipient === '${WHATSAPP_NUMBER}' ? number : recipient);
  assert.deepEqual(destinations, Array(count).fill(salesWhatsApp), path + ': check WhatsApp sales links');
}

// A click only starts a conversation. The public reference grants no access.
const claim = new URL('https://preview.websites.co.zw/claim');
const ref='a'.repeat(16)+'-'+'b'.repeat(32);
claim.searchParams.set('ref',ref);
const redirect = await render.fetch(new Request(claim), {});
assert.equal(redirect.status,302);
assert.equal(redirect.headers.get('referrer-policy'),'no-referrer');
const recipient = new URL(redirect.headers.get('location'));
assert.equal(recipient.origin+recipient.pathname,'https://wa.me/'+salesWhatsApp);
assert.deepEqual([...recipient.searchParams],[['text','Claim this website '+ref]]);
const noToken = await render.fetch(new Request('https://preview.websites.co.zw/claim'), {});
assert.equal(new URL(noToken.headers.get('location')).pathname, '/' + salesWhatsApp);

const runtime = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cloudflare:workers') {
      return { url: 'data:text/javascript,export class WorkerEntrypoint {constructor(ctx, env) {this.env = env}}', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { default: payments, PaymentReconciler } = await import('../api/websites-cozw-payments.js');
const {default:auth, MerchantDirectory, CustomerUpdates}=await import('../api/websites-cozw-auth.js');
runtime.deregister();

const sqlite = new DatabaseSync(':memory:');
const baseline = await readFile(new URL('../api/schema.sql', import.meta.url), 'utf8');
sqlite.exec(baseline);
sqlite.exec(baseline);
sqlite.exec(await readFile(new URL('../api/migrations/001_launch_transactions.sql', import.meta.url), 'utf8'));
sqlite.exec(await readFile(new URL('../api/migrations/016_outreach_metrics.sql',import.meta.url),'utf8'));
sqlite.exec(await readFile(new URL('../api/migrations/017_website_lifecycle.sql',import.meta.url),'utf8'));
sqlite.exec(await readFile(new URL('../api/migrations/015_partner.sql',import.meta.url),'utf8'));

const db = {
  prepare(sql) {
    const build = (args) => {
      let numbered = false;
      const values = [];
      const statement = sqlite.prepare(sql.replace(/\?(\d+)/g, (_, index) => {
        numbered = true;
        values.push(args[Number(index) - 1]);
        return '?';
      }));
      return { statement, values: numbered ? values : args };
    };
    const bind = (...args) => ({
      first: async () => { const { statement, values } = build(args); return statement.get(...values) || null; },
      all: async () => { const { statement, values } = build(args); return { results: statement.all(...values) }; },
      run: async () => { const { statement, values } = build(args); return { success: true, meta: { changes: statement.run(...values).changes } }; },
    });
    return { bind, ...bind() };
  },
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const result = [];
      for (const statement of statements) result.push(await statement.run());
      sqlite.exec('COMMIT');
      return result;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
};
const key = Buffer.alloc(32, 1).toString('base64');
const providerKey = 'fixture-merchant-signing-key';
const ownerToken = 'a'.repeat(96);
const otherToken = 'b'.repeat(96);
const headers = { authorization: 'Bearer ' + ownerToken };
const merchantKey = await webcrypto.subtle.importKey('raw', Buffer.from(key, 'base64'), 'AES-GCM', false, ['encrypt']);
async function encrypt(value) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, merchantKey, Buffer.from(value));
  return [Buffer.from(ciphertext).toString('base64'), Buffer.from(iv).toString('base64')];
}
const merchant = [...await encrypt('fixture-merchant'), ...await encrypt(providerKey)];
sqlite.exec(`
  INSERT INTO owners(id,phone,email) VALUES('owner','email-only:owner','merchant@example.test'),('other','email-only:other','other@example.test');
  INSERT INTO sites(id,owner_id,site_name,status,plan,content) VALUES
    ('site','owner','Test Store','published','starter','{}'),('other-site','other','Other','published','starter','{}');
  INSERT INTO sessions(token,owner_id,created_at,expires_at)
    VALUES('${ownerToken}','owner',unixepoch(),unixepoch()+3600),('${otherToken}','other',unixepoch(),unixepoch()+3600);
  INSERT INTO store_payments_subscriptions(site_id,status,current_period_end) VALUES ('site','active',unixepoch()+1200);
  INSERT INTO addons(id,site_id,addon_type,status,price_usd,billing_cycle,tier,created_at,updated_at)
    VALUES ('wa','site','whatsapp_store','active',0,'monthly',NULL,'now','now'),('book','site','bookings','active',25,'monthly','pro','now','now');
  INSERT INTO products(id,site_id,name,base_price,stock) VALUES ('one','site','Only item',10,1);
  INSERT INTO products(id,site_id,name,base_price,stock,product_type,digital_asset_key)
    VALUES ('digital','site','Digital item',5,NULL,'digital','private/test.pdf');
  INSERT INTO resources(id,site_id,name,created_at) VALUES ('staff','site','Staff',unixepoch()),('room','site','Room',unixepoch());
  INSERT INTO booking_services(id,site_id,name,duration_min,active,created_at,staff_mode)
    VALUES ('service','site','Consultation',30,1,unixepoch(),'any');
  INSERT INTO booking_services(id,site_id,name,duration_min,price,active,created_at,staff_mode,commitment_level,deposit_amount)
    VALUES ('deposit','site','Paid consultation',30,10,1,unixepoch(),'any','deposit',3);
`);
sqlite.prepare(`INSERT INTO merchant_credentials
  (id,site_id,integration_id_ciphertext,integration_id_iv,integration_key_ciphertext,integration_key_iv,status,email,currency,created_at,updated_at)
  VALUES ('merchant','site',?,?,?,?,'verified','merchant@example.test','USD',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`).run(...merchant);

const provider = new Map();
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  assert.notEqual(options?.redirect,"error","Cloudflare Workers rejects this redirect mode");
  assert.equal(url.hostname, 'www.paynow.co.zw');
  if (url.pathname === '/interface/remotetransaction') {
    const body = new URLSearchParams(options.body);
    const reference = body.get('reference');
    provider.set(reference, { amount: body.get('amount'), status: 'Awaiting Payment' });
    return new Response(new URLSearchParams({
      status: 'Ok', pollurl: 'https://www.paynow.co.zw/paynow/test/' + reference,
    }).toString());
  }
  const reference = url.pathname.split('/').at(-1);
  const transaction = provider.get(reference);
  assert.ok(transaction);
  const fields = new URLSearchParams({ reference, amount: transaction.amount, status: transaction.status });
  const hash = createHash('sha512').update([...fields.values()].join('') + providerKey).digest('hex').toUpperCase();
  fields.set('hash', hash);
  return new Response(fields.toString());
};

const environment = {
  DB: db,
  MERCHANT_CREDENTIALS_MASTER_KEY: key,
  INTERNAL_SHARED_SECRET: 'fixture-shared-secret',
  PAYNOW_USD_ID: 'platform',
  PAYNOW_USD_KEY: providerKey,
  DIGITAL_ASSETS: {
    head: async () => ({}),
    get: async () => ({ body: 'download', writeHttpMetadata() {} }),
  },
};
function request(path, body, extraHeaders = {}, method = body === undefined ? 'GET' : 'POST') {
  return new Request('https://stage.example.test' + path, {
    method,
    headers: { ...extraHeaders, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
environment.PAYMENTS_WORKER = { fetch: input => payments.fetch(input, environment) };
environment.BOOKINGS_WORKER = { fetch: (input, options) => bookings.fetch(new Request(input, options), environment) };
environment.ORDERS_WORKER = { fetch: input => orders.fetch(input, environment) };
const pay = (path, body, authHeaders) => payments.fetch(request(path, body, authHeaders), environment);

{
  sqlite.exec(await readFile(new URL('../api/artist-studio.sql',import.meta.url),'utf8'));
  sqlite.exec("SAVEPOINT artist_access; UPDATE sites SET template_id='creative-performer',draft_subdomain='artist',is_prospect_demo=0 WHERE id='site'");
  const manager={authorization:'Bearer '+otherToken};
  const call=(path,body,h=headers,method)=>auth.fetch(request('/api/sites/site'+path,body,h,method),environment);
  assert.equal((await call('',undefined,manager)).status,403);
  assert.equal((await call('/artist-manager',{email:'other@example.test'})).status,200);
  assert.equal((await call('',undefined,manager)).status,200);
  assert.equal((await call('/artist-manager',{revoke:true},manager)).status,403);
  assert.equal((await call('/artist-report',undefined,manager)).status,403);
  assert.equal((await call('',{template_id:'boutique-fashion',content:{}},manager,'PUT')).status,403);
  assert.equal((await call('/artist-manager',{revoke:true})).status,200);
  assert.equal((await call('',undefined,manager)).status,403);
  sqlite.prepare("UPDATE sites SET content=? WHERE id='site'").run(JSON.stringify({theme:{artist:{enabled:true}},content:{business_name:'Test'}}));
  const origin='https://artist.websites.co.zw';
  const body=JSON.stringify({Organiser:'Producer','Event type':'Festival',Email:'events@example.test',Date:'2030-08-09'});
  let alerts=0;
  environment.ARTIST_ALERTS={booking:async site=>{if(site==='site')alerts++}};
  for(let i=0;i<6;i++){
    const res=await render.fetch(new Request(origin+'/artist-enquiry',{method:'POST',body,headers:{origin,'content-length':String(body.length),'content-type':'application/json'}}),environment);
    assert.equal(res.status,i===5?429:201);
  }
  assert.equal((await (await call('/artist-report')).json()).bookings.length,5);
  assert.equal(alerts,5);delete environment.ARTIST_ALERTS;
  const saved=new Map();
  const kitEnv={DB:db,ARTIST_CACHE:{get:async k=>saved.has(k)?{body:saved.get(k)}:null,put:async(k,v)=>saved.set(k,v)},
    ARTIST_EXPORT:{fetch:async()=>new Response('%PDF-stub')}};
  const kit=()=>render.fetch(new Request(origin+'/epk.pdf'),kitEnv);
  assert.equal(await (await kit()).text(),'%PDF-stub');
  sqlite.exec("UPDATE sites SET content=json_set(content,'$.content.about','New version') WHERE id='site'");
  kitEnv.ARTIST_EXPORT.fetch=async()=>new Response('error',{status:503});
  assert.equal((await kit()).headers.get('X-Artist-Export'),'previous');
  sqlite.exec("UPDATE sites SET content=json_set(content,'$.theme.artist.visibility','Protected') WHERE id='site'");
  assert.equal((await kit()).status,401);
  sqlite.exec('ROLLBACK TO artist_access; RELEASE artist_access');
  console.log('Manager grants, role limits, revocation, booking inbox and rate limit passed');
}

{
  const html = await readFile(new URL('../checkout/index.html',import.meta.url),'utf8');
  const choose = new Script('('+html.match(/function checkoutPlan[^]*?\n}/)[0]+')').runInNewContext();
  const cron = await readFile(new URL('../api/websites-cozw-renewal-cron.js',import.meta.url),'utf8');
  const message = new Script('('+cron.match(/function buildMessage[^]*?\n}/)[0]+')').runInNewContext();
  for (const plan of ['starter','pro']) {
    const id='pricing-'+plan, other=plan==='pro'?'starter':'pro', price=plan==='pro'?'50.00':'30.00';
    assert.equal(choose({plan},'renewal',other),plan);
    assert.equal(choose({plan:'trial'},'publish',plan),plan);
    assert.ok(message('renewal_reminder',{plan},{daysLeft:3}).includes('US$'+parseInt(price)+'/year'));
    sqlite.prepare("INSERT INTO sites(id,owner_id,site_name,status,plan,content) VALUES(?,'owner','Test','published','trial','{}')").run(id);
    const site=()=>sqlite.prepare("SELECT plan,status FROM sites WHERE id=?").get(id);
    const post=async (action,body)=> {
      const r=await auth.fetch(request('/api/sites/'+id+'/'+action,body,headers),environment);
      const data=await r.json();
      assert.equal(r.status,200,JSON.stringify(data));
      return data;
    };
    await post('domain-wish',{plan,tld:'.co.zw',choice_1:'local'});
    if(plan==='pro') {
      await post('domain-wish',{plan,tld:'.com',choice_1:'global'});
      assert.equal(sqlite.prepare('SELECT COUNT(DISTINCT tld) AS n FROM domain_wishes WHERE site_id=?').get(id).n,2);
    }
    const input={phone:'0772000000',email:'owner@example.test',currency:'USD',plan};
    const attempt=await post('publish',input);
    assert.equal(site().plan,'trial');
    provider.get(attempt.reference).status='Cancelled';
    assert.equal((await (await pay('/pay/status?ref='+attempt.reference,undefined,headers)).json()).status,'cancelled');
    assert.equal(site().plan,'trial');
    assert.equal(site().status,'published');
    for(const action of ['publish','renew']) {
      const {reference}=await post(action,{...input,plan:action==='publish'?plan:other});
      assert.equal(provider.get(reference).amount,price);
      provider.get(reference).status='Paid';
      assert.equal((await (await pay('/pay/status?ref='+reference,undefined,headers)).json()).status,'paid');
      assert.equal(site().plan,plan);
    }
  }
  console.log('Annual totals, combined domain requests, cancellations, upgrades and saved-tier renewals passed');
}
// Isolated website payment recovery and atomic activation, no external requests.
{
  const env={...environment,ADMIN_SECRET:'fixture',PAYNOW_ZIG_ID:'zig',PAYNOW_ZIG_KEY:providerKey,ZIG_RATE:'30'};
  env.PAYMENTS_WORKER={fetch: r=>payments.fetch(r,env)};
  const input={currency:'ZIG',plan:'pro',phone:'0772000000',email:'owner@example.test'};
  sqlite.exec(`INSERT INTO sites(id,owner_id,site_name,status,plan,content,renewal_reminder_stage)
    VALUES ('atomic','owner','Test','draft','starter','{}',-1),('uncertain','owner','Test','draft','starter','{}',NULL)`);
  const call=async (path,body)=>auth.fetch(request('/api/sites/'+path,body,headers),env);
  const start=async (path,body=input)=>{
    const response=await call(path,body);
    const data=await response.json();
    assert.equal(response.status,200,JSON.stringify(data));
    return data.reference;
  };
  const before=provider.size;
  assert.equal((await call('atomic/publish',{...input,expected_total:1500})).status,409);
  assert.equal(provider.size,before);
  const refs=await Promise.all(Array.from({length:5},()=>start('atomic/publish')));
  const reference=refs[0];
  assert.ok(reference);
  assert.equal(new Set(refs).size,1);
  assert.equal(provider.size,before+1);
  assert.equal(provider.get(reference).amount,'1590.00');
  assert.equal((await (await call('atomic')).json()).pending_payment.reference,reference);
  assert.equal((await call('atomic/publish-trial',{})).status,409);
  assert.equal((await call('atomic/domain-wish',{choice_1:'test'})).status,409);
  assert.equal(await start('atomic/publish',{...input,plan:'starter',currency:'USD'}),reference);
  const state=()=>sqlite.prepare("SELECT s.status,plan,expires_at,renewal_reminder_stage,p.status AS payment FROM sites s JOIN payments p ON s.id=p.site_id WHERE p.reference=?").get(reference);
  const check=async ref=>payments.fetch(request('/pay/status?ref='+ref,undefined,headers),env);
  provider.get(reference).status='Paid';
  // Simulate the second write failing after the first. D1 batch must roll back both.
  sqlite.exec("CREATE TEMP TRIGGER interrupt_settlement BEFORE UPDATE OF status ON payments WHEN NEW.site_id='atomic' AND NEW.status='paid' BEGIN SELECT RAISE(ABORT,'fixture interrupted'); END");
  const prior=state();
  const failed=await check(reference).catch(()=>null);
  assert.ok(!failed || !failed.ok);
  assert.deepEqual(state(),prior);
  sqlite.exec('DROP TRIGGER interrupt_settlement');
  const callback=()=>payments.fetch(new Request('https://stage.example.test/paynow/result',
    {method:'POST',body:new URLSearchParams({reference})}),env);
  await Promise.all([callback(),check(reference),callback()]);
  assert.equal(state().payment,'paid');
  assert.equal(state().status,'published');
  assert.equal(state().plan,'pro');
  assert.equal(state().renewal_reminder_stage,null);
  const expiry=state().expires_at;
  assert.ok(Math.abs(expiry-Date.now()/1000-365*86400)<30);
  const renew=await start('atomic/renew');
  assert.equal(await start('atomic/renew'),renew);
  provider.get(renew).status='Paid';
  await check(renew);
  assert.equal(await start('atomic/renew'),renew);
  assert.equal(state().expires_at,expiry+365*86400);
  const mock=globalThis.fetch;
  globalThis.fetch=async()=>{throw new Error('fixture response lost')};
  let held;
  try { held=await start('uncertain/publish'); } finally { globalThis.fetch=mock; }
  assert.ok(held);
  assert.equal(await start('uncertain/publish'),held);
  assert.equal(provider.size,before+2);
  sqlite.prepare("UPDATE payments SET created_at=unixepoch()-1800 WHERE reference=?").run(held);
  const stats=await auth.fetch(request('/api/admin/stats',undefined,{authorization:'Bearer fixture'}),env);
  const review=(await stats.json()).payment_review;
  assert.ok(review.some(r=>r.reference===held && r.reason==='No Paynow response'));
  assert.ok(review.some(r=>r.reason==='Review domain queue'));
  const recovered=await auth.fetch(request('/api/payments/'+reference,undefined,headers),env);
  assert.equal((await recovered.json()).payment.status,'paid');
  console.log('Single prompt, pending recovery, atomic rollback, callback races, ZiG, renewal retry and admin exceptions passed');
}
assert.equal((await pay('/pricing')).status, 200);
assert.equal((await pay('/merchant-credentials/status?site_id=site', undefined, headers)).status, 200);
assert.equal((await pay('/merchant-credentials/status?site_id=site')).status, 401);
assert.equal((await pay('/merchant-credentials/status?site_id=site', undefined, { authorization: 'Bearer ' + otherToken })).status, 404);
const purchase = await pay('/store-payments/purchase', { site_id: 'site', phone: '0772000000' }, headers);
assert.equal(purchase.status, 200);
assert.equal(sqlite.prepare("SELECT status FROM store_payments_subscriptions WHERE site_id='site'").get().status, 'active');

const checkout = { site_id: 'site', items: [{ product_id: 'one', qty: 1 }], customer_phone: '0772000001',
  customer_name: 'Test customer', checkout_key: 'fixture-cart-identifier-1', shipping_address: 'Fixture address' };
sqlite.prepare("UPDATE sites SET content=? WHERE id='site'").run(JSON.stringify({
  content: { store_fulfilment: { delivery_fee_usd: 2, pickup_enabled: true, pickup_instructions: 'Front desk' } },
}));
const quote = await (await pay('/store/quote', { site_id: 'site', items: checkout.items })).json();
assert.equal(quote.total, 12);
assert.equal(quote.delivery_fee, 2);
assert.equal(quote.pickup_enabled, true);
const pickup = await (await pay('/store/quote', { site_id: 'site', items: checkout.items, delivery_method: 'pickup' })).json();
assert.equal(pickup.total, 10);
const placed = await pay('/store/checkout', { ...checkout, expected_total: quote.total, expected_currency: quote.currency });
assert.equal(placed.status, 200);
const placedOrder = await placed.json();
assert.equal((await (await pay('/store/checkout', checkout)).json()).reference, placedOrder.reference);
assert.equal((await pay('/store/checkout', { ...checkout, customer_phone: '0772000002', checkout_key: 'fixture-cart-identifier-2' })).status, 409);
assert.equal(sqlite.prepare("SELECT stock FROM products WHERE id='one'").get().stock, 0);
provider.get(placedOrder.reference).status = 'Cancelled';
assert.equal((await (await pay('/pay/status?ref=' + placedOrder.reference)).json()).status, 'cancelled');
assert.equal(sqlite.prepare("SELECT status FROM orders WHERE id=?").get(placedOrder.order_id).status, 'payment_failed');
assert.equal(sqlite.prepare("SELECT stock FROM products WHERE id='one'").get().stock, 1);

const delivered = await (await pay('/store/checkout', {
  ...checkout, items: [{ product_id: 'digital', qty: 1 }], checkout_key: 'fixture-cart-identifier-3', customer_email: 'buyer@example.test',
})).json();
assert.equal(delivered.status, 'pending');
provider.get(delivered.reference).status = 'Paid';
const paid = await (await pay('/pay/status?ref=' + delivered.reference)).json();
assert.equal(paid.status, 'paid');
assert.ok(paid.download_path);
assert.equal(await (await pay(paid.download_path)).text(), 'download');
assert.equal((await orders.fetch(request('/api/orders/' + delivered.order_id, { status: 'delivered' }, headers, 'PATCH'), environment)).status, 200);
assert.equal(await (await pay(paid.download_path)).text(), 'download');

const roomDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
const checkOut = new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 10);
const book = (path, body) => bookings.fetch(request(path, body), environment);
const stay = { site_id: 'site', resource_id: 'room', start_date: roomDate, end_date: checkOut,
  customer_name: 'Test guest', customer_email: 'guest@example.test' };
sqlite.exec(`
  INSERT INTO owners(id,phone,is_demo) VALUES('salon-demo-owner','email-only:salon-demo-owner',1);
  INSERT INTO sites(id,owner_id,site_name,draft_subdomain,status) VALUES('salon-demo','salon-demo-owner','Sample Salon','demo-salon','published');
  INSERT INTO resources(id,site_id,name,created_at) VALUES('salon-demo-staff','salon-demo','Demo stylist',unixepoch());
`);
const demoRoster = await book('/resources?site_id=salon-demo');
assert.equal(demoRoster.status, 200);
assert.equal((await demoRoster.json()).resources[0].id, 'salon-demo-staff');
assert.equal((await book('/resources?site_id=other-site')).status, 402);
const roomReservation = await book('/bookings', stay);
assert.equal(roomReservation.status, 201);
const roomBooking = await roomReservation.json();
assert.ok(roomBooking.manage_path);
assert.equal((await bookings.fetch(request(roomBooking.manage_path), environment)).status, 200);
assert.equal((await book('/bookings', stay)).status, 409);
const cancelled = await bookings.fetch(new Request('https://stage.example.test/manage-booking', {
  method: 'POST',
  body: new URLSearchParams({ token: new URL(roomBooking.manage_path, 'https://stage.example.test').searchParams.get('token'), action: 'cancel' }),
}), environment);
assert.equal(cancelled.status, 200);
assert.equal(sqlite.prepare("SELECT status FROM bookings WHERE id=?").get(roomBooking.booking.id).status,'cancelled');
sqlite.prepare("UPDATE sites SET content=? WHERE id='site'").run(JSON.stringify({
  content: { rooms: [{ resource_id: 'room', booking_policy: { min_nights: 2, nightly_amount: 30, deposit_percent: 25 } }] },
}));
assert.equal((await book('/bookings', stay)).status, 409);
const stayEnd = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
const longerStay = { ...stay, end_date: stayEnd, customer_phone: '0772000004' };
const roomQuote = await (await book('/bookings/room-quote?' + new URLSearchParams({
  site_id: 'site', resource_id: 'room', start_date: roomDate, end_date: stayEnd,
}).toString())).json();
assert.equal(roomQuote.total, 60);
assert.equal(roomQuote.deposit_amount, 15);
const roomDeposit = await (await book('/bookings', {
  ...longerStay, expected_deposit: roomQuote.deposit_amount, expected_currency: 'USD',
})).json();
assert.ok(roomDeposit.payment?.reference, JSON.stringify(roomDeposit));
provider.get(roomDeposit.payment.reference).status = 'Paid';
assert.equal((await (await pay('/pay/status?ref=' + roomDeposit.payment.reference)).json()).status, 'paid');
assert.equal(sqlite.prepare("SELECT amount FROM booking_payments WHERE booking_id=?").get(roomDeposit.booking.id).amount, 15);
const slot = { site_id: 'site', service_id: 'deposit', date: roomDate, start_time: '10:00',
  customer_name: 'Test guest', customer_phone: '0772000003', customer_email: 'guest@example.test' };
const held = await (await book('/bookings/slot', slot)).json();
assert.equal(held.booking?.payment_status, 'pending', JSON.stringify(held));
assert.equal(provider.get(held.payment.reference).amount, '3.00');
provider.get(held.payment.reference).status = 'Paid';
assert.equal((await (await pay('/pay/status?ref=' + held.payment.reference)).json()).status, 'paid');
assert.equal(sqlite.prepare("SELECT amount FROM booking_payments WHERE booking_id=?").get(held.booking.id).amount, 3);
await pay('/pay/status?ref=' + held.payment.reference);
assert.equal(sqlite.prepare("SELECT count(*) AS n FROM booking_payments WHERE booking_id=?").get(held.booking.id).n, 1);

const list = await auth.fetch(request('/api/orders?site_id=site', undefined, headers), environment);
assert.equal(list.status, 200);
assert.equal((await list.json()).orders.length, 2);
const storefront = await commerce.fetch(request('/commerce', {
  products: [{ id: 'one', name: 'Product', price: '$10' }], templateId: 'boutique-fashion',
  ctx: { siteId: 'site', waNum: '263772000001', storePaymentsEnabled: true },
}));
assert.equal(storefront.status, 200);
for (const value of Object.values(await storefront.json())) {
  if (typeof value !== 'string') continue;
  for (const script of value.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(script[1]);
}
const abandonedCheckout = await pay('/store/checkout', {
  ...checkout, customer_phone: '0772999000', checkout_key: 'fixture-cron-cancelled-cart',
});
assert.equal(abandonedCheckout.status, 200);
const { reference: missedReference } = await abandonedCheckout.json();
sqlite.prepare("UPDATE payments SET created_at=unixepoch()-360 WHERE reference=?").run(missedReference);
provider.get(missedReference).status = 'Cancelled';
const reconciler = new PaymentReconciler({}, environment);
const waiters = [];
await renewal.scheduled({ cron: '*/15 * * * *', scheduledTime: Date.parse('2030-01-01T01:15:00Z') },
  { ...environment, PAYMENTS_MAINTENANCE: reconciler }, { waitUntil: work => waiters.push(work) });
assert.equal(waiters.length, 1, 'Quarter-hour checks must not repeat daily renewal tasks');
await Promise.all(waiters);
assert.equal(sqlite.prepare("SELECT status FROM payments WHERE reference=?").get(missedReference).status, 'cancelled');
assert.equal(sqlite.prepare("SELECT stock FROM products WHERE id='one'").get().stock, 1);

console.log('Launch smoke passed: schema, owner sessions, checkout retry, stock reservation and release, digital delivery, order fulfilment, room overlaps and deposits, appointment deposit and ledger.');

// Private WhatsApp transfer using local D1 and storage fixtures only.
{
  const files = new Map();
  let manifest = {phone:'15550000000',brand:'Test Studio',description:'Original brief',copyAbout:'Studio copy',copyTagline:'Studio headline',id:'sample',template:'beauty-salon',logo:0,cover:2,n:3,accent:'#123456',city:'Bulawayo',offer:'Braids and nails',hours:'9 to 5'};
  const env = {...environment,
    WA_TRANSFER:{fetch:async (_,options)=>{
      const {index,secret}=JSON.parse(options.body);
      if(secret!=='a'.repeat(32))return new Response('',{status:404});
      if(index===undefined)return Response.json(manifest);
      return new Response(String(index),{headers:{'content-type':'image/png'}});
    }},
    TRIAL_FILES:{put:async(k,v)=>files.set(k,Buffer.from(v).toString()),delete:async keys=>keys.forEach(k=>files.delete(k))}
  };
  const run=(token=ownerToken,confirm=true,secret='a'.repeat(32))=>auth.fetch(request('/api/whatsapp-draft',{secret,confirm,plan:'.com'},{origin:'https://www.websites.co.zw',authorization:'Bearer '+token}),env);
  assert.equal((await run('bad')).status,401);
  assert.equal((await run(ownerToken,true,'b'.repeat(32))).status,410);
  assert.equal((await(await run(ownerToken,false)).json()).brand,'Test Studio');
  assert.equal(files.size,0);
  const {id}=await(await run()).json();
  assert.ok(id);
  const draft=sqlite.prepare('SELECT * FROM sites WHERE id=?').get(id);
  assert.equal(draft.status,'draft');
  const {theme,content}=JSON.parse(draft.content);
  assert.equal(content.about,'Original brief'); // Customer facts, not unverified generated copy.
  assert.equal(content._brief.description,'Original brief');
  assert.equal(content.tagline,'Test Studio');
  assert.equal(theme.font_pair,'garamond-jost');
  assert.equal(theme.custom_accent,'#123456');
  assert.equal(content.domain_preference,'.com');
  assert.equal(content.services.length,2);
  assert.equal(content.location,'Bulawayo');
  assert.equal(content.images.gallery.length,2);
  assert.equal(files.get(new URL(content.images.logo).pathname.slice(1)),'0');
  assert.equal(files.get(new URL(content.images.hero).pathname.slice(1)),'2');
  assert.equal((await(await run()).json()).id,id);
  assert.equal(files.size,3);
  assert.equal((await run(otherToken)).status,409);
  manifest={...manifest,concept:true};
  assert.equal((await run()).status,409);
  manifest={...manifest,id:'retail',concept:false,template:'bold-retail',offer:'Shoes and bags',n:0};
  const retail=await(await run()).json();
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM products WHERE site_id=? AND status='draft'").get(retail.id).n,2);
  const {catalog}=await import('../api/whatsapp-assistant/sales.mjs');
  const towns=['Gwanda','Mutare','Harare','Norton','Kariba','Hwange','Kwekwe','Ruwa','Gweru','Kadoma','Chinhoyi','Bindura','Marondera','Masvingo','Beitbridge'];
  for(const [i,[template]] of catalog.entries()){
    const brand='Verified Fixture '+i,city=towns[i],service='Service '+i,product='Product '+i;
    manifest={id:'personalized-fixture-'+i,phone:'15550000000',brand,template,city,description:'Verified description '+i,hours:'8am to 4pm',channel:'online orders',onlineSelling:true,services:[{name:service}],products:[{name:product,price:'21'}],n:1,logo:-1,cover:0,copyAbout:'Unverified sample copy'};
    const result=await run();assert.equal(result.status,200,template);
    const savedId=(await result.json()).id;
    const row=sqlite.prepare('SELECT * FROM sites WHERE id=?').get(savedId),data=JSON.parse(row.content).content;
    assert.equal(row.status,'draft');assert.equal(row.template_id,template);assert.equal(data.business_name,brand);assert.equal(data.location,city);assert.equal(data.about,manifest.description);
    assert.equal(data._brief.service_items[0].name,service);assert.equal(data._brief.catalogue[0].name,product);assert.equal(data._brief.online_selling,true);
    assert.equal(data.hours,manifest.hours);assert.equal(data.images.gallery.length,1);assert.equal(data.images.hero,data.images.gallery[0]);
    assert.equal(sqlite.prepare("SELECT name FROM products WHERE site_id=? AND status='draft'").get(savedId).name,product);
    assert.equal((await(await run()).json()).id,savedId);
  }
  console.log('Verified customer draft import across every WhatsApp template passed');
  console.log('Verified account, consent, media, theme, products, duplicate recovery and ownership passed');
}
// Domain queue. All DNS, HTTPS, payment and registrar calls use local fixtures.
{
  const previous=globalThis.fetch;
  const env={...environment,ADMIN_SECRET:'fixture',CF_ACCOUNT_ID:'fixture',CF_API_TOKEN:'fixture'};
  env.PAYMENTS_WORKER={fetch:r=>payments.fetch(r,env)};
  const maintenance=new PaymentReconciler({},env);
  const state=(id,tld='.com')=>sqlite.prepare('SELECT * FROM domain_jobs WHERE site_id=? AND tld=?').get(id,tld);
  const local=(id,action,body,authHeaders=headers)=>auth.fetch(request('/api/sites/'+id+'/'+action,body,authHeaders),env);
  const admin=async (path,body)=>auth.fetch(request('/api/admin/domain-queue/'+path,body,{authorization:'Bearer fixture'},'PUT'),env);
  const calls=[],maps=[];
  let ssl=false,quote='11.17';
  globalThis.fetch=async(input,opts)=>{
    const url=new URL(input);
    if(url.hostname==='cloudflare-dns.com')return Response.json({Status:3});
    if(url.hostname==='www.paynow.co.zw')return previous(input,opts);
    if(url.pathname==='/.well-known/websites-connection')
      return ssl?render.fetch(new Request(input),env):new Response('waiting',{status:503});
    assert.equal(url.hostname,'api.cloudflare.com');
    const ok=result=>Response.json({success:true,result});
    if(url.pathname.endsWith('/domain-check')) return ok({domains:[{name:JSON.parse(opts.body).domains[0],
      registrable:true,tier:'standard',pricing:{currency:'USD',registration_cost:quote}}]});
    if(url.pathname.endsWith('/registrations')){
      const order=JSON.parse(opts.body);
      calls.push(order);
      if(order.domain_name==='lostresponse.com')throw Error('fixture timeout');
      return ok({state:'in_progress'});
    }
    if(url.pathname.endsWith('/registration-status'))return ok({state:'succeeded'});
    if(url.pathname.endsWith('/zones'))return ok([{id:'z',name:url.searchParams.get('name'),status:'active',account:{id:'fixture'}}]);
    if(url.pathname.endsWith('/workers/domains')&&opts.method==='PUT'){
      maps.push(JSON.parse(opts.body).hostname);return ok({});
    }
    if(/(dns_records|workers\/routes|workers\/domains)$/.test(url.pathname))return ok([]);
    throw Error('Unexpected fixture operation');
  };
  const purchase=async id=>{
    sqlite.prepare("INSERT INTO sites(id,owner_id,site_name,status,plan,content) VALUES(?,'owner','Example','draft','starter','{}')").run(id);
    const wish=await local(id,'domain-wish',{choice_1:id,tld:'.co.zw',plan:'pro'});
    assert.equal(wish.status,200);
    assert.equal((await local(id,'domain-wish',{choice_1:id,tld:'.com',plan:'pro'})).status,200);
    const input={currency:'USD',phone:'0772000000',email:'owner@example.test',plan:'pro',confirmed_com:id+'.com'};
    assert.equal((await local(id,'publish',{...input,confirmed_com:'changed.com'})).status,409);
    const {reference}=await (await local(id,'publish',input)).json();
    assert.equal(state(id),undefined);
    provider.get(reference).status='Paid';
    await pay('/pay/status?ref='+reference,undefined,headers);
    assert.equal(state(id).state,'approved');
    assert.equal(state(id,'.co.zw').state,'manual');
  };
  try{
    await purchase('example');
    await Promise.all([maintenance.reconcile(),maintenance.reconcile()]);
    assert.deepEqual(calls,[{domain_name:'example.com',years:1,auto_renew:false}]);
    const wish=state('example','.co.zw').wish_id;
    const body={status:'registered',assigned:'example.co.zw',verified_owner:true};
    assert.equal((await admin(wish,{...body,verified_owner:false})).status,400);
    assert.equal((await admin(wish,{...body,assigned:'different.co.zw'})).status,400);
    assert.equal((await admin(wish,body)).status,200);
    for(let i=0;i<3;i++)await maintenance.reconcile();
    assert.deepEqual(maps.sort(),['example.co.zw','example.com']);
    assert.equal(state('example').state,'verifying');
    assert.equal((await local('example','primary-domain',{hostname:'example.com'})).status,409);
    ssl=true;
    await maintenance.reconcile();
    assert.equal(state('example').state,'active');
    assert.equal(state('example','.co.zw').state,'active');
    assert.equal((await local('example','primary-domain',{hostname:'example.co.zw'})).status,200);
    assert.equal((await local('example','primary-domain',{hostname:'example.com'},{authorization:'Bearer '+otherToken})).status,409);
    const redirect=await render.fetch(new Request('https://example.com/services?day=1'),env);
    assert.equal(redirect.headers.get('location'),'https://example.co.zw/services?day=1');
    await purchase('expensive');
    quote='12.01';await maintenance.reconcile();
    assert.equal(state('expensive').state,'review');
    assert.equal(calls.length,1);
    quote='11.17';await purchase('lostresponse');
    await maintenance.reconcile();await maintenance.reconcile();
    assert.equal(calls.length,2);
    assert.equal(state('lostresponse').state,'connect');
    for(let i=0;i<8;i++)sqlite.prepare("INSERT INTO domain_jobs(wish_id,site_id,payment_ref,hostname,tld,state,attempt_at,cost_cents) VALUES(?,?,'mock','mock.com','.com','active',unixepoch(),1200)").run('wish'+i,'mock'+i);
    await purchase('dailycap');await maintenance.reconcile();
    assert.equal(state('dailycap').state,'review');assert.equal(calls.length,2);
    sqlite.exec("DELETE FROM domain_jobs WHERE payment_ref='mock'");
    const directory=new MerchantDirectory({},{...env,SESSION_SECRET:'fixture'});
    const sales=async body=>(await directory.fetch(new Request('https://merchant.internal/',{method:'POST',body:JSON.stringify(body)}))).json();
    const lookup=tld=>sales({action:'domain-search',phone:'15550000000',ts:Math.floor(Date.now()/1000),query:'fixture',tld});
    assert.equal((await lookup('co.zw')).likely_taken,false);
    assert.equal((await lookup('com')).suggestions[0].available,true);
    assert.equal((await auth.fetch(request('/api/domain/search',{query:'fixture',tld:'com'},{}),env)).status,401);
    // Exercise the real authenticated claim, quote, Paynow signature check, activation and queue.
    for(const [tld,tier,total,names] of [['.co.zw','starter',25,['exampleone.co.zw','exampletwo.co.zw','examplethree.co.zw']],['.com','pro',45,['verifiedpromo.com']],['own','starter',25,['old.example.net']]]){
      const manifest={id:({'.com':'a','.co.zw':'b','own':'c'})[tld].repeat(32),phone:'15550000000',brand:'Studio',template:'beauty-salon',n:1,logo:0,
        direct:{names,tld,source:'974',price:1}};
      env.WA_TRANSFER={fetch:async(_,o)=>JSON.parse(o.body).index===undefined?Response.json(manifest):new Response('png',{headers:{'content-type':'image/png'}})};
      env.TRIAL_FILES={put:async()=>{}};
      const claim=token=>auth.fetch(request('/api/whatsapp-draft',{secret:'a'.repeat(32),confirm:true},{origin:'https://www.websites.co.zw',authorization:'Bearer '+token}),env);
      const {id,checkout}=await (await claim(ownerToken)).json();
      assert.equal(checkout,tier);
      assert.equal((await claim(otherToken)).status,409);
      assert.equal((await (await claim(ownerToken)).json()).id,id);
      const input={plan:tier,currency:'USD',phone:'0772000000',email:'owner@example.test',confirmed_com:tier==='pro'?names[0]:null,expected_total:total};
      assert.equal((await local(id,'publish',{...input,expected_total:1})).status,409);
      assert.equal((await local(id,'publish',{...input,plan:tier==='pro'?'starter':'pro',expected_total:total===25?45:25})).status,409);
      sqlite.exec("UPDATE direct_offer SET closes=unixepoch()-1");
      assert.equal((await local(id,'publish',input)).status,409);
      sqlite.exec("UPDATE direct_offer SET closes=unixepoch()+600");
      const {reference}=await (await local(id,'publish',input)).json();
      const tx=provider.get(reference);
      assert.equal(+tx.amount,total);
      assert.equal(state(id,tld),undefined);
      sqlite.exec("UPDATE direct_offer SET closes=unixepoch()-1");
      tx.status='Paid';tx.amount='1.00';
      const poll=()=>pay('/pay/status?ref='+reference,undefined,headers);
      await poll();
      assert.equal(state(id,tld),undefined);
      tx.amount=total+'.00';
      await poll();await poll();
      assert.equal(state(id,tld).state,tld==='own'?'ownership':tier==='pro'?'approved':'manual');
      assert.equal(state(id,tld).hostname,names[0]);
      const receipt=await auth.fetch(request('/api/billing/invoice?ref='+reference,undefined,headers),env);
      const pdf=await receipt.text();
      assert.match(pdf,/^%PDF/);
      assert.ok(pdf.includes('USD '+total+'.00')&&pdf.includes('Christmas')&&pdf.includes('renews at USD '+(total+5)));
      const purges=[];globalThis.caches={default:{delete:async r=>{purges.push(r.url);return true}}};
      const app={...env,SESSION_SECRET:'fixture'};
      const command=async body=>(await auth.fetch(request('/api/merchant-whatsapp',body,headers),app)).json();
      const phone=manifest.phone;
      const pair=await command({action:'start',site:id,phone});
      assert.ok(pair.token,JSON.stringify(pair));
      const proof=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(pair.token))).toString('hex');
      const chat=(action,command)=>sales({phone,action,ts:Math.floor(Date.now()/1000),command,proof});
      assert.equal((await chat('prove')).status,'confirm');
      assert.equal((await command({action:'confirm',id:pair.id})).state,'linked');
      await command({action:'enableText',id:pair.id});
      const pre=await chat('copy','Set tagline to Made in Bulawayo');
      const save=pre.text.match(/SAVE TEXT [a-f0-9]+/);
      assert.ok(save,pre.text);
      await chat('copy',save[0]);
      assert.ok(sqlite.prepare("SELECT content FROM sites WHERE id=?").get(id).content.includes('Made in Bulawayo'));
      await command({action:'enableProducts',id:pair.id});
      const stock=await chat('products','ADD PRODUCT Gift voucher | 12 | 3');
      const act=stock.text.match(/CONFIRM [a-f0-9]{10}/);
      assert.ok(act,stock.text);
      assert.match((await chat('products',act[0])).text,/Saved/);
      assert.equal(sqlite.prepare("SELECT stock FROM products WHERE site_id=? AND name='Gift voucher'").get(id).stock,3);
      await chat('unlink');
      assert.ok(purges.length>=2);delete globalThis.caches;
      console.log(tld,'same paid account invoice, proof, website copy and product update passed');

      assert.equal((await sales({action:'sales-stages',ids:[manifest.id]}))[manifest.id],'verified purchase');
      const site=sqlite.prepare('SELECT status,plan,expires_at-published_at term FROM sites WHERE id=?').get(id);
      assert.equal(site.status,'published');assert.equal(site.plan,tier);assert.equal(site.term,365*86400);
      sqlite.exec("UPDATE direct_offer SET closes=unixepoch()+600");
      assert.equal((await local(id,'renew',input)).status,409);
    }
    await maintenance.reconcile();await maintenance.reconcile();
    assert.equal(calls.filter(c=>c.domain_name==='verifiedpromo.com').length,1);
    assert.equal(calls.at(-1).auto_renew,false);
    console.log('Christmas $25/$45, wrong amount, plan substitution, expiry, late confirmation, ownership, domain jobs and renewals passed');

    console.log('Paid orders, domain confirmations, registrar limits, single attempt, local ownership, TLS, aliases and primary switching passed');
  }finally{globalThis.fetch=previous;}
}

// Test the real collection and delivery path with local providers only.
{
  const previous=globalThis.fetch,mail=[],wa=[];
  const env={...environment,SESSION_SECRET:'test',RESEND_API_KEY:'test',WA_TRANSFER:{async fetch(url,opts){
    assert.equal(url,'https://transfer.internal/billing');
    const data=JSON.parse(opts.body);
    assert.match(data.account,/^[a-f0-9]{64}$/);
    wa.push(data);
    return Response.json({status:'accepted',id:'wamid.mock'});
  }}};
  const tick=async()=>{
    const work=[];
    await renewal.scheduled({cron:'* * * * *',scheduledTime:Date.parse('2030-01-01T01:11:00Z')},
      {CUSTOMER_UPDATES:new CustomerUpdates({},env),PAYMENTS_MAINTENANCE:{reconcile:()=>assert.fail('unexpected payment check')}},
      {waitUntil(p){work.push(p);}});
    assert.equal(work.length,1);
    await Promise.all(work);
    assert.ok(sqlite.prepare('SELECT since FROM billing_config WHERE id=2').get().since);
  };
  const get=(path,who=headers,body)=>auth.fetch(request('/api/billing'+path,body,who),env);
  try{
    globalThis.fetch=async(url,opts)=>{
      assert.equal(url,'https://api.resend.com/emails');
      assert.ok(opts.headers['Idempotency-Key']);
      mail.push(JSON.parse(opts.body));
      return Response.json({id:'mock'});
    };
    sqlite.exec("UPDATE billing_config SET since=unixepoch()+60");
    await tick();
    assert.equal(mail.length+wa.length,0);
    sqlite.exec(`INSERT INTO payments(id,reference,site_id,integration,currency,amount,status,confirmed_at)
      VALUES('new-receipt','WCZ-new','site','usd','USD',30,'paid',unixepoch()+60),('unpaid','WCZ-open','site','usd','USD',50,'pending',NULL);
      INSERT INTO sites(id,owner_id,site_name,status,plan,published_at) VALUES('newtrial','owner','Salon','published','trial',unixepoch()+60);
      INSERT INTO domain_wishes(id,owner_id,site_id,choice_1) VALUES('newwish','owner','site','new');
      INSERT INTO domain_jobs(wish_id,site_id,payment_ref,hostname,tld,state,updated) VALUES('newwish','site','WCZ-new','new.co.zw','.co.zw','manual',unixepoch()+60)`);
    const invoice='/invoice?ref=WCZ-new';
    assert.equal((await get('',{})).status,401);
    assert.equal((await get(invoice,{authorization:'Bearer '+otherToken})).status,404);
    assert.equal((await get('/invoice?ref=WCZ-open')).status,404);
    assert.equal((await get('/whatsapp',headers,{action:'send'})).status,400);
    const doc=await (await get(invoice)).text();
    assert.match(doc,/^%PDF-1.4/);
    assert.match(doc,/USD 30.00/);
    await tick();await tick();
    assert.equal(mail.length,3);
    assert.equal(wa.length,3);
    assert.equal(atob(mail.find(m=>m.attachments).attachments[0].content),doc);
    assert.ok(mail.every(m=>m.to[0]==='merchant@example.test'));
    sqlite.exec("UPDATE domain_jobs SET state='active',updated=unixepoch()+65 WHERE wish_id='newwish'");
    await tick();
    assert.equal(wa.length,4);
    assert.match(wa.at(-1).detail,/connected and secure/);
    const history=await (await get('')).json();
    assert.ok(history.payments.every(p=>!['booking_deposit','store_purchase'].includes(p.purpose)));
    assert.equal(history.updates.length,4);
    const {notifyWhatsApp}=await import('../api/websites-cozw-renewal-cron.js');
    sqlite.exec("INSERT INTO sites(id,owner_id,site_name,status,plan,expires_at) VALUES('rem7','owner','Reminder','published','starter',unixepoch()+86400)");
    const rem=sqlite.prepare("SELECT * FROM sites WHERE id='rem7'").get();
    const queue=()=>notifyWhatsApp(env,rem,'renewal_reminder',{dueStage:1},false);
    assert.equal(await queue(),1);
    assert.equal(await queue(),0);
    await tick();await tick();
    assert.equal(mail.length,5);assert.equal(wa.length,5);
    assert.match(wa.at(-1).detail,/US\$30/);
    sqlite.exec("UPDATE billing_events SET status='queued',due=0 WHERE site_id='rem7'; UPDATE sites SET expires_at=expires_at+86400 WHERE id='rem7'");
    await tick();assert.equal(mail.length,5);assert.equal(wa.length,5);
    console.log('Owner history, invoice isolation, consent API, email, WhatsApp, trial and domain updates passed');
  }finally{globalThis.fetch=previous;}
}

// Separate Paynow contact from owner identity. Never put the account email into other checkouts.
{
  const previous=globalThis.fetch;
  sqlite.exec(`INSERT INTO paynow_preferences VALUES('owner','billing@example.test');
    INSERT INTO sites(id,owner_id,site_name,status,plan,content) VALUES('receipt-test','owner','Receipt','draft','starter','{}');`);
  const me=async token=>(await auth.fetch(request('/auth/me',undefined,{authorization:'Bearer '+token}),environment)).json();
  const account=(await me(ownerToken)).owner;
  assert.equal(account.paynow_email,'billing@example.test');
  assert.equal(account.email,'merchant@example.test');
  assert.equal((await me(otherToken)).owner.paynow_email,null);
  try{
    let form;
    globalThis.fetch=async (url,opts)=>{
      assert.equal(opts.redirect,"manual");
      form=new URLSearchParams(opts.body);
      return new Response(new URLSearchParams({status:'Error',error:'Test mode requires email billing@example.test'}));
    };
    const env={...environment,PAYNOW_USD_ID:' platform ',PAYNOW_USD_KEY:' '+providerKey+' '};
    const result=await payments.fetch(request('/pay',{site_id:'receipt-test',plan:'starter',currency:'USD',email:account.paynow_email,phone:'+263772000000'},headers),env);
    assert.equal(result.status,502);
    assert.equal(form.get('authemail'),account.paynow_email);
    assert.equal(form.get('method'),'ecocash');
    assert.equal(form.get('phone'),'0772000000');
    assert.equal(form.get('id'),'platform');
    assert.equal(form.get('amount'),'30.00');
    const hash=form.get('hash');
    form.delete('hash');
    assert.equal(hash,createHash('sha512').update([...form.values()].join('')+providerKey).digest('hex').toUpperCase());
    assert.ok(!(await result.text()).includes('@'));
    assert.equal(sqlite.prepare('SELECT reason FROM paynow_diagnostics WHERE reference=?').get(form.get('reference')).reason,'test_mode');
    assert.equal(sqlite.prepare("SELECT status FROM sites WHERE id='receipt-test'").get().status,'draft');
    console.log('Paynow payer separation, Express fields, signature and private failure diagnosis passed');
  }finally{globalThis.fetch=previous;}
}
{
  const env={...environment,SESSION_SECRET:'testing'};
  const call=(body,h=headers)=>auth.fetch(request('/api/merchant-whatsapp',body,h),env);
  const dir=new MerchantDirectory({},env);
  const phone='263771234567';
  const lookup=async(action='status',data={})=>(await dir.fetch(new Request('https://merchant.internal/',{
    method:'POST',body:JSON.stringify({action,phone,ts:Math.floor(Date.now()/1000),...data})
  }))).json();
  const start={action:'start',site:'site',phone:'0771234567'};
  assert.equal((await call(undefined,{})).status,401);
  assert.equal((await call({...start,site:'other-site'})).status,409);
  const initial=await (await call(start)).json();
  const rotate=id=>call({action:'regenerate',id});
  const replacement=await (await rotate(initial.id)).json();
  assert.notEqual(initial.token,replacement.token);
  assert.equal((await rotate(initial.id)).status,409);
  const previous=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(initial.token))).toString('hex');
  assert.equal((await lookup('prove',{proof:previous})).status,'invalid');
  sqlite.exec('UPDATE merchant_links SET expires=unixepoch()-450');
  assert.equal((await (await call()).json()).expired.id,replacement.id);
  assert.equal((await call({action:'regenerate',id:replacement.id},{authorization:'Bearer '+otherToken})).status,409);
  const {id,token,state,serverTime,expires}=await (await rotate(replacement.id)).json();
  assert.ok(expires-serverTime>=598&&expires-serverTime<=600);
  assert.equal(state,'waiting');
  assert.equal((await (await call()).json()).token,undefined);
  const proof=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
  const confirm={action:'confirm',id};
  assert.equal((await call(confirm)).status,409);
  assert.equal((await lookup('prove',{proof,phone:'263772345678'})).status,'invalid');
  assert.equal((await lookup('prove',{proof})).status,'confirm');
  assert.equal((await rotate(id)).status,409);
  assert.equal((await lookup('prove',{proof})).status,'invalid');
  assert.equal((await lookup()).status,'off');
  assert.equal((await call(confirm,{authorization:'Bearer '+otherToken})).status,409);
  assert.equal((await (await call(confirm)).json()).state,'linked');
  assert.equal((await lookup()).status,'linked');
  assert.equal((await call({action:'switch',id,site:'other-site'})).status,409);
  assert.equal((await rotate(id)).status,409);
  const shop=(op='list',extra={})=>lookup('shop-orders',{op,...extra});
  assert.ok((await shop()).disabled);
  assert.equal((await call({action:'enableOrders',id})).status,200);
  assert.equal((await (await call()).json()).orderAccess,1);
  sqlite.exec(`INSERT INTO orders(id,site_id,status,items_json,total_usd,wa_message,created_at,updated_at,created_epoch)
    VALUES ('seven-test','site','new','[]',25,'','now','now',unixepoch())`);
  const scoped=await shop();
  assert.ok(scoped.rows.some(r=>r.id==='seven-test'));
  const change={id:'seven-test',link:scoped.link,state:'new',total:25};
  assert.ok((await shop('list',{phone:'263772345678'})).disabled);
  assert.ok((await shop('apply',{...change,link:'old'})).stale);
  assert.ok((await shop('apply',{...change,state:'confirmed'})).stale);
  assert.equal((await shop('preview',change)).next,'confirmed');
  assert.ok((await shop('apply',{...change,total:19})).stale);
  assert.equal((await shop('apply',change)).next,'confirmed');
  assert.ok((await shop('apply',change)).stale);
  sqlite.exec("UPDATE orders SET status='paid' WHERE id='seven-test'");
  assert.equal((await shop('apply',{...change,state:'paid'})).next,'delivered');
  assert.equal((await call({action:'disableOrders',id})).status,200);
  assert.ok((await shop()).disabled);
  sqlite.exec("DELETE FROM orders WHERE id='seven-test'");
  console.log('Order scope, explicit permission, stale price, protected payment status, fulfilment and revoke passed');
  const product=async(command,media)=>lookup('products',{command,media});
  const approve=async preview=>{
    assert.match(preview.text,/CONFIRM [a-f0-9]{10}/);
    return preview.text.match(/CONFIRM [a-f0-9]{10}/)[0];
  };
  const grant=async action=>(await (await call({action,id})).json()).products;
  assert.match((await product('MY PRODUCTS')).text,/enable product/);
  assert.equal(await grant('enableProducts'),1);
  assert.match((await lookup('products',{command:'MY PRODUCTS',phone:'263775551234'})).text,/enable product/);
  const add='ADD PRODUCT Red dress | 25.50 | 3';
  const read=()=>sqlite.prepare("SELECT * FROM products WHERE site_id='site' AND name='Red dress'").get();
  const yes=await approve(await product(add));
  assert.ok(!read());
  assert.match((await product(yes)).text,/Saved/);
  assert.equal(read().stock,3);
  assert.match((await product(yes)).text,/expired/);
  const ref='#'+read().id.slice(-6);
  assert.ok((await product('MY PRODUCTS')).text.includes(ref));
  const old=await approve(await product('PRICE '+ref+' | 22'));
  sqlite.prepare('UPDATE products SET stock=2 WHERE id=?').run(read().id);
  assert.match((await product(old)).text,/changed/);
  assert.equal(read().base_price,25.5);
  const apply=async cmd=>product(await approve(await product(cmd)));
  sqlite.exec(`INSERT INTO products(id,site_id,name,base_price,has_variants) VALUES('tee','site','Tee',10,1);
    INSERT INTO product_variants(id,product_id,stock,option_values) VALUES('red','tee',2,'{"Size":"M","Color":"Red"}')`);
  const approveStock=await approve(await product('Set stock for Tee in Red size M to 5'));
  assert.match((await product(approveStock)).text,/Saved/);
  assert.match((await product(approveStock)).text,/expired/);
  assert.equal(sqlite.prepare("SELECT stock FROM product_variants WHERE id='red'").get().stock,5);
  await apply('PRICE '+ref+' | 20');
  assert.equal(read().base_price,20);
  await apply('SOLD '+ref);
  assert.equal(read().stock,0);
  await apply('STOCK '+ref+' | 5');
  assert.equal(read().stock,5);
  sqlite.prepare("INSERT INTO orders(id,site_id,items_json,wa_message,created_at,updated_at,created_epoch,stock_reserved) VALUES('hold','site',?,'',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,unixepoch(),1)").run(JSON.stringify([{product_id:read().id,qty:1}]));
  assert.equal(read().stock,4);
  assert.match((await apply('STOCK '+ref+' | 12')).text,/pending orders/);
  assert.equal(read().stock,4);
  sqlite.exec("UPDATE orders SET stock_reserved=0,status='cancelled' WHERE id='hold'");
  assert.equal(read().stock,5);
  const expired=await approve(await product('SOLD '+ref));
  sqlite.exec("UPDATE merchant_products SET deadline=0");
  assert.match((await product(expired)).text,/expired/);
  assert.equal(read().stock,5);
  const media={media:'123',digest:'mock'};
  const command=await approve(await product('PHOTO '+ref,media));
  assert.deepEqual((await product(command)).media,media);
  const form=new FormData();
  form.append('data',JSON.stringify({phone,action:'products',command,ts:Math.floor(Date.now()/1000)}));
  form.append('photo',new Blob(['photo'],{type:'image/png'}),'image.png');
  env.TRIAL_FILES={put:async key=>assert.ok(key.startsWith('sites/site/products/'))};
  assert.match((await (await dir.fetch(new Request('https://merchant.internal/',{method:'POST',body:form}))).json()).text,/Saved/);
  assert.match(read().image_url,/assets.websites.co.zw/);
  const cancel=await approve(await product('REMOVE PRODUCT '+ref));
  await product('CANCEL PRODUCT');
  assert.match((await product(cancel)).text,/expired/);
  const pending=await approve(await product('REMOVE PRODUCT '+ref));
  assert.equal(await grant('disableProducts'),0);
  await grant('enableProducts');
  assert.match((await product(pending)).text,/expired/);
  assert.equal(read().status,'active');
  await apply('REMOVE PRODUCT '+ref);
  assert.equal(read().status,'archived');
  console.log('Merchant grants, photo, price, inventory, stale edit, cancel, replay and archive passed');
  const copy=(action,extra={},h=headers)=>auth.fetch(request('/api/site-copy',{action,site:'site',...extra},h),env);
  const chatCopy=async command=>(await lookup('copy',{command})).text;
  const permission=async action=>(await (await call({action,id})).json()).copyEnabled;
  assert.equal((await copy('read',{},{})).status,401);
  assert.equal((await copy('read',{site:'other-site'})).status,403);
  sqlite.exec(`UPDATE sites SET content='{"content":{"about":"We make dresses.","tagline":"Our shop","products":[1]},"theme":{"color":"green"}}',template_id='bold-retail',status='published' WHERE id='site'`);
  const original=await (await copy('read')).json();
  const edit={version:original.version,key:'about',value:'We make dresses.'};
  assert.equal((await copy('save',edit)).status,400);
  assert.equal((await copy('save',{...edit,key:'business_name',approved:true})).status,400);
  assert.equal((await copy('save',{...edit,value:'<script>',approved:true})).status,400);
  env.COPY_AI={run:async()=>({response:'Find your next dress in our shop.'})};
  const suggestion=await (await copy('suggest',{...edit,instruction:'Make persuasive'})).json();
  assert.match(suggestion.text,/next dress/);
  assert.match(await chatCopy('MY TEXT'),/Enable text/);
  assert.equal(await permission('enableText'),1);
  assert.match(await chatCopy('MY TEXT'),/About/);
  const preview=await chatCopy('Rewrite my About to sound friendly');
  assert.match(preview,/next dress/);
  assert.match((await lookup("copy",{command:"CANCEL TEXT 0000000000"})).text,/changed/);
  const approveText=preview.match(/SAVE TEXT [a-f0-9]+/)[0];
  assert.equal((await (await copy('read')).json()).version,original.version);
  assert.equal((await copy('save',{...edit,value:'Handmade dresses.',approved:true})).status,200);
  assert.match(await chatCopy(approveText),/changed/);
  const cmd=async()=> (await chatCopy('Set tagline to Made in Bulawayo')).match(/SAVE TEXT [a-f0-9]+/)[0];
  const cancelled=await cmd();
  await chatCopy('CANCEL TEXT');
  assert.match(await chatCopy(cancelled),/changed/);
  const blocked=await cmd();
  await permission('disableText');
  assert.match(await chatCopy(blocked),/Enable text/);
  await permission('enableText');
  const saveCopy=await cmd();
  assert.match(await chatCopy(saveCopy),/saved/);
  assert.match(await chatCopy(saveCopy),/changed/);
  const after=JSON.parse(sqlite.prepare("SELECT content FROM sites WHERE id='site'").get().content);
  assert.equal(after.content.tagline,'Made in Bulawayo');
  assert.equal(after.content.about,'Handmade dresses.');
  assert.deepEqual(after.content.products,[1]);
  assert.equal(after.theme.color,'green');
  for(const tpl of ['boutique-fashion','fashion-retail']){
    const saved=sqlite.prepare("SELECT content,template_id FROM sites WHERE id='site'").get();
    const fixture=structuredClone(after);
    fixture.content.video={url:'https://example.test/file.mp4'};
    fixture.content.services=[{name:'Winter'}];
    sqlite.prepare("UPDATE sites SET template_id=?,content=? WHERE id='site'").run(tpl,JSON.stringify(fixture));
    for(const cmd of ['Set campaign visibility to hidden','Set collection Winter to Warm layers']){
      const prompt=await chatCopy(cmd);
      const approval=prompt.match(/SAVE TEXT [a-f0-9]+/)?.[0];assert.ok(approval,prompt);
      assert.match(await chatCopy(approval),/saved/);
      assert.match(await chatCopy(approval),/changed/);
    }
    const updated=JSON.parse(sqlite.prepare("SELECT content FROM sites WHERE id='site'").get().content);
    assert.equal(updated.theme.fashion.film,false);assert.equal(updated.content.services[0].body,'Warm layers');
    sqlite.prepare("UPDATE sites SET content=?,template_id=? WHERE id='site'").run(saved.content,saved.template_id);
  }
  assert.equal((await auth.fetch(request('/api/sites/site',{content:{content:{}}},headers,'PUT'),env)).status,409);
  assert.equal((await auth.fetch(request('/api/sites/site',{content:after},headers,'PUT'),env)).status,200);

  {
    const prev=sqlite.prepare("SELECT * FROM sites WHERE id='site'").get();
    sqlite.exec("UPDATE sites SET template_id='school-institution',draft_subdomain='school-test',status='draft' WHERE id='site'");
    const historyPath='/api/sites/site/school-history';
    assert.equal((await auth.fetch(request(historyPath),env)).status,401);
    const previousContent=JSON.parse(prev.content);
    previousContent.content.motto='New motto';
    assert.equal((await auth.fetch(request('/api/sites/site',{content:previousContent},headers,'PUT'),env)).status,200);
    const versions=await (await auth.fetch(request(historyPath,undefined,headers),env)).json();
    assert.equal(versions.versions.length,1);
    const prior=await (await auth.fetch(request(historyPath+'?id='+versions.versions[0].id,undefined,headers),env)).json();
    assert.deepEqual(JSON.parse(prior.versions[0].data),JSON.parse(prev.content));
    const previewPath='/api/sites/site/preview-token';
    const schoolDraft={tpl:'school-institution',data:{content:{motto:'Draft only'}}};
    assert.equal((await auth.fetch(request(previewPath,schoolDraft),env)).status,401);
    assert.equal((await auth.fetch(request(previewPath,schoolDraft,headers),env)).status,200);
    assert.ok(!sqlite.prepare("SELECT content FROM sites WHERE id='site'").get().content.includes('Draft only'));
    assert.match(await chatCopy('MY SCHOOL'),/Post a notice/);
    assert.equal((await lookup('editing',{})).school,1);
    assert.match(await chatCopy('SCHOOL EDITOR'),/school editor/);
    assert.match(await chatCopy('Set status to Tomorrow'),/Choose Open/);
    const pair=await chatCopy('Set status to Open for 2027');
    assert.match(pair,/Open for 2027/);
    assert.match(await chatCopy(pair.match(/SAVE TEXT [a-f0-9]+/)[0]),/saved/);
    const applied=JSON.parse(sqlite.prepare("SELECT content FROM sites WHERE id='site'").get().content).content;
    assert.equal(applied.intake,'2027');assert.equal(applied.status,'Open');
    const note=await chatCopy('Set notice to School opens on Monday');
    const approval=note.match(/SAVE TEXT [a-f0-9]+/)[0];
    assert.ok(!sqlite.prepare("SELECT content FROM sites WHERE id='site'").get().content.includes('opens on Monday'));
    assert.match(await chatCopy(approval),/saved/);
    assert.match(await chatCopy(approval),/changed/);
    assert.match(sqlite.prepare("SELECT content FROM sites WHERE id='site'").get().content,/opens on Monday/);
    const files=new Map();
    const pdfEnv={...env,TRIAL_FILES:{list:async()=>({objects:[]}),put:async(k,v)=>files.set(k,v),get:async k=>({body:files.get(k)})}};
    const path='https://stage.example.test/api/sites/site/school-pdf';
    const upload=(body,who=headers)=>auth.fetch(new Request(path,{method:'POST',headers:{...who,'content-type':'application/pdf','content-length':String(body.length)},body}),pdfEnv);
    assert.equal((await upload('invalid',{})).status,403);
    assert.equal((await upload('invalid')).status,400);
    assert.equal((await upload('%PDF-1.4\n/JavaScript\n%%EOF')).status,400);
    const file=await (await upload('%PDF-1.4\n%%EOF')).json();
    assert.ok(file.key);
    const download=()=>auth.fetch(new Request(path+'/'+file.key),pdfEnv);
    assert.equal((await download()).status,404);
    sqlite.prepare("UPDATE sites SET status='published',content=? WHERE id='site'").run(JSON.stringify({content:{schoolDocs:[file]}}));
    assert.equal((await download()).status,200);
    sqlite.prepare("UPDATE sites SET template_id=?,content=?,status=?,draft_subdomain=? WHERE id='site'").run(prev.template_id,prev.content,prev.status,prev.draft_subdomain);
    assert.equal((await download()).status,404);
    console.log('School permissions, WhatsApp approval/replay, public PDF upload and revocation passed');
  }

  sqlite.exec('UPDATE copy_usage SET used=20');
  const fresh=await (await copy('read')).json();
  assert.match((await (await copy('suggest',{...edit,version:fresh.version,instruction:'Shorten'})).json()).error,/20 AI/);
  console.log('Text editing approval, consent, conflict, replay, limits and field isolation passed');
  const accessImage=async action=>(await (await call({action,id})).json()).imagesEnabled;
  const picture=(command,media=null)=>lookup('images',{command,media});
  const mediaInfo={media:'42',digest:'a'.repeat(64)};
  const checkSite=()=>JSON.parse(sqlite.prepare("SELECT content FROM sites WHERE id='site'").get().content);
  const uploads=[];
  env.TRIAL_FILES={put:async(k)=>uploads.push(k),delete:async()=>{}};
  assert.match((await picture('MY IMAGES')).text,/Enable image/);
  assert.equal(await accessImage('enableImages'),1);
  const mode=await lookup("editing");
  assert.ok(mode.images&&mode.link&&mode.copy&&mode.products);
  assert.deepEqual(await lookup("editing",{phone:"263771111111"}),{});
  assert.match((await lookup('images',{command:'MY IMAGES',phone:'263771111111'})).text,/Enable image/);
  const uploadImage=async code=>{
    const message={phone,action:'images',ts:Math.floor(Date.now()/1000),command:'SAVE IMAGE '+code};
    const form=new FormData();
    form.append('data',JSON.stringify(message));
    form.append('photo',new Blob(['mock'],{type:'image/png'}),'photo.png');
    return (await dir.fetch(new Request('https://merchant.internal/',{method:'POST',body:form}))).json();
  };
  const logo=await picture('SITE LOGO',mediaInfo);
  assert.equal(logo.image.id,'42');
  assert.deepEqual((await picture('SAVE IMAGE '+logo.code)).media,mediaInfo);
  assert.equal(uploads.length,0);
  assert.match((await uploadImage(logo.code)).text,/saved/);
  assert.match((await uploadImage(logo.code)).text,/expired/);
  assert.equal(uploads.length,1);
  const logoUrl=checkSite().content.images.logo;
  assert.equal((await picture('SHOW SITE LOGO')).image,logoUrl);
  assert.match(logoUrl,/assets.websites.co.zw/);
  const photoOp=async cmd=>{
    const preview=await picture(cmd,mediaInfo);
    assert.match((await uploadImage(preview.code)).text,/saved/);
  };
  const textOp=async cmd=>{
    const preview=await picture(cmd);
    assert.match((await picture('SAVE IMAGE '+preview.code)).text,/saved/);
  };
  await photoOp('SITE BANNER');
  await photoOp('ADD GALLERY');
  await photoOp('ADD GALLERY');
  const firstPhoto=checkSite().content.images.gallery[0];
  assert.equal((await picture('SHOW GALLERY 1')).image,firstPhoto);
  await textOp('MOVE GALLERY 1 TO 2');
  assert.equal(checkSite().content.images.gallery[1],firstPhoto);
  await photoOp('REPLACE GALLERY 2');
  assert.notEqual(checkSite().content.images.gallery[1],firstPhoto);
  await textOp('REMOVE GALLERY 1');
  assert.equal(checkSite().content.images.gallery.length,1);
  await textOp('SITE COLOUR TEAL');
  assert.equal(checkSite().theme.custom_accent,'#11665E');
  assert.equal(checkSite().content.images.logo,logoUrl);
  assert.equal(checkSite().content.about,'Handmade dresses.');
  assert.deepEqual(checkSite().content.products,[1]);
  const p1=await picture('REMOVE SITE LOGO');
  const p2=await picture('REMOVE SITE BANNER');
  assert.match((await picture('SAVE IMAGE '+p1.code)).text,/expired/);
  await picture('CANCEL IMAGE '+p2.code);
  assert.match((await picture('SAVE IMAGE '+p2.code)).text,/expired/);
  const p3=await picture('SITE LOGO',mediaInfo);
  sqlite.exec("UPDATE merchant_images SET deadline=0");
  assert.match((await uploadImage(p3.code)).text,/expired/);
  const p4=await picture('SITE LOGO',mediaInfo);
  sqlite.exec("UPDATE sites SET content=json_set(content,'$.content.tagline','New') WHERE id='site'");
  assert.match((await uploadImage(p4.code)).text,/changed/);
  const p5=await picture('SITE LOGO',mediaInfo);
  assert.equal(await accessImage('disableImages'),0);
  assert.equal((await lookup("editing")).images,0);
  assert.match((await uploadImage(p5.code)).text,/Enable image/);
  await accessImage('enableImages');
  await textOp('REMOVE SITE LOGO');
  await textOp('REMOVE SITE BANNER');
  assert.ok(!checkSite().content.images.logo&&!checkSite().content.images.hero);
  const fullDoc=checkSite();
  fullDoc.content.images.gallery=Array(10).fill(firstPhoto);
  sqlite.prepare("UPDATE sites SET content=? WHERE id='site'").run(JSON.stringify(fullDoc));
  assert.match((await picture('ADD GALLERY',mediaInfo)).text,/full/);
  await photoOp('REPLACE GALLERY 10');
  assert.equal(checkSite().content.images.gallery.length,10);
  const richDoc=checkSite();
  richDoc.content.images.gallery=[];
  richDoc.content.gallery=[{caption:'Keep me',url:firstPhoto,category:'Events'},{type:'video',video_url:'sample'}];
  sqlite.prepare("UPDATE sites SET content=? WHERE id='site'").run(JSON.stringify(richDoc));
  await photoOp('REPLACE GALLERY 1');
  assert.equal(checkSite().content.gallery[0].caption,'Keep me');
  assert.match((await picture('REMOVE GALLERY 2')).text,/video/);
  console.log('Image permissions, album order, uploads, replacement, colour, stale previews, consent and metadata passed');

  sqlite.exec("UPDATE sites SET owner_id='other' WHERE id='site'");
  assert.equal((await lookup()).status,'off');
  sqlite.exec("UPDATE sites SET owner_id='owner' WHERE id='site'");
  await lookup('unlink');
  assert.equal((await lookup()).status,'off');
  await call(start);
  sqlite.exec('UPDATE merchant_links SET expires=0');
  assert.equal((await (await call()).json()).state,'off');
  console.log('Merchant identity, isolation, expiry, transfer and revocation passed');
}

{
  const {default:outreach}=await import('../api/websitesoutreachadmin.js');
  const staff={ADMIN_SECRET:'test',WA_STUDIO:{async fetch(url,opts){
    assert.equal(url,'https://studio.internal/create');
    assert.equal(opts.body.get('phone'),'263772000000');
    return Response.json({ok:true});
  }}};
  const page=await(await outreach.fetch(new Request('https://example.test/'),staff)).text();
  new Script(page.split('<script>').at(-1).split('</script>')[0]);
  const data=new FormData();data.set('phone','0772000000');
  const upload=key=>outreach.fetch(new Request('https://example.test/api/private-demo',{method:'POST',body:data,headers:{Authorization:'Bearer '+key}}),staff);
  assert.equal((await upload('wrong')).status,401);
  assert.equal((await upload('test')).status,200);
  const previousFetch=globalThis.fetch;
  try {
    globalThis.fetch=async url=>{
      const path=new URL(url).pathname;
      assert.match(path,/^\/templates\/(?:school-institution|boutique-fashion|creative-studio)\/(index\.html|config\.json)$/);
      return new Response(await readFile(new URL('..'+path,import.meta.url)));
    };
    const {default:writer}=await import('../api/websites-cozw-ai.js');
    const secret='test-copy';
    const env={...environment,...staff,DB:db,OUTREACH_OWNER_ID:'salon-demo-owner',AI_SERVICE_SECRET:secret,
      AI_WORKER:{fetch:req=>writer.fetch(req,{DB:db,AI_SERVICE_SECRET:secret,COPY_AI:{run:async(model,p)=>{
        assert.match(p.messages[1].content,/cotton scarves/);
        return {response:{about:'We make cotton scarves.',tagline:'Made in Harare'}};
      }}})}};
    const input={business_name:'Scarf Studio',template_id:'boutique-fashion',description:'we make cotton scarves',category:'Fashion'};
    const create=async e=>(await outreach.fetch(request('/api/demos',input,{Authorization:'Bearer test'}),e)).json();
    const read=id=>JSON.parse(sqlite.prepare('SELECT content FROM sites WHERE id=?').get(id).content).content;
    const success=await create(env);
    assert.equal(success.copy_status,'generated');
    assert.equal(read(success.id)._brief.description,input.description);
    assert.equal(read(success.id).about,'We make cotton scarves.');
    assert.match(await (await render.fetch(new Request(success.demo_url),{DB:db})).text(),/We make cotton scarves\./);
    const fallback=await create({...env,AI_WORKER:{fetch:async()=>new Response('',{status:503})}});
    assert.equal(fallback.copy_status,'fallback');
    assert.equal(read(fallback.id).about,input.description);
    const h={authorization:'Bearer '+ownerToken};
    const created=await (await auth.fetch(request('/api/sites',{site_name:input.business_name,template_id:input.template_id,brief:input},h),env)).json();
    const siteID=created.site.id;
    assert.equal(read(siteID).about,input.description);
    const gen=await auth.fetch(request('/api/sites/'+siteID+'/generate',input,h),env);
    assert.equal(gen.status,200);
    assert.equal(read(siteID).about,'We make cotton scarves.');
    assert.equal(read(siteID)._brief.description,input.description);
    console.log('Outreach and self-service saved original, generated and fallback copy passed');
    const fashion=await (await outreach.fetch(request('/api/demos',{business_name:'Streetwear Fixture',
      template_id:'boutique-fashion',description:'Original design brief',category:'Fashion',
      image_urls:['https://example.test/cover.jpg','https://example.test/gallery.jpg'],generate_ai_copy:false},
      {Authorization:'Bearer test'}),{...staff,DB:db,OUTREACH_OWNER_ID:'salon-demo-owner'})).json();
    const doc=JSON.parse(sqlite.prepare('SELECT content FROM sites WHERE id=?').get(fashion.id).content);
    assert.equal(doc.content._brief.description,'Original design brief');
    assert.equal(doc.content._brief.industry,'Fashion');
    assert.equal(doc.content.about,'Original design brief');
    assert.equal(doc.content.images.hero,'https://example.test/cover.jpg');
    assert.deepEqual(doc.content.images.gallery,['https://example.test/gallery.jpg']);
    const readFashion=async gallery=>{
      doc.content.gallery=gallery;
      sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(doc),fashion.id);
      return (await render.fetch(new Request(fashion.demo_url),{DB:db})).text();
    };
    assert.match(await readFashion([]),/class="g-item"><img src="https:\/\/example.test\/gallery.jpg"/);
    assert.match(await readFashion([{url:'https://example.test/new.jpg',caption:'Keep caption'}]),/new.jpg" alt="Keep caption"/);
    console.log('Outreach brief, cover, legacy empty gallery and rich captions passed');
    const demo=await (await outreach.fetch(request('/api/demos',{business_name:'School Fixture',template_id:'school-institution',
      generate_ai_copy:false},{Authorization:'Bearer test'}),{...staff,DB:db,OUTREACH_OWNER_ID:'salon-demo-owner'})).json();
    const content={theme:{sections:['hero','services','reviews','contact']},content:{business_name:'School Fixture',services:[{name:'Maths club'}]}};
    sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(content),demo.id);
    const html=await (await render.fetch(new Request(demo.demo_url),{DB:db})).text();
    assert.match(html,/si-prog__name">Maths club/);
    assert.match(html,/id="wcz-rev-submit"/);
    for(const [,script] of html.matchAll(/<script>([\s\S]*?)<\/script>/gi)) new Script(script);
    assert.doesNotMatch(html,/98%|Students Enrolled|Shop Merch/);
    content.content.stats=[{value:83,suffix:'%',label:'Results'}];
    content.content.layout='School & Academy';
    content.content.motto='Learning & <growing>';
    content.content.status='Open';content.content.intake='2027';
    content.content.portal='javascript:invalid';
    content.content.events=[{title:'Opening day',date:'2027-01-11'}];
    content.theme.sections.push('stats','events');
    sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(content),demo.id);
    const preview=await (await render.fetch(new Request(demo.demo_url),{DB:db})).text();
    const catalogue=await (await render.fetch(new Request('https://preview.websites.co.zw/api/live-preview?name=Example&template=school-institution&layout=academy'),{DB:db})).text();
    assert.doesNotMatch(catalogue,/83%|Opening day|Apply for 2027/);
    assert.match(catalogue,/A place to learn/);
    assert.match(preview,/Apply for 2027/);assert.match(preview,/83%/);assert.match(preview,/Opening day/);
    assert.match(preview,/Learning &amp; &lt;growing&gt;/);
    assert.doesNotMatch(preview,/javascript:invalid/);
    const checkSchool=async extra=>{
      const data={theme:{...content.theme,sections:['hero','about','services','team','gallery','contact']},
        content:{...content.content,welcome:'Welcome everyone',hours:{mon:{open:'07:30',close:'16:00'}},
          services:Array.from({length:6},(_,i)=>({name:'Programme '+i})),
          images:{hero:'https://example.test/hero.jpg',schoolStory:'https://example.test/story.jpg',schoolPortrait:'https://example.test/head.jpg',
            gallery:['https://example.test/campus.jpg']},...extra}};
      sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(data),demo.id);
      return (await render.fetch(new Request(demo.demo_url),{DB:db})).text();
    };
    const school=await checkSchool({});
    assert.match(school,/class="si-about__img"><img src="https:\/\/example.test\/story.jpg/);
    assert.match(school,/school-portrait"[^>]+head.jpg/);
    assert.match(school,/Operating hours[\s\S]*07:30/);
    assert.equal((school.match(/class="si-prog__name"/g)||[]).length,6);
    assert.equal((school.match(/src="https:\/\/example.test\/hero.jpg"/g)||[]).length,1);
    assert.ok(school.includes('campus.jpg'));
    const same=await checkSchool({images:{hero:'https://example.test/a.jpg',schoolStory:'https://example.test/a.jpg'}});
    assert.doesNotMatch(same,/class="si-about__img"|class="school-portrait"/);
    console.log('Independent school photos, six programmes, hours and text fallback passed');
    content.theme.sections.pop();content.theme.sections.pop();
    sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(content),demo.id);
    const hidden=await (await render.fetch(new Request(demo.demo_url),{DB:db})).text();
    assert.doesNotMatch(hidden,/83%|Opening day/);
    assert.doesNotMatch(html,/id="wcz-appearance"/);
    for (const [status,enabled,count] of [[null,true,0],['draft',true,0],['published',false,0],['published',true,2]]) {
      const studio={theme:{sections:['hero','contact']},content:{business_name:'Film',articles_enabled:enabled,
        articles:status?[{title:'Film notes',slug:'notes',status}]:[]}};
      sqlite.prepare('UPDATE sites SET template_id=?, content=? WHERE id=?').run('creative-studio',JSON.stringify(studio),demo.id);
      const page=await (await render.fetch(new Request(demo.demo_url),{DB:db})).text();
      assert.match(page,/class="cs-nav-links"/);
      assert.equal((page.match(/<a href="\/blog">Blog<\/a>/g)||[]).length,count);
      assert.doesNotMatch(page,/<a href="#(work|about|packages|sessions)">|<button[^>]+class="cs-(nav|mob)-book/);
    }
    for (const template of ['school-institution','boutique-fashion']) {
      for (const [mode,colour] of Object.entries({white:'#ffffff',ivory:'#faf8f4',cool:'#f5f7fa',dark:'#101010',original:null,'</style>':null})) {
        content.theme.appearance=mode;
        sqlite.prepare('UPDATE sites SET template_id=?, content=? WHERE id=?').run(template,JSON.stringify(content),demo.id);
        const url=new URL(demo.demo_url);
        url.searchParams.set('appearance','cool'); // Public demo must keep the saved design.
        const response=await render.fetch(new Request(url),{DB:db});
        assert.equal(response.status,200);
        const page=await response.text();
        assert.equal(page.includes('id="wcz-appearance"'),!!colour);
        if(colour) assert.ok(page.includes('--ap-page:'+colour+';'));
      }
    }
  } finally {globalThis.fetch=previousFetch}
  console.log('Outreach authentication, private studio and school preview scripts passed');
}

// A separate identity verification purpose for chat. Real Workers, no external payment or mail.
{
 const before=globalThis.fetch;
 const phone='263771111222',payer='263772222333';
 let code='',manifest,prompts=0;
 const env={...environment,SESSION_SECRET:'session-fixture',OTP_HMAC_SECRET:'auth-fixture',RESEND_API_KEY:'mock',
  CF_ACCOUNT_ID:'fixture',CF_API_TOKEN:'mock',TRIAL_FILES:{put:async()=>{}},
  WA_TRANSFER:{async fetch(_,init){
   const {index}=JSON.parse(init.body);
   return index===undefined?Response.json(manifest):new Response('image',{headers:{'content-type':'image/png'}});
  }}};
 env.PAYMENTS_WORKER={fetch:r=>payments.fetch(r,env)};
 const dir=new MerchantDirectory({},env);
 const api=async(op,extra={})=>(await dir.fetch(new Request('https://merchant.internal/',{method:'POST',body:JSON.stringify({phone,action:'checkout',op,ts:Math.floor(Date.now()/1000),...extra})}))).json();
 globalThis.fetch=async(url,opts)=>{
  if(String(url)==='https://api.resend.com/emails'){
   const mail=JSON.parse(opts.body);
   code=mail.html.match(/>(\d{6})<\/div>/)[1];
   return Response.json({id:'fixture'});
  }
  if(String(url).endsWith('/domain-check'))return Response.json({success:true,result:{domains:[{name:'nativeorder.com',registrable:true,tier:'standard',pricing:{currency:'USD',registration_cost:11.17}}]}});
  if(String(url).includes('/remotetransaction'))prompts++;
  return before(url,opts);
 };
 try{
  sqlite.exec("UPDATE direct_offer SET closes=unixepoch()+3600");
  for(const [tld,email,amount] of [['.co.zw','new-native@example.test',25],['.com','merchant@example.test',45]]){
   const secret=crypto.randomUUID().replaceAll('-','');
   manifest={phone,brand:'Junza Construction',template:'hardware-store',id:crypto.randomUUID().replaceAll('-',''),city:'Bulawayo',hours:'Mon-Fri 8-5, Saturday 8-1',offer:'Paving',n:1,logo:-1,cover:0,direct:{tld,names:['nativeorder'+tld]}};
   assert.equal((await api('request',{secret,email,phone:payer})).error,'expired');
   assert.equal((await api('request',{secret,email})).ok,true);
   assert.equal((await api('verify',{secret,code:'000000'})).error,'invalid_code');
   assert.equal((await auth.fetch(request('/auth/verify-otp',{email,code}),env)).ok,false);
   sqlite.exec("UPDATE otp_codes SET expires_at=unixepoch()-1 WHERE phone LIKE 'wa:%'");
   assert.equal((await api('verify',{secret,code})).error,'code_expired_or_missing');
   sqlite.exec("UPDATE otp_codes SET created_at=created_at-2 WHERE phone LIKE 'wa:%'");
   assert.equal((await api('request',{secret,email})).ok,true);
   const result=await api('verify',{secret,code});
   const site=result.site;
   assert.ok(site,result.error);
   assert.equal((await api('verify',{secret,code})).error,'code_expired_or_missing');
   const saved=sqlite.prepare('SELECT * FROM sites WHERE id=?').get(site);
   assert.ok(saved.content.includes('Saturday'));
   assert.equal(sqlite.prepare('SELECT count(*) n FROM owners WHERE email=?').get(email).n,1);
   if(tld==='.com')assert.equal(saved.owner_id,'owner');
   assert.equal((await api('quote',{site,payer,phone:payer})).error,'missing');
   const quote=await api('quote',{site,payer});
   assert.equal(quote.amount,amount);
   assert.equal((await api('pay',{site,payer:phone,nonce:quote.nonce})).error,'check');
   const old=prompts;
   const start=()=>api('pay',{site,payer,nonce:quote.nonce});
   const a=await start();
   assert.ok(a.prompt,JSON.stringify(a));await start();
   assert.equal(prompts,old+1);
   const tx=sqlite.prepare("SELECT * FROM payments WHERE site_id=?").get(site);
   assert.equal(tx.amount,amount);
   assert.equal((await api('status',{site})).status,'pending');
   assert.equal((await api('receipt',{site})).pdf,undefined);
   assert.equal(sqlite.prepare("SELECT count(*) n FROM merchant_links WHERE site_id=?").get(site).n,0);
   provider.get(tx.reference).status='Paid';
   const paid=await api('status',{site});
   assert.equal(paid.status,'paid');
   assert.equal(sqlite.prepare("SELECT state FROM domain_jobs WHERE site_id=?").get(site).state,tld==='.com'?'approved':'manual');
   assert.equal(sqlite.prepare("SELECT content FROM sites WHERE id=?").get(site).content,saved.content);
   const invoice=await api('receipt',{site});
   assert.match(invoice.pdf,/^%PDF/);assert.ok(invoice.pdf.includes(tx.reference));
   assert.equal((await api('receipt',{site,phone:payer})).pdf,undefined);
   assert.equal((await api('quote',{site,payer,renew:true})).amount,amount+5);
   if(tld==='.co.zw'){
    assert.equal(paid.linked,true);
    sqlite.prepare('UPDATE wa_orders SET expires=unixepoch()-1 WHERE site_id=?').run(site);
    assert.equal((await api('restore',{phone:payer})).restored,false);
    assert.equal((await api('restore')).restored,true);
    const edit=await api('',{action:'editing'});
    assert.ok(edit.link&&edit.products&&edit.copy&&edit.images);
   }
  }
  assert.equal((await api('list')).sites.length,2);
  const totals=await api('',{action:'sales-counts'});
  assert.ok(totals.buyers>0&&totals.active>0);
  await api('',{action:'unlink'});
  assert.equal((await api('list')).sites.length,0);
  // Same-name Outreach sites must be claimed by revision, never by title.
  const {default:studio}=await import('../api/websitesoutreachadmin.js');
  const email='merchant@example.test';
  const create=async()=> (await studio.fetch(request('/api/demos',{business_name:'Demo Business',phone,email,
    template_id:'bold-retail',generate_ai_copy:false,logo_url:'https://example.test/logo.png',hero_url:'https://example.test/photo.jpg'},
    {Authorization:'Bearer fixture'}),{...env,ADMIN_SECRET:'fixture',OUTREACH_OWNER_ID:'salon-demo-owner'})).json();
  const original=await create(),other=await create();
  const matches=(await api('recognize')).demos.filter(d=>d.title==='Demo Business');
  assert.equal(matches.length,2);
  assert.notEqual(matches[0].ref,matches[1].ref);
  const readSite=id=>sqlite.prepare('SELECT * FROM sites WHERE id=?').get(id);
  const row=readSite(original.id);
  const token=new URL(original.demo_url).searchParams.get('preview_token');
  const digest=createHash('sha256').update(JSON.stringify([row.id,row.owner_id,row.site_name,row.template_id,row.content,token])).digest('hex');
  const ref=(row.id.slice(5)+'-'+digest.slice(0,32)).replace(/[a-f0-9]/g,c=>String.fromCharCode(97+parseInt(c,16)));
  const claimLink=(key='fixture')=>studio.fetch(request('/api/demos/'+row.id+'/claim-link',{}, {Authorization:'Bearer '+key}),{...env,ADMIN_SECRET:'fixture'});
  assert.equal((await claimLink('wrong')).status,401);
  const link=await (await claimLink()).json();
  assert.equal(link.emailRequired,true);
  assert.equal(new URL(link.link).searchParams.get('text'),'Claim this website '+ref);
  assert.ok(!link.link.includes(token));
  sqlite.prepare("UPDATE sites SET site_name='Edited demo' WHERE id=?").run(row.id);
  assert.equal((await api('outreach',{ref})).error,'review');
  assert.equal((await api('view-prepared',{ref})).error,'review');
  sqlite.prepare("UPDATE sites SET site_name=? WHERE id=?").run(row.site_name,row.id);
  assert.equal((await api('outreach',{ref,phone:payer})).error,'review');
  assert.equal((await api('outreach',{ref})).id,original.id);
  const secret=crypto.randomUUID().replaceAll('-','');
  manifest={phone,id:row.id,brand:row.site_name,template:row.template_id,concept:true,outreach:ref,direct:{tld:'.co.zw',names:['studio.co.zw']}};
  assert.equal((await api('request',{secret,email:'other@example.test'})).error,'review');
  assert.equal((await api('request',{secret,email})).ok,true);
  // Six requests across separate drafts on this sender must still hit the hourly cap.
  sqlite.exec('SAVEPOINT sender_cap');
  const scope=sqlite.prepare("SELECT phone FROM otp_codes WHERE email=? AND phone LIKE 'wa:%' ORDER BY rowid DESC LIMIT 1").get(email).phone;
  assert.ok(scope.length>50);
  for(let i=0;i<6;i++)sqlite.prepare("INSERT INTO otp_codes(id,phone,code_hash,expires_at) VALUES(?,?,?,unixepoch()+600)").run('cap'+i,scope.slice(0,scope.lastIndexOf(':')+1)+i,'fixture');
  assert.equal((await api('request',{secret,email})).error,'too_many_requests');
  sqlite.exec('ROLLBACK TO sender_cap; RELEASE sender_cap');
  const transferred=await api('verify',{secret,code});
  assert.equal(transferred.site,row.id);
  assert.equal((await claimLink()).status,409);
  assert.equal(readSite(row.id).owner_id,'owner');
  assert.equal(readSite(row.id).content,row.content);
  assert.equal(readSite(row.id).is_prospect_demo,0);
  assert.equal(readSite(other.id).owner_id,row.owner_id);
  assert.equal((await api('outreach',{ref})).error,'review');
  assert.equal(sqlite.prepare('SELECT count(*) n FROM preview_tokens WHERE site_id=?').get(row.id).n,0);
  console.log('Verified Outreach transfer, identity, same-name isolation, content and replay passed');
  console.log('Native order OTP scope, wrong code, expiry, replay, sender isolation, masked alternate payer, duplicate pay, both tiers, paid links, receipts and revocation passed');
  // Checkout-path verification for each template using distinct test identities.
  // Never call pay here: quote only, with the in-memory email and provider stubs.
  const {catalog}=await import('../api/whatsapp-assistant/sales.mjs');
  const towns=['Gwanda','Mutare','Harare','Norton','Kariba','Hwange','Kwekwe','Ruwa','Gweru','Kadoma','Chinhoyi','Bindura','Marondera','Masvingo','Beitbridge'];
  const initialPrompts=prompts;
  for(const [i,[template]] of catalog.entries()){
    const sender='2637798'+String(i).padStart(5,'0'),email='personalize-'+i+'@example.test',secret=crypto.randomUUID().replaceAll('-','');
    const city=towns[i],brand='Checkout Fixture '+i,service='Service '+i,product='Product '+i;
    manifest={phone:sender,brand,template,id:crypto.randomUUID().replaceAll('-',''),city,description:'Customer verified description '+i,hours:'8am to 5pm',channel:'online orders',onlineSelling:true,services:[{name:service}],products:[{name:product,price:'12'}],n:1,logo:-1,cover:0,direct:{tld:'.co.zw',names:['personalizationfixture'+i+'.co.zw']}};
    const call=async(op,extra={})=>(await dir.fetch(new Request('https://merchant.internal/',{method:'POST',body:JSON.stringify({phone:sender,action:'checkout',op,ts:Math.floor(Date.now()/1000),...extra})}))).json();
    const requested=await call('request',{secret,email});
    assert.equal(requested.ok,true,template+' verification request');
    const verified=await call('verify',{secret,code});
    assert.ok(verified.site,template+' account verification: '+JSON.stringify(verified));
    const saved=sqlite.prepare('SELECT * FROM sites WHERE id=?').get(verified.site);
    const content=JSON.parse(saved.content).content;
    assert.equal(content.business_name,brand);assert.equal(content.location,city);assert.equal(content.about,manifest.description);
    assert.equal(content._brief.service_items[0].name,service);assert.equal(content._brief.catalogue[0].name,product);
    assert.equal(content._brief.online_selling,true);assert.equal(content.images.hero,content.images.gallery[0]);
    const quote=await call('quote',{site:verified.site,payer:sender});assert.equal(quote.amount,25,template+' checkout quote');
    assert.equal(sqlite.prepare('SELECT content FROM sites WHERE id=?').get(verified.site).content,saved.content);
    assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM payments WHERE site_id=?').get(verified.site).n,0);
  }
  assert.equal(prompts,initialPrompts);
  console.log('Verified email, persisted personalized facts and checkout quote for all 15 WhatsApp templates passed; no prompts sent');

 }finally{globalThis.fetch=before}
}
// Never use network Paynow or customer data in these tests.
{
 const {default:outreach}=await import('../api/websitesoutreachadmin.js');
 const {default:products}=await import('../api/websites-products-worker.js');
 sqlite.exec(await readFile(new URL('../api/migrations/012_demo_prompt.sql',import.meta.url),'utf8'));
 const staff={...environment,ADMIN_SECRET:'fixture',OUTREACH_OWNER_ID:'owner',SESSION_SECRET:'fixture'};
 const admin=(path,data={})=>outreach.fetch(request(path,data,{authorization:'Bearer fixture'}),staff);
 const demo=await (await admin('/api/demos',{business_name:'Cotton Test',template_id:'boutique-fashion',phone:'0772111222',generate_ai_copy:false})).json();
 const grant=await (await admin('/api/demos/'+demo.id+'/editor')).json();
 assert.ok(grant.token,JSON.stringify(grant));
 assert.equal((await admin('/api/demos/'+demo.id+'/prompt-access',{enable:true})).status,200);
 const header={authorization:'Bearer '+grant.token};
 const item={site_id:demo.id,name:'Cotton tee',base_price:15};
 const product=(path,data,method)=>products.fetch(request(path,data,header,method),staff);
 assert.equal((await product('/products',{...item,site_id:'site'})).status,403);
 assert.equal((await product('/products',{...item,product_type:'digital'})).status,403);
 const created=await (await product('/products',item)).json();
 assert.ok(created.product?.id,JSON.stringify(created));
 const variants=[{option_values:{Size:'M',Color:'Red'},price_delta:2,stock:3},{option_values:{Size:'S',Color:'Red'},stock:0}];
 const set=await product('/products/'+created.product.id+'/variants',{option_names:['Size','Color'],variants},'PUT');
 assert.equal(set.ok,true,await set.text());
 const original=sqlite.prepare('SELECT content FROM sites WHERE id=?').get(demo.id).content;
 const ai=await auth.fetch(request('/api/sites/'+demo.id+'/generate',{business_name:'Test'},header),
   {...staff,AI_SERVICE_SECRET:'secret',AI_WORKER:{fetch:()=>Response.json({content:{about:'Demo',tagline:'Hi'}})}});
 assert.equal(ai.status,200);
 assert.equal(sqlite.prepare('SELECT content FROM sites WHERE id=?').get(demo.id).content,original);
 const raw=JSON.parse(original);
 raw.content.newsletter_url='https://example.test/letters';raw.content.reviews_enabled=false;
 raw.content.video_url='https://example.test/film.mp4';raw.theme.sections.push('products','reviews','services');
 raw.content.services=[{name:'Winter',photo:'https://example.test/winter.jpg'}];
 raw.theme.productCollections={[created.product.id]:'Winter'};
 sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(raw),demo.id);
 const old=globalThis.fetch;
 let page;
 try{
   globalThis.fetch=async u=>new Response(await readFile(new URL('..'+new URL(u).pathname,import.meta.url)));
   // Only a valid prospect revision can fetch a card. Neither the bot nor the JPG counts as a view.
   const cardEnv={DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))}};
   const bot=async url=>render.fetch(new Request(url,{headers:{'User-Agent':'WhatsApp/2.24'}}),cardEnv);
   const viewed=()=>sqlite.prepare('SELECT first_viewed_at FROM preview_tokens WHERE site_id=?').get(demo.id).first_viewed_at;
   const pipeline=async()=> (await (await outreach.fetch(request('/api/demos',undefined,{authorization:'Bearer fixture'}),staff)).json()).demos;
   const metric=async()=> (await pipeline()).find(d=>d.id===demo.id);
   assert.equal((await metric()).status,'created');
   const claimed=(await pipeline()).find(d=>d.status==='claimed');
   assert.ok(claimed&&claimed.demo_url===null);
   await admin('/api/sends',{site_id:demo.id,channel:'copy'});
   assert.ok((await metric()).copied);
   assert.equal((await metric()).status,'created');
   await admin('/api/sends',{site_id:demo.id,channel:'whatsapp'});
   assert.equal((await metric()).status,'initiated');
   sqlite.exec('SAVEPOINT legacy_view');
   sqlite.prepare('UPDATE preview_tokens SET first_viewed_at=1 WHERE site_id=?').run(demo.id);
   assert.equal((await metric()).status,'historical');
   assert.equal((await metric()).opens,0);
   sqlite.exec('ROLLBACK TO legacy_view; RELEASE legacy_view');
   await render.fetch(new Request(demo.demo_url+'&staff_preview=1'),cardEnv);
   await render.fetch(new Request(demo.demo_url,{headers:{Purpose:'prefetch'}}),cardEnv);
   assert.equal((await metric()).opens,0);
   const botPage=await (await bot(demo.demo_url)).text();
   const card=botPage.match(/property="og:image" content="([^"]+)"/)?.[1];
   assert.match(card,/\/_outreach\/[a-f0-9]{64}\.jpg$/);
   assert.equal(viewed(),null);
   const staffImage=new URL(demo.demo_url);staffImage.pathname='/_outreach/share.jpg';
   const calls=[];
   cardEnv.CARDS={get:async k=>{calls.push(k);return {body:new Uint8Array([255,216,255])}}};
   assert.equal((await bot(card)).headers.get('content-type'),'image/jpeg');
   assert.equal((await bot(staffImage)).status,200);
   assert.equal(calls[0],calls[1]);assert.equal(viewed(),null);
   assert.equal((await bot(staffImage.origin+staffImage.pathname)).status,404);
   sqlite.exec('SAVEPOINT expired');
   sqlite.prepare('UPDATE preview_tokens SET expires_at=1 WHERE site_id=?').run(demo.id);
   assert.equal((await bot(card)).status,404);
   sqlite.exec('ROLLBACK TO expired; RELEASE expired');
   sqlite.exec('SAVEPOINT edited');
   sqlite.prepare("UPDATE sites SET site_name='Edited' WHERE id=?").run(demo.id);
   assert.equal((await bot(card)).status,404);
   assert.ok(!(await (await bot(demo.demo_url)).text()).includes(card));
   sqlite.exec('ROLLBACK TO edited; RELEASE edited');
   assert.equal(calls.length,2);
   assert.equal((await metric()).opens,0);
   for(let n=0;n<2;n++)await render.fetch(new Request(demo.demo_url),cardEnv);
   const opened=await metric();
   assert.equal(opened.status,'opened');
   assert.equal(opened.opens,2);
   assert.ok(opened.last_open>=opened.viewed_at);
   console.log('Outreach copy, initiation, staff and prefetch exclusions, repeat requests and claimed isolation passed');
   console.log('Private OG metadata, crawler exclusion, screenshot authorisation, edit invalidation and expiry passed');
   for(const tpl of ['bold-retail','fashion-retail','grocery-fmcg','hardware-store','school-institution','boutique-fashion']){
     sqlite.prepare('UPDATE sites SET template_id=? WHERE id=?').run(tpl,demo.id);
     if(['fashion-retail','boutique-fashion'].includes(tpl)){
       const sample=structuredClone(raw);
       sample.theme.sections.push('gallery','shop');
       sample.content.about='Founder story';sample.content.gallery=['https://example.test/look.jpg','https://example.test/second.jpg','https://example.test/third.jpg'];
       sample.theme.font_pair='school-classic';sample.theme.font_custom=true;
       sample.theme.fashion={portrait:'https://example.test/founder.jpg',caption:'Founder',track:'https://soundcloud.com/nomashawekazi-michelle-siqabuziwenkosi-damasane/thinking-about-the-way',looks:Object.fromEntries(sample.content.gallery.map(url=>[url,created.product.id]))};
       if(tpl==='fashion-retail')sample.content.services=[];
       sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(sample),demo.id);
       const draft=await auth.fetch(request('/api/sites/'+demo.id+'/generate',{fashionCopy:'product',name:'Tee',facts:'cotton'},header),{...staff,COPY_AI:{run:async()=>({response:'Shop the cotton tee.'})}});
       assert.equal((await draft.json()).text,'Shop the cotton tee.');
     }
     else if(tpl==='school-institution'){
       const school=structuredClone(raw);school.theme.sections.push('shop');school.content.shopTitle='Study packs';
       sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(school),demo.id);
     }else sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(raw),demo.id);
     const testPage=await (await render.fetch(new Request(demo.demo_url),{DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))}})).text();
     if(tpl==='school-institution'){
       assert.match(testPage,/href="#shop"[^>]*>Study packs/);
       if(process.env.SAVE_STORE_FIXTURE)await (await import('node:fs/promises')).writeFile(process.env.SAVE_STORE_FIXTURE+'.school.html',testPage);
     }
     if(['fashion-retail','boutique-fashion'].includes(tpl)){
       if(process.env.SAVE_STORE_FIXTURE)await (await import('node:fs/promises')).writeFile(process.env.SAVE_STORE_FIXTURE+'.'+tpl,testPage);
       assert.ok(testPage.includes("look-viewer") && !testPage.includes("Open on SoundCloud") && !testPage.includes('id="lb"'),tpl+" inline music and gallery");
       for(const needle of ['id="site-typography"','Merriweather','data-shop-collection="Winter"','founder.jpg','id="brand-film"','id="store-sound"','data-cat="Winter"'])assert.ok(testPage.includes(needle),tpl+' '+needle);
     }
     assert.ok(testPage.includes('WCZ_SIMULATION = true')&&testPage.includes('Cotton tee'),tpl+' '+testPage.slice(0,80));
   }
   page=await (await render.fetch(new Request(demo.demo_url),{DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))}})).text();
 }finally{globalThis.fetch=old}
 assert.ok(page.includes('WCZ_SIMULATION = true'),page.slice(0,170));
 assert.ok(page.includes('Cotton tee')&&page.includes('film.mp4')&&page.includes('example.test/letters'));
 assert.ok(!page.includes('id="reviews"'));
 assert.ok(page.includes('data-shop-collection="Winter"')&&page.includes('winter.jpg')&&page.includes('data-cat="Winter"'));
 for(const m of page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi))new Script(m[1]);
 const ref=page.match(/WCZ_PROMPT_REF = "([a-p-]+)"/)?.[1];
 assert.ok(ref);
 if(process.env.SAVE_STORE_FIXTURE)await (await import('node:fs/promises')).writeFile(process.env.SAVE_STORE_FIXTURE,page);
 // The editor preview also supports US$1 tests, independent of real inventory.
 const simple=await (await product('/products',{...item,name:'Sweat',base_price:25})).json();
 const second=await (await product('/products',{...item,name:'Premium Knit Shirt',base_price:40})).json();
 sqlite.prepare("INSERT INTO preview_tokens(token,site_id,owner_id,expires_at,created_at) VALUES('fixture_editor',?,'owner',unixepoch()+300,unixepoch())").run(demo.id);
 try{
   globalThis.fetch=async u=>new Response(await readFile(new URL('..'+new URL(u).pathname,import.meta.url)));
   const editorPage=await (await render.fetch(new Request(demo.demo_url.split('?')[0]+'?preview_token=fixture_editor'),{DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))}})).text();
   assert.ok(editorPage.includes('WCZ_PROMPT_REF = "'+ref+'"'));
   assert.ok(editorPage.includes('WCZ_CLAIM_REF = "'+ref+'"'));

   sqlite.exec('SAVEPOINT merchandise');
   const draft=JSON.parse(sqlite.prepare('SELECT content FROM sites WHERE id=?').get(demo.id).content);
   draft.theme.productOrder=[simple.product.id,created.product.id,second.product.id];
   draft.theme.featuredProduct=second.product.id;
   draft.theme.fashion={track:'https://soundcloud.com/example/title',trackName:'Studio preview'};
   for(const template of ['boutique-fashion','fashion-retail','bold-retail','grocery-fmcg','hardware-store','school-institution']){
     sqlite.prepare('UPDATE sites SET template_id=?,content=? WHERE id=?').run(template,JSON.stringify(draft),demo.id);
     const html=await (await render.fetch(new Request(demo.demo_url),{DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))}})).text();
     if(['school-institution','boutique-fashion'].includes(template)){
       const editorUrl=demo.demo_url.split('?')[0]+'?preview_token=fixture_editor';
       const preview=async url=>(await render.fetch(new Request(url),{DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))}})).text();
       for(const url of [demo.demo_url,editorUrl]){
        assert.match(await preview(url),/WCZ_PROMPT_REF = "[a-p]{16}-[a-p]{32}"/);
        sqlite.exec('SAVEPOINT expired_access');
        sqlite.prepare('UPDATE demo_prompt_access SET expires=1 WHERE site_id=?').run(demo.id);
        assert.match(await preview(url),/WCZ_PROMPT_REF = ""/);
        sqlite.exec('ROLLBACK TO expired_access; RELEASE expired_access');
       }
     }
     assert.deepEqual([...html.matchAll(/class="wcz-prod-card" data-cat="[^"]*" data-id="([^"]+)"/g)].map(m=>m[1]),[second.product.id,simple.product.id,created.product.id],template);
     assert.equal(html.split('class="wcz-main-label"').length,2,template);
     if(template.includes('fashion')){
       assert.ok(html.includes('data-src="https://w.soundcloud.com/player/'));
       if(process.env.SAVE_STORE_FIXTURE)await (await import('node:fs/promises')).writeFile(process.env.SAVE_STORE_FIXTURE+'.sound.'+template,html);
     }
   }
   draft.theme.fashion.musicEnabled=false;draft.theme.featuredProduct='missing';
   sqlite.prepare("UPDATE sites SET template_id='boutique-fashion',content=? WHERE id=?").run(JSON.stringify(draft),demo.id);
   const disabled=await (await render.fetch(new Request(demo.demo_url),{DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))}})).text();
   assert.ok(!disabled.includes('id="store-sound"')&&!disabled.includes('class="wcz-main-label"'));

   draft.theme.fashion.musicEnabled=true;
   draft.theme.fashion.track='  ';
   sqlite.prepare('UPDATE sites SET content=? WHERE id=?').run(JSON.stringify(draft),demo.id);
   const emptyMusic=await (await render.fetch(new Request(demo.demo_url),{DB:db})).text();
   assert.ok(emptyMusic.includes('Cotton tee')&&!emptyMusic.includes('id="store-sound"'));

   const releases=[
     {title:'Single',url:'https://open.spotify.com/track/1234567890123456789012'},
     {title:'Film',url:'https://music.youtube.com/watch?v=Abc123deF45',featured:true},
     {title:'Mix',url:'https://audiomack.com/example/song/one'},
     {title:'Sound',url:'https://soundcloud.com/example/title'},
     {title:'Legacy',url:'https://music.apple.com/zw/album/demo/123456'},
     {title:'Rejected',url:'https://example.org/song.mp3'},
     {title:'Rejected',url:'https://soundcloud.com.example.org/song/name'},
     {title:'Rejected',url:'https://example.org/embed/stuff'},
     {title:'Rejected',url:'https://soundcloud.com/demo/track',authorized:false}
   ];
   draft.content.tracks=releases;
   const performer=async()=>{
     sqlite.prepare("UPDATE sites SET template_id='creative-performer',content=? WHERE id=?").run(JSON.stringify(draft),demo.id);
     return (await render.fetch(new Request(demo.demo_url),{DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))}})).text();
   };
   const artist=await performer();
   assert.ok(artist.includes('id="listen"')&&artist.includes('id="store-sound"')&&!artist.includes('Rejected'));
   assert.equal(artist.match(/class="release-row"/g)?.length,5);
   for(const domain of ['open.spotify.com/embed/track','www.youtube-nocookie.com/embed','audiomack.com/embed/song/example/one','w.soundcloud.com/player','embed.music.apple.com'])assert.ok(artist.includes(domain),domain);
   assert.ok(artist.indexOf('<h3>Film</h3>')<artist.indexOf('<h3>Single</h3>'));
   if(process.env.SAVE_STORE_FIXTURE)await (await import('node:fs/promises')).writeFile(process.env.SAVE_STORE_FIXTURE+'.artist',artist);

   draft.theme.artist={enabled:true,genre:'Neo Soul',short:'Studio <script>alert(1)</script>',highlights:'International festival',
     videos:[{title:'Live',url:'https://www.youtube.com/watch?v=Abc123deF45'}]};
   draft.content.events=[{date:'2099-01-01',title:'Future',tickets:'https://tickets.example.com'},
     {date:'2000-01-01',title:'Previous',tickets:'https://expired.example.com'}];
   const studio=async(path,extra={})=>{
     const url=new URL(demo.demo_url);url.pathname=path;
     sqlite.prepare("UPDATE sites SET content=? WHERE id=?").run(JSON.stringify(draft),demo.id);
     return render.fetch(new Request(url),{DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))},...extra});
   };
   for(const style of ['Stage','Velvet','Pulse']){
     draft.theme.artist.style=style;
     const home=await (await studio('/')).text();
     assert.ok(home.includes('class="artist '+style+'"')&&home.includes('WCZ_PROMPT_REF')&&!home.includes('<script>alert(1)'));
     assert.ok(home.includes('class="deck"')&&!home.includes('Show player')&&!home.includes('lang=sn')&&!home.includes('lang=nd'));
     if(process.env.SAVE_ARTIST)await (await import('node:fs/promises')).writeFile(process.env.SAVE_ARTIST+style+'.html',home);
   }
   for(const [path,match] of Object.entries({music:'Discography',tour:'Buy tickets',epk:'Full PDF',press:'Press',about:'Biography',shop:'WCZ_PROMPT_REF',book:'artist-request',videos:'Play video'})){
     const page=await (await studio('/'+path)).text();
     assert.ok(page.includes(match)&&page.includes('preview_token=')&&!page.includes('https://expired.example.com')&&!page.includes('Rejected'),path);
     if(process.env.SAVE_ARTIST)await (await import('node:fs/promises')).writeFile(process.env.SAVE_ARTIST+path+'.html',page);
   }
   for(const route of ['/epk.pdf','/quick.pdf']){
     const response=await studio(route,{ARTIST_EXPORT:{fetch:async(_,init)=>{
       const data=JSON.parse(init.body);assert.equal(data.quick,route==='/quick.pdf');
       assert.ok(!data.html.includes('preview_token')&&data.html.includes('International festival'));
       if(process.env.SAVE_ARTIST)await (await import('node:fs/promises')).writeFile(process.env.SAVE_ARTIST+route.slice(1)+'.json',init.body);
       return new Response('%PDF-stub');
     }}});
     assert.equal(response.headers.get('Content-Type'),'application/pdf');
   }
   draft.theme.artist.visibility='Protected';
   for(const p of ['/epk','/epk.pdf','/quick.pdf','/press','/press.zip'])assert.equal((await studio(p)).status,401);
   draft.theme.artist.visibility='Off';
   assert.equal((await studio('/epk')).status,404);
   delete draft.theme.artist;
   console.log('Artist Studio styles, routes, export payloads and protected kit checks passed');

   draft.theme.musicEnabled=false;
   const quiet=await performer();
   assert.ok(!quiet.includes('id="store-sound"')&&!quiet.includes('href="#listen"'));
   console.log('Artist release order, allowlisted embeds, direct file rejection and off switch passed');

   sqlite.exec('ROLLBACK TO merchandise; RELEASE merchandise');
   console.log('Product order, featured placement, stale ID, SoundCloud and music disable passed');

   sqlite.exec('SAVEPOINT offline');
   sqlite.prepare('DELETE FROM demo_prompt_access WHERE site_id=?').run(demo.id);
   const offline=await (await render.fetch(new Request(demo.demo_url),{DB:db,COMMERCE_SDK:{fetch:(url,init)=>commerce.fetch(new Request(url,init))}})).text();
   sqlite.exec('ROLLBACK TO offline; RELEASE offline');
   assert.ok(offline.includes('WCZ_PROMPT_REF = ""')&&offline.includes('WCZ_CLAIM_REF = "'+ref+'"'));
   if(process.env.SAVE_STORE_FIXTURE)await (await import('node:fs/promises')).writeFile(process.env.SAVE_STORE_FIXTURE+'.offline.html',offline);
   assert.ok(editorPage.includes('"_sampleStock":true'));
   if(process.env.SAVE_STORE_FIXTURE)await (await import('node:fs/promises')).writeFile(process.env.SAVE_STORE_FIXTURE+'.simple.html',editorPage);
   for(const id of [simple.product.id,second.product.id])assert.equal(sqlite.prepare('SELECT stock FROM products WHERE id=?').get(id).stock,0);
 }finally{globalThis.fetch=old}
 let pushes=0;
 const direct=new MerchantDirectory({}, {...staff,PAYMENTS_WORKER:{fetch:req=>{pushes++;return payments.fetch(req,staff)}}});
 const check=async(phone,confirm=false)=>(await direct.fetch(new Request('https://merchant.internal/',{method:'POST',body:JSON.stringify({phone,ts:Math.floor(Date.now()/1000),action:'checkout',op:'prompt-demo',ref,confirm})}))).json();
 assert.equal((await check('263772111223',true)).error,'review');
 const tester=phone=>admin('/api/demos/'+demo.id+'/prompt-access',{tester:phone});
 assert.ok((await tester('0772111223')).ok);
 assert.equal((await check('263772111223')).brand,'Cotton Test');
 const discover=async(phone,op='recognize')=>(await direct.fetch(new Request('https://merchant.internal/',{method:'POST',body:JSON.stringify({phone,ts:Math.floor(Date.now()/1000),action:'checkout',op,ref})}))).json();
 assert.deepEqual((await discover('263772111223')).demos,[]);
 assert.equal((await discover('263772111223','view-prepared')).error,'review');
 assert.ok((await discover('263772111222')).demos.some(d=>d.ref===ref));
 assert.equal((await discover('263772111222','view-prepared')).url,demo.demo_url);
 console.log('Sender discovery and tester exclusion passed');
 const notOwner=await direct.fetch(new Request('https://merchant.internal/',{method:'POST',body:JSON.stringify({phone:'263772111223',ts:Math.floor(Date.now()/1000),action:'checkout',op:'outreach',ref})}));
 assert.equal((await notOwner.json()).error,'review');
 assert.ok((await tester('')).ok);
 assert.equal((await check('263772111223',true)).error,'review');
 assert.equal((await check('263772111222')).brand,'Cotton Test');assert.equal(pushes,0);
 const result=await check('263772111222',true);
 assert.equal(result.status,'requested',JSON.stringify(result));
 assert.equal((await check('263772111222',true)).error,'limited');assert.equal(pushes,1);
 const txn=provider.get(result.reference);
 assert.equal(txn.amount,'1.00');txn.status='Paid';
 const form=new URLSearchParams({reference:result.reference,status:'Paid'});
 const callback=()=>payments.fetch(new Request('https://example.test/paynow/result',{method:'POST',body:form}),staff);
 assert.equal((await callback()).status,403);
 form.set('hash',createHash('sha512').update([...form.values()].join('')+providerKey).digest('hex').toUpperCase());
 assert.equal((await callback()).status,200);
 assert.equal(sqlite.prepare('SELECT status FROM demo_prompt WHERE reference=?').get(result.reference).status,'refund review');
 assert.equal(sqlite.prepare('SELECT status FROM sites WHERE id=?').get(demo.id).status,'draft');
 assert.equal(sqlite.prepare('SELECT count(*) n FROM orders WHERE site_id=?').get(demo.id).n,0);
 sqlite.prepare('UPDATE sites SET demo_claimed_at=unixepoch() WHERE id=?').run(demo.id);
 assert.equal((await product('/products',item)).status,401);
 console.log('Scoped demo stock, AI suggestion, simulation, one-use test and verified refund review passed');
}

{
 sqlite.exec(await readFile(new URL('../api/migrations/015_partner.sql',import.meta.url),'utf8'));
 sqlite.exec(`INSERT INTO owners(id,phone,email) VALUES ('artist-old','old-partner','old@example.test'),('artist-new','new-partner','new@example.test');
 INSERT INTO sessions(token,owner_id,created_at,expires_at) VALUES ('new-token','artist-new',unixepoch(),unixepoch()+600),('old-token','artist-old',unixepoch(),unixepoch()+600);`);
 const send=(token,data,admin=false)=>auth.fetch(request(admin?'/api/admin/partners':'/api/partner-invite',data,{Authorization:'Bearer '+token}),
   {...environment,DB:db,ADMIN_SECRET:'test-admin',SESSION_SECRET:'test-session'});
 for(const demo of [1,0]){
   const site='sponsored'+demo,slug='film'+demo;
   sqlite.prepare('INSERT INTO sites(id,owner_id,site_name,draft_subdomain,template_id,status,is_prospect_demo,content) VALUES (?,?,?,?,?,?,?,?)')
     .run(site,'artist-old','Creative',demo?'old-demo':slug,demo?'creative-studio':'creative-performer',demo?'draft':'published',demo,'{"keep":1}');
   const admin=data=>send('test-admin',{site,...data},true);
   const body={action:'issue',site,name:'Test',email:'new@example.test',phone:'+263 77 123 4567',reason:'Promo',slug,months:demo?12:0};
   assert.equal((await send('old-token',body,true)).status,401);
   const issue=async()=>{const r=await admin(body);const x=await r.json();assert.equal(r.status,200,JSON.stringify(x));return x.link.split('#partner=')[1]};
   const accept=token=>send('new-token',{token,action:'accept',consent:true});
   const expired=await issue();
   sqlite.prepare('UPDATE partner_invites SET deadline=0 WHERE site=?').run(site);
   assert.equal((await accept(expired)).status,403);
   const cancelled=await issue();
   const pending=(await (await admin({action:'status'})).json()).invite;
   assert.equal((await admin({action:'revoke',deadline:pending.deadline})).status,200);
   assert.equal((await accept(cancelled)).status,403);
   const token=await issue();
   assert.equal((await send('old-token',{token,action:'accept',consent:true})).status,403);
   assert.equal((await send('new-token',{token,action:'review'})).status,200);
   assert.equal((await send('new-token',{token,action:'accept'})).status,400);
   const read=()=>sqlite.prepare('SELECT * FROM sites WHERE id=?').get(site);
   assert.equal(read().owner_id,'artist-old');
   assert.equal((await accept(token)).status,200);
   assert.equal((await accept(token)).status,403);
   const after=read();
   assert.equal(after.owner_id,'artist-new');assert.equal(after.status,'published');assert.equal(after.is_prospect_demo,0);
   assert.equal(after.draft_subdomain,slug);assert.equal(after.content,'{"keep":1}');
   if(demo){
     assert.ok(after.expires_at>0);
     assert.equal((await admin({action:'renew',expiry:after.expires_at,months:6})).status,200);
     assert.ok(read().expires_at>after.expires_at);
   }else assert.equal(after.expires_at,null);
 }
 console.log('Partner access, expiry, revocation, consent, ownership, renewal and replay checks passed');
}
