import { describe, expect, it } from 'vitest';
import { bundledSnapshots } from '../data/snapshot.ts';
import { isoCodeFor } from './countries.ts';
import { localisedNationality, nationalityCountries } from './nationalities.ts';

describe('國籍對照表', () => {
  it('涵蓋全部車手的國籍 —— 缺一個就失敗', () => {
    const missing = bundledSnapshots
      .flatMap((s) => s.driverStandings)
      .map((s) => s.driver.nationality)
      // 空字串是 Jolpica 尚未建檔國籍（上游缺資料），不是對照表漏了；畫面不顯示國籍即可。
      .filter((n) => n !== '' && localisedNationality(n) === null);
    expect(missing).toEqual([]);
  });

  it('每個對照到的國名都有國旗', () => {
    const noFlag = nationalityCountries().filter((c) => isoCodeFor(c) === null);
    expect(noFlag).toEqual([]);
  });

  it('demonym → 中文 + 國名', () => {
    expect(localisedNationality('Italian')).toEqual({ zh: '義大利', country: 'Italy' });
    expect(localisedNationality('British')?.country).toBe('UK');
    expect(localisedNationality('Martian')).toBeNull();
  });
});
