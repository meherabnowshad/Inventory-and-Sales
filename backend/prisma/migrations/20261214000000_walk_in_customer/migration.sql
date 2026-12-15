-- IMS-16 | Migration: the built-in Walk-in customer (FR-CUS-03)
-- Adds the row only when an Administrator exists, because created_by is required.
-- On a new empty database nothing is inserted here and the seed creates the row.
INSERT INTO "customers" ("name", "is_walk_in", "created_by")
SELECT 'Walk-in customer', true, u."id"
FROM "users" u
JOIN "roles" r ON r."id" = u."role_id"
WHERE r."name" = 'Administrator'
ORDER BY u."id"
LIMIT 1
ON CONFLICT ("is_walk_in") WHERE "is_walk_in" DO NOTHING;