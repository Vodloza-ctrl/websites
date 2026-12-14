# Private simulator

From scripts/whatsapp-lab, run `sh cloud/bundle.sh > /tmp/studio.mjs` with Node 24, then `node cloud/test.mjs /tmp/studio.mjs`.
Deploy the generated module to websites-demo-studio on demo.websites.co.zw/* with an AI binding named AI and a Worker secret named STUDIO_KEY. Preserve the existing secret on updates. For rotation use a random 16-character uppercase alphanumeric value. Rotation invalidates all sessions. Never commit the code.

Use fictional data. The authenticated /studio POST accepts a business brief for Workers AI or approved fields for rendering. It uses the application's AI catalogue, prompt builders, validation and rule-based fallback. It runs a separate model without production credentials or database access. Requests may incur Workers AI usage. Templates and configs come from the public template origin. The browser displays a sandboxed design preview with stock images, without active scripts, checkout, forms or outbound contact actions.

Draft history stays in browser storage. Lock ends the browser session. Start over clears the simulation. The owner code illustrates linking within a single browser. No shareable prospect tokens or live sites are created.

After rebuilding, test sign-in, sample business, switching designs, full-screen preview, linking, editing, approval, restore, revocation, reset and Lock.

The bundled sample photos come from https://images.unsplash.com/photo- followed by the filename without its .webp extension. The staging bundle embeds them to avoid external image requests for the hero.

## Chat simulation

The default route is a single-browser training exercise. Test controls switch fictional identities, open a dashboard using the same history or reset the exercise. /classic keeps the earlier standalone demo with separate storage. Use fictional PINs only. The browser uses salted PBKDF2, attempt limits and expiring in-memory sessions for demonstration. Anyone controlling the browser can modify or clear that state. Neither role switching nor recovery proves identity. Production must independently authenticate senders, enforce permissions, validate edits and persist audit events server-side.

Preview cards use template HTML inside an SVG image and a sandboxed full preview. Only the fictional brief and site fields reach /studio. The edit parser supports short commands and the menus cover additional fields. Translation coverage is partial.

Local regression test from scripts/whatsapp-lab after bundling to /tmp/studio.mjs requires Playwright Python and /usr/bin/chromium. Start `node cloud/fixture.mjs /tmp/studio.mjs` on loopback, run `python cloud/userflow.py` and stop the fixture. The fixture simulates the outer gate locally. Never deploy it.
