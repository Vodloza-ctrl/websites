-- Align legacy grants with private preview lifetime. Zero means explicitly disabled.
INSERT INTO demo_prompt_access(site_id,expires)
SELECT s.id,MAX(pt.expires_at)
FROM sites s JOIN preview_tokens pt ON pt.site_id=s.id AND pt.owner_id=s.owner_id
WHERE s.status='draft' AND s.is_prospect_demo=1 AND s.demo_claimed_at IS NULL
 AND s.published_at IS NULL AND s.expires_at IS NULL AND s.custom_domain LIKE '%.sale.co.zw'
 AND pt.purpose='demo' AND pt.expires_at>unixepoch()
 GROUP BY s.id
ON CONFLICT(site_id) DO UPDATE SET expires=excluded.expires WHERE demo_prompt_access.expires>0;
