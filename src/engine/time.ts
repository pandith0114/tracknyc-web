function parts(epochMs: number, zone: string): Record<string, number> {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  return Object.fromEntries(fmt.formatToParts(epochMs).map((p) => [p.type, Number(p.value)]));
}

export function localDate(epochMs: number, zone: string): string {
  const p = parts(epochMs, zone);
  return `${p.year}${String(p.month).padStart(2, '0')}${String(p.day).padStart(2, '0')}`;
}

/** GTFS times count from "noon minus 12 h", which differs from midnight on daylight-saving days. */
export function serviceTime(date: string, zone: string, seconds: number): number {
  const noonUtc = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6)), 12);
  const p = parts(noonUtc, zone);
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - noonUtc;
  return noonUtc - offset - 12 * 3600_000 + seconds * 1000;
}
