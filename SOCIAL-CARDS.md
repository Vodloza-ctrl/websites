# Social previews

Published sites and sites in grace use server-rendered Open Graph tags. Share the HTTPS public address. Editors can use Images → WhatsApp and social preview, then save and share. A 1200 × 630 JPG or PNG with the subject near the centre works best. Native share destinations and link display vary by device and app. Existing posts may retain cached metadata.

Preserve the render Worker's Cloudflare Images binding SOCIAL_IMAGES and R2 bindings ASSETS (original uploads) and CARDS (private cache). Image transforms are on demand and may incur Cloudflare charges. Cache entries are scoped by site and uploaded file key under photos/public/. Replacing an upload creates a new URL. Do not overwrite originals in place. Only current site covers and published article covers are eligible for the public image route. Private outreach previews retain separate expiry and access checks.

Run node scripts/social-cards.mjs and node scripts/launch-smoke.mjs before rollout. Check the actual JPEG with WhatsApp and facebookexternalhit user agents on the public website and a deep link. Use the Facebook Sharing Debugger to refresh public URLs when needed. Never submit a draft or private token to a debugger.
