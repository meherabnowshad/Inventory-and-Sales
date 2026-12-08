# QA Test Execution & Sign-off Report: IMS-10 (+ IMS-10.1)

**Task**: [IMS-10] Implement product CRUD APIs with SKU safeguards (includes [IMS-10.1] Audit product price changes)  
**Requirements**: FR-PRD-01, FR-PRD-02, FR-PRD-03, FR-PRD-04, FR-PRD-05, FR-AUD-01, BR-11, BR-14, NFR-SEC-01  
**Developer**: Rejwana Tabassum (Dev 1) · **Code Review**: Radouan Ahmed (Dev 2)  
**Tested by**: Meherab Hossain Nowshad (QA 1 / Release Master)  
**Test Date**: 2026-12-02  
**Environment**: Live Staging on Vercel (`https://smartmart-web-git-master-nowshad.vercel.app` & `https://inventory-and-sales-xpw9-git-master-nowshad.vercel.app`) + Neon PostgreSQL 17 (`smartmart` / `staging` branch)  
**Branch / Commits**: `origin/master`
**Overall Verdict**: **QA PASSED** (All acceptance criteria pass; 0 open S1/S2 blockers; 1 S3 Minor boundary bug logged)

---

## 1. Scope & Acceptance Criteria

| Criteria ID | Specification                                                                                                                                   | Staging Verification Summary                                                                                                                                                                                                                             |   Result   |
| :---------- | :---------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------: |
| **AC-01**   | Create & read one (`POST /api/products`, `GET /api/products/:id`) with `sku`, `name`, `categoryId`, `purchasePrice`, `sellingPrice`, `minStock` | Created with all 6 fields (whitespace trimmed, extra `stockQty` stripped, `createdBy` omitted); read back identically by ID; missing ID `2000000000` returns `404`                                                                                       | **PASSED** |
| **AC-02**   | SKU unique ignoring case (`409 SKU_TAKEN`)                                                                                                      | Case-insensitive duplicate blocked with `409 SKU_TAKEN` on `POST`, `PATCH`, and against an inactive product                                                                                                                                              | **PASSED** |
| **AC-03**   | Prices `>= 0` (max 2 decimals); `minStock` integer `>= 0`; below-cost warning                                                                   | 3-decimal prices, negative prices, over-max prices, float/negative `minStock` all rejected (`400`); `0` allowed (`"0.00"`); `sellingPrice < purchasePrice` saved with `SELLING_BELOW_PURCHASE` warning                                                   | **PASSED** |
| **AC-04**   | Product with stock/history is deactivated, never deleted (`BR-14`)                                                                              | `DELETE /api/products/2` returns `404`; `PATCH` `isActive: false` sets `isActive: false` and preserves `stockQty: 40` on `MS-M90`                                                                                                                        | **PASSED** |
| **AC-05**   | Inactive product remains readable, editable & reactivable; inactive category fails with `422 CATEGORY_INACTIVE`                                 | Inactive `MS-M90` read (`200`), edited (`200`), and reactivated (`200`). `POST` & reactivation under inactive category return `422 CATEGORY_INACTIVE`; moving to active category + reactivating succeeds (`200`)                                         | **PASSED** |
| **AC-06**   | SKU locked after stock movement (`422 SKU_LOCKED`)                                                                                              | Updating `sku` (including case-only change `"ms-m90"`) on stocked `MS-M90` (`id: 2`) fails with `422 SKU_LOCKED`; keeping identical `sku` succeeds (`200`)                                                                                               | **PASSED** |
| **AC-07**   | Role-based access control (`IMS-07` / `NFR-SEC-01`)                                                                                             | Unauthenticated requests return `401`; `Sales Staff` (`rafi`) gets `403 FORBIDDEN_ROLE` on `POST`/`PATCH` and `200` on `GET`; `Admin` (`sadia`) & `Store Staff` (`mitu`) pass on `POST`/`PATCH`/`GET`                                                    | **PASSED** |
| **AC-08**   | Price change audit (`IMS-10.1` / `FR-AUD-01`)                                                                                                   | Verified in Neon `staging` `audit_log` rows `29–32`: logs `PRICE_CHANGE` with actor `user_id`, timestamp, `before_json`, `after_json` inside transaction; non-price/same-price/toggle/`400` writes 0 rows; concurrent updates preserve exact price chain | **PASSED** |

---

## 2. Live Staging Test Execution Matrix

| Test ID       | Scenario                                            | Request / Actor                                                                                                                                                                  | Expected Result                                                               | Actual Result                                                                                                                             |    Status    |
| :------------ | :-------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- | :----------: |
| **TC-PRD-01** | Staging health & deployment check                   | `GET /api/health` (Direct API + Web proxy)                                                                                                                                       | `200 UP`, DB connected                                                        | `200 UP`, `database.connected: true`                                                                                                      |   **PASS**   |
| **TC-PRD-02** | Unauthenticated rejection                           | No token on `POST`, `GET /2`, `PATCH /2`                                                                                                                                         | `401 Unauthorized`                                                            | All 3 returned `401`                                                                                                                      |   **PASS**   |
| **TC-PRD-03** | Create product + trim + extra field strip           | `sadia` `POST /api/products` (`sku: "  QA10-...-A  "`, `stockQty: 999`)                                                                                                          | `201`, trimmed strings, `"700.00"`/`"950.00"`, `stockQty: 0`, no `createdBy`  | `201`, `id: 12`, `stockQty: 0`, `warnings: []`                                                                                            |   **PASS**   |
| **TC-PRD-04** | Read by ID & missing ID                             | `GET /api/products/12`, `GET /api/products/2000000000`                                                                                                                           | `200`, then `404`                                                             | `200`, then `404 Product 2000000000 not found`                                                                                            |   **PASS**   |
| **TC-PRD-05** | Case-insensitive duplicate SKU                      | `POST` & `PATCH` with lowercase existing SKU; `POST` matching inactive product SKU                                                                                               | `409 SKU_TAKEN`                                                               | All 3 returned `409 SKU_TAKEN`                                                                                                            |   **PASS**   |
| **TC-PRD-06** | Price validation boundaries                         | `10.123`/`20.456`, `-1`/`-0.01`, `10000000`, `"100"`, `0`/`0`, `-0`                                                                                                              | Invalid → `400`; `0`/`-0` → `201` (`"0.00"`)                                  | Invalid all `400`; `0` & `-0` saved as `"0.00"`                                                                                           |   **PASS**   |
| **TC-PRD-07** | `minStock` & string field boundaries                | `1.5`, `-1`, `"1"`, blank `"   "`, `sku` 41 chars, `PATCH` `null` name/isActive, `isActive: "false"`                                                                             | `400 Bad Request`                                                             | All returned `400` naming field                                                                                                           |   **PASS**   |
| **TC-PRD-08** | Selling price below purchase price                  | `POST` (`purchasePrice: 500`, `sellingPrice: 400`), then `GET`                                                                                                                   | `201` + `200` with `SELLING_BELOW_PURCHASE` warning                           | `201` (`id: 16`) & `GET` both returned warning                                                                                            |   **PASS**   |
| **TC-PRD-09** | Deactivate stocked product, read, edit, reactivate  | `MS-M90` (`id: 2`, `stockQty: 40`): `DELETE`, `PATCH false`, `GET`, `mitu` `PATCH` name, `sadia` `PATCH true`                                                                    | `DELETE` `404`; others `200`; `stockQty: 40` kept                             | `DELETE` `404`; `off`/`read`/`edit`/`on` all `200`; `stockQty: 40` intact                                                                 |   **PASS**   |
| **TC-PRD-10** | Inactive category guards (`BR-11`)                  | `POST` in inactive cat; edit inactive product keeping inactive cat; reactivate in inactive cat; move & reactivate                                                                | `POST` & reactivate → `422 CATEGORY_INACTIVE`; edit & move+reactivate → `200` | Matches expected on every step (`422` / `200`)                                                                                            |   **PASS**   |
| **TC-PRD-11** | SKU locked after stock movement                     | `PATCH /api/products/2` with `"MS-M90-CHANGED"`, `"ms-m90"`, and `"MS-M90"`                                                                                                      | Changed & case change → `422 SKU_LOCKED`; same → `200`                        | Matches expected (`422 SKU_LOCKED` / `200`)                                                                                               |   **PASS**   |
| **TC-PRD-12** | RBAC checks (`Admin`, `Store Staff`, `Sales Staff`) | `rafi` `POST`/`PATCH`/`GET`; `mitu` `POST`/`PATCH`/`GET`                                                                                                                         | `rafi` `POST`/`PATCH` `403`, `GET` `200`; `mitu` all `201`/`200`              | Matches expected (`403 FORBIDDEN_ROLE` / `200` / `201`)                                                                                   |   **PASS**   |
| **TC-PRD-13** | Price audit (`IMS-10.1`) & concurrency              | Product `19`: `sadia` `950→990`, name/minStock edit, same price, toggle, `-5` (`400`), `mitu` purchase `700→650`, concurrent `1010` & `1020`                                     | 4 rows (`29–32`) in `audit_log`; `user_id` `1` & `3`; unbroken chain          | Exact match in Neon `staging` (`950→990`, `700→650`, `990→1010→1020`)                                                                     |   **PASS**   |
| **TC-PRD-14** | Edge-case ID bounds (bug hunt)                      | `GET /api/products/abc`, `1.5`, `0`, `-1`, `2147483648`, `9999999999999999`, `9223372036854775807`, `9223372036854775808`, `99999999999999999999`; `PATCH /99999999999999999999` | `400` or `404`                                                                | `abc`/`1.5` → `400`; `0`/`-1`/`2147483648`/`16-digit` → `404`; **19+ digit IDs (`>= 9223372036854775807`) → `500 Internal server error`** | **BUG (S3)** |

---

## 3. Neon `staging` Database Verification (`audit_log`)

Direct query on Neon `staging` (`br-ancient-water-bitim6bo`) for test Product `19` (`QA10-1796183424985-AUD`):

| `id` | `entity`   | `entity_id` | `action`       | `user_id`     | `before_json`                                              | `after_json`                                               | `created_at` (UTC)         |
| :--- | :--------- | :---------- | :------------- | :------------ | :--------------------------------------------------------- | :--------------------------------------------------------- | :------------------------- |
| `29` | `products` | `19`        | `PRICE_CHANGE` | `1` (`sadia`) | `{"purchase_price": "700.00", "selling_price": "950.00"}`  | `{"purchase_price": "700.00", "selling_price": "990.00"}`  | `2026-12-02T03:50:42.210Z` |
| `30` | `products` | `19`        | `PRICE_CHANGE` | `3` (`mitu`)  | `{"purchase_price": "700.00", "selling_price": "990.00"}`  | `{"purchase_price": "650.00", "selling_price": "990.00"}`  | `2026-12-02T03:50:43.624Z` |
| `31` | `products` | `19`        | `PRICE_CHANGE` | `1` (`sadia`) | `{"purchase_price": "650.00", "selling_price": "990.00"}`  | `{"purchase_price": "650.00", "selling_price": "1010.00"}` | `2026-12-02T03:50:43.828Z` |
| `32` | `products` | `19`        | `PRICE_CHANGE` | `1` (`sadia`) | `{"purchase_price": "650.00", "selling_price": "1010.00"}` | `{"purchase_price": "650.00", "selling_price": "1020.00"}` | `2026-12-02T03:50:44.039Z` |

- Final `products` row (`id = 19`): `purchase_price = "650.00"`, `selling_price = "1020.00"` (matches `audit_log` row `32`).
- Cleanup state: Temp QA products (`12, 13, 15–19`) and temp categories (`13, 14`) were deactivated via API; seeded Product `2` (`MS-M90`) was verified restored (`isActive: true`, `name: "Logitech M90 Mouse"`, `stockQty: 40`).

---

## 4. SRS Traceability & Automated Test Evidence

### SRS Requirements Covered

| SRS ID                | Requirement                                                                    | Verification Method (on `master` / Staging)                                                                                                      |     Status      |
| :-------------------- | :----------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- | :-------------: |
| **FR-PRD-01**         | Create & read product by ID (all 6 fields, `stockQty=0`, `createdBy` internal) | Live staging `TC-PRD-03`, `TC-PRD-04`, `TC-PRD-09`                                                                                               |    **PASS**     |
| **FR-PRD-02**         | Case-insensitive unique SKU; SKU immutable after stock movement                | Live staging `TC-PRD-05`, `TC-PRD-11` (`MS-M90` `id=2`)                                                                                          |    **PASS**     |
| **FR-PRD-03**         | Prices `>= 0` (2 decimals), integer `minStock >= 0`, below-cost warning        | Live staging `TC-PRD-06`, `TC-PRD-07`, `TC-PRD-08`                                                                                               |    **PASS**     |
| **FR-PRD-04**         | Price changes apply to new documents only (old PO/invoice lines unchanged)     | Verified in `ProductsService.update` (updates `products` + `audit_log` only) and `products.e2e.spec.ts` (`PurchaseOrderLine.unitCost` unchanged) |    **PASS**     |
| **FR-PRD-05 / BR-14** | Deactivate instead of delete; inactive items readable, editable & reactivable  | Live staging `TC-PRD-09` (`DELETE` `404`, `stockQty=40` kept)                                                                                    |    **PASS**     |
| **BR-11**             | Block inactive category on product create, category change, and reactivation   | Live staging `TC-PRD-10` (`422 CATEGORY_INACTIVE`)                                                                                               |    **PASS**     |
| **FR-AUD-01**         | Transactional `audit_log` (`PRICE_CHANGE`, user, time, before/after)           | Live staging + Neon `staging` `audit_log` rows `29–32` (`TC-PRD-13`)                                                                             |    **PASS**     |
| **NFR-SEC-01 / 02**   | Auth guard, RBAC (`Admin` + `Store Staff` write; all read), input validation   | Live staging `TC-PRD-02`, `TC-PRD-12`, `TC-PRD-14` (1 S3 overflow bug)                                                                           | **PASS (1 S3)** |

### Automated Test Suite

Executed against an isolated Neon test branch on PR #51 (`f71576f`, merged into `master` as `1c6d18c`; `origin/master` `93476a2` only added suppliers `IMS-14` afterwards without changing `products` or `audit`):

- `npm run format:check` → passed
- `npm run lint --workspace=backend` → 0 errors (5 pre-existing warnings)
- `npm run test:api`:
  - `test/products.e2e.spec.ts` → **30 passed**
  - `test/auth-role-regression.api.spec.ts` → **32 passed**
  - `test/auth.api.spec.ts` → **42 passed**
  - `test/api.e2e.spec.ts` → **41 passed**
  - **Total:** **4 test files passed, 145 tests passed**

---

## 5. Defect Log & Minor Observations

### Logged Bug — **S3 (Minor, Non-Blocking)**

- **Summary:** `GET /api/products/:id` and `PATCH /api/products/:id` fail when `:id` is `>= 9223372036854775807` (19+ digits).
- **Expected Behavior:** The API should reject or look up out-of-range numeric IDs cleanly and return **`400 Bad Request`** (invalid/out-of-range ID) or **`404 Not Found`** (just like `2000000000` and `2147483648` return `404`), never crashing with `500`.
- **Actual Behavior:** Calling `GET` or `PATCH` with `:id >= 9223372036854775807` (e.g., `9223372036854775807`, `9223372036854775808`, `99999999999999999999`) returns **`HTTP 500 {"statusCode":500,"message":"Internal server error"}`**.
- **Root Cause:** `@Param('id', ParseIntPipe)` in `ProductsController` converts `:id` into a JS `number` (losing precision above `Number.MAX_SAFE_INTEGER = 9007199254740991`), causing `BigInt(id)` / PostgreSQL 64-bit `bigint` to overflow in `ProductsService`.
- **Severity Assessment:** **S3** (cannot happen with normal product IDs; standard bad inputs `abc`, `1.5`, `2000000000`, `2147483648` return `400`/`404` and no stack trace is leaked).

### Minor Observations (Non-Blocking)

1. `GET /api/products/0` and `GET /api/products/-1` return `404` instead of `400`.
2. Empty `PATCH /api/products/:id` body `{}` returns `200` (already noted by BA vs `400` on suppliers).
3. Custom `409` (`SKU_TAKEN`) and `422` (`SKU_LOCKED`, `CATEGORY_INACTIVE`) responses omit `statusCode` in the JSON payload.

---

## 6. Sign-off Conclusion

All acceptance criteria for **IMS-10** and **IMS-10.1** are verified and working on live staging across `Administrator`, `Store Staff`, and `Sales Staff` roles, with transactional price-change audit history confirmed in PostgreSQL. With **0 open S1/S2 bugs** and the single S3 boundary defect logged separately in `Bugs · IMS`, **IMS-10 is signed off as QA PASSED**.
