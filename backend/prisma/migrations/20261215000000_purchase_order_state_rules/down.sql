-- IMS-18 part 1 | DOWN migration for 20261215000000_purchase_order_state_rules
-- Prisma has no built-in "down", so this file undoes migration.sql by hand.
-- Run it with:  npx prisma db execute --file prisma/migrations/20261215000000_purchase_order_state_rules/down.sql --schema prisma/schema.prisma

DROP TRIGGER IF EXISTS purchase_orders_total_guard ON "purchase_orders";
DROP TRIGGER IF EXISTS purchase_order_lines_recompute_total_after_change ON "purchase_order_lines";
DROP TRIGGER IF EXISTS purchase_orders_zero_total_before_insert ON "purchase_orders";
DROP TRIGGER IF EXISTS purchase_orders_status_transition_guard ON "purchase_orders";

DROP FUNCTION IF EXISTS purchase_orders_total_guard();
DROP FUNCTION IF EXISTS purchase_order_lines_recompute_total();
DROP FUNCTION IF EXISTS purchase_orders_zero_total();
DROP FUNCTION IF EXISTS purchase_orders_status_transition_guard();

-- Also remove this migration's record so "prisma migrate deploy" re-applies it:
DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20261215000000_purchase_order_state_rules';
