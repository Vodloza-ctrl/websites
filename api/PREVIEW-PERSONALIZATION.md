# P0 — personalized preview and verified draft integrity

## Incident and scope

A customer said their butchery was in Gwanda, listed beef, poultry, pork and veal,
offered braai/shisanyama catering, and wanted online orders. The original named
preview retained sample Bulawayo copy. The subsequent location correction
mentioned both Gwanda and Bulawayo, and the previous parser selected the first
town in its static list, not the affirmative location.

The failure was shared: the WhatsApp gateway called the public name-only
preview endpoint for customer links, the renderer renamed a demo business but
retained its sample facts, and draft import separately reconstructed fields.

## Changes

- The WhatsApp assistant extracts positive location statements, named business
  introductions, distinct product/service clauses and online sales intent.
  Contradicted towns are not selected; ambiguous multi-town statements do not
  silently replace the prior town.
- Personalization uses one validated schema/mapper
  (`whatsapp-assistant/personalization.mjs`). The two single-script Workers
  contain generated copies; run `node scripts/sync-personalization.mjs` after
  edits, and `--check` in CI.
- New named WhatsApp demos, media updates and revisions atomically store the
  brief with their demo row and options. The exact selected revision supplies
  the transfer manifest. Approved photos are copied into the verified owner's
  existing asset namespace, not left at expiring demo URLs.
- The renderer's internal POST endpoint receives facts and approved image
  references through the existing RENDERER service binding. No private facts
  appear in a public preview query, and this endpoint is not allowed on public
  hostnames. It starts with clean customer content and only borrows design
  palette/font and an illustrative hero from a public sample when the customer
  has not supplied one. No sample contact information, descriptions, services,
  products, testimonials, staff, stats, or addresses are copied. A common
  factual section covers information without a native slot in a template.
- The public `/api/live-preview` sample catalogue is unchanged. If the internal
  renderer fails, the gateway displays only customer facts and approved
  photographs rather than reverting to the sample site.
- Draft goods remain non-orderable draft SKU records until configured by the
  owner; requesting online sales does not activate Store Payments, assign
  invented prices or infer stock. The exact existing outreach claim transfers
  its original row and validated media unchanged.

## Template audit

The production renderer has 24 registered public preview layouts, 15 of which
are available to new WhatsApp self-service customers. The remaining nine are
additional designs/skins; they are tested at the renderer level and are not
newly enabled for account creation. The bespoke-only elite template and the
standalone static sports showcase are not part of the registered preview
catalogue and are not enabled or converted by this sprint.

| Family | Registered preview templates |
| --- | --- |
| Beauty | beauty-salon, beauty-atelier, beauty-maison |
| Food | grill-house, grill-noir, grill-market, grill-frame |
| Retail | bold-retail, grocery-fmcg, hardware-store, boutique-fashion, fashion-retail |
| Hospitality | hospitality-inn, hospitality-sands, hospitality-wild |
| Creative | creative-studio, personal-portfolio, creative-performer, creative-photographer |
| Professional / community | advisory-firm, medical-clinic, property-estate, school-institution, church |

Source audit: the school config includes sample address/stats/contact tokens;
these are not carried into the personalized content. The separate static sports
showcase and bespoke configuration have sample location strings. Sample
slogans, default guarantees (e.g. same-day replies and free consultations),
and sample business identity are not authoritative. Static promotional
guarantees identified in the registered layouts have personalized-only neutral
substitutions; intentional sample preview text remains intact.

A read-only production D1 audit found a candidate illustration URL for every
registered layout. This confirms references, not image delivery or licensing
beyond existing public sample use. Review visuals in staging; illustration
references are not customer-supplied photographs.

## Regression gates

Run:

```sh
node scripts/sync-personalization.mjs --check
node scripts/personalization-smoke.mjs
(cd api/whatsapp-assistant && node test.mjs)
node scripts/launch-smoke.mjs
```

The first renderer test uses actual local template HTML/configs for all 24
layouts with different business names, towns, offerings and photo references,
a poisoned sample row, a missing-customer-photo case, and a public sample
control. The gateway test replays the reported conversation via signed
webhook and exercises photo approval, revision, domain approval and checkout
transfer. The launch smoke imports every supported WhatsApp template and
verifies actual email-code and checkout-quote handlers on synthetic accounts;
existing payment, consent, outreach, editor and protected US$1 tests remain.

## Release procedure

The three Worker sources matched deployed source hashes before this work.
No production customer rows, demo records, payments or Worker scripts were
changed in verification. The Workers are manually deployed, not automatically
released on a merge. Stage the renderer and auth first, then gateway (include
the new personalization module in its multipart deployment). Check the existing
RENDERER binding and private endpoint, re-run the smoke tests with stubs, inspect
mobile render screenshots and photos of all 15 self-service templates, make one
new Tameka-style test with a synthetic sender, and compare the verified draft
with the approved preview. Roll back the gateway first if needed. Never send an
actual EcoCash prompt during automated verification; preserve the US$1 action
and all existing safeguards per AGENTS.md.

Historical customer previews and already-imported drafts are not silently
rewritten: briefing information lost before this fix cannot safely be guessed.
Ask the customer to confirm their facts and recreate/revise their draft if
needed. Only release after staging verification and explicit production approval.
