import { describe, expect, it } from 'vitest';
import { buildFixtureSnapshot } from '../data/__fixtures__/buildFixtureSnapshot.ts';
import { latestWithStandings } from './season.ts';
import type { Snapshot } from './types.ts';

describe('latestWithStandings —— 抓取失敗時，沿用哪一份快照的代表色、照片與出道年', () => {
  const current = buildFixtureSnapshot();
  const scheduleOnly: Snapshot = { ...current, season: '2027', driverStandings: [], teamStandings: [] };

  it('下一季只有賽程時，用最近一份有積分榜的 —— 沿用只有賽程的那份等於全部清空', () => {
    expect(latestWithStandings([scheduleOnly, current])).toBe(current);
    expect(latestWithStandings([current, scheduleOnly])).toBe(current);
  });

  it('新球季有了積分榜就用它', () => {
    const started: Snapshot = { ...current, season: '2027' };
    expect(latestWithStandings([current, started])).toBe(started);
  });

  it('都沒有積分榜時為 null', () => {
    expect(latestWithStandings([scheduleOnly])).toBeNull();
    expect(latestWithStandings([])).toBeNull();
  });
});
