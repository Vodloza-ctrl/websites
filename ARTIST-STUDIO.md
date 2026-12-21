# Artist Studio for creative-performer

The existing premium entitlement and price are unchanged. Open Music / Artist studio & EPK and enable the multipage layout. Existing classic sites remain classic until enabled. Choose Stage for a dark split portrait, Velvet for a light arched portrait or Pulse for a wide banner. Use the existing editor's Images for the hero, Music for releases, Events for tour dates and Press for coverage. Preview before saving. Saving a live site updates its public content. Editor checkpoints and short-lived previews do not provide a separate published revision.

The routes are /, /about, /music, /tour, /videos, /shop, /book, /epk and /press. Music, tour and media need content. Use a supported streaming URL for each track. Dates use Zimbabwe time. The EPK includes all biography versions and up to three selected tracks with featured tracks first. The Shona and Ndebele fields are alternative introductions. Other navigation and labels remain English. Protection uses HTTP Basic on the EPK, press and export routes only. Use HTTPS. Existing public site content and uploaded file URLs remain public. Never upload confidential riders to the public bucket.

An owner can grant an existing account 30 days of editor access. Share the editor URL with just the site parameter, never a session or preview token. Revoke in Artist Studio. The owner-only inbox shows up to 50 recent bookings. Activity totals measure successful requests, including repeats and automated visits. No automated notification is sent. Booking enquiries contain personal information. Set a retention and removal policy before enabling public traffic.

## Release sequence

1. Use isolated staging resources. Apply api/artist-studio.sql to the D1 database shared by the staging auth and render Workers. The migration is additive and repeatable.
2. In artist-export run npm ci and npx wrangler deploy --dry-run. Deploy a staging copy under its own service name with Browser Run and no public routes. Bind it to the render Worker as ARTIST_EXPORT. Set up a private R2 binding ARTIST_CACHE with lifecycle expiry for the artist/ prefix. Do not use the public assets bucket for cached kits. The cache is optional. The export service fetches raster images only from the platform's assets hostname. External photos remain links or web-only images. ZIP accepts platform photo uploads from this site, up to 15 photos and 20 MB total.
3. Deploy the changed AI, auth and render Workers to staging with their existing bindings preserved. Stage the editor and template configuration together. Verify owner login, manager revocation, draft preview, a saved site, photo upload, password protection, bookings, disabled sections, download routes and checkout before promotion. Protect Basic auth and export requests with edge rate limits. Check the effective configuration and versions before release.
4. PDFs generate on first download per version. The content hash changes with the export payload. Generation failure returns 503. There is no automatic fallback to a previous document. A previously shared PDF is a snapshot. The QR code links to the current kit.
5. To roll back, disable the multipage layout or restore the previous editor and Workers. Leave additive tables in place to retain enquiries.

## Local checks

Run from the repository root with Node 24 and Chromium installed.

    python scripts/check-inline.py
    SAVE_ARTIST=/tmp/art node scripts/launch-smoke.mjs
    cd artist-export
    npm ci
    SAVE_ARTIST=/tmp/art npm test
    npx wrangler deploy --dry-run

The smoke suite uses fixture accounts and provider stubs. It must never initiate a live payment. Follow AGENTS.md before release. The browser test loads local generated markup with network requests blocked, checks mobile navigation and page width, checks the style selector and generates real PDF samples. It does not sign in to the live editor or test a deployed service.
