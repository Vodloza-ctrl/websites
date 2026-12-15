import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { Script } from 'node:vm';

import auth from '../api/websites-cozw-auth.js';
import bookings from '../api/websites-bookings-worker.js';
import commerce from '../api/websites-commerce-sdk-worker.js';
import orders from '../api/websites-orders-worker.js';
import renewal from '../api/websites-cozw-renewal-cron.js';

const runtime = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cloudflare:workers') {
      return { url: 'data:text/javascript,export class WorkerEntrypoint {constructor(ctx, env) {this.env = env}}', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { default: payments, PaymentReconciler } = await import('../api/websites-cozw-payments.js');
runtime.deregister();

const sqlite = new DatabaseSync(':memory:');
const baseline = await readFile(new URL('../api/schema.sql', import.meta.url), 'utf8');
sqlite.exec(baseline);
sqlite.exec(baseline);
sqlite.exec(await readFile(new URL('../api/migrations/001_launch_transactions.sql', import.meta.url), 'utf8'));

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

import render from '../api/websites-cozw-render.js';
import ai from '../api/websites-cozw-ai.js';
import { createHmac } from 'node:crypto';
sqlite.exec(await readFile(new URL('../api/migrations/002_whatsapp.sql',import.meta.url),'utf8'));
const stage = {
  ...environment, WA_MODE:'staging',WA_KEY:'fixture',WA_APP_SECRET:'meta',WA_PHONE_ID:'123',
  WA_ALERT_EMAIL:'staff@example.test',NOTIFY_SHARED_SECRET:'secret',
  WA_MEDIA_TOKEN:'media',WA_GRAPH_VERSION:'v23.0',R2_BUCKET_NAME:'stage',
  R2_ACCESS_KEY_ID:'fixture',R2_SECRET_ACCESS_KEY:'fixture',R2_ACCOUNT_ID:'test',
  ASSETS_PUBLIC_URL:'https://assets.example.test',
  WA_TEST_CHECKOUT:'enabled',WA_PREVIEW_DOMAIN:'stage.example.test',
  OTP_HMAC_SECRET:'otp',RESEND_API_KEY:'resend',ADMIN_SECRET:'staff',
  AI_SERVICE_SECRET:'service',ANTHROPIC_API_KEY:'anthropic',
  AI_WORKER:{fetch:r=>ai.fetch(r,stage)},
};
const paynowFetch=globalThis.fetch;
let code,uploaded=false;
const logo=Buffer.from('89504e470d0a1a0a00000000','hex');
const imageMessage={type:'image',image:{id:'42',sha256:createHash('sha256').update(logo).digest('base64')}};
globalThis.fetch=async (input,options)=>{
  const url=new URL(input);
  if (url.hostname==='graph.facebook.com') return Response.json({id:'42',url:'https://lookaside.fbsbx.com/media',mime_type:'image/png',file_size:logo.length});
  if (url.hostname==='lookaside.fbsbx.com') return new Response(logo);
  if (url.hostname==='stage.test.r2.cloudflarestorage.com') {
    assert.equal(options.method,'PUT');
    assert.deepEqual(Buffer.from(options.body),logo);
    uploaded=true;
    return new Response();
  }
  if (url.hostname==='pages.example.test') return new Response(await readFile(new URL('..'+url.pathname,import.meta.url)));
  if (url.hostname==='api.resend.com') {
    if (JSON.parse(options.body).text) return Response.json({});
    code=JSON.parse(options.body).subject.match(/\d{6}/)[0];
    return Response.json({});
  }
  if (url.hostname==='api.anthropic.com') {
    const result=JSON.parse(options.body).max_tokens===200?{template_id:'beauty-salon'}:
      {theme:{},content:{business_name:'Test Salon',tagline:'Local hair care'}};
    return Response.json({content:[{type:'text',text:JSON.stringify(result)}]});
  }
  return paynowFetch(input,options);
};
const sender='263772111111';
const route='/integration/whatsapp/v1';
function signed(body,id,from=sender) {
  const event={object:'whatsapp_business_account',entry:[{changes:[{field:'messages',
    value:{metadata:{phone_number_id:'123'},messages:[{id,from,timestamp:String(Math.floor(Date.now()/1000)),...(typeof body==='string'?{type:'text',text:{body}}:body)}]}}]}]};
  return request(route,event,{Authorization:'Bearer fixture','X-Hub-Signature-256':'sha256='+createHmac('sha256','meta').update(JSON.stringify(event)).digest('hex')});
}
async function chat(body,id=crypto.randomUUID(),from=sender) {
  const response=await auth.fetch(signed(body,id,from),stage);
  assert.equal(response.status,200);
  return (await response.json()).results[0];
}
const bad=signed('prices','bad');
bad.headers.delete('X-Hub-Signature-256');
assert.equal((await auth.fetch(bad,stage)).status,401);
assert.equal((await auth.fetch(signed('prices','off'),environment)).status,404);
assert.equal((await chat('How much?')).data.usd.starter,30);
await chat('link test@example.test');
assert.match((await chat(code,crypto.randomUUID(),'263772111112')).reply,/LINK/);
assert.match((await chat(code)).reply,/Linked/);
assert.match((await chat('use site')).reply,/unavailable/);
await chat('new Test Salon');
assert.match((await chat('business hair salon in Harare')).reply,/beauty-salon/);
const draft=(await chat('create starter','create')).data.site_id;
assert.equal((await chat('create starter','create')).silent,true);
assert.equal((await chat('generate')).reply,'Generated. Send PREVIEW.');
const getDraft=()=>sqlite.prepare("SELECT * FROM sites WHERE id=?").get(draft);
assert.equal(getDraft().ai_generations_used,1);
await chat('edit tagline to Fresh hair');
assert.equal(JSON.parse(getDraft().content).content.tagline,'Fresh hair');
const preview=new URL((await chat('preview')).reply);
assert.equal(sqlite.prepare("SELECT site_id FROM preview_tokens WHERE token=? AND expires_at>unixepoch()").get(preview.searchParams.get('preview_token')).site_id,draft);
const renderStage={...stage,ORDERS_WORKER:{fetch:r=>orders.fetch(new Request(r),stage)},PAGES_ORIGIN:'https://pages.example.test'};
assert.equal((await render.fetch(new Request(preview.origin),renderStage)).status,404);
const demo=await render.fetch(new Request(preview),renderStage);
assert.equal(demo.status,200);
assert.ok((await demo.text()).includes('Test Salon'));
const confirmation=async command=>(await chat(command)).reply.match(/CONFIRM [a-f0-9]+/)[0];
const mediaConsent=await confirmation(imageMessage);
assert.equal(uploaded,false);
await chat(mediaConsent);
assert.ok(uploaded);
assert.ok(JSON.parse(getDraft().content).content.logo_url.startsWith(stage.ASSETS_PUBLIC_URL+'/sites/'+draft+'/'));
const stale=await confirmation('publish');
await chat('edit tagline to A new look');
assert.match((await chat(stale)).reply,/expired/);
await chat('select pro');
const cancelledPlan=(await chat(await confirmation('publish'))).data.reference;
assert.equal(Number(provider.get(cancelledPlan).amount),50);
provider.get(cancelledPlan).status='Cancelled';
assert.equal((await chat('status')).data.status,'draft');
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM wa_checkout').get().n,0);
await chat('select starter');
const approve=await confirmation('publish');
const before=provider.size;
const ref=(await chat(approve,'buy')).data.reference;
assert.throws(()=>sqlite.prepare("UPDATE sites SET content='{}' WHERE id=?").run(draft),/checkout pending/);
await chat(approve,'buy');
await chat(approve);
await chat('I paid');
assert.equal(provider.size,before+1);
assert.equal((await chat('status')).data.payment,'pending');
assert.equal(getDraft().status,'pending_payment');
provider.get(ref).status='Paid';
const ownerId=getDraft().owner_id;
sqlite.prepare('INSERT INTO sessions(token,owner_id,created_at,expires_at) VALUES(?,?,unixepoch(),unixepoch()+120)').run('c'.repeat(96),ownerId);
sqlite.exec("CREATE TRIGGER fail_activation BEFORE UPDATE OF expires_at ON sites BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;");
const retryStatus=()=>pay('/pay/status?ref='+ref,undefined,{Authorization:'Bearer '+'c'.repeat(96)});
assert.ok(!(await retryStatus()).ok);
assert.equal(sqlite.prepare('SELECT status FROM payments WHERE reference=?').get(ref).status,'pending');
sqlite.exec('DROP TRIGGER fail_activation');
assert.equal((await chat('status')).data.status,'published');
assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM wa_checkout').get().n,0);
const expiry=getDraft().expires_at;
await chat('status');
assert.equal(getDraft().expires_at,expiry);
assert.match((await chat(await confirmation('register testsalon'))).reply,/Submitted/);
assert.equal(sqlite.prepare("SELECT status FROM domain_wishes WHERE site_id=?").get(draft).status,'pending');
const bookingRef=(await chat(await confirmation('bookings basic'))).data.reference;
provider.get(bookingRef).status='Paid';
assert.equal((await chat('status')).data.bookings.status,'active');
const renewalRef=(await chat(await confirmation('renew'))).data.reference;
provider.get(renewalRef).status='Paid';
assert.ok((await chat('status')).data.expires_at>expiry);
assert.equal((await chat('human')).alert_sent,true);
assert.equal((await chat('prices')).silent,true);
const resume=()=>request('/api/admin/whatsapp',{sender,paused:false},{Authorization:'Bearer staff'});
assert.equal((await auth.fetch(resume(),stage)).status,200);
assert.ok((await chat('prices')).reply);
await chat('unlink');
await chat('link merchant@example.test');
assert.match((await chat(code)).reply,/Linked/);
assert.equal((await chat('sites')).data.sites[0].id,'site');
stage.AI={run:async()=>({response:'prices'})};
stage.WA_INTENT_MODEL='fixture';
assert.equal((await chat('What can I afford?')).data.usd.starter,30);
stage.AI.run=async()=>({response:'renew'});
await chat('Please buy this for me');
assert.equal(sqlite.prepare('SELECT state FROM wa_threads WHERE sender=?').get(sender).state,'{}');
console.log('WhatsApp smoke passed');

// Exercise the isolated deployment entry and transformed n8n payload.
import {execFileSync} from 'node:child_process';
function bundle(name) {
  const source=execFileSync('python3',['scripts/build-wa-stage.py',name],{maxBuffer:3000000});
  return import('data:text/javascript;base64,'+source.toString('base64')).then(m=>m.default);
}
const apiV2=await bundle("api"),renderV2=await bundle("render");
sqlite.exec(await readFile('api/migrations/003_wa_stage.sql','utf8'));
const files=new Map(), deliveries=[];
const v2Sender='263772111118';
const v2={...stage,WA_TESTERS:v2Sender,WA_KEY:'k'.repeat(32),STAFF_KEY:'t'.repeat(32),
  WA_SANDBOX:'verified-test-merchant',RENDER_BASE:'https://preview.example.test',WA_SEND_TOKEN:'test',
  AI:{run:async()=>{throw Error('fixture outage')}},
  ASSETS:{put:async(k,body,options)=>files.set(k,{body,...options}),delete:async k=>files.delete(k),get:async k=>files.get(k)}};
const fixtureFetch=globalThis.fetch;
globalThis.fetch=async (url,opts)=>{
  if(String(url).includes("graph.facebook.com") && String(url).endsWith('/messages')) {
    deliveries.push(JSON.parse(opts.body));return Response.json({messages:[{id:'wamid.sent'}]});
  }
  return fixtureFetch(url,opts);
};
async function inbound(body,id='wamid.'+crypto.randomUUID(),from=v2Sender,seconds=0) {
  const value={field:'messages',metadata:{phone_number_id:'123'},messaging_product:'whatsapp',contacts:[{wa_id:from}],
    messages:[{from,id,timestamp:String(Math.floor(Date.now()/1000)-seconds),...(typeof body==='string'?{type:'text',text:{body}}:body)}]};
  const res=await apiV2.fetch(request('/integration/whatsapp/v2',value,{Authorization:'Bearer '+v2.WA_KEY}),v2);
  return res.ok?(await res.json()).results[0]:res.status;
}
assert.equal(await inbound('hi',undefined,'263772111119'),403);
assert.equal(await inbound('hi',undefined,v2Sender,600),400);
assert.match((await inbound('Mhoro')).reply,/email/);
assert.match((await inbound('Salibonani')).reply,/imeyili/);
assert.match((await inbound('hello')).reply,/email/);
await inbound('My email is test-v2@example.test');
assert.match((await inbound(code)).reply,/called/);
await inbound('Test Salon');
sqlite.prepare("UPDATE wa_threads SET state=json_set(state,'$.last',unixepoch()-3700) WHERE sender=?").run(v2Sender);
assert.match((await inbound('hello')).reply,/called/);
await inbound('Test Salon');
await inbound('We offer haircuts');
await inbound('Harare');
const made=await inbound('I want Starter','wamid.create2');
assert.ok(made.reply?.includes('https://preview.example.test/'),JSON.stringify(made));
assert.ok((await inbound('I want Starter','wamid.create2')).silent);
const demoUrl=new URL(made.reply.split('\n').at(-1));
const photo=caption=>inbound({...imageMessage,image:{...imageMessage.image,caption}});
for(const label of ['Logo','Product soap','Service haircut','Business storefront','Gallery']) await photo(label);
assert.equal(files.size,5);
assert.match((await inbound('Show my photos')).reply,/Product soap/);
await inbound('replace photo 2');
await photo('Product shampoo');
await inbound('remove photo 5');
assert.equal(files.size,4);
const renderEnv={...v2,ORDERS_WORKER:renderStage.ORDERS_WORKER};
const previewHTML=await (await renderV2.fetch(new Request(demoUrl),renderEnv)).text();
assert.ok(previewHTML.includes('Product shampoo'));
assert.ok(!previewHTML.includes('Product soap'));
const firstPhoto=new URL(previewHTML.match(/src="(\/view\/[^"]+)"/)[1],demoUrl);
assert.equal((await renderV2.fetch(new Request(firstPhoto),renderEnv)).status,200);
firstPhoto.search='';
assert.equal((await renderV2.fetch(new Request(firstPhoto),renderEnv)).status,404);
assert.match((await inbound('something unrecognized')).reply,/Would you/);
assert.match((await inbound('I want to publish')).reply,/USD 30/);
const checkoutV2=(await inbound('Yes')).data.reference;
assert.equal((await inbound('I have paid')).data.payment,'pending');
provider.get(checkoutV2).status='Paid';
assert.equal((await inbound('check my payment')).data.status,'published');
const publishedUrl=new URL(demoUrl.origin+demoUrl.pathname.replace("/view/","/site/"));
assert.equal((await renderV2.fetch(new Request(publishedUrl),renderEnv)).status,200);
await apiV2.scheduled({},v2);await apiV2.scheduled({},v2);
assert.equal(deliveries.length,1);
assert.equal(deliveries[0].to,v2Sender);
await inbound('register salonstage.co.zw');
assert.match((await inbound('Yes')).reply,/Submitted/);
assert.ok((await inbound('I need a human')).notify_admin);
assert.ok((await inbound('Please help')).silent);
const staffPost=action=>apiV2.fetch(request('/staff',{sender:v2Sender,action,id:crypto.randomUUID(),body:'Welcome'},{Authorization:'Bearer '+v2.STAFF_KEY}),v2);
assert.equal((await staffPost('send')).status,200);
assert.equal((await staffPost('resume')).status,200);
assert.equal((await staffPost('send')).status,409);
assert.equal(deliveries.length,2);
console.log('Transformed WhatsApp staging journey passed');
