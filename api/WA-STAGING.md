# WhatsApp staging v2

Built from staging/whatsapp at a734b74. The staging API receives transformed data from the existing verified WhatsApp Trigger. This replaces the raw-event contract **only** on the isolated hostname. No production callback, gateway, database or Pages deployment is part of this build.

| Resource | Location |
| --- | --- |
| Integration | POST https://wcz-wa-stage-api.yasibomedia.workers.dev/integration/whatsapp/v2 |
| Health | GET https://wcz-wa-stage-api.yasibomedia.workers.dev/health |
| Staff UI | https://wcz-wa-stage-api.yasibomedia.workers.dev/inbox |
| Preview | https://wcz-wa-stage-render.yasibomedia.workers.dev/view/{site_id}?preview_token={capability} |
| Published staging site | https://wcz-wa-stage-render.yasibomedia.workers.dev/site/{site_id} |
| Sandbox callback | POST https://wcz-wa-stage-api.yasibomedia.workers.dev/paynow/result (disabled) |
| Private bindings | wcz-wa-stage-ai, wcz-wa-stage-payments |
| D1 | wcz-wa-stage • 04ea7487-daa2-465b-97ac-75a7504aa319 |
| R2 | wcz-wa-stage-assets • private |

## Trust model

[Upstream Trigger source](https://github.com/n8n-io/n8n/blob/master/packages/nodes-base/nodes/WhatsApp/WhatsAppTrigger.node.ts) reads req.rawBody, checks X-Hub-Signature-256 against the app secret, then emits each change.value with field. Verify the installed version and any reverse proxy before routing real testers. Confirm missing and invalid signatures produce zero workflow executions in an isolated test. Older versions may differ. If verification is absent, stop. A future trusted raw-body gateway would require separate callback approval.

The trusted principal in v2 is the n8n execution with its dedicated Header Auth credential over TLS. The Worker cannot independently authenticate the original Meta event. A compromised workflow or stolen key could impersonate an allowlisted tester. Restrict credential use and editing rights to the verified-trigger workflow. Never connect an arbitrary webhook, chatbot, form, manual payload editor or LLM to that credential. Rotate on exposure and clear affected staging links. Never recreate a Meta signature. No general platform, SQL or admin endpoint is exposed to the integration. Freshness is five minutes using Meta time. D1 claims each ID once, even on retries. Concurrent work for one sender returns 409. A reply lost after commit may require a fresh customer inquiry.

## Secure setup

1. Open Cloudflare **Workers & Pages → wcz-wa-stage-api → Settings → Variables and Secrets**. Replace WA_KEY and STAFF_KEY individually with different password-manager-generated 32-byte random values (64 hex characters). Save as encrypted secrets. Provisioning keys are deliberately undisclosed. Transfer WA_KEY directly from the vault to n8n Header Auth and STAFF_KEY only to named staff via the staff vault. Never place secrets in Git, node expressions, chat or screenshots. Do not change OTP_HMAC_SECRET or AI_SERVICE_SECRET. If rotating AI_SERVICE_SECRET, update both API and AI in one maintenance window.
2. Set WA_PHONE_ID to the business **phone number ID** from the verified trigger metadata. Set WA_TESTERS to comma-separated consenting test senders in international digits without spaces or +. Replace both synthetic values. Confirm staff and testers understand this is a staging system. No real customers should be routed here.
3. Add RESEND_API_KEY scoped to a sandbox sender and RESEND_FROM for a verified sender. Use allowed test recipients only. Optionally set WA_ALERT_EMAIL and a fresh NOTIFY_SHARED_SECRET for staff email. The new owner link lasts 24 hours. Incomplete onboarding resets after one hour of inactivity. Review retained D1 state and delete test assets at the end of the pilot.
4. For media and staff replies add encrypted WA_MEDIA_TOKEN and WA_SEND_TOKEN with approved access to the same number. Set WA_GRAPH_VERSION to a supported version such as v23.0 after checking Meta. Prefer separately scoped system-user tokens. Never extract or rotate the working trigger credentials. Staff sends and receipts use Graph directly. Do not also forward those messages via n8n.
5. Leave WA_SANDBOX, PAYNOW_USD_ID and PAYNOW_USD_KEY absent until the merchant is independently confirmed in test mode. Do not rely on a variable name to prove a merchant is in test mode.

## n8n configuration

Use a change-controlled branch after the existing Trigger. Do not create a second WhatsApp Trigger, press Listen for test event on the live app, register any webhook, or alter Meta settings. Save the current workflow revision first. An inactive copy of downstream nodes can be checked with pinned synthetic data **without** the live send node.

1. In Credentials create **Header Auth** named WCZ stage ingress. Name = Authorization. Value = Bearer followed by one space and WA_KEY. Only allow the staging API host. Restrict credential sharing. Disable execution payload retention on success and failure and production data pinning. Treat OTPs, media IDs and preview links as sensitive.
2. Immediately after the verified WhatsApp Trigger add an **IF** node. Set the Boolean expression below to is true, replacing NUMBER_ID and TESTER digits. Keep every non-test event on the original path unchanged. Quarantine mixed tester/customer batches before either send path. Never let a staging event reach both auto-responders.

```js
{{ $json.field === 'messages' && $json.metadata?.phone_number_id === 'NUMBER_ID'
   && Array.isArray($json.messages) && $json.messages.length > 0
   && $json.messages.every(m => ['TESTER1','TESTER2'].includes(m.from)) }}
```

3. On the true branch use **HTTP Request**. Select POST and the integration URL above. Authentication = Generic Credential Type → Header Auth → WCZ stage ingress. Send Body = on. Body Content Type = JSON. Specify Body = Using JSON. Switch the entire field to Expression and enter `{{ $json }}`. Preserve the original messages, contacts, metadata, field and messaging_product. Do not map from a contact profile name or replace timestamps. Disable redirects and automatic retries. Timeout 90000 ms. Response Format JSON. Include Response Headers and Status and Never Error on.
4. **Switch** on `{{ $json.statusCode }}`. For 200 run **Split Out** on `body.results` with destination field `event`, include no other fields. For 409 send completed body.results through that same branch once, then wait 2, 5 and 15 seconds at most and resubmit the original trigger item in order. For 503 or timeout retry with the same IDs within the freshness window. Escalate persistent failures. Stop 400/401/403/404/405/413/415 and alert an operator without forwarding the payload. Process events serially per sender. Do not retry a sent WhatsApp reply merely because the downstream execution failed.
5. For each event branch on `{{ $json.event.notify_admin === true }}`. Alert support if alert_sent is absent or false. Never send that notification to the customer. Filter customer replies using `{{ !$json.event.silent && !!$json.event.reply }}`. Connect the existing **WhatsApp Business Cloud → Message → Send** credential and same business sender. Recipient = `{{ $json.event.sender }}`, Message type = Text, Text Body = `{{ $json.event.reply }}`. Disable link previews. Do not pass the reply through an LLM. Keep an outbound deduplication record keyed by event.id. Drain queued replies before staff takeover.
6. Verify on one tester. Disable the staging branch immediately if another responder also replies. Staff use /inbox with STAFF_KEY, Refresh, select sender, Take over, Send and Resume bot. Only messages received during the pause appear. Staff should refresh manually. Accepted means Graph accepted the request, not proof of handset delivery. The UI does not send templates outside the customer service window. No prior inbox or existing live integration was verified.

### Contract and examples

Use Content-Type application/json. One example transformed item follows. The sender, ID and timestamp are illustrative and cannot authorize a request.

```json
{"field":"messages","messaging_product":"whatsapp","metadata":{"phone_number_id":"NUMBER_ID"},"contacts":[{"wa_id":"263770000001"}],"messages":[{"from":"263770000001","id":"wamid.example","timestamp":"<original epoch seconds>","type":"text","text":{"body":"How much is a website?"}}]}
```

Up to 10 messages, 65536 bytes, 1500 characters per text. For images use type image and image object with numeric string id, SHA-256 in base64 and optional caption. A status-only event returns an empty results array. Use JPEG/PNG up to 5 MiB, 20 photos per draft. Caption examples include “product soap”, “service haircut”, “business storefront”, “logo”. Send “show my photos”, “replace photo 2” then an image, or “remove photo 2”. Images are labelled in a staging gallery. They do not modify catalogue inventory or prices. Public staging publication makes these images visible. The preview blocks scripts and external assets to avoid production interactions. Some interactive template features will therefore be inactive.

```ts
type ResponseBody = {results: Array<{sender:string,id:string} & (
  {silent:true, notify_admin?:true, alert_sent?:boolean} |
  {reply:string, data:Record<string,unknown>}
)>}
```

Structured data includes pricing (usd, zig, bookings_usd, entitlements, generation_ceiling), receipt (reference, status), preview expires_in or status (plan, status, expires_at, ai_generations_used, bookings, payment). Other prompts return empty data. Example duplicate response:

```json
{"results":[{"sender":"263770000001","id":"wamid.example","silent":true}]}
```

Errors return an error string and optionally partial results. 400 malformed, unsupported or stale event, 401 bad credential, 403 wrong channel or sender, 404 route disabled, 405 method, 409 busy, 413 too large, 415 content type, 503 unavailable. The Worker never interprets payment screenshots or a customer's statement as settlement.

### Optional import

[Inactive downstream fragment](wa-stage/n8n-branch.json) is a starting point for steps 3–5. Import it as an inactive workflow, inspect the node versions in your instance, and copy only the downstream nodes to the verified tester branch. Assign Header Auth manually. There is intentionally no trigger, send node or embedded credential. Connect the support branch before the reply filter and replace the error stop with the bounded retry policy above. JSON was validated locally. Import and execution in your tenant remain untested.

## Payments, notifications and maintenance

* Sandbox only. On wcz-wa-stage-payments store **test-only** PAYNOW_USD_ID and PAYNOW_USD_KEY as encrypted secrets after merchant owner verification. Ensure RESULT_URL points to the staging callback above and RETURN_URL to staging /health. Keep the Payments Worker private. Confirm test merchant email rules and test EcoCash numbers with Paynow. Only after confirming sandbox operation set WA_SANDBOX=verified-test-merchant on the **API**. This is an operator assertion, not a Paynow mode detector. No such flag or merchant credentials were deployed. Remove the flag before any credential change. Do not use a live merchant.
* A quote requires a separate affirmative message within five minutes. Checkout uses the linked sender number. Only existing Paynow verification activates the site. Polling and reconciliation use the Payments Worker. Receipts require a matching owner, active link, actual paid row and activated entitlement. They are held during handover. Failed or uncertain sends need staff reconciliation to avoid double-sending. Check the inbox for receipt_failed and review any wa_receipts claimed but unsent, or older than the service window. No transaction evidence comes from chat.
* The account has no free cron slots. A staging StageTimer Durable Object runs every five minutes. It stores timer metadata only. RECONCILER is a service binding to the existing PaymentReconciler entrypoint. It polls pending payments with poll URLs aged 2 minutes to 7 days. After reconciliation, receipts and cleanup run. Staff-authenticated GET /staff/timer returns last and next in epoch milliseconds. POST starts, DELETE stops. If last.ok is false or stale inspect Cloudflare errors, resolve the cause and restart. No existing trigger was removed. The API's scheduled handler is reused by the alarm.
* No automatic domain registration or production cache purge in staging. Requests go to domain_wishes in staging D1. The production admin dashboard cannot see this queue. Use the staging admin process to review, without registering real names. For .com search use a test registrar with scoped access. DNS hints for .co.zw are inconclusive.
* Workers AI handles draft copy and selected intent routing. The template recommendation can fall back to the existing industry matcher. Conversation state holds only the brief and selected operations. Generated content needs review by the customer. English, Shona and Ndebele prompts and short answers have deterministic fallbacks. Some errors, edits and transaction prompts remain English. Test with native speakers before release. Consent, payment, price and site access checks stay outside the model.

## Build and deployment evidence

From the repository root run Node 24 and Python 3. Check the bundles before uploads.

```sh
node scripts/launch-smoke.mjs
python3 scripts/check-inline.py
mkdir -p ../stage-build
for worker in api ai payments render; do
  python3 scripts/build-wa-stage.py "$worker" > "../stage-build/$worker.mjs"
  node --check "../stage-build/$worker.mjs"
done
```

Use the generated ES modules, never upload the unwrapped Auth Worker on the staging host. Compatibility date 2025-09-01. Keep bindings and secrets on future uploads. Fresh D1 setup order is schema.sql, migrations 001, 002, 003. Do not rerun 001 on this database. All four modules use DB. API and Render use ASSETS bound to the private staging bucket. API has AI, AI_WORKER and PAYMENTS_WORKER service targets, RECONCILER as above, TIMER pointing to its own StageTimer (first deployment migration timer-v1, new_sqlite_classes), and RENDER_BASE set to the preview origin. AI uses STAGE_AI and the shared AI_SERVICE_SECRET. No custom DNS changes.

| Worker | Cloudflare deployment ID | Workers.dev |
| --- | --- | --- |
| wcz-wa-stage-api | f74e1832352b4611a1c3c40ef679a5a1 | enabled |
| wcz-wa-stage-ai | 00443bf002ac438f9aad6505f5323815 | disabled |
| wcz-wa-stage-payments | 5a73c8f23a644a9c9b0d126815c806fc | disabled |
| wcz-wa-stage-render | 0121bda3ee354471b546d55383786639 | enabled |

Cloudflare API creation and binding reads confirmed isolated resources. Hosted HTTP probes used synthetic n8n-shaped requests, a pre-linked staging owner and a separate unlinked test sender. Staging health returned 200, pricing returned Starter USD 30 and Pro USD 50 at test time. The guided conversation recommended beauty-salon. A draft was generated and the generation counter reached 1. Token preview returned 200 with the business name. Removing the token returned 404. Publication confirmation returned checkout disabled, with zero payment rows. No claim about model quality can be inferred from the generation counter because copy has a deterministic fallback.

Hosted access tests passed for missing bearer 401, unlisted sender 403, stale event 400, repeated ID silent, Shona and Ndebele email prompts, human takeover, suppressed replies, unauthenticated staff 401, authenticated staff history, resume and subsequent price response. Alarm readback returned last.ok true and checked 0. A live staff send was not attempted.

Local integration tests passed with SQLite and fixture providers. They cover OTP and owner linking, abandoned state reset, duplicate creation, media add/list/replace/remove, token-gated rendering, AI failure fallback, verified settlement, publication, receipt deduplication, domain queue, staff responses, canceled checkout, payment retries, activation rollback, booking add-ons and renewal. One logged /pay/status error is the deliberate rollback test.

**Still required before launch** — validate the actual installed Trigger and import, run the same journey with sandbox email and real test senders, inspect media MIME and hash compatibility, check privacy and metadata removal, customer-service window and templates, test two concurrent staff sessions, exercise Paynow test callbacks, retries and charge cancellation, verify actual device delivery, test Workers limits, review native language quality and dashboard payment conflicts. A staging publish is externally visible on its own isolated site URL. Avoid personal data in synthetic tests.

## Rollback

1. Disconnect the tester branch and restore its saved n8n workflow revision. Preserve the Meta callback. Rotate WA_KEY and STAFF_KEY and remove WA_SANDBOX. Confirm no new checkout can start.
2. Reconcile in-flight sandbox payments and uncertain sends before stopping the timer. Inspect pending payments and wa_checkout before clearing locks. Do not drop transaction records.
3. Stop /staff/timer while staff access is available. Disable both staging Workers.dev routes to take the site offline. Revoke staging-only messaging and test provider secrets. Leave shared production credentials untouched.
4. Restore the last known good **staging** Worker versions with matching bindings or keep them disabled. Never roll D1 back over customer data. Snapshot the isolated database, apply forward fixes and only purge synthetic rows or objects after review. Retain the timer namespace when rolling back code. No main branch, existing webhook, production DNS or production resource rollback is required.

Additional hosted storage probe used a synthetic 68-byte PNG uploaded directly to staging R2 and indexed in staging D1. The rendered HTML included its label. The scoped image returned 200 and the original PNG signature, the same path without the capability returned 404, and the published route returned 404 for the draft. This probe did not contact Meta or test downloads from a handset.
