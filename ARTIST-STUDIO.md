# Artist Studio for creative-performer

The existing premium entitlement and price are unchanged. Open Music / Artist studio & EPK and enable the multipage layout. Existing classic sites remain classic until enabled. Choose Stage for a cinematic full-bleed portrait, Velvet for a light arched portrait or Pulse for a wide banner. Use the existing editor's Images for the hero, Music for releases, Events for tour dates and Press for coverage. Preview before saving. Saving a live site updates its public content. Editor checkpoints and short-lived previews do not provide a separate published revision.

The routes are /, /about, /music, /tour, /videos, /shop, /book, /epk and /press. Music, tour and media need content. Use a supported streaming URL for each track. Dates use Zimbabwe time. The EPK includes all biography versions and up to three selected tracks with featured tracks first. Navigation is English only. Choose a leading section and toggle homepage sections under Design. Apple Music song links with a track ID can supply preview audio and artwork. An authorised HTTPS audio URL overrides the catalogue sample. The checkout and booking form remain in English. Supply an Audius track ID to show daily play counts. The dashboard separately records player openings, which do not establish actual streams. Protection uses HTTP Basic on the EPK, press and export routes only. Use HTTPS. Existing public site content and uploaded file URLs remain public. Never upload confidential riders to the public bucket.

An owner can grant an existing account 30 days of editor access. Share the editor URL with just the site parameter, never a session or preview token. Revoke in Artist Studio. The owner-only inbox shows up to 50 recent bookings. Activity totals measure successful requests, including repeats and automated visits. The ARTIST_ALERTS service binding targets ArtistAlerts in the auth Worker. It emails the site owner for live bookings, capped at 12 per hour. Delivery is best effort. Prospects and the sample site do not receive messages. Booking enquiries contain personal information. Set a retention and removal policy before enabling public traffic.

## Release sequence

1. Use isolated staging resources. Apply api/artist-studio.sql to the D1 database shared by the staging auth and render Workers. The migration is additive and repeatable.
2. In artist-export run npm ci and npx wrangler deploy --dry-run. Deploy a staging copy under its own service name with Browser Run and no public routes. Bind it to the render Worker as ARTIST_EXPORT. Set up a private R2 binding ARTIST_CACHE with lifecycle expiry for the artist/ prefix. Do not use the public assets bucket for cached kits. The cache is optional. The export service fetches raster images only from the platform’s assets hostname and Unsplash for photography. External photos remain links or web-only images. ZIP accepts platform photo uploads from this site, up to 15 photos and 20 MB total.
3. Deploy the changed AI, auth and render Workers to staging with their existing bindings preserved. Stage the editor and template configuration together. Verify owner login, manager revocation, draft preview, a saved site, photo upload, password protection, bookings, disabled sections, download routes and checkout before promotion. Protect Basic auth and export requests with edge rate limits. Check the effective configuration and versions before release.
4. PDFs generate on first download per version. The content hash changes with the export payload. If generation fails, the last successful PDF for the same site, language, access level and format is returned with a previous suffix. Without a cached copy, the response is 503. A previously shared PDF is a snapshot. The QR code links to the current kit.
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
