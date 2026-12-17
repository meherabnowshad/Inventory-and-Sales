-- IMS-18 part 2 | Purchase order line write guards

CREATE OR REPLACE FUNCTION purchase_order_lines_status_guard()
RETURNS trigger AS $$
DECLARE
  old_po_id BIGINT;
  new_po_id BIGINT;
  affected_po_id BIGINT;
  affected_po RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_po_id := OLD.po_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_po_id := NEW.po_id;
  END IF;

  -- Lock before the FK check takes its key-share lock. Same-PO line writes queue
  -- here, and the totals trigger already holds this lock when it runs (IMS-18.02).
  FOR affected_po_id IN
    SELECT p.id
    FROM "purchase_orders" AS p
    WHERE p.id IN (old_po_id, new_po_id)
    ORDER BY p.id
    FOR UPDATE
  LOOP
    NULL;
  END LOOP;

  -- Locking and checking status together prevents a line write slipping in while
  -- another transaction changes the PO from DRAFT to ORDERED.
  FOR affected_po IN
    SELECT p.po_number, p.status
    FROM "purchase_orders" AS p
    WHERE p.id IN (old_po_id, new_po_id)
    ORDER BY p.id
  LOOP
    IF affected_po.status <> 'DRAFT' THEN
      RAISE EXCEPTION
        'Purchase order lines can only be changed while the order is DRAFT (order % is %)',
        affected_po.po_number, affected_po.status
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS purchase_order_lines_status_guard ON "purchase_order_lines";
CREATE TRIGGER purchase_order_lines_status_guard
  BEFORE INSERT OR UPDATE OR DELETE ON "purchase_order_lines"
  FOR EACH ROW EXECUTE FUNCTION purchase_order_lines_status_guard();
