> **Historical v1 only.** For the deployed n8n integration use [the v2 staging runbook](WA-STAGING.md). The staging hostname does not expose the v1 route.

# Websites Zimbabwe • WhatsApp staging contract v1

## Boundary and deployment status

Base audited at b8104b0. This is a staging-only Auth Worker route. No public endpoint has been deployed. Replace `https://auth.stage.example.test` with the isolated Auth origin. This contract accepts an original WhatsApp event. It gives n8n no generic RPC, SQL, arbitrary URL fetch, customer selection by phone, admin token or session. Account and site permissions are checked by the platform. Only the platform may decide a payment or publication result.

## Connecting n8n

1. Keep the existing Meta webhook, challenge, credentials and outbound send node. After verification, forward the **original UTF-8 bytes** and **original X-Hub-Signature-256** to the HTTP Request node below. Avoid parsing and reserializing. If the current trigger drops either, stop the rollout until a trusted upstream can supply both. Never give n8n the app secret to recreate signatures.
2. Use a new Header Auth credential for this route only. Disable redirects, execution body logging, saved success/error payloads and LLM access to raw events. Serialize work per sender. Keep staff traffic on its own authenticated channel.
3. Process results in order. Send only `reply` to its matching `sender` via the working Cloud API sender, once per `id`. Suppress any legacy auto-reply. If silent, send nothing. Route notify_admin to the staff inbox when alert_sent is absent or false. Suppress any queued sends after takeover. Delivery status callbacks return an empty list.
4. Retain outgoing delivery state keyed by message ID. Ingress provides at-most-once execution, not guaranteed reply delivery. A response lost after execution will replay silently. Recover with STATUS or SITES, never a fabricated new inbound event.

### POST https://auth.stage.example.test/integration/whatsapp/v1

Headers are `Authorization: Bearer <WA_KEY>`, `Content-Type: application/json` and `X-Hub-Signature-256: sha256=<lowercase HMAC-SHA256 hex of exact body using Meta app secret>`. Allow five minutes of clock skew and at most 65,536 text characters. The configured phone_number_id is the recipient business number ID. Only messages[].from in the signed payload identifies the sender.

Illustrative Meta payload with placeholders. Use the received timestamp, number ID, message ID and signature.

```json
{"object":"whatsapp_business_account","entry":[{"changes":[{"field":"messages","value":{"metadata":{"phone_number_id":"123"},"messages":[{"id":"wamid.example","from":"263772111111","timestamp":"<unix-seconds>","type":"text","text":{"body":"PRICES"}}]}}]}]}
```

An image message replaces type and text with `"type":"image","image":{"id":"42","sha256":"<base64 digest>"}`. No supplied URL is accepted.

```sh
curl --fail-with-body "$STAGING_AUTH/integration/whatsapp/v1" \
  -H "Authorization: Bearer $WA_KEY" -H 'Content-Type: application/json' \
  -H "X-Hub-Signature-256: $ORIGINAL_SIGNATURE" --data-binary @received-event.json
```

HTTP 200 response schema, using TypeScript notation

```ts
type Result = { sender: string, id: string } & (
  { silent: true, notify_admin?: true, alert_sent?: boolean } |
  { reply: string, data: Data }
)
type ResponseBody = { results: Result[] }
type Prices = {starter:number,pro:number}
type Data = Record<string,never> |
  {usd:Prices,zig:Prices|null,bookings_usd:{basic:number,pro:number},
   generation_ceiling:number,entitlements:Record<string,{domain:string,email_routes:number}>} |
  {sites:{id:string,site_name:string,status:string}[]} |
  {site_id:string} | {expires_in:number} | {reference:string,status:string} |
  {plan:string,status:string,expires_at:number|null,ai_generations_used:number,
   bookings:null|{tier:string,status:string,expires_at:number|null},payment:string|null}
```

Example duplicate or paused result

```json
{"results":[{"id":"wamid.example","sender":"263772111111","silent":true}]}
```

Example first contact

```json
{"results":[{"id":"wamid.example","sender":"263772111111","reply":"Send PRICES, LINK followed by your email, or HUMAN.","data":{}}]}
```

Errors have `{"error":"code"}`. 400 invalid or invalid_or_stale, 401 unauthorized or signature, 404 disabled, 405 method and 413 too_large require correction. For 409 busy, deliver any completed results then back off and replay the same signed body within five minutes. For 503 unavailable, retry the same bytes with bounded backoff and escalate unresolved events. Platform exceptions after a claim pause the conversation and emit a silent notification. Business validation prompts are 200. Do not parse human text to infer a charge. Payment and site status are separate fields. Times are Unix seconds, expires_in is a duration.

## Example customer journey

| Message | Platform operation |
| --- | --- |
| PRICES | Payments /pricing, booking prices, Auth domain and email limits |
| LINK customer@example.test → six-digit email code | Sender-bound email OTP, find or create owner, unique 24-hour link. UNLINK disconnects |
| SITES → USE site_… | Select only an owned site |
| NEW Test Salon → BUSINESS Hair salon in Harare | Collect a brief and recommend a free template |
| CREATE STARTER or CREATE PRO → GENERATE | Draft and existing AI generation. SELECT PRO or SELECT STARTER changes a draft quote |
| PREVIEW or DEMO | Private expiring URL for drafts. Published content is already public |
| EDIT TAGLINE to Fresh hair or CHANGE ABOUT to … | Literal text edits. Public changes require confirmation |
| Send a PNG or JPEG → CONFIRM received-code | Upload logo to public assets after consent, maximum 5 MiB |
| PUBLISH → CONFIRM received-code | Annual USD EcoCash purchase and permission to publish the selected version |
| STATUS | Poll latest or pending payment via Payments, then read site and booking state |
| CHECK testsalon.co.zw or CHECK testsalon.com | DNS hint or registrar check. DNS never guarantees availability |
| REGISTER testsalon → CONFIRM received-code | One included domain request for an active site, pending in the admin queue |
| BOOKINGS BASIC or BOOKINGS PRO → CONFIRM received-code | 30-day booking add-on on an active site |
| RENEW → CONFIRM received-code | Annual renewal |
| CANCEL | Discard a pending confirmation. Does not cancel provider transactions |
| HUMAN | Pause and notify staff |

A confirmation is single use, expires after five minutes and is bound to sender state, site, content, email, plan and action. Repricing happens before checkout. The platform uses the signed sender as the Zimbabwe EcoCash number. Screenshots and chat claims never settle anything. Callback, STATUS and existing scheduled reconciliation share verified Paynow settlement. Site status and expiry are the platform subscription authority. No separate subscription ledger is introduced.

## Staff only

GET https://auth.stage.example.test/api/admin/whatsapp returns an array of {sender,paused,reason,updated,busy} for paused or processing threads. POST the same URL with `{"sender":"263772111111","paused":true}` to take over or false to resume. Both require the existing admin bearer inside trusted admin tooling only. Never put it in n8n. Success returns {"ok":true}. Retry 409 busy_or_missing after checking the thread. Taking over clears the pending conversation. Staff reply through the existing inbox. A stale busy value after a crash requires investigation against wa_events, sites and payments before an operator clears the lock. Never replay a charge to recover a lock.

## Audit findings and deployment gates

* Workers are manually deployed independently of Pages. Use isolated staging copies of Auth, Payments, AI, Render, Orders and the renewal reconciler. Bind the same **staging** DB across these Workers. Initialize a fresh DB with schema.sql, migrations/001_launch_transactions.sql then migrations/002_whatsapp.sql. Never apply to production during testing. The two new pending-payment indexes affect dashboard checkout too. Reconcile any preexisting duplicate pending rows first and regression-test dashboard retry UX. Retain event IDs beyond the replay window, then purge old events and expired thread state under the site's privacy policy.
* Set WA_MODE=staging on Auth and Render. Configure WA_PREVIEW_DOMAIN on both with an isolated wildcard hostname and TLS, PAGES_ORIGIN for the test templates and isolated service URLs. Keep stage behind access controls. Review hardcoded production asset, cache, IndexNow and checkout references before remote testing. Do not bind production credentials or customer data.
* Auth needs a random 32-byte WA_KEY, WA_PHONE_ID and a secret binding WA_APP_SECRET matching the existing app. No webhook or Meta credential rotation. Use WA_MEDIA_TOKEN with authorized media access, WA_GRAPH_VERSION, existing R2 signing settings scoped to staging assets, R2_BUCKET_NAME and ASSETS_PUBLIC_URL. Verify actual Graph download host, digest format, R2 CORS/public serving and content scanning before rollout. Only JPEG/PNG signatures and digests are checked locally.
* Configure OTP_HMAC_SECRET, Resend sandbox, WA_ALERT_EMAIL and NOTIFY_SHARED_SECRET. Bind AI_WORKER with AI_SERVICE_SECRET and PAYMENTS_WORKER. Use sandbox Paynow IDs, keys, RESULT_URL and RETURN_URL only. Leave WA_TEST_CHECKOUT unset until independently verifying the binding and test merchant, then set to enabled on staging only. This flag cannot itself verify merchant mode. Route sandbox callbacks to Payments /paynow/result. Configure a test registrar for .com checks. Domain requests remain manual.
* Auth previously required an AI URL even with a service binding. Generation now accepts the binding. The existing Anthropic-backed AI Worker validates template IDs and generates structured copy, with its own quota in addition to Auth's ceiling. Its tune endpoint rewrites fields without a general user-instruction contract. WhatsApp therefore supports bounded literal edits. Optional Workers AI binding AI plus WA_INTENT_MODEL classifies free-text questions into prices, status, sites or human. It cannot author replies, URLs, amounts, edits or confirmation arguments. Default is deterministic commands. Benchmark real models for English, Shona and Ndebele accuracy, latency, cost and privacy before enabling. Local fixtures do not measure model quality.
* Payments previously marked paid before entitlement writes. Plan and add-on grants now commit in the same D1 batch as settlement. Test concurrent callbacks and dashboard checkout on deployed D1. The wa_checkout guard blocks concurrent changes to confirmed site fields during plan checkout. Test dashboard conflict handling and external content such as products separately. For an orphaned lock, reconcile with Paynow before clearing it. Never clear a pending payment lock. Verify existing plan/entitlement behavior on cancelled or failed Pro purchases and reconcile any stuck pending_payment rows. No live enablement is included.
* Run Node 24 `node scripts/launch-smoke.mjs` and `python3 scripts/check-inline.py`. The smoke test intentionally induces one /pay/status error to verify rollback. It uses SQLite and external service fixtures. Before release repeat the entire conversation with real n8n forwarding, a test sender, sandbox OTP, test assets, actual AI and signed Paynow sandbox callbacks, including cancellation and handover. Disable WA_MODE and WA_TEST_CHECKOUT to stop traffic. Drain in-flight payments before reverting Workers. Preserve transaction records.
