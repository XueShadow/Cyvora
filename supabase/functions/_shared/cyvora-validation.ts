export function isValidVersion(value: string, maxLength: number): boolean {
  return value.length > 0 &&
    value.length <= maxLength &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

export function isValidFutureExpiration(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1\d|2[0-3]):?[0-5]\d)$/,
  );
  if (!match) return false;

  const [, year, month, day, hour, minute, second] = match;
  const calendarDate = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day)),
  );
  if (
    calendarDate.getUTCFullYear() !== Number(year) ||
    calendarDate.getUTCMonth() !== Number(month) - 1 ||
    calendarDate.getUTCDate() !== Number(day) ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  ) {
    return false;
  }

  const timestamp = Date.parse(value);
  const now = Date.now();
  return Number.isFinite(timestamp) &&
    timestamp > now &&
    timestamp <= now + 365 * 24 * 60 * 60 * 1000;
}
