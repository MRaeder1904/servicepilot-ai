import { avgRating, ms, NA, pct, usd } from './format';

describe('evaluation formatting', () => {
  it('shows "nicht verfügbar" instead of inventing values', () => {
    expect(pct(null)).toBe(NA);
    expect(ms(undefined)).toBe(NA);
    expect(usd(null)).toBe(NA);
    expect(avgRating(null)).toBe('–');
  });

  it('formats measured values in German notation', () => {
    expect(pct(0.756, 1)).toBe('75,6 %');
    expect(ms(850)).toBe('850 ms');
    expect(ms(2450)).toBe('2,5 s');
    expect(usd(0.0123)).toBe('0,0123 USD');
    expect(avgRating(4.25)).toBe('4,3');
  });
});
