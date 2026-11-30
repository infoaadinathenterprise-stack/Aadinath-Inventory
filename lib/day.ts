// The LOCAL calendar day as YYYY-MM-DD. Use this everywhere a "day" is stored
// or compared (sale_date, withdrawal_date, "today" queries) so the business
// day matches the owner's clock in Kenya — never the UTC day that
// `toISOString()` returns, which rolls over at 3am local time.
export function localDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
