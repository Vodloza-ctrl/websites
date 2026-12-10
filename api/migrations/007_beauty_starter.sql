CREATE UNIQUE INDEX one_pending_beauty_checkout
 ON payments(site_id) WHERE kind='addon' AND addon_type='beauty_starter' AND status='pending';

CREATE TRIGGER beauty_staff_limit_insert BEFORE INSERT ON resources
WHEN NEW.active=1 AND EXISTS (SELECT 1 FROM sites WHERE id=NEW.site_id AND plan='beauty_starter')
BEGIN
  SELECT RAISE(ABORT,'beauty_staff_limit') WHERE
    (SELECT COUNT(*) FROM resources WHERE site_id=NEW.site_id AND active=1)>=2;
END;

CREATE TRIGGER beauty_staff_limit_update BEFORE UPDATE OF active,site_id ON resources
WHEN NEW.active=1 AND (OLD.active<>1 OR OLD.site_id<>NEW.site_id)
 AND EXISTS (SELECT 1 FROM sites WHERE id=NEW.site_id AND plan='beauty_starter')
BEGIN
  SELECT RAISE(ABORT,'beauty_staff_limit') WHERE
    (SELECT COUNT(*) FROM resources WHERE site_id=NEW.site_id AND active=1 AND id<>OLD.id)>=2;
END;
