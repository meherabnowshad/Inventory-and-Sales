-- IMS-18 part 2 | DOWN migration for 20261217000000_purchase_order_line_guards
-- Prisma has no built-in "down", so this file undoes migration.sql by hand.
-- Run it with:  npx prisma db execute --file prisma/migrations/20261217000000_purchase_order_line_guards/down.sql --schema prisma/schema.prisma

DROP TRIGGER IF EXISTS purchase_order_lines_status_guard ON "purchase_order_lines";
DROP FUNCTION IF EXISTS purchase_order_lines_status_guard();

-- Also remove this migration's record so "prisma migrate deploy" re-applies it:
DELETE FROM "_prisma_migrations"
WHERE "migration_name" = '20261217000000_purchase_order_line_guards';
