# WhatsApp verification gateway

Worker `websites-whatsapp-gateway` uses worker.mjs as its ES module entry point, compatibility date 2025-09-01. Run `node --test api/whatsapp/worker.test.mjs` with Node 24. This repository is separate from the manual Worker deployment. Preserve secret bindings when updating code.

Cloudflare route `https://api.websites.co.zw/webhooks/whatsapp*` includes verification query strings. The handler only accepts the exact HTTPS path. To roll back, remove this specific route and leave the payments wildcard intact.

In Cloudflare Worker settings add two encrypted secrets. Generate a random 64-character hex WHATSAPP_VERIFY_TOKEN in a password manager and enter the same value in Meta's Verify token field. META_APP_SECRET comes from Websites ZIM app settings. Keep query strings and bodies out of logs. Use https://api.websites.co.zw/webhooks/whatsapp as the callback. Never use the app secret as the verify token.

Keep the app unpublished. Only signed messages events for the configured phone ID are acknowledged and discarded. Meta samples with placeholder IDs receive 403. There is no customer authentication, storage, forwarding or outbound messaging. Before production add durable queueing, message ID deduplication, rate limits, account linking and independent owner authorization. Review existing partner access first.
