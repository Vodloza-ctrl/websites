# Protected checkout requirement

The owner reserves the decision to remove the real US$1 EcoCash test. Only a direct, explicit instruction from the owner authorizing removal or restriction may change this requirement. A request for features, fixes, redesigns, refactoring, migrations, deployments or rollbacks never implies that permission.

Preserve the real US$1 test through Websites across all supported demo shops, templates, editor previews and shared links. Keep the action visible and reachable from checkout. Never silently substitute simulation, hide it behind a new flag or shorten availability. If access is unavailable, clearly explain how to restore it. Treat simulation-only checkout as a regression requiring investigation.

Preserve explicit consent, authorized phone verification, access controls, rate limits, refund review and separation from real merchandise orders. The phone prompt must come from EcoCash. Never collect a PIN. Clearly disclose who receives US$1 if approved and instruct testers to decline.

Before release, run node scripts/launch-smoke.mjs and verify the checkout action, WhatsApp confirmation and fixed US$1 provider request with a stub. Cover school and boutique templates, editor and shared previews, active and expired access. Check deployed versions and configuration. Block release if a previously supported path disappears or becomes simulation-only. Never trigger a live prompt as an automated check. Report any missing coverage or unverified live behavior.
