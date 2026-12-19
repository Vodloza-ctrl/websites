-- Baseline taken from production D1 before the launch migrations.
-- Use this file for new databases. Existing databases apply numbered migrations only.

CREATE TABLE IF NOT EXISTS addons (
    id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  addon_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_payment',
  price_usd REAL NOT NULL,
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  activated_at TEXT,
  expires_at TEXT,
  grace_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL , tier TEXT);

CREATE TABLE IF NOT EXISTS ai_generations (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, owner_id TEXT NOT NULL, created_at INTEGER NOT NULL, model TEXT, prompt_json TEXT, output_json TEXT, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, cost_usd REAL DEFAULT 0);

CREATE TABLE IF NOT EXISTS ai_rate_limit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS booking_payments (
  id           TEXT PRIMARY KEY,
  booking_id   TEXT NOT NULL,
  type         TEXT NOT NULL,
  amount       REAL,
  currency     TEXT,
  recorded_by  TEXT,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS booking_services (   id TEXT PRIMARY KEY,   site_id TEXT NOT NULL,   name TEXT NOT NULL,   duration_min INTEGER NOT NULL,   price REAL,   active INTEGER NOT NULL DEFAULT 1,   created_at INTEGER NOT NULL , staff_mode TEXT NOT NULL DEFAULT 'choose', resource_id TEXT, commitment_level TEXT NOT NULL DEFAULT 'none', deposit_amount REAL, deposit_percent REAL);

CREATE TABLE IF NOT EXISTS bookings (
  id              TEXT PRIMARY KEY,
  site_id         TEXT NOT NULL,
  resource_id     TEXT NOT NULL,
  booking_type    TEXT NOT NULL,
  start_date      TEXT,
  end_date        TEXT,
  start_ts        INTEGER,
  end_ts          INTEGER,
  customer_name   TEXT,
  customer_phone  TEXT,
  status          TEXT NOT NULL DEFAULT 'pending',
  created_at      INTEGER NOT NULL , external_reference TEXT, block_reason TEXT, customer_email TEXT, source TEXT NOT NULL DEFAULT 'web', checkin_reminder_sent_at INTEGER, payment_status TEXT NOT NULL DEFAULT 'unpaid', payment_reference TEXT, amount REAL, currency TEXT, service_id TEXT, hold_expires_at INTEGER);

CREATE TABLE IF NOT EXISTS custom_domains (     id TEXT PRIMARY KEY,     site_id TEXT NOT NULL,     domain TEXT UNIQUE,     verified INTEGER DEFAULT 0,     created_at DATETIME DEFAULT CURRENT_TIMESTAMP );

CREATE TABLE IF NOT EXISTS domain_wishes (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'starter',
  tld TEXT NOT NULL DEFAULT '.co.zw',
  choice_1 TEXT NOT NULL,
  choice_2 TEXT,
  choice_3 TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  assigned TEXT,
  notes TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (site_id)     REFERENCES sites(id)     ON DELETE CASCADE,
  FOREIGN KEY (owner_id)     REFERENCES owners(id)     ON DELETE CASCADE );

CREATE TABLE IF NOT EXISTS domains (     id TEXT PRIMARY KEY,     site_id TEXT NOT NULL,     hostname TEXT UNIQUE NOT NULL,     verified INTEGER DEFAULT 0,     ssl_status TEXT DEFAULT 'pending',     created_at DATETIME DEFAULT CURRENT_TIMESTAMP,     FOREIGN KEY(site_id) REFERENCES sites(id) );

CREATE TABLE IF NOT EXISTS email_routes (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, site_id TEXT NOT NULL,
  local_part TEXT NOT NULL, destination TEXT NOT NULL,
  cf_address_id TEXT, verified INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(owner_id, local_part), FOREIGN KEY (site_id) REFERENCES sites(id) );

CREATE TABLE IF NOT EXISTS form_leads (     id TEXT PRIMARY KEY,     site_id TEXT NOT NULL,     form_name TEXT,     full_name TEXT,     email TEXT,     phone TEXT,     message TEXT,     created_at DATETIME DEFAULT CURRENT_TIMESTAMP,     FOREIGN KEY(site_id) REFERENCES sites(id) );

CREATE TABLE IF NOT EXISTS google_identities (subject TEXT PRIMARY KEY, owner_id TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS google_oauth_exchange (digest TEXT PRIMARY KEY, owner_id TEXT NOT NULL, expires_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS "merchant_credentials" (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL UNIQUE,
  integration_id_ciphertext TEXT NOT NULL,
  integration_id_iv TEXT NOT NULL,
  integration_key_ciphertext TEXT NOT NULL,
  integration_key_iv TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  currency TEXT NOT NULL DEFAULT 'USD',
  email TEXT,
  last_verified_at DATETIME,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL );

CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  email TEXT NOT NULL,
  status TEXT DEFAULT 'subscribed',
  unsubscribe_token TEXT NOT NULL,
  subscribed_at INTEGER NOT NULL,
  unsubscribed_at INTEGER,
  UNIQUE(site_id, email)
);

CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  customer_name TEXT,
  customer_phone TEXT,
  items_json TEXT NOT NULL,
  total_usd REAL,
  wa_message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_epoch INTEGER NOT NULL , payment_id TEXT, fulfillment_type TEXT DEFAULT 'manual', shipping_address TEXT, digital_download_token TEXT);

CREATE TABLE IF NOT EXISTS otp_codes (   id          TEXT PRIMARY KEY,   phone       TEXT NOT NULL,   code_hash   TEXT NOT NULL,   channel     TEXT NOT NULL DEFAULT 'whatsapp',   attempts    INTEGER NOT NULL DEFAULT 0,   expires_at  INTEGER NOT NULL,   consumed_at INTEGER,   created_at  INTEGER NOT NULL DEFAULT (unixepoch()) , email TEXT);

CREATE TABLE IF NOT EXISTS outreach_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  sent_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS owners (   id TEXT PRIMARY KEY,   phone TEXT UNIQUE NOT NULL,   name TEXT,   created_at INTEGER NOT NULL DEFAULT (unixepoch()) , email TEXT, is_demo INTEGER NOT NULL DEFAULT 0, subscription_plan TEXT DEFAULT 'starter', plan_updated_at INTEGER, total_sites_allowed INTEGER DEFAULT 1);

CREATE TABLE IF NOT EXISTS "payments" (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  reference TEXT UNIQUE NOT NULL,
  poll_url TEXT,
  integration TEXT NOT NULL CHECK (integration IN ('usd','zig','owner_direct')),
  currency TEXT NOT NULL CHECK (currency IN ('USD','ZIG')),
  amount REAL NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'publish' CHECK (purpose IN ('publish','renewal','addon_purchase','booking_deposit','store_purchase','store_payments_subscription')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','cancelled')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  confirmed_at INTEGER,
  checkout_group TEXT,
  kind TEXT NOT NULL DEFAULT 'site_plan',
  addon_type TEXT,
  addon_tier TEXT,
  domain_name TEXT,
  domain_type TEXT,
  domain_cost REAL,
  domain_status TEXT DEFAULT 'pending',
  domain_error TEXT,
  booking_id TEXT,
  FOREIGN KEY (site_id) REFERENCES sites(id) );

CREATE TABLE IF NOT EXISTS preview_tokens (   token       TEXT PRIMARY KEY,   site_id     TEXT NOT NULL,   owner_id    TEXT NOT NULL,   expires_at  INTEGER NOT NULL,   created_at  INTEGER NOT NULL , purpose TEXT, first_viewed_at INTEGER);

CREATE TABLE IF NOT EXISTS product_variants (   id TEXT PRIMARY KEY,   product_id TEXT NOT NULL,   sku TEXT,   option_values TEXT NOT NULL,   price_delta REAL NOT NULL DEFAULT 0,   stock INTEGER NOT NULL DEFAULT 0,   image_url TEXT,   status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),   FOREIGN KEY (product_id) REFERENCES products(id) );

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  product_type TEXT NOT NULL DEFAULT 'physical' CHECK (product_type IN ('physical','digital')),
  base_price REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD','ZIG')),
  image_url TEXT,
  has_variants INTEGER NOT NULL DEFAULT 0,
  stock INTEGER,
  digital_asset_key TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','draft','archived')),
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (site_id) REFERENCES sites(id) );

CREATE TABLE IF NOT EXISTS resources (   id          TEXT PRIMARY KEY,   site_id     TEXT NOT NULL,   name        TEXT NOT NULL,   active      INTEGER NOT NULL DEFAULT 1,   created_at  INTEGER NOT NULL );

CREATE TABLE IF NOT EXISTS sessions (   token TEXT PRIMARY KEY,   owner_id TEXT NOT NULL,   created_at INTEGER NOT NULL,   expires_at INTEGER NOT NULL,   user_agent TEXT );

CREATE TABLE IF NOT EXISTS site_pages (     id TEXT PRIMARY KEY,     site_id TEXT NOT NULL,     slug TEXT NOT NULL,     html_content TEXT,     created_at DATETIME DEFAULT CURRENT_TIMESTAMP );

CREATE TABLE IF NOT EXISTS site_visits (     id TEXT PRIMARY KEY,     site_id TEXT NOT NULL,     page_slug TEXT,     visitor_ip_hash TEXT,     created_at DATETIME DEFAULT CURRENT_TIMESTAMP,     FOREIGN KEY(site_id) REFERENCES sites(id) );

CREATE TABLE IF NOT EXISTS sites (
    id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  site_name TEXT NOT NULL,
  draft_subdomain TEXT UNIQUE,
  custom_domain TEXT,
  status TEXT DEFAULT 'active',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP , plan TEXT DEFAULT 'starter', custom_domain_status TEXT DEFAULT 'none', template_id TEXT DEFAULT 'bold-retail', content TEXT, published_at INTEGER, expires_at INTEGER, updated_at INTEGER, renewal_reminder_stage INTEGER, ai_generations_used INTEGER DEFAULT 0, ai_input_tokens INTEGER DEFAULT 0, ai_output_tokens INTEGER DEFAULT 0, ai_cost_usd REAL DEFAULT 0, cf_hostname_id TEXT, cf_zone_id TEXT, zone_status TEXT DEFAULT 'none', is_prospect_demo INTEGER DEFAULT 0, demo_claimed_at INTEGER);

CREATE TABLE IF NOT EXISTS store_payments_subscriptions (   site_id TEXT PRIMARY KEY,   status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('inactive','pending','active','past_due','cancelled')),   billing_exempt INTEGER NOT NULL DEFAULT 0,   current_period_end INTEGER,   created_at INTEGER NOT NULL DEFAULT (unixepoch()),   updated_at INTEGER NOT NULL DEFAULT (unixepoch()) );

CREATE TABLE IF NOT EXISTS subscriptions (     id TEXT PRIMARY KEY,     site_id TEXT NOT NULL,     plan TEXT NOT NULL,     amount REAL,     billing_cycle TEXT,     status TEXT DEFAULT 'active',     started_at DATETIME DEFAULT CURRENT_TIMESTAMP,     expires_at DATETIME,     FOREIGN KEY(site_id) REFERENCES sites(id) );

CREATE TABLE IF NOT EXISTS users (     id TEXT PRIMARY KEY,     email TEXT UNIQUE NOT NULL,     password_hash TEXT,     role TEXT DEFAULT 'customer',     is_active INTEGER DEFAULT 1,     created_at DATETIME DEFAULT CURRENT_TIMESTAMP,     updated_at DATETIME DEFAULT CURRENT_TIMESTAMP );

CREATE TABLE IF NOT EXISTS variant_options (   id TEXT PRIMARY KEY,   product_id TEXT NOT NULL,   option_name TEXT NOT NULL,   position INTEGER NOT NULL DEFAULT 0,   FOREIGN KEY (product_id) REFERENCES products(id) );

CREATE UNIQUE INDEX IF NOT EXISTS idx_addons_site_type ON addons(site_id, addon_type);

CREATE INDEX IF NOT EXISTS idx_addons_status_expiry ON addons(status, expires_at);

CREATE INDEX IF NOT EXISTS idx_addons_tier ON addons(addon_type, tier) WHERE tier IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ai_generations_owner ON ai_generations (owner_id);

CREATE INDEX IF NOT EXISTS idx_ai_generations_site ON ai_generations (site_id);

CREATE INDEX IF NOT EXISTS idx_ai_generations_time ON ai_generations (created_at);

CREATE INDEX IF NOT EXISTS idx_ai_rate_limit ON ai_rate_limit_log(ip, endpoint, created_at);

CREATE INDEX IF NOT EXISTS idx_booking_payments_booking ON booking_payments (booking_id, created_at);

CREATE INDEX IF NOT EXISTS idx_booking_services_site ON booking_services (site_id, active);

CREATE INDEX IF NOT EXISTS idx_bookings_resource_dates ON bookings (resource_id, status, start_date, end_date);

CREATE INDEX IF NOT EXISTS idx_bookings_site ON bookings (site_id, status);

CREATE INDEX IF NOT EXISTS idx_bookings_slot_resource_ts ON bookings (resource_id, status, start_ts, end_ts) WHERE booking_type = 'slot';

CREATE INDEX IF NOT EXISTS idx_domain_wishes_site ON domain_wishes(site_id);

CREATE INDEX IF NOT EXISTS idx_domain_wishes_status ON domain_wishes(status);

CREATE INDEX IF NOT EXISTS idx_email_routes_owner ON email_routes(owner_id);

CREATE INDEX IF NOT EXISTS idx_email_routes_site ON email_routes(site_id);

CREATE INDEX IF NOT EXISTS idx_newsletter_site ON newsletter_subscribers(site_id, status);

CREATE INDEX IF NOT EXISTS idx_newsletter_token ON newsletter_subscribers(unsubscribe_token);

CREATE INDEX IF NOT EXISTS idx_orders_site_created ON orders(site_id, created_epoch DESC);

CREATE INDEX IF NOT EXISTS idx_orders_site_status ON orders(site_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owners_phone_unique ON owners(phone);

CREATE INDEX IF NOT EXISTS idx_preview_tokens_expires ON preview_tokens(expires_at);

CREATE INDEX IF NOT EXISTS idx_preview_tokens_site ON preview_tokens(site_id);

CREATE INDEX IF NOT EXISTS idx_product_variants_product_id ON product_variants(product_id);

CREATE INDEX IF NOT EXISTS idx_products_site_id ON products(site_id);

CREATE INDEX IF NOT EXISTS idx_resources_site ON resources (site_id, active);

CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE INDEX IF NOT EXISTS idx_sessions_owner ON sessions(owner_id);

CREATE INDEX IF NOT EXISTS idx_sites_owner ON sites(owner_id);

CREATE INDEX IF NOT EXISTS idx_sites_status ON sites(status);

CREATE INDEX IF NOT EXISTS idx_variant_options_product_id ON variant_options(product_id);

CREATE UNIQUE INDEX IF NOT EXISTS owners_email_identity_unique ON owners(lower(trim(email))) WHERE email IS NOT NULL AND trim(email)<>'';
CREATE TABLE IF NOT EXISTS domain_jobs (
  wish_id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  payment_ref TEXT NOT NULL,
  hostname TEXT NOT NULL,
  tld TEXT NOT NULL,
  state TEXT NOT NULL,
  attempt_at INTEGER,
  cost_cents INTEGER,
  detail TEXT,
  updated INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(site_id,tld)
);
CREATE INDEX IF NOT EXISTS domain_jobs_due ON domain_jobs(state,updated);

-- Outbound updates start after installation. Historical receipts remain pull-only.
CREATE TABLE IF NOT EXISTS billing_config(id INTEGER PRIMARY KEY, since INTEGER NOT NULL);
INSERT OR IGNORE INTO billing_config VALUES(1,unixepoch()+1);
CREATE TABLE IF NOT EXISTS billing_events(
 event TEXT NOT NULL, channel TEXT NOT NULL, owner_id TEXT NOT NULL, site_id TEXT NOT NULL,
 created INTEGER NOT NULL, snapshot TEXT NOT NULL, status TEXT DEFAULT 'queued',
 attempts INTEGER DEFAULT 0, due INTEGER DEFAULT 0, provider_id TEXT,
 PRIMARY KEY(event,channel)
);
CREATE INDEX IF NOT EXISTS billing_due ON billing_events(status,due);
CREATE INDEX IF NOT EXISTS billing_owner ON billing_events(owner_id,created);
CREATE INDEX IF NOT EXISTS billing_paid ON payments(confirmed_at);
CREATE INDEX IF NOT EXISTS billing_published ON sites(published_at);
CREATE INDEX IF NOT EXISTS billing_domain ON domain_jobs(updated);

-- A checkout default is separate from login identity and application receipts.
CREATE TABLE IF NOT EXISTS paynow_preferences (
  owner_id TEXT PRIMARY KEY REFERENCES owners(id) ON DELETE CASCADE,
  payer_email TEXT NOT NULL
);
-- Only classifications. Never store raw forms, payer contact data, keys or hashes.
CREATE TABLE IF NOT EXISTS paynow_diagnostics (
  reference TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  http_status INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS merchant_links(
 owner_id TEXT PRIMARY KEY REFERENCES owners(id) ON DELETE CASCADE,
 site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
 link_id TEXT UNIQUE NOT NULL,
 phone_hash TEXT NOT NULL,
 ending TEXT NOT NULL,
 token_hash TEXT UNIQUE,
 verified INTEGER,
 activated INTEGER,
 expires INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS merchant_active_number ON merchant_links(phone_hash) WHERE activated IS NOT NULL;
CREATE INDEX IF NOT EXISTS merchant_expiry ON merchant_links(expires);

CREATE INDEX IF NOT EXISTS merchant_phone ON merchant_links(phone_hash);
CREATE TABLE IF NOT EXISTS merchant_products (
 owner_id TEXT PRIMARY KEY REFERENCES merchant_links(owner_id) ON DELETE CASCADE,
 link_id TEXT NOT NULL UNIQUE,
 enabled_at INTEGER NOT NULL DEFAULT (unixepoch()),
 code TEXT,
 draft TEXT,
 deadline INTEGER
);
CREATE TABLE IF NOT EXISTS merchant_copy (
 owner_id TEXT PRIMARY KEY REFERENCES merchant_links(owner_id) ON DELETE CASCADE,
 link_id TEXT UNIQUE NOT NULL,
 enabled INTEGER NOT NULL DEFAULT (unixepoch()),
 code TEXT,
 preview TEXT,
 deadline INTEGER
);
CREATE TABLE IF NOT EXISTS copy_usage (
 site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
 day TEXT NOT NULL,
 used INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS merchant_images (
 owner_id TEXT PRIMARY KEY REFERENCES merchant_links(owner_id) ON DELETE CASCADE,
 link_id TEXT NOT NULL UNIQUE,
 enabled INTEGER NOT NULL DEFAULT (unixepoch()),
 code TEXT,
 preview TEXT,
 deadline INTEGER
);
CREATE TABLE IF NOT EXISTS direct_offer (
  campaign TEXT PRIMARY KEY, closes INTEGER NOT NULL
);
INSERT OR IGNORE INTO direct_offer VALUES('christmas26',unixepoch('2026-12-31 22:00:00'));
CREATE TABLE IF NOT EXISTS direct_claim (
  site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL, wish_id TEXT NOT NULL UNIQUE, tier TEXT NOT NULL,
  hostname TEXT NOT NULL, source TEXT, created INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE VIEW IF NOT EXISTS direct_quote AS
 SELECT c.*,f.closes,CASE WHEN unixepoch()<f.closes THEN 1 ELSE 0 END promo
 FROM direct_claim c JOIN sites s ON s.id=c.site_id AND s.owner_id=c.owner_id
 JOIN domain_wishes w ON w.site_id=s.id AND w.id=c.wish_id AND w.owner_id=c.owner_id
 JOIN owners o ON o.id=c.owner_id AND o.is_demo=0
 JOIN direct_offer f ON f.campaign='christmas26'
 WHERE s.status IN ('draft','pending_payment') AND s.published_at IS NULL AND s.expires_at IS NULL
 AND s.plan!='trial' AND w.status='pending' AND c.tier=CASE WHEN w.tld='.com' THEN 'pro' ELSE 'starter' END
 AND c.hostname=CASE WHEN w.tld='own' THEN w.choice_1 ELSE w.choice_1||w.tld END
 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.site_id=c.site_id AND p.kind='site_plan' AND p.status='paid');
CREATE TABLE IF NOT EXISTS wa_orders(
 site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
 owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
 sender TEXT NOT NULL, ending TEXT NOT NULL, consent INTEGER NOT NULL,
 expires INTEGER NOT NULL, stamp TEXT NOT NULL, intent TEXT, deadline INTEGER,
 linked INTEGER, revoked INTEGER, started INTEGER
);
CREATE INDEX IF NOT EXISTS wa_orders_sender ON wa_orders(sender,expires);
CREATE TABLE IF NOT EXISTS outreach_editor_grants (
  digest TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL, expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_prompt (
 reference TEXT PRIMARY KEY, site_id TEXT NOT NULL, sender TEXT NOT NULL,
 ticket TEXT UNIQUE, issued INTEGER NOT NULL DEFAULT (unixepoch()),
 status TEXT NOT NULL DEFAULT 'authorised', poll_url TEXT,
 provider_ref TEXT, verified INTEGER
);
CREATE TABLE IF NOT EXISTS demo_prompt_access (
 site_id TEXT PRIMARY KEY, expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_prompt_tester (
  site_id TEXT PRIMARY KEY, digest TEXT NOT NULL, expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS merchant_order_access (
 owner_id TEXT PRIMARY KEY REFERENCES merchant_links(owner_id) ON DELETE CASCADE,
 link_id TEXT UNIQUE NOT NULL,
 enabled_at INTEGER NOT NULL DEFAULT (unixepoch())
);
