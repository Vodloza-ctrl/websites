ALTER TABLE orders ADD COLUMN checkout_key TEXT;
ALTER TABLE orders ADD COLUMN stock_reserved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN customer_email TEXT;
ALTER TABLE orders ADD COLUMN delivery_method TEXT;
ALTER TABLE orders ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX order_checkout_key_unique ON orders(site_id, checkout_key) WHERE checkout_key IS NOT NULL;
CREATE UNIQUE INDEX booking_active_deposit_unique ON payments(booking_id)
  WHERE booking_id IS NOT NULL AND kind = 'deposit' AND status IN ('pending','paid');

CREATE TRIGGER reserve_checkout_stock BEFORE INSERT ON orders
WHEN NEW.stock_reserved = 1
BEGIN
  SELECT RAISE(ABORT, 'insufficient_stock') WHERE EXISTS (
    SELECT 1
    FROM json_each(NEW.items_json) item
    LEFT JOIN products p ON p.id = json_extract(item.value,'$.product_id') AND p.site_id = NEW.site_id
    LEFT JOIN product_variants v ON v.id = json_extract(item.value,'$.variant_id') AND v.product_id = p.id
    WHERE p.id IS NULL OR p.status <> 'active'
       OR (p.has_variants = 1 AND (v.id IS NULL OR v.status <> 'active' OR v.stock < json_extract(item.value,'$.qty')))
       OR (p.has_variants = 0 AND p.stock IS NOT NULL AND p.stock < json_extract(item.value,'$.qty'))
  );
  UPDATE product_variants
     SET stock = stock - (SELECT json_extract(item.value,'$.qty') FROM json_each(NEW.items_json) item
                           WHERE json_extract(item.value,'$.variant_id') = product_variants.id)
   WHERE id IN (SELECT json_extract(value,'$.variant_id') FROM json_each(NEW.items_json));
  UPDATE products
     SET stock = stock - (SELECT json_extract(item.value,'$.qty') FROM json_each(NEW.items_json) item
                           WHERE json_extract(item.value,'$.product_id') = products.id
                             AND json_extract(item.value,'$.variant_id') IS NULL)
   WHERE site_id = NEW.site_id AND has_variants = 0 AND stock IS NOT NULL
     AND id IN (SELECT json_extract(value,'$.product_id') FROM json_each(NEW.items_json));
END;

CREATE TRIGGER release_checkout_stock AFTER UPDATE OF stock_reserved ON orders
WHEN OLD.stock_reserved = 1 AND NEW.stock_reserved = 0 AND NEW.status IN ('payment_failed','cancelled')
BEGIN
  UPDATE product_variants
     SET stock = stock + (SELECT json_extract(item.value,'$.qty') FROM json_each(OLD.items_json) item
                           WHERE json_extract(item.value,'$.variant_id') = product_variants.id)
   WHERE id IN (SELECT json_extract(value,'$.variant_id') FROM json_each(OLD.items_json));
  UPDATE products
     SET stock = stock + (SELECT json_extract(item.value,'$.qty') FROM json_each(OLD.items_json) item
                           WHERE json_extract(item.value,'$.product_id') = products.id
                             AND json_extract(item.value,'$.variant_id') IS NULL)
   WHERE site_id = OLD.site_id AND has_variants = 0 AND stock IS NOT NULL
     AND id IN (SELECT json_extract(value,'$.product_id') FROM json_each(OLD.items_json));
END;

UPDATE orders SET status='payment_failed', updated_at=CURRENT_TIMESTAMP
 WHERE status='pending_payment'
   AND payment_id IN (SELECT id FROM payments WHERE status IN ('failed','cancelled'));

UPDATE bookings SET status='cancelled', payment_status='failed'
 WHERE booking_type='slot' AND status='pending' AND payment_status IN ('pending','unpaid')
   AND hold_expires_at IS NOT NULL AND hold_expires_at < unixepoch()
   AND NOT EXISTS (SELECT 1 FROM payments WHERE booking_id=bookings.id AND status='paid');

INSERT OR IGNORE INTO booking_payments (id, booking_id, type, amount, currency, recorded_by, created_at)
SELECT 'paynow_' || p.id, p.booking_id,
       CASE WHEN service.commitment_level='full' THEN 'full' ELSE 'deposit' END,
       p.amount, p.currency, 'paynow', COALESCE(p.confirmed_at,p.created_at)
  FROM payments p JOIN bookings b ON b.id=p.booking_id
  LEFT JOIN booking_services service ON service.id=b.service_id
 WHERE p.kind='deposit' AND p.status='paid'
   AND NOT EXISTS (SELECT 1 FROM booking_payments ledger WHERE ledger.booking_id=b.id AND ledger.recorded_by='paynow');
