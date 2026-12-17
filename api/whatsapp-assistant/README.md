# Websites Zimbabwe WhatsApp assistant

The gateway receives signed Meta events directly on the existing HTTPS webhook. Only the approved target can be matched. No registration, billing, DNS, Pages, payment, account editing or publishing operation is implemented. The customer dashboard remains the authority for private actions. This Worker replaces the earlier direct pilot for customer sales enquiries. It does not forward production traffic into staging.

## Architecture

* Meta Graph API v24.0 is the only messaging transport. The WhatsApp gateway holds its secrets. Keep these out of the repository and request logs.
* Workers AI answers short website questions and suggests a catalogue category. Deterministic code controls all links, prices, handoffs and send recipients. Keep pricing aligned with the public website. Rerun the templates check after website changes.
* A customer can introduce their business, then answer the public name question in ordinary language. A direct sample request or declining to share a name uses a placeholder. The older demo and trial commands still work. The public renderer receives only the display name and template. WhatsApp uses a random link for each demo. It shows sample content unless the customer chooses to include photos.
* The assistant collects a short plan in the chat and recommends a design. The services, town, contact preference, hours and photo readiness stay out of the preview and signup URLs. The trial link selects the template. Customers add their details in the editor. They can ask to start at any point, switch business types or say “start over”.
* The existing D1 chats.step field accepts both the old plain stages and a JSON object holding stage and brief. No migration is needed. STOP clears the brief and business name. The history retention policy still applies. A rollback to a plain-stage version loses access to the new planning context.
* Isolated D1 stores message IDs, redacted text, chat state, outbound decisions and delivery events. The assistant has no connection to core production tables. Queue messages carry only wake-up signals. D1 serialises a chat by lease. Ambiguous sends need staff review. A successful Graph response means accepted, not necessarily delivered.
* A queue wake-up follows inbound work after 75 seconds. A cleanup task repeats at 12-hour intervals while records remain. Cleanup removes history and receipts older than 30 days. Stop preferences survive cleanup. Check queue health and backlogs. D1 platform backups have independent retention.
* Photos are optional and temporary. The attachment workflow is described below. Audio, video and documents are unsupported. The free-form AI is constrained but can make mistakes. Review representative English, Shona and Ndebele messages with native speakers.

## WhatsApp demo cards and photos

The customer can send up to six WhatsApp image attachments (JPEG or PNG, maximum 5 MiB each). One notice covers a burst of photos. Only the exact label captions LOGO and COVER and their short aliases are recognised. Other captions are discarded. Signed attachment references are eligible for 24 hours. The customer must supply the public business name and industry and explicitly reply USE PHOTOS before download. Only use photos the customer has permission to share.

The Worker queries Meta for the target phone, validates the download origin, file type, size and SHA-256, then removes common image metadata. The files stay in private R2. Anyone who receives a photo demo URL can view it for 24 hours. DELETE PHOTOS revokes the customer's photo demos and clears pending photos. Saved copies and WhatsApp's own media retention are independent. Customer photos are used for the approved demo and its WhatsApp card. Neither the AI model nor the permanent website receives them. Permanent changes still go through the editor. Photos fill the hero on supported layouts and appear in a gallery. Other content is illustrative.

For the best first impression, send a clear photo with the caption COVER and an optional transparent PNG with the caption LOGO. A separate LOGO or COVER message before attaching the corresponding image works too. Send BRAND #894357 (or a different six-digit hex colour) before USE PHOTOS to style the accent. A logo by itself after an approved album adds to the most recent matching live gallery for that chat, with the original expiry. The logo counts toward the six-image limit. DELETE PHOTOS revokes all photo demos from that chat.

The salon layout is a mobile photo variant of the beauty-salon template. It uses the same Cormorant Garamond and Jost families, palette and navigation style. The large dark overlay is replaced by separate image and copy areas. Small images are embedded in the document. Larger media use dedicated revocable URLs. Sample services and visit sections illustrate the design. The trial opens the customer builder with the relevant template selected. Photos and temporary brand settings are not copied into live customer sites.

A named CTA card uses a 1080 × 567 JPEG rendering of the preview with the sales bar omitted, plus a View website button. Cloudflare Browser Run renders once on demand using the BROWSER binding and the result is stored in private R2 under the same expiry and access controls. Check browser usage against the account limits. A failed render uses the client cover photo if available or public sample artwork otherwise. Previously delivered WhatsApp images may be cached. Send DEMO to request a current card. For explicit Meta format rejections the Worker sends the URL with link previews enabled. Never automatically resend after ambiguous failures. Plain demos expire after 30 days. Reuse neither a customer's token nor an expired sample for testing.

Apply schema.sql to the existing assistant database, including wa_media, wa_demos, wa_demo_options and wa_demo_metrics. Keep the R2 binding PHOTOS on wcz-whatsapp-preview-photos private with no public domain. Its lifecycle deletes the photos/ prefix after one day. D1 enforces the access deadline independently of storage cleanup. Bind RENDERER to websites-cozw-render for a fixed GET to the public live-preview path. Keep customer headers, photo data and credentials out of that request. Photo views are served as single HTML documents. A strict CSP blocks scripts, form submission and unsafe resources. Do not enable request URL logs for bearer links.

To rebuild the two bundled type modules, install @fontsource-variable/cormorant-garamond and @fontsource-variable/jost version 5.3.1 and run node build-type.cjs. Both font modules include SIL Open Font License notices.

For aggregate measurements, query wa_demo_metrics by day (UTC), template and photos (1 for customer images). The gateway counts document navigations marked as user initiated by the browser for demo opens and trial clicks. Bots and some in-app browsers omit these headers. Counts can include repeat visits and cannot establish completed signups or the effect of a design on revenue. No identifiers are stored in the metrics table.

To refresh the 15 public fallback screenshots, use Node 24, Playwright with Chromium, sharp and curl. Run node render-cards.cjs then node pack-art.cjs from this folder with DejaVu Sans installed. Review images/*.png and put the exact JSON text from images/<template>.txt into the private bucket under cards-v1-<template> without a file extension. Deploy font.mjs from the same build. This offline fallback build uses only public sample images. The generated screenshot files are build products and stay out of the repository.

## Operate

Open the gateway at /webhooks/whatsapp/inbox on api.websites.co.zw. Use the D1 Console of websites-whatsapp-assistant to authorise the browser with the statement displayed on your own device. The session key never appears in the SQL. The statement grants access for eight hours. Disconnect to revoke. Never run someone else's pairing statement. Review the inbox regularly for human requests and failures. The list shows the 150 most recent threads with handoffs first, and at most 80 events per open thread.

Customers can request HUMAN, resume with BOT, opt out with STOP and restart with START. Automatic sends only respond to new incoming messages. Staff can reply after taking over an existing conversation until 23 hours and 45 minutes after the last inbound message. Only pair authorised staff.

## Private demo enquiries and support

The site renderer routes the private demo button to the verified assistant. A customer must send the WhatsApp draft before the gateway can respond. This message cannot establish ownership. The assistant leads with US$30 per year including .co.zw, explains the optional US$20 annual .com upgrade (US$50 total) on request, and offers, a Go live button for a new self-service trial and direct support for the exact private design. It cannot publish a site. The preview credential stays on the renderer.

Customers can type LENNI or HUMAN. The staff inbox shows the request, business, category and WZ reference. Use search to locate the reference, review the conversation and reply from the business number within the messaging window. Use **Resolve and resume AI** when finished. Customers can also send BOT. STOP still opts out.

**Message Lenni** opens a separate WhatsApp draft addressed to the existing outreach line. The customer must send it. Only the validated business name, a predefined topic and the reference are included. Direct replies stay in the separate chat. Monitor the staff inbox as well, since a customer may choose to stay in the original thread. Resolve the corresponding request there after helping on the direct line. No private history or attachments are forwarded automatically.

## Release checks

Run `npm install --no-save --package-lock=false miniflare@4.20260730.0` and `node test.mjs` here using Node 24. Tests run local D1, synthetic signed events, mocked Meta, AI fixtures and recovery. No credentials required.

Use worker.mjs as an ES module with the twelve runtime modules (excluding test.mjs, probe.mjs and the build scripts), compatibility date 2025-09-01. Keep the existing gateway scope and secret bindings. DB points only to websites-whatsapp-assistant. Apply schema.sql there. AI is Workers AI. RECOVERY is the wcz-whatsapp-recovery queue with this Worker as consumer. TARGET_NUMBER is the approved country-code number in digits. LOOKUP_ID must be the exact phone resource ID, WABA_ID is its WhatsApp Business account ID and SYSTEM_USER_ID is the expected system user. Read-only diagnostics compare those bindings with the actual token identity, granted WhatsApp scopes, phone display number, account membership and subscribed app. Keep mode off while reconciling identity or changing credentials.

Request read-only diagnostics in D1 for the selected app by setting the control row candidate_probe to pending and opening the webhook health path. Read the candidate_probe result in D1. Confirm the number, phone status, Cloud API platform, app subscription, WABA link, messages field and recipient permissions. A matched_phone row is required. Do not construct it manually. The inbox sample tests a single message. To run the full synthetic salon conversation, set the control row test to pending, visit the health path and read test again after completion. Neither check sends WhatsApp messages.

For immediate pause set the control row mode to off. This stops new automatic work, without recalling messages already submitted. Keep it off during account changes. Check for old queued rows and confirm the targeted sender and permissions before enabling inbound mode. Do not run an additional n8n sender. Roll back only to a reviewed Worker version with compatible bindings. Never restore a different phone as a sender. Verify a single real inbound reply and its delivery receipt before announcing availability.

## Account-specific callback

The Websites Zimbabwe app uses the /webhooks/whatsapp/websites path. Its HMAC secret and send token come exclusively from META_CANDIDATE_APP_SECRET and WHATSAPP_CANDIDATE_TOKEN. The legacy path authenticates and acknowledges only. No message processing is shared between the apps. Confirm META_TARGET_APP, WABA_ID, LOOKUP_ID, TARGET_NUMBER and the selected credential identity before enabling delivery. User IDs can be app-specific. A mismatch is a reason to verify the operator and asset assignments.

The single-use cutover operation is restricted to an operator-authorised D1 command with the exact app, account, phone resource and expiry within five minutes. The install requires an existing subscription, no other subscribed app or callback override, a single visible number and an active default n8n messages subscription. It sets an account override only. The app-wide subscription is preserved. Confirm cutover_result, mode, and candidate_probe.routed after switching. An uncertain result requires inspection before any retry.

For rollback, pause inbound mode, verify the default subscriber is ready and restore the app default in Meta by removing the account-specific override. Never delete the WhatsApp account or deregister the number. Confirm actual delivery using a fresh inbound enquiry and check the resulting receipt. A code rollback alone cannot undo the remote routing change.

## WhatsApp draft transfer

GO LIVE or the trial button lets the original sender request a 30-minute link. Approved photos remain subject to the demo expiry. Only a key digest and the transfer context are stored in the assistant control table. The owner signs in by email on /continue/ and confirms before an independent draft is created. Existing draft edits take precedence over a repeated claim. STOP invalidates outstanding grants. DELETE PHOTOS revokes photo demos but cannot erase an already imported site. Direct links are private. Never share them or put them in logs.

The account Worker uses WA_TRANSFER (service binding to websites-whatsapp-gateway) and TRIAL_FILES (websites-cozw-assets). The gateway never receives session tokens or a core database binding. A separate prospect design needs a unique owner phone and business name match. Premium designs and ambiguous matches require review. Products start as drafts. Examples of optional messages are “Products: Shoes $25, Bags $10” and “Services: Braids $20, Nails $10”.

## Manual approved templates

In an existing chat, select **Send template** to load current Meta approvals. Select the language and template, complete all fields, review the recipient, preview, consent and cost, then confirm once. Only use utility templates for the applicable service event. Use images you have permission to send. Never put authentication codes or payment credentials into variables. Standard free-text limits still apply.

To request consent, take over an open chat and use **Draft opt-in request**. The draft requires manual sending. Customers must reply YES WEBSITE OFFERS for marketing or YES WEBSITE UPDATES for utility messages. These grants last 30 days. Billing consent is independent. STOP revokes grants, and START requires fresh consent. The inbox cannot override these checks.

D1 control key manual_budget holds JSON with integer USD cents. For example, {"limit":200,"zw":25} sets a US$2 manual daily cap with a US$0.25 reservation per Zimbabwe attempt. Set limit to zero to pause. The ledger uses the Harare day. Adjust reservations against Meta's rate card. The cap estimates manual sends only and cannot enforce the provider's actual bill. Every attempted Graph send counts, including ambiguous outcomes. A customer can receive a given template at most once per rolling 24 hours. Never resend ambiguous results without checking Meta. No scheduled campaigns.
