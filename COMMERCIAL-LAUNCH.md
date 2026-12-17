# Christmas direct activation

Use the Facebook click-to-WhatsApp destination +263791121374 with the prefilled text “Christmas website offer”. Keep paid acquisition off while validating production.

## Runtime

Apply api/migrations/009_christmas.sql once to the shared Websites database. The direct_offer.closes value is exclusive Unix time. The default is 22:00 UTC on 31 December 2026, midnight in Harare. Change the row for christmas26 to adjust it. Update legal copy with any change. Use a past cutoff to stop new discounts. Do not remove claims or alter pending payments. The signed provider response can arrive after close.

Publish payments, auth, Pages, gateway and Outreach in that order. The gateway source is api/whatsapp-assistant on codex/whatsapp-direct-pilot. Auth, payments and websitesoutreachadmin.js are in api on main. Preserve the existing encrypted Paynow, Cloudflare, Meta and session bindings. Outreach adds WA_STUDIO, a service binding to websites-whatsapp-gateway. It forwards permitted media only, without the operator secret. Gateway uses its existing DB, PHOTOS, BROWSER, RENDERER, MERCHANT and RECOVERY bindings. Auth uses WA_TRANSFER, TRIAL_FILES, PAYMENTS_WORKER and DB. Keep reconciler and update schedules active.

## Support

Search the staff inbox by ad ID, checkout link, checkout incomplete, awaiting payment or verified purchase. Only a signed verified payment counts as a sale. Use RESUME CHECKOUT in the original customer chat to obtain a fresh link while the demo is valid. An incomplete claim after one hour is a review candidate. Never prompt another payment while a transaction is pending. Check the payment reference, dashboard and domain jobs. Route unresolved requests to Lenni. Respect STOP, template consent, daily caps and send history. No automatic marketing. Payment updates are a separate opt-in at checkout.

Staff previews require the intended customer's WhatsApp number, business name, a supported template and image permission. The private link is visible to anyone holding it until expiry. Share manually only with the customer. The customer continues from that number, confirms the domain and signs in by email. Confirm the design and business details before publishing. Site images survive expiry of demo copies.

## Verification and rollback

Run node scripts/launch-smoke.mjs and python3 scripts/check-inline.py on main, then node test.mjs from the gateway directory on the pilot branch. Use Node 24 and Miniflare. These tests use fixture services. A real EcoCash prompt, settlement, registrar purchase, live DNS and merchant management by the same paying account remain separate production checks.

Rollback versions before the release

- Gateway 43b1f937-4d12-4ab0-a4ea-da851610f3a1
- Outreach a3570346-76f0-42f3-8512-299995125add
- Auth 7542d730-ac29-4f5b-a380-2441cca0e84e
- Payments 793e3ea5-d800-45ba-aa31-a88b84af97bb
- Pages 6b77fb2665636793699071c11a09e17bde48e0a4

Stop new claims first. Inspect pending christmas26 payments and unfinished domain jobs before restoring payments code. Keep a compatible reconciler for outstanding orders. Never repeat a registrar submission after an uncertain result. Leave the additive migration in place.
