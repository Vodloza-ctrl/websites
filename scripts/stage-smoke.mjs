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
const providerStatuses = new Map();
const merchantIds = new Map();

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
      merchantIds.set(reference, fields.get('id'));
      const pollurl = 'https://www.paynow.co.zw/stage-fixture/' + reference;
      return new Response(new URLSearchParams({ status: 'Ok', pollurl }).toString());
    });
  }
  const reference = url.pathname.split('/').at(-1);
  const amount = transactions.get(reference);
  if (!amount) return new Response(null, { status: 404 });
  const fields = { reference, amount, status: providerStatuses.get(reference) || 'Paid' };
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
    d1Databases: db, bindings: { ...internal, OTP_HMAC_SECRET: 'stage-otp', REQUIRE_NAMED_ADMIN: '1', ADMIN_SECRET: 'unused-shared-fixture', RESEND_API_KEY: 'stage-email', AI_SERVICE_SECRET: 'stage-ai', TENANT_PATH_PREFIX: '/__stage/tenant/' },
    serviceBindings: { PAYMENTS_WORKER: 'payments', RENDER_WORKER: 'render', ORDERS_WORKER: 'orders', AI_WORKER: 'ai' },
  }),
  worker('bookings', 'api/websites-bookings-worker.js', {
    d1Databases: db, bindings: { ...internal, BOOKING_INTAKE_SECRET: 'stage-rate-key', UNPAID_BOOKING_HOLD_MINUTES: '30', BEAUTY_DURABLE_REMINDERS: '1' }, serviceBindings: { PAYMENTS_WORKER: 'payments', NOTIFY_WORKER: 'notify' },
  }),
  worker('payments', 'api/websites-cozw-payments.js', {
    d1Databases: db,
    bindings: { ...internal, PAYNOW_USD_ID: 'stage-usd', MERCHANT_CREDENTIALS_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'), BEAUTY_PAID_BOOKINGS: '1', BEAUTY_STARTER_CHECKOUT: '1', BEAUTY_EXTEND_PENDING_HOLDS: '1', BEAUTY_DEPOSIT_OUTBOX: '1', PAYNOW_USD_KEY: fixtureKey, RESULT_URL: 'https://stage.invalid/__stage/payments/paynow/result', RETURN_URL: 'https://stage.invalid/checkout/' },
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
  for (const name of ['api/schema.sql', 'api/migrations/001_launch_transactions.sql', 'api/migrations/002_launch_reconciliation.sql', 'api/migrations/003_booking_intake.sql', 'api/migrations/004_deposit_lifecycle.sql', 'api/migrations/005_named_admins.sql', 'api/migrations/006_deposit_notifications.sql', 'api/migrations/007_beauty_starter.sql', 'api/migrations/008_beauty_appointment_reminders.sql']) {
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
  const beautySiteResponse = await call('/__stage/auth/api/sites', {
    site_name: 'Beauty Starter Fixture', template_id: 'beauty-salon',
  }, token);
  const beautySite = (await beautySiteResponse.json()).site;
  const buyBeauty = () => call('/__stage/payments/pay', {
    kind: 'addon', addon_type: 'beauty_starter', tier: 'monthly', site_id: beautySite.id,
    phone: '0772000001', email, currency: 'USD',
  }, token);
  const initialBeautyCheckout = await buyBeauty();
  assert.equal(initialBeautyCheckout.status, 200, await initialBeautyCheckout.clone().text());
  const beautyRef = (await initialBeautyCheckout.json()).reference;
  assert.equal(transactions.get(beautyRef), '5.00');
  assert.equal((await (await buyBeauty()).json()).reference, beautyRef);
  const beautyStatusPath = '/__stage/payments/pay/status?ref=' + beautyRef;
  assert.equal((await (await call(beautyStatusPath, undefined, token)).json()).status, 'paid');
  const firstTerm = await database.prepare('SELECT plan,status,expires_at FROM sites WHERE id=?').bind(beautySite.id).first();
  assert.equal(firstTerm.plan, 'beauty_starter');
  assert.equal(firstTerm.status, 'published');
  const beautyAddon = await database.prepare("SELECT expires_at FROM addons WHERE site_id=? AND addon_type='beauty_starter'").bind(beautySite.id).first();
  assert.equal(Number(beautyAddon.expires_at), firstTerm.expires_at);
  await call(beautyStatusPath, undefined, token);
  const renewalCheckout = await buyBeauty();
  assert.equal(renewalCheckout.status, 200, await renewalCheckout.clone().text());
  const beautyRenewalRef = (await renewalCheckout.json()).reference;
  assert.notEqual(beautyRenewalRef, beautyRef);
  await call('/__stage/payments/pay/status?ref=' + beautyRenewalRef, undefined, token);
  assert.equal(await database.prepare('SELECT expires_at FROM sites WHERE id=?').bind(beautySite.id).first('expires_at'), firstTerm.expires_at + 2592000);
  const beautyStaff = await Promise.all(['One', 'Two', 'Three'].map(name =>
    call('/__stage/bookings/resources', { site_id: beautySite.id, name }, token)));
  assert.deepEqual(beautyStaff.map(response => response.status).sort(), [201, 201, 409]);
  const beautyStaffId = (await beautyStaff.find(response => response.status === 201).json()).resource.id;
  const beautyService = await call('/__stage/bookings/services', {
    site_id: beautySite.id, name: 'Full payment', duration_min: 30, commitment_level: 'full', price: 10,
    resource_id: beautyStaffId,
  }, token);
  assert.equal(beautyService.status, 201, await beautyService.clone().text());
  const beautyServiceId = (await beautyService.json()).service.id;
  const manual = { site_id: beautySite.id, resource_id: beautyStaffId, service_id: beautyServiceId,
    date: new Date(Date.now()+86400000*3).toISOString().slice(0,10), start_time: '10:00', customer_name: 'Walk-in', channel: 'walk_in' };
  assert.equal((await call('/__stage/bookings/bookings/manual', manual, token)).status, 201);
  assert.equal((await call('/__stage/bookings/bookings/manual', manual, token)).status, 409);
  const beautyMerchant = await call('/__stage/payments/merchant-credentials/connect', {
    site_id: beautySite.id, integration_id: 'beauty-direct-fixture', integration_key: fixtureKey,
    phone: '0772000001', email, currency: 'USD',
  }, token);
  assert.equal((await beautyMerchant.json()).verified, true);
  const beautyBookingDate = new Date(Date.now()+86400000*3);
  if (beautyBookingDate.getUTCDay() === 0) beautyBookingDate.setUTCDate(beautyBookingDate.getUTCDate()+1);
  const beautyPaid = await call('/__stage/bookings/bookings/slot', {
    ...manual, date: beautyBookingDate.toISOString().slice(0,10), start_time: '11:00',
    customer_phone: '0772000002', customer_email: 'beauty-guest@example.test'
  });
  assert.equal(beautyPaid.status, 201, await beautyPaid.clone().text());
  const beautyPayment = await beautyPaid.json();
  assert.equal(transactions.get(beautyPayment.payment.reference), '10.00');
  assert.equal(merchantIds.get(beautyPayment.payment.reference), 'beauty-direct-fixture');
  const beautyConfirmation = await (await call('/__stage/payments/pay/status?ref=' + beautyPayment.payment.reference)).json();
  assert.equal(beautyConfirmation.booking_status, 'confirmed');
  await database.prepare('UPDATE bookings SET start_ts=unixepoch()+3600,end_ts=unixepoch()+5400 WHERE id=?').bind(beautyPayment.booking.id).run();
  const bookingWorker = await runtime.getWorker('bookings');
  const reminderRequest = (key) => bookingWorker.fetch('https://stage.invalid/internal/beauty-reminders', {
    method: 'POST', headers: { 'x-internal-secret': key },
  });
  assert.equal((await reminderRequest('incorrect')).status, 401);
  assert.equal((await reminderRequest(internal.INTERNAL_SHARED_SECRET)).status, 200);
  assert.equal((await reminderRequest(internal.INTERNAL_SHARED_SECRET)).status, 200);
  assert.equal(messages.filter(message => message.to === 'beauty-guest@example.test' && message.subject === 'Appointment reminder').length, 1);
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
  const merchant = await call('/__stage/payments/merchant-credentials/connect', {
    site_id: site.id, integration_id: 'owner-direct-fixture', integration_key: fixtureKey,
    phone: '0772000001', email, currency: 'USD',
  }, token);
  assert.equal(merchant.status, 200, await merchant.clone().text());
  assert.equal((await merchant.json()).verified, true);
  const depositService = await call('/__stage/bookings/services', {
    site_id: site.id, name: 'Deposit Braids', price: 20, duration_min: 30,
    commitment_level: 'deposit', deposit_percent: 25, resource_id: resourceId,
  }, token);
  assert.equal(depositService.status, 201, await depositService.clone().text());
  const paidAppointment = { ...appointment, start_time: '13:00', customer_phone: '0772000002',
    service_id: (await depositService.json()).service.id };
  const deposit = await call('/__stage/bookings/bookings/slot', paidAppointment);
  assert.equal(deposit.status, 201, await deposit.clone().text());
  const reserved = await deposit.json();
  assert.equal(transactions.get(reserved.payment.reference), '5.00');
  assert.equal(merchantIds.get(reserved.payment.reference), 'owner-direct-fixture');
  const paymentPath = '/__stage/payments/pay/status?ref=' + reserved.payment.reference;
  const fixtureExpiry = Math.floor(Date.now()/1000) + 90;
  await database.prepare('UPDATE bookings SET hold_expires_at=? WHERE id=?').bind(fixtureExpiry, reserved.booking.id).run();
  providerStatuses.set(reserved.payment.reference, 'Awaiting Payment');
  const pending = await call(paymentPath);
  assert.equal((await pending.json()).status, 'pending');
  assert.equal(await database.prepare('SELECT hold_expires_at FROM bookings WHERE id=?').bind(reserved.booking.id).first('hold_expires_at'), fixtureExpiry + 300);
  providerStatuses.set(reserved.payment.reference, 'Paid');
  const verified = await call(paymentPath);
  assert.equal((await verified.json()).booking_status, 'confirmed');
  await call(paymentPath);
  assert.equal(await database.prepare("SELECT COUNT(*) AS count FROM booking_notification_jobs WHERE site_id=?").bind(site.id).first('count'), 2);
  const reviewPath = '/__stage/payments/pay/booking-review';
  const review = { site_id: site.id, reference: reserved.payment.reference, amount_minor: 500, evidence: 'fixture merchant evidence' };
  assert.equal((await call(reviewPath, { ...review, action: 'record_refund' }, token)).status, 409);
  assert.equal((await call(reviewPath, { ...review, amount_minor: 501, action: 'request_refund' }, token)).status, 409);
  assert.equal((await call(reviewPath, { ...review, action: 'request_refund' }, token)).status, 200);
  assert.equal((await call(reviewPath, { ...review, action: 'record_refund' }, token)).status, 200);
  assert.equal((await call(reviewPath, { ...review, action: 'record_refund' }, token)).status, 200);

  const late = await call('/__stage/bookings/bookings/slot', { ...paidAppointment, start_time: '14:00' });
  assert.equal(late.status, 201, await late.clone().text());
  const lateBooking = await late.json();
  await database.prepare('UPDATE bookings SET hold_expires_at=unixepoch()-1 WHERE id=?').bind(lateBooking.booking.id).run();
  assert.equal((await call('/__stage/bookings/bookings/slot', { ...appointment, start_time: '14:00' })).status, 201);
  assert.equal((await (await call('/__stage/payments/pay/status?ref=' + lateBooking.payment.reference)).json()).booking_status, 'cancelled');
  const reviews = await (await call(reviewPath + '?site_id=' + site.id, undefined, token)).json();
  assert.equal(reviews.payments.find(payment => payment.reference === lateBooking.payment.reference).reconciliation_issue, 'paid_without_reservation');
  assert.equal(reviews.payments.find(payment => payment.reference === reserved.payment.reference).refund_status, 'refunded');

  const adminWorker = await runtime.getWorker('auth');
  const adminCall = (path, bearer) => adminWorker.fetch('https://stage.invalid' + path, { headers: { authorization: 'Bearer ' + bearer } });
  assert.equal((await adminCall('/api/admin/stats', 'unused-shared-fixture')).status, 401);
  assert.equal((await adminCall('/api/admin/stats', token)).status, 401);
  await database.prepare('INSERT INTO named_administrators(owner_id) SELECT owner_id FROM sites WHERE id=?').bind(site.id).run();
  assert.equal((await adminCall('/api/admin/stats', token)).status, 200);
  await database.prepare('UPDATE named_administrators SET enabled=0').run();
  assert.equal((await adminCall('/api/admin/stats', token)).status, 401);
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
  console.log('Isolated workerd staging smoke passed: static allowlist, email OTP, site publish, tenant rendering, US$5 activation and early renewal, direct-merchant paid appointment, staff cap, manual booking, reminder deduplication, grace access, concurrent bookings and owner email.');
} finally {
  try {
    await runtime?.dispose();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
