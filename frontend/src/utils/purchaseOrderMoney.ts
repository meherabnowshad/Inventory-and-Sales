// IMS-20: money maths for the purchase order screen. Amounts are whole cents in a BigInt, never a float,
// so a total always equals the server's total (the IMS-19 API uses Decimal(12,2) for the order total)

export const MAX_QUANTITY = 2147483647; // database Int, same as the IMS-19 line rule
export const MAX_UNIT_COST_CENTS = BigInt(999999999); // 9,999,999.99
export const MAX_TOTAL_CENTS = BigInt('999999999999'); // 9,999,999,999.99, largest order total the database holds

const DIGITS = /^\d+$/;
const MONEY = /^(\d+)(?:\.(\d{1,2}))?$/;

// Whole number from 1 up to MAX_QUANTITY, else null. Used by the line editor (PurchaseOrderLinesEditor)
export function parseQuantity(raw: string): number | null {
  const text = raw.trim();
  if (!DIGITS.test(text)) return null;
  const quantity = Number(text);
  return quantity >= 1 && quantity <= MAX_QUANTITY ? quantity : null;
}

// Price with up to 2 decimals, above 0 and up to 9,999,999.99, as whole cents, else null
export function parseUnitCostCents(raw: string): bigint | null {
  const match = MONEY.exec(raw.trim());
  if (!match) return null;
  const cents = BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? '').padEnd(2, '0'));
  return cents > BigInt(0) && cents <= MAX_UNIT_COST_CENTS ? cents : null;
}

export function lineTotalCents(quantity: number, unitCostCents: bigint): bigint {
  return BigInt(quantity) * unitCostCents;
}

export function sumCents(values: bigint[]): bigint {
  return values.reduce((sum, value) => sum + value, BigInt(0));
}

// 123450 -> "BDT 1,234.50". For amounts of 0 or more (the screen never shows a negative)
export function formatBdt(cents: bigint): string {
  const whole = (cents / BigInt(100)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (cents % BigInt(100)).toString().padStart(2, '0');
  return `BDT ${whole}.${fraction}`;
}

// Reads an amount the API sends as text, like "1234.50". Throws on anything else, so a bad answer
// is never shown as a wrong total
export function centsFromServer(amount: string): bigint {
  const match = MONEY.exec(amount);
  if (!match) throw new RangeError(`Not a money amount: "${amount}"`);
  return BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? '').padEnd(2, '0'));
}
