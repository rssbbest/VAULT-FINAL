// Inclusive exchange calendar boundaries. 1W spans seven dates including today.
export function startDate(range: string, now = Date.now()): string {
  const d = new Date(now + 19800000);
  const day = d.getUTCDate();
  if (range === 'max') return '0001-01-01';
  if (range === 'ytd') d.setUTCMonth(0, 1);
  else if (range === '1wk' || range === '15d') d.setUTCDate(day - (range === '1wk' ? 6 : 14));
  else if (range !== '1d') {
    if (!/^(?:[1-9]mo|1[01]mo|[1-5]y)$/.test(range)) throw new Error('Invalid range');
    d.setUTCMonth(d.getUTCMonth() - parseInt(range, 10) * (range.endsWith('y') ? 12 : 1), 1);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return d.toISOString().slice(0,10);
}
