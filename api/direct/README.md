# Direct WhatsApp pilot

This branch contains an isolated Worker entry point and an opt-in change to the staging API. Neither changes the live gateway. Keep the existing callback until the app, business number and active subscription have been verified. Do not add a second sender.

## Local verification
From repository root with Node 24 and Python 3, run

    python scripts/build-wa-stage.py api > stage.mjs
    cd api/direct
    npm install --no-save --package-lock=false miniflare@4.20260730.0
    node test.mjs
    node integration.mjs

The integration test builds the staging API locally. It uses temporary D1 tables for chat, minimal owner and payment stubs and no payment triggers. All Graph calls are intercepted. No customer data or real credentials are required. The review warning in the negative test is intentional. Never commit generated stage.mjs.

## Isolation and configuration
The pilot replaces the workflow with a Durable Object per number and sender. It queues text in arrival order, forwards to the v2 staging service over a private service binding, and checks sender and message ID before replying. Queued content is removed after processing and deduplication records are scheduled for expiry after a day. D1 has its own retention. Keep staff monitoring enabled. Unexpected results or uncertain sends go to review with a generic warning. No automatic resends after possible delivery.

Use a separate pilot number and isolated staging data. Bind STAGE to the matching v2 Worker. Provision a dedicated ingress credential as WA_KEY in both pilot services, separate from any workflow. Set DIRECT_SALES=pilot on the staging API only after deploying the updated staging bundle. Set WA_TESTERS and WA_PHONE_ID consistently on both services. Set CALLBACK_ORIGIN to the exact HTTPS origin. The only path is /webhooks/whatsapp. Configure META_APP_SECRET and WHATSAPP_VERIFY_TOKEN as encrypted secrets. Never put secrets in Git. Disable request logging that captures verification query strings.

SEND_MODE defaults to off. This suppresses Graph sends but still advances staging state. Use synthetic inputs only. Tester mode requires SEND_MODE=tester, a supported WA_GRAPH_VERSION and a scoped WHATSAPP_ACCESS_TOKEN. Verify approved recipients and the provider callback before enabling. To stop delivery turn off tester mode, drain outstanding jobs and restore the prior callback if changed.

## Remaining limits
Only inbound tester text is supported. The sales greeting and public preview suggestions do not require sign-in. AI classification is optional and limited to category selection. The link opens the public homepage with its preview selector. No personalised demo is generated. Identity checks still apply to account actions. Before wider rollout add delivery status reconciliation, support alert delivery, expiry checks for queued handoffs, monitoring, load and failure testing, and an end-to-end approved tester exchange.
