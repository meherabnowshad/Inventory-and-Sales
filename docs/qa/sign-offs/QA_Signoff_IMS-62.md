# QA Test Execution & Sign-off Report: IMS-62

**Task**: [IMS-62] Provision staging server and continuous deployment  
**Requirements**: NFR-OPS-01 (Deployment, Environments, Migrations & Backups), NFR-SEC-01 (RBAC & Auth), NFR-SEC-03 (No Secrets in Repo)  
**Developers / Release**: Rejwana Tabassum (Dev 1) · Meherab Hossain Nowshad (Release Master / QA 1) · Radouan Ahmed (Dev 2 Review)  
**Test Date**: 2026-12-04  
**Environment**:

- **Staging Web (`master`):** `https://smartmart-web-git-master-nowshad.vercel.app`
- **Staging API (`master`):** `https://inventory-and-sales-xpw9-git-master-nowshad.vercel.app`
- **Database:** Neon PostgreSQL 17 (`smartmart` / `mute-butterfly-15816259`, branches `staging` & `production`, `aws-ap-southeast-1` Singapore)

**Commit Tested**: `origin/master` (`d1543ad`)  
**Overall Verdict**: **QA PASSED** (0 open S1/S2 bugs; staging smoke test passed; production DB cleaned to admin-only with rotated password)

---

## 1. Scope, Acceptance Criteria & SRS Traceability

| Criteria / SRS ID      | Specification                                                                                             | Verification Evidence                                                                                                                                                                                                                                                                              |   Result   |
| :--------------------- | :-------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------: |
| **AC-01**              | Neon project with `production` and `staging` branches                                                     | Verified `smartmart` (`mute-butterfly-15816259`) has `production` (`br-mute-snow-bixt8lxv`) and `staging` (`br-ancient-water-bitim6bo`)                                                                                                                                                            | **PASSED** |
| **AC-02**              | Vercel API & Web projects under Meherab's account, production branch `main`, only `main` & `master` build | `inventory-and-sales-xpw9` (API) & `smartmart-web` (Web) under `nowshad`; Ignored Build Step skips non-`main`/`master` PR branches                                                                                                                                                                 | **PASSED** |
| **AC-03 / NFR-OPS-01** | Push/merge to `master` auto-deploys staging; `migrate && build` runs against branch DB                    | Verified Vercel deploy `inventory-and-sales-xpw9-6aqscvdf9-nowshad.vercel.app` (`d1543ad`, `31s`, **Ready**) ran `npm run migrate` (`8 migrations`, `No pending migrations`) + `npm run build`; Web deploy `smartmart-81w85pdhm-nowshad.vercel.app` (`14s`, **Ready**); PR #59 fix live on staging | **PASSED** |
| **AC-04 / NFR-SEC-03** | Separate `staging`/`production` DBs via Vercel env vars (no secrets in repo)                              | Staging uses Neon `staging` (`ep-rapid-forest...` / demo seed); production uses Neon `production` (admin-only); `git ls-files` secret scan clean                                                                                                                                                   | **PASSED** |
| **AC-05**              | Staging seeded with demo data; **production has only the admin account** (non-repo password)              | Staging verified with `sadia`, `rafi`, `mitu` & demo catalog; `production` (`br-mute-snow-bixt8lxv`) reset to `users = 1` (`sadia`, `role_id = 1`, rotated Argon2id password), `roles = 3`, and `0` rows across all demo/transaction tables                                                        | **PASSED** |
| **AC-06**              | Deployment Protection off for staging; web & API health load without Vercel login                         | All 6 SPA routes (`/`, `/login`, `/inventory`, `/categories`, `/sales`, `/staff`) return `200` HTML; `/api/health` returns `200 UP` (`database.connected: true`, `sin1`)                                                                                                                           | **PASSED** |
| **AC-07 / NFR-SEC-01** | Seed logins (`Administrator`, `Sales Staff`, `Store Staff`) load main endpoints & role limits hold        | Verified on staging across all 3 roles (`sadia`, `rafi`, `mitu`) with `HttpOnly` refresh cookies and `403` enforcement on restricted routes                                                                                                                                                        | **PASSED** |
| **AC-08**              | GitHub `master`/`main` protected (PR + 1 approval + CI green), merge commits only, nightly backup         | Verified via screenshots & `.github/workflows/db-backup.yml`                                                                                                                                                                                                                                       | **PASSED** |

---

## 2. Live Staging Smoke Test Matrix (`d1543ad`)

| Test ID       | Scenario                                   | Target / Actor                                                                | Expected Result                                                                                                                           | Actual Result                                                              |  Status  |
| :------------ | :----------------------------------------- | :---------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------- | :------: |
| **TC-STG-01** | Public SPA routes without Vercel Auth      | `GET /`, `/login`, `/inventory`, `/categories`, `/sales`, `/staff`            | `200 OK` React HTML, no Vercel login                                                                                                      | All 6 routes returned `200` (`<div id="root">`)                            | **PASS** |
| **TC-STG-02** | Direct API & Web proxy health check        | `GET /api/health` (API & Web proxy)                                           | `200 UP`, `database.connected: true`, `sin1`                                                                                              | Both returned `200 UP`, `database.connected: true` (`sin1`)                | **PASS** |
| **TC-STG-03** | Administrator login & main endpoints       | `sadia` (`Administrator`)                                                     | Login `200` + cookie; `/auth/me`, `/inventory`, `/categories`, `/users`, `/sales`, `/suppliers`, `/products/2` → `200`                    | Login `200` (`hasCookie: true`); all 7 endpoints returned `200`            | **PASS** |
| **TC-STG-04** | Sales Staff login & role limits            | `rafi` (`Sales Staff`)                                                        | Login `200`; `/auth/me`, `/sales`, `/inventory`, `/categories`, `/products/2` → `200`; `/users`, `POST` category/product/supplier → `403` | All allowed routes `200`; all 4 restricted routes `403`                    | **PASS** |
| **TC-STG-05** | Store Staff login & role limits            | `mitu` (`Store Staff`)                                                        | Login `200`; `/auth/me`, `/inventory`, `/categories`, `/suppliers`, `/products/2` → `200`; `/users`, `/sales` → `403`                     | All allowed routes `200`; both restricted routes `403`                     | **PASS** |
| **TC-STG-06** | Continuous deployment (`master` → staging) | Vercel deploy logs (`d1543ad`) + live `GET /api/products/9223372036854775807` | Auto-build Ready with `npm run migrate` + PR #59 `400` live                                                                               | API & Web both **Ready**; `migrate` ran on `staging`; `GET` returned `400` | **PASS** |

---

## 3. Production Database Cleanup Verification (`br-mute-snow-bixt8lxv`)

Executed in one atomic transaction on Neon `production` (`br-mute-snow-bixt8lxv`):

- Cleared all demo/transactional tables (`categories`, `products`, `suppliers`, `customers`, `purchase_orders`, `purchase_order_lines`, `stock_movements`, `sales_invoices`, `refresh_tokens`, `audit_log`, `idempotency_keys`) with append-only triggers re-enabled afterwards.
- Removed non-admin seed users (`rafi`, `mitu`).
- Updated `sadia` (`id: 1`, `role_id: 1`, `is_active: true`) with a newly generated Argon2id password (not stored in the repository; shared privately with mentors).

Verified row counts after transaction:

- `roles`: `3` (`Administrator`, `Sales Staff`, `Store Staff`)
- `users`: `1` (`sadia`)
- `categories`, `products`, `suppliers`, `customers`, `purchase_orders`, `purchase_order_lines`, `stock_movements`, `sales_invoices`, `refresh_tokens`, `audit_log`: **`0` each**

---

## 4. Defect Log & Release Notes

- **New Bugs Found:** **None** (`0` S1/S2/S3/S4 bugs found during IMS-62 staging smoke test).
- **Remaining Operational Follow-up (before `master` → `main` release):**
  1. Post the staging URL, production URL, and seed usernames (no passwords) in Discord `#resources`, and add the Discord message link to **IMS-62**.
  2. Share the rotated production `sadia` password privately with the mentors, then merge the `master` → `main` release PR after mentor approval.

---

## 5. Sign-off Conclusion

Staging deployment, continuous integration/deployment on `master`, Neon database isolation, RBAC across all 3 seed roles, and production admin-only database cleanup are verified. **IMS-62 is signed off as QA PASSED.**
