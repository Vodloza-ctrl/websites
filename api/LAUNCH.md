# Launch release

Cloudflare Pages builds `main`. The individual Workers are separate releases. Upload Worker versions with their existing runtime settings and retain their current deployment IDs for rollback. Deploy code and its callers together when a service contract changes.

## Environment settings

- Apply `schema.sql` only to a new D1 database. Apply numbered migrations in order to existing databases after recording a Time Travel bookmark.
- Add the same independently generated `NOTIFY_SHARED_SECRET` to Auth, Bookings, Payments and Notify. Keep the existing Payments/Bookings `INTERNAL_SHARED_SECRET` for booking payment service calls.
- Bind `AUTH_WORKER` on Notify and `ORDERS_WORKER` on Auth to the corresponding Workers in the same environment.
- Keep Notify and Orders service-only. Production tenants use the Render Worker to capture WhatsApp enquiries. Owners use the Auth Worker for their order inbox.
- Bind Renewal’s `PAYMENTS_MAINTENANCE` to the `PaymentReconciler` entrypoint on Payments. Use a single Renewal cron trigger at `*/15 * * * *` to poll pending provider payments. The site and add-on renewal sweep still runs at 02:00 UTC, and the Bookings trigger stays on its existing schedule.
- Use Paynow and Resend test integrations in staging. Validate the production Anthropic key before advertising AI-generated copy. Standard template recommendations are available during a provider outage.
- Keep Pages previews and staging Worker bindings separate from production data. Before testing an authenticated Pages preview, point it at staging APIs and allow only the actual staging preview origin.

## Release checks

Run Worker syntax checks, `python3 scripts/check-inline.py` and `node scripts/launch-smoke.mjs` with Node 24. Verify homepage recommendations and manual selection, email claim, existing account sign-in, trial publish, tenant rendering, order capture, checkout retry and cancellation, a non-overlapping booking and receipt delivery. Use the provider sandbox for test payments. Confirm the merchant's actual receipt and settlement before accepting public payments.

The rollout can leave additive D1 migrations in place during a Worker rollback. Roll back Workers that share a changed contract together.
