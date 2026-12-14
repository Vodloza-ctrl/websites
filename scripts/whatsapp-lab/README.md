# WhatsApp website pilot

From the repository root with Node 24, run `node scripts/whatsapp-lab/server.mjs`. Open the two private localhost links from the terminal in separate tabs on that machine. Each link grants a different test identity. Keep the terminal output private. No WhatsApp account, Cloudflare deployment or n8n credentials are needed.

1. In WhatsApp, send Sunrise Catering, Harare and Wedding cakes as three separate replies. Both tabs display a private draft.
2. In Dashboard, create an owner code. Enter it in the chat within five minutes. Five incorrect attempts invalidate it.
3. Send “Change hours to 8am–6pm”. Check the preview and approve. The dashboard refreshes within about two seconds.
4. Try a dashboard edit. The chat can see the proposal but cannot approve it. The owner can replace a chat proposal. Each approval is valid for one specific proposal for ten minutes.
5. Restore v1 from Dashboard. Check that history still includes v2. Revoke WhatsApp access and check that the chat hides the preview. Revocation cannot erase previously viewed copies.

The default SQLite store is in memory and resets when the server stops. For test persistence set LAB_DB to a private file outside the repository. The pilot simulates one owner and one sender per server. Use fictional information only.

## Copy generation

The default is a deterministic offline template. Optionally provide LAB_OPENAI_KEY through a local secret manager before starting. This sends only business name, location and service to the OpenAI Responses API for copy generation and may incur charges. The model has no tools or authority over approvals. Invalid responses fail closed. Run `node --test scripts/whatsapp-lab/test.mjs` to test the model with mocked network calls.

## Before connecting real users

Keep the server on loopback. It is a simulator, with separate test sessions standing in for real dashboard authentication and signed WhatsApp sender identities. No public links, live sends, signup records, paid site changes or publishing are created. The preview covers four fields in the site content schema. The existing dashboard and renderer remain untouched.

For production, bind challenges to a freshly authenticated dashboard owner, site and verified sender. Check current ownership, role, subscription and revocation atomically on every write. Require independent reauthentication for sensitive changes. Use durable event deduplication, rate limits and a shared transactional version store for both channels. Keep approved edits as drafts until explicit publication. The demo text filter is a first pass and cannot establish legality. Add policy review, appeals, abuse reporting, privacy controls and audit retention before rollout.

## Private Codex preview

Only on an authenticated, owner-only Codex HTTP preview on port 3000, set LAB_ORIGIN to its exact HTTPS origin without a trailing slash and run `node scripts/whatsapp-lab/stage/server.mjs` from the repository root. Open the preview in a browser. This entry point binds all interfaces and depends on the Cloud preview access boundary. Never expose it publicly. Both simulated identities share one browser for demonstrations. The owner can still see the dashboard when chat access is revoked.

Select Use sample business, Create owner code, Fill chat code and Link chat. Try an edit, approve it and restore v1. The server uses in-memory storage and offline templates. Start over switches to a fresh random browser session. Previous records disappear when the server stops.
