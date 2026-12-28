export const parseDigitQueryNumber = (value: unknown): number | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return Number.NaN;
  }
  return Number(value);
};
