import { describe, expect, it } from 'vitest';
import { bundledSnapshots } from './snapshot.ts';

describe('打包的快照', () => {
  it('每一季都有賽程 —— 空球季會讓首頁顯示「賽季已結束」、賽程與賽道頁全空', () => {
    const withoutSchedule = bundledSnapshots.filter((s) => s.weekends.length === 0).map((s) => s.season);
    expect(withoutSchedule).toEqual([]);
  });
});
