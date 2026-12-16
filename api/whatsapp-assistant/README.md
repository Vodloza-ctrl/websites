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

The customer can send up to six WhatsApp image attachments (JPEG or PNG, maximum 5 MiB each). One notice covers a burst of photos. Captions are ignored. Signed attachment references are eligible for 24 hours. The customer must supply the public business name and industry and explicitly reply USE PHOTOS before download. Only use photos the customer has permission to share.

The Worker queries Meta for the target phone, validates the download origin, file type, size and SHA-256, then removes common image metadata. The files stay in private R2. Anyone who receives a photo demo URL can view it for 24 hours. DELETE PHOTOS revokes the customer's photo demos and clears pending photos. Saved copies and WhatsApp's own media retention are independent. Photos never enter the model, card thumbnail or customer website. Permanent changes still go through the editor. Photos fill the hero on supported layouts and appear in a gallery. Other content is illustrative.

A named CTA card uses a generated PNG and a View website button. For explicit Meta format rejections the Worker sends the URL with link previews enabled. Never automatically resend after ambiguous failures. Plain demos expire after 30 days. Reuse neither a customer's token nor an expired sample for testing.

Apply schema.sql to the existing assistant database, including wa_media and wa_demos. Keep the R2 binding PHOTOS on wcz-whatsapp-preview-photos private with no public domain. Its lifecycle deletes the photos/ prefix after one day. D1 enforces the access deadline independently of storage cleanup. Bind RENDERER to websites-cozw-render for a fixed GET to the public live-preview path. Keep customer headers, photo data and credentials out of that request. The photo view has a sandboxed frame and strict CSP. Do not enable request URL logs for bearer links.

To refresh the 15 public template screenshots, use Node 24, Playwright with Chromium, sharp and curl. Run node render-cards.cjs then node pack-art.cjs from this folder with DejaVu Sans installed. Review images/*.png and put the exact JSON text from images/<template>.txt into the private bucket under cards-v1-<template> without a file extension. Deploy font.mjs from the same build. The renderer only uses public sample images. The generated screenshot files are build products and stay out of the repository.

## Operate

Open the gateway at /webhooks/whatsapp/inbox on api.websites.co.zw. Use the D1 Console of websites-whatsapp-assistant to authorise the browser with the statement displayed on your own device. The session key never appears in the SQL. The statement grants access for eight hours. Disconnect to revoke. Never run someone else's pairing statement. Review the inbox regularly for human requests and failures. The list shows the 150 most recent threads with handoffs first, and at most 80 events per open thread.

Customers can request HUMAN, resume with BOT, opt out with STOP and restart with START. Automatic sends only respond to new incoming messages. Staff can reply after taking over an existing conversation until 23 hours and 45 minutes after the last inbound message. Only pair authorised staff.

## Release checks

Run `npm install --no-save --package-lock=false miniflare@4.20260730.0` and `node test.mjs` here using Node 24. Tests run local D1, synthetic signed events, mocked Meta, AI fixtures and recovery. No credentials required.

Use worker.mjs as an ES module with the eight neighbouring modules (excluding test.mjs, probe.mjs and the build scripts), compatibility date 2025-09-01. Keep the existing gateway scope and secret bindings. DB points only to websites-whatsapp-assistant. Apply schema.sql there. AI is Workers AI. RECOVERY is the wcz-whatsapp-recovery queue with this Worker as consumer. TARGET_NUMBER is the approved country-code number in digits. LOOKUP_ID must be the exact phone resource ID, WABA_ID is its WhatsApp Business account ID and SYSTEM_USER_ID is the expected system user. Read-only diagnostics compare those bindings with the actual token identity, granted WhatsApp scopes, phone display number, account membership and subscribed app. Keep mode off while reconciling identity or changing credentials.

Request read-only diagnostics in D1 for the selected app by setting the control row candidate_probe to pending and opening the webhook health path. Read the candidate_probe result in D1. Confirm the number, phone status, Cloud API platform, app subscription, WABA link, messages field and recipient permissions. A matched_phone row is required. Do not construct it manually. The inbox sample tests a single message. To run the full synthetic salon conversation, set the control row test to pending, visit the health path and read test again after completion. Neither check sends WhatsApp messages.

For immediate pause set the control row mode to off. This stops new automatic work, without recalling messages already submitted. Keep it off during account changes. Check for old queued rows and confirm the targeted sender and permissions before enabling inbound mode. Do not run an additional n8n sender. Roll back only to a reviewed Worker version with compatible bindings. Never restore a different phone as a sender. Verify a single real inbound reply and its delivery receipt before announcing availability.

## Account-specific callback

The Websites Zimbabwe app uses the /webhooks/whatsapp/websites path. Its HMAC secret and send token come exclusively from META_CANDIDATE_APP_SECRET and WHATSAPP_CANDIDATE_TOKEN. The legacy path authenticates and acknowledges only. No message processing is shared between the apps. Confirm META_TARGET_APP, WABA_ID, LOOKUP_ID, TARGET_NUMBER and the selected credential identity before enabling delivery. User IDs can be app-specific. A mismatch is a reason to verify the operator and asset assignments.

The single-use cutover operation is restricted to an operator-authorised D1 command with the exact app, account, phone resource and expiry within five minutes. The install requires an existing subscription, no other subscribed app or callback override, a single visible number and an active default n8n messages subscription. It sets an account override only. The app-wide subscription is preserved. Confirm cutover_result, mode, and candidate_probe.routed after switching. An uncertain result requires inspection before any retry.

For rollback, pause inbound mode, verify the default subscriber is ready and restore the app default in Meta by removing the account-specific override. Never delete the WhatsApp account or deregister the number. Confirm actual delivery using a fresh inbound enquiry and check the resulting receipt. A code rollback alone cannot undo the remote routing change.
