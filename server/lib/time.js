const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// Midnight at the start of the current day in India (IST), whatever time zone the server runs in.
export function istDayStart(now = new Date()) {
  const ymd = new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  return new Date(`${ymd}T00:00:00+05:30`);
}
