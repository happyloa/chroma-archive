import { describe, expect, it } from 'vitest';
import { interpolate, wcagContrast } from 'culori';
import data from '../../data/colors.json';
import { deriveColor, heroInk, heroShade, MIN_CONTRAST } from '../../src/lib/color';

/*
 * 年度頁 Hero 的文字直接放在年度色上，沒有底板（淺色年份改用深色底，不在這裡檢查）。
 * axe 遇到漸層和 WebGL 畫面只回報 incomplete，不會失敗，所以對比在這裡用資料驗證。
 */
const years = data.years
  .map((y) => ({ year: y.year, hex: y.colors[0]!.hex }))
  .filter((y) => !deriveColor(y.hex).isLight);

describe('Hero 文字對比', () => {
  it.each(years)('$year（$hex）純色底的文字對比至少 4.5:1', ({ hex }) => {
    expect(wcagContrast(heroInk(hex), hex)).toBeGreaterThanOrEqual(MIN_CONTRAST);
  });

  it.each(years)('$year（$hex）靜態漸層的亮端與暗端不會讓對比變小', ({ hex }) => {
    const ink = heroInk(hex);
    const shade = heroShade(ink);
    const base = wcagContrast(ink, hex);
    // 和 global.css 的漸層一致：左上 28%、右下 12% 往 shade 調
    for (const amount of [0.28, 0.12]) {
      const shaded = interpolate([hex, shade], 'oklab')(amount);
      expect(wcagContrast(ink, shaded)).toBeGreaterThanOrEqual(base - 1e-6);
    }
  });

  it('黑白都不夠對比的年份改用純黑或純白：2001 用白，2012、2014 用黑', () => {
    const expected = { 2001: '#FFFFFF', 2012: '#000000', 2014: '#000000' };
    for (const [year, ink] of Object.entries(expected)) {
      const hex = data.years.find((y) => y.year === Number(year))!.colors[0]!.hex;
      expect(deriveColor(hex).needsPlate).toBe(true);
      expect(heroInk(hex)).toBe(ink);
    }
  });

  it('其他年份維持原本的文字色', () => {
    expect(heroInk('#0F4C81')).toBe(deriveColor('#0F4C81').ink);
    expect(heroInk('#85CED1')).toBe(deriveColor('#85CED1').ink);
  });
});
