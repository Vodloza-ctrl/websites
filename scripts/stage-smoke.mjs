import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

const { Miniflare } = await import(process.env.MINIFLARE_MODULE || 'miniflare');
const root = resolve(import.meta.dirname, '..');
const scratch = await mkdtemp(resolve(root, '.stage-'));
const assets = resolve(scratch, 'public');
const fixtureKey = 'staging-fixture-key';
const messages = [];
const transactions = new Map();

function outbound(request) {
  const url = new URL(request.url);
  if (url.hostname === 'api.resend.com' && url.pathname === '/emails') {
    return request.json().then(message => {
      messages.push(message);
      return Response.json({ id: 'stage-email-' + messages.length });
    });
  }
  if (url.hostname !== 'www.paynow.co.zw') {
    return new Response('External provider disabled in staging fixture', { status: 503 });
  }
  if (url.pathname === '/interface/remotetransaction') {
    return request.text().then(body => {
      const fields = new URLSearchParams(body);
      const reference = fields.get('reference');
      transactions.set(reference, fields.get('amount'));
      const pollurl = 'https://www.paynow.co.zw/stage-fixture/' + reference;
      return new Response(new URLSearchParams({ status: 'Ok', pollurl }).toString());
    });
  }
  const reference = url.pathname.split('/').at(-1);
  const amount = transactions.get(reference);
  if (!amount) return new Response(null, { status: 404 });
  const fields = { reference, amount, status: 'Paid' };
  const hash = createHash('sha512').update(Object.values(fields).join('') + fixtureKey).digest('hex').toUpperCase();
  return new Response(new URLSearchParams({ ...fields, hash }).toString());
}

const internal = {
  INTERNAL_SHARED_SECRET: 'staging-internal-fixture',
  NOTIFY_SHARED_SECRET: 'staging-notify-fixture',
};

function worker(name, script, options = {}) {
  return {
    name,
    compatibilityDate: '2025-12-01',
    modules: true,
    modulesRoot: root,
    scriptPath: resolve(root, script),
    outboundService: outbound,
    ...options,
  };
}

const db = { DB: 'beauty-starter-test-db' };
const workers = [
  worker('gateway', 'scripts/stage-gateway.mjs', { serviceBindings: {
    STATIC: 'static', AUTH: 'auth', PAYMENTS: 'payments', BOOKINGS: 'bookings',
    PRODUCTS: 'products', RENDER: 'render',
  } }),
  {
    name: 'static',
    modules: true,
    script: 'export default { fetch(request, env) { return env.ASSETS.fetch(request); } };',
    compatibilityDate: '2025-12-01',
    assets: { directory: assets, binding: 'ASSETS' },
  },
  worker('auth', 'api/websites-cozw-auth.js', {
    d1Databases: db, bindings: { ...internal, OTP_HMAC_SECRET: 'stage-otp', RESEND_API_KEY: 'stage-email', AI_SERVICE_SECRET: 'stage-ai', TENANT_PATH_PREFIX: '/__stage/tenant/' },
    serviceBindings: { PAYMENTS_WORKER: 'payments', RENDER_WORKER: 'render', ORDERS_WORKER: 'orders', AI_WORKER: 'ai' },
  }),
  worker('bookings', 'api/websites-bookings-worker.js', {
    d1Databases: db, bindings: { ...internal, BOOKING_INTAKE_SECRET: 'stage-rate-key', UNPAID_BOOKING_HOLD_MINUTES: '120' }, serviceBindings: { PAYMENTS_WORKER: 'payments', NOTIFY_WORKER: 'notify' },
  }),
  worker('payments', 'api/websites-cozw-payments.js', {
    d1Databases: db,
    bindings: { ...internal, PAYNOW_USD_ID: 'stage-usd', PAYNOW_USD_KEY: fixtureKey, RESULT_URL: 'https://stage.invalid/__stage/payments/paynow/result', RETURN_URL: 'https://stage.invalid/checkout/' },
    serviceBindings: { BOOKINGS_WORKER: 'bookings', NOTIFY_WORKER: 'notify' }, r2Buckets: { DIGITAL_ASSETS: 'stage-digital' },
  }),
  worker('notify', 'api/websites-notify-worker.js', { bindings: internal, serviceBindings: { AUTH_WORKER: 'auth' } }),
  worker('render', 'api/websites-cozw-render.js', {
    d1Databases: db, r2Buckets: { ASSETS: 'stage-assets' },
    bindings: { PAGES_ORIGIN: 'https://stage.invalid', TENANT_PATH_PREFIX: '/__stage/tenant/', BOOKINGS_API_BASE: '/__stage/bookings', CHECKOUT_API_BASE: '/__stage/payments' },
    serviceBindings: { COMMERCE_SDK: 'commerce', ORDERS_WORKER: 'orders', PAGES_WORKER: 'static' },
  }),
  worker('products', 'api/websites-products-worker.js', { d1Databases: db, r2Buckets: { DIGITAL_ASSETS: 'stage-digital' } }),
  worker('orders', 'api/websites-orders-worker.js', { d1Databases: db }),
  worker('commerce', 'api/websites-commerce-sdk-worker.js'),
  worker('ai', 'api/websites-cozw-ai.js', { d1Databases: db, bindings: { AI_SERVICE_SECRET: 'stage-ai' } }),
  worker('renewal', 'api/websites-cozw-renewal-cron.js', {
    d1Databases: db, bindings: { CRON_SECRET: 'stage-cron' }, serviceBindings: { PAYMENTS_MAINTENANCE: { name: 'payments', entrypoint: 'PaymentReconciler' } },
  }),
];

let runtime;
try {
  execFileSync(process.execPath, ['scripts/build-static.mjs', assets, '--staging'], { cwd: root });
  runtime = new Miniflare({ workers });
  const database = await runtime.getD1Database('DB', 'auth');
  // D1 batch accepts one complete statement per entry. The statement splitter
  // keeps trigger bodies intact while applying the same SQL as the repository.
  for (const name of ['api/schema.sql', 'api/migrations/001_launch_transactions.sql', 'api/migrations/002_launch_reconciliation.sql', 'api/migrations/003_booking_intake.sql']) {
    const sql = (await readFile(resolve(root, name), 'utf8')).replace(/^--.*$/gm, '');
    const statements = sql.match(/\s*(?:CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;)/gi) || [];
    await database.batch(statements.filter(value => value.trim()).map(value => database.prepare(value.trim())));
  }
  const call = (path, body, token, method = body === undefined ? 'GET' : 'POST') => runtime.dispatchFetch('https://stage.invalid' + path, {
    method,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const editor = await call('/editor/');
  assert.equal(editor.status, 200);
  assert.match(await editor.text(), /\/__stage\/bookings/);
  assert.equal((await call('/api/schema.sql')).status, 404);
  assert.equal((await call('/api/websites-cozw-payments.js')).status, 404);
  assert.equal((await call('/__stage/bookings/admin/migrate', {})).status, 404);

  const email = 'owner@example.test';
  assert.equal((await call('/__stage/auth/auth/request-otp', { email })).status, 200);
  const code = messages.at(-1).subject.match(/\d{6}/)[0];
  const login = await call('/__stage/auth/auth/verify-otp', { email, code });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const siteResponse = await call('/__stage/auth/api/sites', { site_name: 'Stage Salon', template_id: 'beauty-salon' }, token);
  assert.equal(siteResponse.status, 200);
  const { site } = await siteResponse.json();
  const publication = await call('/__stage/payments/pay', { site_id: site.id, phone: '0772000001', email, currency: 'USD' }, token);
  assert.equal(publication.status, 200, await publication.clone().text());
  const { reference } = await publication.json();
  const result = await call('/__stage/payments/pay/status?ref=' + reference, undefined, token);
  assert.equal((await result.json()).status, 'paid');
  assert.equal((await database.prepare('SELECT status FROM sites WHERE id=?').bind(site.id).first()).status, 'published');

  const tenantPage = await call('/__stage/tenant/' + site.draft_subdomain + '/');
  assert.equal(tenantPage.status, 200, await tenantPage.clone().text());
  assert.match(await tenantPage.text(), /Stage Salon/);

  const addon = await call('/__stage/payments/pay', {
    kind: 'addon', addon_type: 'bookings', tier: 'basic', site_id: site.id,
    phone: '0772000001', email, currency: 'USD',
  }, token);
  assert.equal(addon.status, 200, await addon.clone().text());
  const addonRef = (await addon.json()).reference;
  assert.equal((await (await call('/__stage/payments/pay/status?ref=' + addonRef, undefined, token)).json()).status, 'paid');
  const expiryBefore = await database.prepare("SELECT CAST(expires_at AS INTEGER) AS expiry FROM addons WHERE site_id=?").bind(site.id).first('expiry');
  const renewed = await call('/__stage/payments/pay', {
    kind: 'addon', addon_type: 'bookings', tier: 'basic', site_id: site.id,
    phone: '0772000001', email, currency: 'USD',
  }, token);
  assert.equal(renewed.status, 200, await renewed.clone().text());
  const renewedRef = (await renewed.json()).reference;
  await database.prepare(`CREATE TRIGGER fixture_entitlement_failure BEFORE UPDATE ON addons
    BEGIN SELECT RAISE(ABORT, 'fixture entitlement write failure'); END;`).run();
  assert.equal((await call('/__stage/payments/pay/status?ref=' + renewedRef, undefined, token)).status, 500);
  assert.equal(await database.prepare("SELECT status FROM payments WHERE reference=?").bind(renewedRef).first('status'), 'pending');
  await database.prepare('DROP TRIGGER fixture_entitlement_failure').run();
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await (await call('/__stage/payments/pay/status?ref=' + renewedRef, undefined, token)).json()).status, 'paid');
  }
  const expiryAfter = await database.prepare("SELECT CAST(expires_at AS INTEGER) AS expiry FROM addons WHERE site_id=?").bind(site.id).first('expiry');
  assert.equal(expiryAfter, expiryBefore + 2592000);
  const staff = await call('/__stage/bookings/resources', { site_id: site.id, name: 'Tariro' }, token);
  assert.equal(staff.status, 201, await staff.clone().text());
  const resourceId = (await staff.json()).resource.id;
  const service = await call('/__stage/bookings/services', {
    site_id: site.id, name: 'Braids', duration_min: 30, resource_id: resourceId,
  }, token);
  assert.equal(service.status, 201, await service.clone().text());
  const serviceId = (await service.json()).service.id;
  let date = new Date(Date.now() + 86400000 * 3);
  if (date.getUTCDay() === 0) date = new Date(date.getTime() + 86400000);
  const appointment = { site_id: site.id, resource_id: resourceId, service_id: serviceId,
    customer_name: 'Stage guest', customer_email: 'guest@example.test',
    date: date.toISOString().slice(0, 10), start_time: '10:00' };
  const attempts = await Promise.all([
    call('/__stage/bookings/bookings/slot', appointment),
    call('/__stage/bookings/bookings/slot', appointment),
  ]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [201, 409],
    (await Promise.all(attempts.map(response => response.text()))).join('\n'));
  const keyed = { ...appointment, start_time: '11:00', request_key: '90a50a1a-14b3-4b67-a7d2-68329b2cb547' };
  const retries = await Promise.all([call('/__stage/bookings/bookings/slot', keyed), call('/__stage/bookings/bookings/slot', keyed)]);
  assert.deepEqual(retries.map(response => response.status), [201, 201]);
  const [first, second] = await Promise.all(retries.map(response => response.json()));
  assert.equal(first.booking.id, second.booking.id);
  const held = await database.prepare("SELECT hold_expires_at, payment_status FROM bookings WHERE id=?").bind(first.booking.id).first();
  assert.equal(held.payment_status, 'unpaid');
  assert.ok(held.hold_expires_at > Date.now() / 1000);
  await database.prepare("UPDATE bookings SET hold_expires_at=unixepoch()-1 WHERE id=?").bind(first.booking.id).run();
  assert.equal((await call('/__stage/bookings/bookings/slot', { ...keyed, request_key: undefined })).status, 201);
  assert.equal((await call('/__stage/bookings/bookings/' + first.booking.id + '/status', { status: 'confirmed' }, token, 'PUT')).status, 409);
  await database.prepare("UPDATE addons SET tier='pro' WHERE site_id=?").bind(site.id).run();
  assert.equal((await call('/__stage/bookings/bookings/' + first.booking.id + '/mark-paid', { amount: 5 }, token)).status, 409);
  assert.equal(await database.prepare("SELECT COUNT(*) AS count FROM booking_payments WHERE booking_id=?").bind(first.booking.id).first('count'), 0);
  assert.equal((await call('/__stage/bookings/bookings/slot', { ...keyed, start_time: '12:00' })).status, 409);
  assert.equal((await call('/__stage/payments/pay/exceptions?site_id=' + site.id)).status, 401);
  await database.prepare("UPDATE addons SET expires_at=unixepoch()-60 WHERE site_id=?").bind(site.id).run();
  const renewalWorker = await runtime.getWorker('renewal');
  const swept = await renewalWorker.fetch('https://stage.invalid/run', { headers: { authorization: 'Bearer stage-cron' } });
  assert.equal(swept.status, 200, await swept.clone().text());
  const grace = await database.prepare("SELECT status, grace_until, expires_at FROM addons WHERE site_id=?").bind(site.id).first();
  assert.equal(grace.status, 'grace');
  assert.equal(Number(grace.grace_until) - Number(grace.expires_at), 5 * 86400);
  assert.equal((await call('/__stage/bookings/resources?site_id=' + site.id)).status, 200);
  for (let n = 0; n < 20; n++) {
    const tooMany = await call('/__stage/bookings/bookings/slot', appointment);
    if (tooMany.status === 429) break;
    assert.equal(n < 19, true, 'booking intake should enforce its fixture limit');
  }
  assert.ok(messages.some(message => JSON.stringify(message.to).includes(email) && !message.subject.includes('sign-in')));
  console.log('Isolated workerd staging smoke passed: static allowlist, email OTP, site publish, tenant rendering, Paynow activation and early renewal, grace access, staff setup, concurrent bookings and idempotent retries, owner email.');
} finally {
  try {
    await runtime?.dispose();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
