# Websites Beauty Bookings release readiness

Target an initial US$5 monthly subscription for Zimbabwean hairdressers, nail technicians and beauty professionals. The web booking, payment and owner reception journey is the first release. The central WhatsApp receptionist is a later adapter for the same availability and booking APIs. Keep direct merchant settlement through the owner's Paynow account and use the platform account for the subscription.

| Release feature | Implementation | Local evidence | Hosted staging / production |
| --- | --- | --- | --- |
| Beauty site and personal booking link | Beauty Salon template on the platform subdomain. Reception exposes Open and Copy actions. | workerd renders a tenant website. Browser link and clipboard behavior still need checking. | Hosted acceptance pending. |
| US$5 checkout and entitlement | Flagged USD-only checkout. The first purchase publishes an eligible Beauty Salon draft. Early renewal adds 30 days and retains paid time. One location per subscription and two active staff enforced on database writes. | workerd checks US$5 provider initiation, duplicate request, activation, repeated polling, renewal and the staff race. | Hosted checkout, entitlement expiry and settlement still required. Existing paid sites keep their original plans. |
| Calendar and manual appointments | Existing reception view, booking filters, room and appointment manual entry, blocking and walk-in channel. | Concurrent overlap and manual booking rejection pass in workerd. Mobile browser acceptance pending. | Hosted acceptance pending. |
| Booking payments | Fixed and percentage deposits and full payment through verified owner-direct Paynow. Signed matching provider status can confirm an available active hold. Late funds stay in review. | Local smoke covers fixed deposits. workerd covers percentage and full payment, signed pending extension, automatic confirmation, and late payment after slot reallocation. | Merchant settlement, provider status contract and genuine late or duplicate charges remain unverified on hosted staging. |
| Exceptions, cancellation and refunds | Owners can cancel and use the editor payment review panel. One merchant-evidenced full or partial refund workflow per payment. Settlement evidence remains distinct from provider verification. | workerd checks the invalid transition, over-refund rejection, idempotent review and late-payment record. | Policy disclosure, end-to-end cancellation, multi-part refund or dispute reconciliation and genuine duplicate charge handling still need acceptance. |
| Receipts, reminders and owner alerts | Durable receipt and owner email jobs for paid bookings. Confirmed Beauty appointments with email have retryable reminder jobs, independent of AI and WhatsApp. | Node covers notification retry. workerd checks reminder authentication, mock email delivery and deduplication. | Hosted scheduled delivery and Resend acceptance pending. Owner WhatsApp is deferred. |
| Security | Named Auth administrators and audited impersonation behind a flag. Public intake throttling and booking idempotency. | Workerd checks authorization, grant and revocation, intake and overlap. | Hosted named-admin rollout, service-only exposure review, and cross-tenant browser checks remain required. |

## Hosted staging and production gate

The existing Cloudflare staging Workers cover AI, Bookings, Commerce, Orders, Payments, Reconciliation and Render. The hosted setup still needs an isolated Auth and Notify chain, stage frontend gateway, assets and digital bindings, scheduled entrypoints and stage-only credentials. The GitHub branch can trigger a Pages preview. Treat it as source review only until the frontend build points every functional API route to hosted staging.

Use the binding topology in `scripts/stage-smoke.mjs` as the target. Before deploying the branch, verify the staging D1 identity, back up or bookmark that database, apply the additive migrations through 008, provision stage-only Paynow and Resend secrets through Cloudflare, and set named admin grants. Add the flags below only to the intended staging Workers. The production branch, routes, resources and secrets require separate release approval.

- Payments: `BEAUTY_STARTER_CHECKOUT=1`, `BEAUTY_PAID_BOOKINGS=1`, `BEAUTY_EXTEND_PENDING_HOLDS=1`, `BEAUTY_DEPOSIT_OUTBOX=1`, `BEAUTY_DURABLE_REMINDERS=1`. Keep ZiG disabled for the beauty pilot.
- Bookings: `BEAUTY_DURABLE_REMINDERS=1`, `UNPAID_BOOKING_HOLD_MINUTES=30` and a staging intake secret.
- Auth: `REQUIRE_NAMED_ADMIN=1`, a named staging administrator and access controls.
- Use the 15-minute Renewal-to-Payments reconciliation binding for notification delivery and reminder dispatch. Trace one complete receipt and reminder through the hosted cron with AI and WhatsApp disabled.

Before paid production use, demonstrate an owner-direct USD provider settlement in an explicitly authorized test, validate refund and duplicate-charge handling from provider evidence, approve cancellation and rescheduling terms, pass the mobile browser journeys, and verify checkout and notification behavior across tenant boundaries. No new Beauty features are marked production-ready while those gates are open.

## Rollback

Retain Workers' deployment IDs and a stage D1 bookmark before changing hosted staging. Disable enrolment and scheduled feature flags before rolling back compatible app and Worker versions. Retain additive migrations on rollback. Record and reconcile pending payment references before any D1 restore.
