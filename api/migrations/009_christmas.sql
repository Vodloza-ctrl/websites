CREATE TABLE IF NOT EXISTS direct_offer (
  campaign TEXT PRIMARY KEY, closes INTEGER NOT NULL
);
INSERT OR IGNORE INTO direct_offer VALUES('christmas26',unixepoch('2026-12-31 22:00:00'));
CREATE TABLE IF NOT EXISTS direct_claim (
  site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL, wish_id TEXT NOT NULL UNIQUE, tier TEXT NOT NULL,
  hostname TEXT NOT NULL, source TEXT, created INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE VIEW IF NOT EXISTS direct_quote AS
 SELECT c.*,f.closes,CASE WHEN unixepoch()<f.closes THEN 1 ELSE 0 END promo
 FROM direct_claim c JOIN sites s ON s.id=c.site_id AND s.owner_id=c.owner_id
 JOIN domain_wishes w ON w.site_id=s.id AND w.id=c.wish_id AND w.owner_id=c.owner_id
 JOIN owners o ON o.id=c.owner_id AND o.is_demo=0
 JOIN direct_offer f ON f.campaign='christmas26'
 WHERE s.status IN ('draft','pending_payment') AND s.published_at IS NULL AND s.expires_at IS NULL
 AND s.plan!='trial' AND w.status='pending' AND c.tier=CASE WHEN w.tld='.com' THEN 'pro' ELSE 'starter' END
 AND c.hostname=CASE WHEN w.tld='own' THEN w.choice_1 ELSE w.choice_1||w.tld END
 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.site_id=c.site_id AND p.kind='site_plan' AND p.status='paid');
