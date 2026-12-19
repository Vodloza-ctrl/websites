/**
 * websites.co.zw — Renewal Cron Worker  v2.2
 * -------------------------------------------
 * Single-file Worker. Drives the time-based half of two lifecycles:
 *
 *   SITES (annual):   published ──(expires_at passed)──► grace ──(grace window over)──► suspended
 *   ADDONS (monthly): active    ──(expires_at passed)──► grace ──(grace window over)──► suspended
 *
 * Also sends pre-expiry WhatsApp reminders at configurable day thresholds (sites only, for now).
 *
 * v2.2 CHANGE — CACHE PURGE ON EVERY STATUS TRANSITION:
 *   Found via the same repo-wide cache-purge audit that fixed
 *   websites-products-worker.js and payments.js's confirmStorePurchasePaid().
 *   render.js's Cache-Control logic only special-cases 'grace' status as
 *   no-store -- 'suspended' falls through to the normal 'public,
 *   max-age=300, stale-while-revalidate=3600' branch. Combined with this
 *   worker never purging the CDN cache when it flips a site's status, the
 *   practical effect was: a site whose subscription lapsed and got moved
 *   published -> grace -> suspended could keep serving its OLD cached
 *   fully-live page for up to an hour after suspension, even though a
 *   fresh render would correctly reflect the new status. Same risk for
 *   addon status flips (active -> grace -> suspended) -- a suspended
 *   Store Payments/Bookings addon wouldn't immediately stop showing that
 *   feature on the public page either. Fixed: purgeSiteCache() (mirrors
 *   auth.js/payments.js/websites-products-worker.js's existing pattern)
 *   is now called for every site that transitions expiredToGrace or
 *   graceToSuspended, and for the site behind every addon that does the
 *   same. Skipped entirely in dryRun mode, same as every other DB write
 *   in this sweep.
 *
 * Changes from v2.0:
 *   - NEW: addons sweep (active → grace → suspended), mirroring the sites sweep.
 *     Required because gating (getBookingsTier() etc.) reads addons.status directly
 *     and nothing was ever flipping it after expires_at passed -- addon purchases
 *     billed correctly once and then granted access forever.
 *   - addons.expires_at IS NULL is treated as a PERMANENT grant and is never swept
 *     (e.g. Iris Hotel's free Bookings Pro grant). Run the one-time migration to
 *     mark existing permanent grants as NULL before enabling this -- see
 *     migration-addons-expiry-normalize.sql.
 *   - Separate, shorter grace window for addons (ADDON_GRACE_DAYS, default 5) --
 *     monthly billing shouldn't get the same 14-day runway as an annual site plan.
 *   - Addon sweep requires expires_at to already be an epoch INTEGER (unixepoch()),
 *     not a date() TEXT string -- see confirmPaidAddon() patch in payments-worker.js.
 *     Rows still holding the old TEXT format are silently skipped (a WHERE clause
 *     on a numeric comparison against TEXT never matches in SQLite), not
 *     mis-suspended -- but they also won't get downgraded until migrated.
 *
 * ── Bindings ──
 *   DB                   D1 database (websites-cozw)
 *
 * ── Secrets ──
 *   CRON_SECRET          Bearer token for manual /run endpoint
 *   MANYCHAT_API_TOKEN   WhatsApp notification (optional — silent if missing)
 *   RESEND_API_KEY       Trial reminder/expiry emails (optional — silent if missing).
 *                         WhatsApp Business API isn't live yet, so trial
 *                         notifications go through email instead — this secret
 *                         must be set on THIS Worker specifically, separate
 *                         from websites-cozw-auth's own copy of the same key.
 *
 * ── Vars ──
 *   GRACE_DAYS           Site grace period in days (default: 14)
 *   ADDON_GRACE_DAYS     Addon grace period in days (default: 5)
 *   REMINDERS_ENABLED    Set to "1" to enable pre-expiry reminders (sites only)
 *   REMINDER_DAYS        CSV of day thresholds (default: "14,7,1")
 *   DEMO_DELETE_GRACE_DAYS  Extra cushion (days) after a demo's preview_token
 *                         expires before its site row is hard-deleted (default: 3)
 *
 * ── D1 migration (run once before deploying) ──
 *   ALTER TABLE sites ADD COLUMN renewal_reminder_stage INTEGER;
 *   -- plus migration-addons-expiry-normalize.sql (converts existing TEXT
 *   -- expires_at/activated_at to epoch INTEGER, marks true permanent
 *   -- grants as NULL) -- run BEFORE deploying this version.
 *   -- plus (v2.3): ALTER TABLE preview_tokens ADD COLUMN purpose TEXT;
 *
 * ── wrangler.toml cron schedule ──
 *   [triggers]
 *   crons = ["0 3 * * *"]   # runs at 3am UTC every day
 */

const GRACE_DAYS_DEFAULT       = 14;
const ADDON_GRACE_DAYS_DEFAULT = 5;
const REMINDER_DAYS_DEFAULT    = [14, 7, 1];
const DEMO_DELETE_GRACE_DAYS_DEFAULT = 3;

const ADDON_DISPLAY_NAME = {
  whatsapp_store: "WhatsApp Store",
  bookings:       "Bookings",
  template:       "your premium template",
  promotions:     "Promotions",
  analytics:      "Analytics",
  store_payments: "Store Payments",
};

export default {
  // ── Cron trigger ─────────────────────────────────────────────────────────
  async scheduled(event, env, ctx) {
    // One shared minute trigger. Keep the original payment and daily schedules.
    const minute = new Date(event.scheduledTime).getUTCMinutes();
    if (env.CUSTOMER_UPDATES) {
      ctx.waitUntil(Promise.resolve().then(() => env.CUSTOMER_UPDATES.processUpdates()));
    }
    if (env.PAYMENTS_MAINTENANCE && minute % 15 === 0) {
      ctx.waitUntil(
        Promise.resolve().then(async () => {
          const { checked } = await env.PAYMENTS_MAINTENANCE.reconcile();
          if (checked) console.log("Checked pending payments:", checked);
        }).catch((err) => console.error("payment reconciliation failed:", err?.name))
      );
    }

    const scheduled = new Date(event.scheduledTime);
    const dailyRenewal = scheduled.getUTCHours() === 2 && scheduled.getUTCMinutes() === 0;
    if (event.cron === "0 2 * * *" || dailyRenewal) {
      ctx.waitUntil(
        runRenewalSweep(env, { trigger: "cron" }).catch((err) => {
          console.error("renewal sweep failed:", err?.stack || err);
        })
      );
    }
  },

  // ── Manual trigger for testing ────────────────────────────────────────────
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health")
      return json({ ok: true, service: "websites-cozw-renewal-cron", version: "2.3" });

    if (url.pathname === "/run") {
      const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (!env.CRON_SECRET || token !== env.CRON_SECRET)
        return json({ error: "unauthorized" }, 401);
      const dryRun = url.searchParams.get("dry") === "1";
      const result = await runRenewalSweep(env, { trigger: "manual", dryRun });
      return json(result);
    }

    return json({ error: "not_found" }, 404);
  },
};

// ─── CACHE PURGE (v2.2) ──────────────────────────────────────────────────────
// Mirrors auth.js / payments.js / websites-products-worker.js's existing
// pattern exactly, so the same site's cache gets invalidated the same way
// regardless of which worker triggered the change. Non-fatal by design --
// a purge failure must never abort or roll back the status transition
// itself, same reasoning as every other best-effort side-effect on this
// platform.
async function purgeSiteCache(env, draftSubdomain, customDomain, customDomainStatus) {
  try {
    if (draftSubdomain) {
      await caches.default.delete(new Request(`https://${draftSubdomain}.websites.co.zw/`));
    }
    if (customDomain && customDomainStatus === "active") {
      await caches.default.delete(new Request(`https://${customDomain}/`));
    }
  } catch (e) {
    console.error("purgeSiteCache failed:", e?.message);
  }
}

async function purgeSiteCacheById(env, siteId) {
  try {
    const site = await env.DB.prepare(
      "SELECT draft_subdomain, custom_domain, custom_domain_status FROM sites WHERE id=?1"
    ).bind(siteId).first();
    if (!site) return;
    await purgeSiteCache(env, site.draft_subdomain, site.custom_domain, site.custom_domain_status);
  } catch (e) {
    console.error("purgeSiteCacheById failed for site", siteId, e?.message);
  }
}

// ─── MAIN SWEEP ───────────────────────────────────────────────────────────────

async function runRenewalSweep(env, opts = {}) {
  const now         = nowSec();
  const graceDays   = clampInt(env.GRACE_DAYS, GRACE_DAYS_DEFAULT, 0, 365);
  const graceWindow = graceDays * 86400;
  const dryRun      = !!opts.dryRun;

  const summary = {
    now,
    now_human:        new Date(now * 1000).toISOString(),
    trigger:          opts.trigger || "unknown",
    dryRun,
    graceDays,
    trialsExpired:    0,
    trialRemindersSent: 0,
    expiredToGrace:   0,
    graceToSuspended: 0,
    remindersSent:    0,
    addonsExpiredToGrace:   0,
    addonsGraceToSuspended: 0,
    demoSitesDeleted: 0,
    storePaymentsExpiredToGrace: 0,
    storePaymentsGraceToCancelled: 0,
    notified:         0,
    cachePurged:      0,
    errors:           [],
  };

  try {
    // ── 0) TRIAL sites: published (trial) → draft, no grace ──────────────────
    // Free trial sites skip the grace/suspended pipeline entirely -- that
    // pipeline exists to soften a billing lapse, and a trial was never
    // billed. Straight back to draft (still fully editable, just not
    // live) the moment the trial window closes. A short pre-expiry
    // WhatsApp nudge fires separately below, mirroring the paid-site
    // reminder pattern but with trial-specific copy.
    const TRIAL_REMINDER_DAYS = 3;
    const trialsExpiring = await querySites(env,
      "status='published' AND plan='trial' AND expires_at IS NOT NULL AND expires_at <= ?1",
      [now]
    );
    if (trialsExpiring.length && !dryRun) {
      await env.DB.prepare(
        "UPDATE sites SET status='draft', updated_at=unixepoch() " +
        "WHERE status='published' AND plan='trial' AND expires_at IS NOT NULL AND expires_at <= ?1"
      ).bind(now).run();
    }
    summary.trialsExpired = trialsExpiring.length;
    for (const site of trialsExpiring) {
      summary.notified += await notifyTrialEmail(env, site, "trial_ended", {}, dryRun);
      if (!dryRun) {
        await purgeSiteCache(env, site.draft_subdomain, site.custom_domain, site.custom_domain_status);
        summary.cachePurged++;
      }
    }

    const trialReminderHorizon = now + TRIAL_REMINDER_DAYS * 86400;
    const trialsReminding = await querySites(env,
      "status='published' AND plan='trial' AND expires_at IS NOT NULL " +
      "AND expires_at > ?1 AND expires_at <= ?2 AND (renewal_reminder_stage IS NULL OR renewal_reminder_stage != -1)",
      [now, trialReminderHorizon]
    );
    summary.trialRemindersSent = 0;
    for (const site of trialsReminding) {
      const daysLeft = Math.max(1, Math.ceil((site.expires_at - now) / 86400));
      const sent = await notifyTrialEmail(env, site, "trial_reminder", { daysLeft }, dryRun);
      summary.trialRemindersSent += sent;
      summary.notified += sent;
      if (sent && !dryRun) {
        // Reuses the same dedup column paid-site reminders use -- safe
        // because a site is never plan='trial' and mid paid-reminder-cycle
        // at the same time, so there's no collision between the two
        // meanings. -1 is a sentinel meaning "trial reminder already sent",
        // distinct from the numeric day-threshold values paid reminders use.
        await env.DB.prepare(
          "UPDATE sites SET renewal_reminder_stage=-1, updated_at=unixepoch() WHERE id=?1"
        ).bind(site.id).run().catch(() => {});
      }
    }
  } catch (err) {
    const msg = err?.message || String(err);
    summary.errors.push("trial sweep: " + msg);
    console.error("trial sweep error:", msg);
  }

  try {
    // ── 1) published → grace ─────────────────────────────────────────────────
    const expiring = await querySites(env,
      "status='published' AND expires_at IS NOT NULL AND expires_at <= ?1",
      [now]
    );

    if (expiring.length && !dryRun) {
      await env.DB.prepare(
        "UPDATE sites SET status='grace', updated_at=unixepoch() " +
        "WHERE status='published' AND expires_at IS NOT NULL AND expires_at <= ?1"
      ).bind(now).run();
    }

    summary.expiredToGrace = expiring.length;
    for (const site of expiring) {
      summary.notified += await notifyWhatsApp(env, site, "grace_started", { graceDays }, dryRun);
      if (!dryRun) {
        await purgeSiteCache(env, site.draft_subdomain, site.custom_domain, site.custom_domain_status);
        summary.cachePurged++;
      }
    }

    // ── 2) grace → suspended ─────────────────────────────────────────────────
    const cutoff = now - graceWindow;
    const gracing = await querySites(env,
      "status='grace' AND expires_at IS NOT NULL AND expires_at <= ?1",
      [cutoff]
    );

    if (gracing.length && !dryRun) {
      await env.DB.prepare(
        "UPDATE sites SET status='suspended', updated_at=unixepoch() " +
        "WHERE status='grace' AND expires_at IS NOT NULL AND expires_at <= ?1"
      ).bind(cutoff).run();
    }

    summary.graceToSuspended = gracing.length;
    for (const site of gracing) {
      summary.notified += await notifyWhatsApp(env, site, "suspended", {}, dryRun);
      if (!dryRun) {
        await purgeSiteCache(env, site.draft_subdomain, site.custom_domain, site.custom_domain_status);
        summary.cachePurged++;
      }
    }

    // ── 3) Pre-expiry renewal reminders (sites) ──────────────────────────────
    if (env.REMINDERS_ENABLED === "1") {
      summary.remindersSent = await sendRenewalReminders(env, now, dryRun);
      summary.notified += summary.remindersSent;
    }

    // ── 4) ADDONS: active → grace → suspended ────────────────────────────────
    // NULL expires_at = permanent grant, never swept (Iris Hotel etc.).
    // Only touches rows where expires_at is a real epoch INTEGER -- rows still
    // in the old date()-TEXT format are silently skipped by the numeric
    // comparison, not mis-suspended. Run the migration to fix those first.
    const addonGraceDays   = clampInt(env.ADDON_GRACE_DAYS, ADDON_GRACE_DAYS_DEFAULT, 0, 90);
    const addonGraceWindow = addonGraceDays * 86400;

    // price_usd > 0 is a second, independent guard alongside expires_at IS NOT
    // NULL -- a $0 row is a grant by definition (real purchases always carry
    // a real ADDON_USD_PRICE), so it's excluded here even if expires_at was
    // ever accidentally left non-NULL on one.
    const addonsExpiring = await queryAddons(env,
      "a.status='active' AND a.price_usd > 0 AND a.expires_at IS NOT NULL AND a.expires_at <= ?1",
      [now]
    );
    if (addonsExpiring.length && !dryRun) {
      await env.DB.prepare(
        "UPDATE addons SET status='grace', updated_at=unixepoch() " +
        "WHERE status='active' AND price_usd > 0 AND expires_at IS NOT NULL AND expires_at <= ?1"
      ).bind(now).run();
    }
    summary.addonsExpiredToGrace = addonsExpiring.length;
    for (const addon of addonsExpiring) {
      summary.notified += await notifyAddonWhatsApp(env, addon, "addon_grace_started", { graceDays: addonGraceDays }, dryRun);
      if (!dryRun) {
        await purgeSiteCacheById(env, addon.site_id);
        summary.cachePurged++;
      }
    }

    const addonCutoff = now - addonGraceWindow;
    const addonsGracing = await queryAddons(env,
      "a.status='grace' AND a.price_usd > 0 AND a.expires_at IS NOT NULL AND a.expires_at <= ?1",
      [addonCutoff]
    );
    if (addonsGracing.length && !dryRun) {
      await env.DB.prepare(
        "UPDATE addons SET status='suspended', updated_at=unixepoch() " +
        "WHERE status='grace' AND price_usd > 0 AND expires_at IS NOT NULL AND expires_at <= ?1"
      ).bind(addonCutoff).run();
    }
    summary.addonsGraceToSuspended = addonsGracing.length;
    for (const addon of addonsGracing) {
      summary.notified += await notifyAddonWhatsApp(env, addon, "addon_suspended", {}, dryRun);
      if (!dryRun) {
        await purgeSiteCacheById(env, addon.site_id);
        summary.cachePurged++;
      }
    }

    // ── 5) STORE PAYMENTS SUBSCRIPTIONS: active → past_due → cancelled ──────
    // Added Aug 2026 after confirming store_payments_subscriptions was never
    // referenced anywhere outside the payments worker -- meaning a lapsed
    // $20/month subscription never actually stopped "Pay online" from
    // showing on the public site (checkStorePaymentsEnabled() in render.js
    // now checks this table properly; this sweep is what actually moves a
    // lapsed row out of 'active' over time instead of relying purely on the
    // render-time check to catch a row that should have already flipped).
    // billing_exempt rows (demo sites, grants) are never swept, matching the
    // addons table's NULL-expires_at convention.
    const spsGraceDays   = clampInt(env.STORE_PAYMENTS_GRACE_DAYS, ADDON_GRACE_DAYS_DEFAULT, 0, 90);
    const spsGraceWindow = spsGraceDays * 86400;

    const spsExpiring = await env.DB.prepare(
      `SELECT sps.site_id,sps.current_period_end,s.owner_id, s.site_name, o.phone AS owner_phone
       FROM store_payments_subscriptions sps
       JOIN sites s ON s.id = sps.site_id
       JOIN owners o ON o.id = s.owner_id
       WHERE sps.status='active' AND sps.billing_exempt=0
         AND sps.current_period_end IS NOT NULL AND sps.current_period_end <= ?1`
    ).bind(now).all().then(r => r?.results || []).catch(() => []);

    if (spsExpiring.length && !dryRun) {
      await env.DB.prepare(
        "UPDATE store_payments_subscriptions SET status='past_due', updated_at=unixepoch() " +
        "WHERE status='active' AND billing_exempt=0 AND current_period_end IS NOT NULL AND current_period_end <= ?1"
      ).bind(now).run();
    }
    summary.storePaymentsExpiredToGrace = spsExpiring.length;
    for (const sub of spsExpiring) {
      summary.notified += await notifyAddonWhatsApp(env,
        { ...sub, addon_type: 'store_payments' },
        "addon_grace_started", { graceDays: spsGraceDays }, dryRun);
      if (!dryRun) { await purgeSiteCacheById(env, sub.site_id); summary.cachePurged++; }
    }

    const spsCutoff = now - spsGraceWindow;
    const spsGracing = await env.DB.prepare(
      `SELECT sps.site_id,sps.current_period_end,s.owner_id, s.site_name, o.phone AS owner_phone
       FROM store_payments_subscriptions sps
       JOIN sites s ON s.id = sps.site_id
       JOIN owners o ON o.id = s.owner_id
       WHERE sps.status='past_due' AND sps.billing_exempt=0
         AND sps.current_period_end IS NOT NULL AND sps.current_period_end <= ?1`
    ).bind(spsCutoff).all().then(r => r?.results || []).catch(() => []);

    if (spsGracing.length && !dryRun) {
      await env.DB.prepare(
        "UPDATE store_payments_subscriptions SET status='cancelled', updated_at=unixepoch() " +
        "WHERE status='past_due' AND billing_exempt=0 AND current_period_end IS NOT NULL AND current_period_end <= ?1"
      ).bind(spsCutoff).run();
    }
    summary.storePaymentsGraceToCancelled = spsGracing.length;
    for (const sub of spsGracing) {
      summary.notified += await notifyAddonWhatsApp(env,
        { ...sub, addon_type: 'store_payments' },
        "addon_suspended", {}, dryRun);
      if (!dryRun) { await purgeSiteCacheById(env, sub.site_id); summary.cachePurged++; }
    }

  } catch (err) {
    const msg = err?.message || String(err);
    summary.errors.push(msg);
    console.error("sweep error:", msg);
  }

  // ── 5) DEMO SITES: hard-delete unclaimed prospect demos ─────────────────────
  // (v2.3) Prospect demo sites (see websites-cozw-render v10.34) are plain
  // status='draft' rows with no owner relationship worth keeping, tied to a
  // preview_tokens row with purpose='demo'. Nothing else in this platform
  // ever deletes a sites row -- every other lifecycle transition above is a
  // status UPDATE, never a DELETE -- so without this step, unclaimed demos
  // would accumulate in the sites table forever.
  //
  // Safety property this query relies on: a site only matches here if EVERY
  // demo token ever issued for it (MAX(expires_at) among purpose='demo'
  // tokens) has expired more than DEMO_DELETE_GRACE_DAYS ago, AND its status
  // is still 'draft'. The moment a demo is claimed and converted (status
  // moves to pending_payment/published via the normal checkout flow), it no
  // longer matches status='draft' and this step will never touch it, even if
  // its original demo token has long since expired. A real customer's own
  // draft-in-progress is never touched -- it has no purpose='demo' token
  // pointing at it at all, so it can't appear in this JOIN.
  try {
    const demoGraceDays = clampInt(env.DEMO_DELETE_GRACE_DAYS, DEMO_DELETE_GRACE_DAYS_DEFAULT, 0, 30);
    const demoCutoff = now - demoGraceDays * 86400;

    const expiredDemos = await env.DB.prepare(
      `SELECT s.id, s.draft_subdomain, s.custom_domain, s.custom_domain_status
       FROM sites s
       WHERE s.status = 'draft'
         AND COALESCE(s.is_prospect_demo, 0) = 1
         AND s.demo_claimed_at IS NULL
         AND EXISTS (SELECT 1 FROM preview_tokens pt WHERE pt.site_id = s.id AND pt.purpose = 'demo')
         AND (SELECT MAX(pt2.expires_at) FROM preview_tokens pt2 WHERE pt2.site_id = s.id AND pt2.purpose = 'demo') <= ?1`
    ).bind(demoCutoff).all();

    const rows = expiredDemos?.results || [];
    for (const row of rows) {
      try {
        // Belt-and-suspenders: refuse to delete if the site somehow has
        // payments or addons attached (would only happen from manual DB
        // tinkering on a demo row) -- log and skip rather than silently
        // destroying something that turned out not to be a throwaway demo.
        const hasPayments = await env.DB.prepare(
          "SELECT 1 FROM payments WHERE site_id=?1 LIMIT 1"
        ).bind(row.id).first().catch(() => null);
        const hasAddons = await env.DB.prepare(
          "SELECT 1 FROM addons WHERE site_id=?1 LIMIT 1"
        ).bind(row.id).first().catch(() => null);
        if (hasPayments || hasAddons) {
          summary.errors.push(`demo cleanup: site ${row.id} has payments/addons, skipped deletion`);
          continue;
        }

        if (!dryRun) {
          await purgeSiteCache(env, row.draft_subdomain, row.custom_domain, row.custom_domain_status);
          await env.DB.prepare("DELETE FROM preview_tokens WHERE site_id=?1").bind(row.id).run();
          await env.DB.prepare("DELETE FROM sites WHERE id=?1").bind(row.id).run();
          summary.cachePurged++;
        }
        summary.demoSitesDeleted++;
      } catch (err) {
        summary.errors.push(`demo cleanup failed for site ${row.id}: ${err?.message || err}`);
      }
    }
  } catch (err) {
    const msg = err?.message || String(err);
    summary.errors.push("demo cleanup sweep: " + msg);
    console.error("demo cleanup sweep error:", msg);
  }

  console.log("renewal sweep complete:", JSON.stringify(summary));
  return summary;
}

// ─── RENEWAL REMINDERS (sites) ─────────────────────────────────────────────────

async function sendRenewalReminders(env, now, dryRun) {
  const thresholds = parseReminderDays(env.REMINDER_DAYS);
  const maxDays    = thresholds[0];
  const horizon    = now + maxDays * 86400;

  const sites = await querySites(env,
    "status='published' AND expires_at > ?1 AND expires_at <= ?2",
    [now, horizon]
  );

  let sent = 0;
  for (const site of sites) {
    try {
      const daysLeft = Math.ceil((site.expires_at - now) / 86400);
      const crossed = thresholds.filter(t => daysLeft <= t);
      if (!crossed.length) continue;
      const dueStage = Math.min(...crossed);

      let lastStage = null;
      try {
        const row = await env.DB.prepare(
          "SELECT renewal_reminder_stage FROM sites WHERE id=?1"
        ).bind(site.id).first();
        lastStage = row?.renewal_reminder_stage ?? null;
      } catch { /* column not migrated yet — skip dedup, send anyway */ }

      const alreadySent = lastStage !== null && Number(lastStage) <= dueStage;
      if (alreadySent) continue;

      if (!dryRun) {
        sent += await notifyWhatsApp(env, site, "renewal_reminder", {daysLeft,dueStage},false);
      } else {
        sent++;
      }
    } catch (err) {
      console.error("reminder error for site", site.id, err?.message);
    }
  }

  return sent;
}

// ─── WHATSAPP NOTIFICATION (sites) ──────────────────────────────────────────────

// ─── EMAIL NOTIFICATION (trial-specific) ────────────────────────────────────
// WhatsApp Business API isn't live yet (Meta approval pending, per Lenni
// directly) -- notifyWhatsApp() above would either no-op (no
// MANYCHAT_API_TOKEN) or silently fail (token set but the WhatsApp channel
// itself not actually working), meaning trial reminders built to go
// through it would never actually reach anyone. Trial notifications go
// through Resend instead -- same API, same env var name, same request
// shape as sendEmail() in websites-cozw-auth.js, so this is proven,
// already-working infrastructure, not a new integration.
//
// Deliberately scoped to trial events only, not a wholesale swap of the
// paid-site grace/suspended notifications above -- those already exist,
// already work as WhatsApp-only, and changing them wasn't asked for.
//
// REQUIRES: RESEND_API_KEY secret set on THIS Worker (websites-cozw-
// renewal-cron) specifically -- it's a separate Worker from websites-cozw-
// auth, so having it configured there does not carry over here.
async function notifyTrialEmail(env, site, event, extra, dryRun) {
  try {
    if (dryRun || !env.RESEND_API_KEY) return 0;

    const owner = await env.DB.prepare(
      "SELECT email FROM owners WHERE id=?1"
    ).bind(site.owner_id).first().catch(() => null);
    if (!owner?.email) return 0;

    const { subject, html } = buildTrialEmail(event, site, extra);
    if (!subject) return 0;

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.RESEND_FROM || "noreply@mail.websites.co.zw",
        to: [owner.email],
        subject,
        html,
      }),
    });
    return r.ok ? 1 : 0;
  } catch (err) {
    console.error("notifyTrialEmail failed (non-fatal):", event, err?.message);
    return 0;
  }
}

function buildTrialEmail(event, site, extra) {
  const name = site.site_name || "your website";
  const siteUrl = site.draft_subdomain ? `https://${site.draft_subdomain}.websites.co.zw` : "";
  const upgradeUrl = "https://app.websites.co.zw/dashboard/customer.html";
  const wrap = (heading, body, ctaLabel) => `
<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:40px 24px">
  <h2 style="font-size:22px;margin:0 0 12px;color:#0c0e13">${heading}</h2>
  <p style="color:#3d4251;line-height:1.6;margin:0 0 24px">${body}</p>
  <a href="${upgradeUrl}" style="display:inline-block;background:#15924B;color:#fff;font-weight:700;padding:13px 24px;border-radius:11px;text-decoration:none">${ctaLabel}</a>
  ${siteUrl ? `<p style="color:#767c8c;font-size:13px;margin:24px 0 0">Your site: <a href="${siteUrl}" style="color:#767c8c">${siteUrl.replace('https://','')}</a></p>` : ""}
</div>`;

  switch (event) {
    case "trial_reminder":
      return {
        subject: `Your free trial for ${name} ends in ${extra.daysLeft} day${extra.daysLeft === 1 ? "" : "s"}`,
        html: wrap(
          `⏳ ${extra.daysLeft} day${extra.daysLeft === 1 ? "" : "s"} left on your free trial`,
          `Your site <strong>${esc(name)}</strong> is still live for now, but your 14-day free trial is almost up. Keep it online for US$30/year including hosting and a .co.zw domain. Your work stays saved.`,
          "Upgrade now →"
        ),
      };
    case "trial_ended":
      return {
        subject: `Your free trial for ${name} has ended`,
        html: wrap(
          "Your free trial has ended",
          `<strong>${esc(name)}</strong> is no longer live on the web — your 14-day free trial ran out. Nothing is lost: your site is saved exactly as you left it. Publish again for US$30/year including hosting and a .co.zw domain.`,
          "Upgrade & republish →"
        ),
      };
    default:
      return { subject: null, html: null };
  }
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

// Persist both channels before advancing the sweep. Delivery and retries belong to CustomerUpdates.
export async function notifyWhatsApp(env,site,event,extra,dryRun){
 if(dryRun||site.plan==='trial'||!site.expires_at)return 0;
 const db=env.DB,created=Math.floor(Date.now()/1000);
 const status=event==='grace_started'?'grace':event==='suspended'?'suspended':'published';
 const expiry=site.expires_at,stage=extra.dueStage||0;
 const key=['renew',site.id,site.owner_id,expiry,event,stage].join(':');
 const date=new Date((expiry+7200)*1000).toISOString().slice(0,10);
 const annual=site.plan==='pro'?'US$50':site.plan==='starter'?'US$30':'the amount in your dashboard';
 const detail=status==='published'?'Your website is due for renewal on '+date+' (Zimbabwe time). Renew for '+annual+' in your dashboard.':
   status==='grace'?'Your plan expired on '+date+'. Renew in your dashboard before the grace period ends.':'Your website is suspended. Sign in to review renewal options.';
 const snapshot=JSON.stringify({title:String(site.site_name||'Your website').slice(0,100),detail,created,renewal:{expiry,status,stage,plan:site.plan}});
 const ops=['wa','email'].map(channel=>db.prepare(`INSERT OR IGNORE INTO billing_events(event,channel,owner_id,site_id,created,snapshot,status)
 SELECT ?1,?2,s.owner_id,s.id,?3,?4,'queued' FROM sites s JOIN owners o ON o.id=s.owner_id
 WHERE s.id=?5 AND s.owner_id=?6 AND s.status=?7 AND s.expires_at=?8 AND o.is_demo=0 AND s.plan=?9`)
 .bind(key,channel,created,snapshot,site.id,site.owner_id,status,expiry,site.plan));
 if(stage)ops.push(db.prepare(`UPDATE sites SET renewal_reminder_stage=?1 WHERE id=?2 AND owner_id=?3 AND expires_at=?4
 AND (renewal_reminder_stage IS NULL OR renewal_reminder_stage>?1) AND (SELECT count(*) FROM billing_events WHERE event=?5)=2`)
 .bind(stage,site.id,site.owner_id,expiry,key));
 const result=await db.batch(ops);
 return result[0].meta.changes?1:0;
}

async function notifyAddonWhatsApp(env,addon,event,extra,dryRun){
 if(dryRun)return 0;
 const store=!addon.id,expiry=store?addon.current_period_end:addon.expires_at;
 const status=event==='addon_suspended'?(store?'cancelled':'suspended'):(store?'past_due':'grace');
 const name=store?'Store Payments':String(addon.addon_type).replace(/[_:]/g,' ');
 const renewal={addon:addon.id||'store_payments',store,status,expiry};
 const key=JSON.stringify(['addon',addon.site_id,addon.owner_id,renewal]);
 const created=nowSec();
 const snapshot=JSON.stringify({title:String(addon.site_name||'Your website').slice(0,100),created,renewal,
  detail:name+' '+(event==='addon_suspended'?'is no longer active.':'is past due.')+' Check renewal options in your dashboard.'});
 const ops=['email','wa'].map(channel=>env.DB.prepare(`INSERT OR IGNORE INTO billing_events(event,channel,owner_id,site_id,created,snapshot,status)
 SELECT ?1,?2,s.owner_id,s.id,?3,?4,'queued' FROM sites s JOIN owners o ON o.id=s.owner_id
 WHERE s.id=?5 AND s.owner_id=?6 AND o.is_demo=0`).bind(key,channel,created,snapshot,addon.site_id,addon.owner_id));
 return (await env.DB.batch(ops))[0].meta.changes?1:0;
}

function buildMessage(event, site, extra) {
  const name    = site.site_name || "your website";
  const slug    = site.draft_subdomain || "";
  const renewUrl = "https://app.websites.co.zw/dashboard/customer.html";

  const annual = site.plan === "pro" ? "Website with .com upgrade · US$50/year (US$30 + US$20)." :
    site.plan === "starter" ? "Website including .co.zw · US$30/year." : "Check your annual total in your dashboard.";
  switch (event) {
    case "grace_started":
      return (annual + "\n\n" +
        `⚠️ Your websites.co.zw subscription for *${name}* has expired.\n\n` +
        `Your site is still live for the next *${extra.graceDays} days* while you renew.\n\n` +
        `👉 Renew now to keep it online: ${renewUrl}\n\n` +
        `After ${extra.graceDays} days without renewal your site will go offline.`
      );

    case "suspended":
      return (annual + "\n\n" +
        `🔴 *${name}* is now offline.\n\n` +
        `Your grace period has ended and your site has been suspended.\n\n` +
        `To bring it back online, renew your subscription at:\n${renewUrl}\n\n` +
        `Your content is safe — renew any time to restore your site immediately.`
      );

    case "renewal_reminder":
      return (annual + "\n\n" +
        `💡 Reminder: your websites.co.zw subscription for *${name}* expires in ` +
        `*${extra.daysLeft} day${extra.daysLeft === 1 ? "" : "s"}*.\n\n` +
        `Renew now to keep your site live: ${renewUrl}`
      );

    default:
      return null;
  }
}

// ─── MESSAGE COPY (addons) ──────────────────────────────────────────────────────

function buildAddonMessage(event, addon, extra) {
  const label = ADDON_DISPLAY_NAME[addon.addon_type] || addon.addon_type;
  const name  = addon.site_name || "your site";
  const renewUrl = "https://app.websites.co.zw/dashboard/customer.html";

  switch (event) {
    case "addon_grace_started":
      return (
        `⚠️ *${label}* on *${name}* has expired.\n\n` +
        `It'll keep working for the next *${extra.graceDays} days* while you renew.\n\n` +
        `👉 Renew here: ${renewUrl}`
      );

    case "addon_suspended":
      return (
        `🔴 *${label}* on *${name}* has been switched off — the grace period ended without renewal.\n\n` +
        `Renew any time to turn it back on: ${renewUrl}`
      );

    default:
      return null;
  }
}

// ─── DB HELPERS ───────────────────────────────────────────────────────────────

async function querySites(env, where, params) {
  const res = await env.DB.prepare(
    `SELECT id, owner_id, site_name, status, plan, expires_at, draft_subdomain, custom_domain, custom_domain_status
     FROM sites WHERE ${where}`
  ).bind(...params).all();
  return res?.results || [];
}

// Joins sites + owners so addon rows carry everything notify needs without a
// second round trip per row. Alias `a` for addons is assumed by the WHERE
// clauses passed in above -- keep that alias if you add more addon queries.
async function queryAddons(env, where, params) {
  const res = await env.DB.prepare(
    `SELECT s.owner_id,a.id, a.site_id, a.addon_type, a.tier, a.status, a.expires_at, a.price_usd,
            s.site_name, o.phone AS owner_phone
     FROM addons a
     JOIN sites s ON s.id = a.site_id
     JOIN owners o ON o.id = s.owner_id
     WHERE ${where}`
  ).bind(...params).all();
  return res?.results || [];
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────

function nowSec() { return Math.floor(Date.now() / 1000); }

function clampInt(v, dflt, min, max) {
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? dflt : Math.min(max, Math.max(min, n));
}

function parseReminderDays(csv) {
  if (!csv) return REMINDER_DAYS_DEFAULT.slice();
  const days = String(csv).split(",")
    .map(s => parseInt(s.trim(), 10))
    .filter(n => Number.isInteger(n) && n > 0);
  return days.length ? days.sort((a, b) => b - a) : REMINDER_DAYS_DEFAULT.slice();
}

function normalizePhone(raw) {
  const p = String(raw || "").replace(/[^\d]/g, "");
  if (!p || p.length < 7) return null;
  if (p.startsWith("263") && p.length >= 12) return p;
  if (p.startsWith("0") && p.length >= 10)   return "263" + p.slice(1);
  if (p.length === 9 && (p.startsWith("7") || p.startsWith("8"))) return "263" + p;
  return p;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
