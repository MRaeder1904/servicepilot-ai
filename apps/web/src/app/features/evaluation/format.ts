export const NA = 'nicht verfügbar';

export function pct(value: number | null | undefined, digits = 0): string {
  return value === null || value === undefined ? NA : `${(value * 100).toFixed(digits).replace('.', ',')} %`;
}

export function ms(value: number | null | undefined): string {
  if (value === null || value === undefined) return NA;
  return value >= 1000 ? `${(value / 1000).toFixed(1).replace('.', ',')} s` : `${value} ms`;
}

export function usd(value: number | null | undefined): string {
  return value === null || value === undefined ? NA : `${value.toFixed(4).replace('.', ',')} USD`;
}

export function avgRating(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : value.toFixed(1).replace('.', ',');
}
