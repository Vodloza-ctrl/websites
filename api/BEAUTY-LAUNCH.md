# Beauty Starter launch backlog

Target independent hairdressers, salons, barbers and nail technicians in Zimbabwe. Reuse the existing editor, Beauty Salon template, Bookings, Auth, Payments, Notify, D1 and Cloudflare. Keep the existing website plans, hospitality bookings and commerce checkout available.

| Phase | Work and release evidence |
| --- | --- |
| 1. Isolated staging | The local workerd test uses separate ephemeral D1, R2, service bindings, and a same-origin gateway. The static build excludes Worker source and SQL. Complete the hosted equivalent with test-only resources, access control, provider credentials and an isolated canary. Verify the deployed browser origin and service bindings before running payments. |
| 2. Booking and billing integrity | Implemented conditional booking confirmation and manual payment, public request retries, bounded intake, opt-in per-site/IP intake throttling and provisional unpaid holds, atomic entitlement application and renewal, grace deadlines, and payment reconciliation markers. Still required before a paid pilot: selection of a pilot hold duration and production intake settings, owner-facing exception and refund workflow, credential rotation for outstanding deposits, named admin access and production service exposure review. Durable reminder delivery is a pilot gate tracked in phase 5. |
| 3. Beauty Starter | Add a server-priced US$5 renewal product for one website and location. Enforce at most two active bookable staff on D1 writes, including concurrent activation. Keep existing grants, subscriptions and deposit rights intact. Gate enrolment with a server-side flag. Exercise renewal, downgrade, arrears and currency settlement. |
| 4. Mobile reception | Reuse the editor booking data and add a mobile-first inbox and calendar. Include manual appointments, walk-ins, blocking, filters by appointment date, and explicit pending and confirmed labels. |
| 5. Notifications | Add a D1 outbox that commits with booking state changes. Claim due jobs using leases. Verify email, optional verified existing WhatsApp owner numbers, daily Harare summary, retry and invalidation on cancellation. |
| 6. Central receptionist | Use one centrally managed sender once approved. Resolve tenants from signed booking links or explicit business selection. Scope sessions, event dedupe, admin handoff, A/B usage budgets and consent by tenant. Default unavailable or ambiguous chats to a safe booking link or staff handoff. Keep conversational booking disabled for the pilot. |
| 7. Provider acceptance | Test ManyChat dynamic replies and WhatsApp sender mapping, approved templates, opt-in, opt-outs, throttling, human handoff and language coverage. Use a separate consent purpose for future promotions. Store a tenant-scoped opt-out even after a conversation expires. Keep provider sends gated independently of the booking engine. |
| 8. Pilot economics | Test with 5–10 businesses. Track support time, repeat bookings, renewal settlement, AI costs and billable WhatsApp sends. Define capped included messaging and prepaid credits after validating Meta, ManyChat and Paynow rates. |

## Local staging

Run `npm ci`, `npm test`, and `npm run test:staging` under Node 24. The fixture intercepts outbound requests, simulates Resend and Paynow, and rejects other external fetches. No live credentials are needed. It uses fresh storage for each run. Stage HTML is built with `node scripts/build-static.mjs dist --staging`. The corresponding production-safe static build is `node scripts/build-static.mjs dist`. The production Pages build settings remain unchanged pending release approval.

## Hosted staging acceptance

Use an access-controlled staging gateway and stage Auth, Bookings, Payments, Render, Notify, Orders, Products, Commerce, AI and Renewal services. Use the workerd binding map as the reference. Use the existing launch staging D1 only after checking its identity and migration history. Bind dedicated staging R2 buckets and use a static-only stage frontend. Omit live Cloudflare registrar, ManyChat, Anthropic and payment credentials from stage. Add a staging-only Resend setup and Paynow sandbox with explicitly configured callback URLs. Restrict unauthenticated provider callbacks to their required path and validate the provider contract. Check the exact redirect, preview and billing links before inviting staff. Treat real delivery, live settlement and provider approvals as separate acceptance gates.

## Rollback

Record the stage DB bookmark, gateway deployment, Pages deployment and worker versions before a hosted cutover. Apply migrations 002 and 003 before the new Payments Worker and before enabling intake throttling. Set a staging-only BOOKING_INTAKE_SECRET and UNPAID_BOOKING_HOLD_MINUTES for staged verification. The current fixture uses 120 minutes. Confirm the live setting with pilot owners. Keep the additive columns and indexes on code rollback. Disable the pilot and provider feature flags first if the new paths are unstable. Roll back the gateway, static bundle and compatible Worker versions as a set. A database restore can discard writes since the bookmark. Record pending Paynow references before any restore and reconcile them after recovery.

## Business decisions

Confirm the introductory plan's USD and ZiG pricing, what happens to existing subscribers who switch plans, and whether the plan includes any WhatsApp usage above prepaid credits. An approved central sender, WhatsApp templates and tenant-specific consent wording are prerequisites to the provider pilot. Approve the pilot list, any live settlement tests, and production release after hosted staging passes.
