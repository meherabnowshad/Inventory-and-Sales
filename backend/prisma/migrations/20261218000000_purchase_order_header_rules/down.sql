-- IMS-18.03 | DOWN migration for 20261218000000_purchase_order_header_rules
-- Prisma has no built-in "down", so this file undoes migration.sql by hand.
-- Run it with:  npx prisma db execute --file prisma/migrations/20261218000000_purchase_order_header_rules/down.sql --schema prisma/schema.prisma

DROP TRIGGER IF EXISTS purchase_orders_final_header_guard ON "purchase_orders";
DROP FUNCTION IF EXISTS purchase_orders_final_header_guard();
ALTER TABLE "purchase_orders"
  DROP CONSTRAINT IF EXISTS "purchase_orders_po_number_not_blank";

-- Also remove this migration's record so "prisma migrate deploy" re-applies it:
DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20261218000000_purchase_order_header_rules';
