import { describe, expect, it } from 'vitest';
import { buildFixtureSnapshot } from '../data/__fixtures__/buildFixtureSnapshot.ts';
import { IDLE_ARCHIVE_MS, latestWithStandings, shouldArchive } from './season.ts';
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

describe('shouldArchive —— 抓到的資料什麼時候 commit 進 repo', () => {
  const committed = buildFixtureSnapshot();
  const refetched: Snapshot = { ...committed, fetchedAt: '2099-01-01T00:00:00.000Z' };
  const updated: Snapshot = { ...refetched, driverStandings: committed.driverStandings.slice(1) };
  const starts = committed.weekends.flatMap((w) => w.sessions.map((s) => Date.parse(s.startsAt)));
  const midSeason = Math.min(...starts) + 1;
  const afterSeason = Math.max(...starts) + 24 * 60 * 60_000;
  const justCommitted = (nowMs: number) => ({ nowMs, lastCommitMs: nowMs - 1 });
  const idle = (nowMs: number) => ({ nowMs, lastCommitMs: nowMs - IDLE_ARCHIVE_MS });

  it('repo 裡還沒有的球季（剛公布的賽程）要封存', () => {
    expect(shouldArchive(committed, null, justCommitted(midSeason))).toBe(true);
  });

  it('賽季中的更新不封存 —— 否則每次部署都是一個機器人 commit', () => {
    expect(shouldArchive(updated, committed, justCommitted(midSeason))).toBe(false);
  });

  it('賽季結束後有實質變動才封存，只有抓取時間不同的不算', () => {
    expect(shouldArchive(updated, committed, justCommitted(afterSeason))).toBe(true);
    expect(shouldArchive(refetched, committed, justCommitted(afterSeason))).toBe(false);
  });

  it('repo 太久沒有 commit 時，不論賽季中或休賽季都封存一次 —— 免得排程被 GitHub 停用', () => {
    expect(shouldArchive(updated, committed, idle(midSeason))).toBe(true);
    expect(shouldArchive(refetched, committed, idle(afterSeason))).toBe(true);
  });

  it('還差一點就不封存，而且離 GitHub 的 60 天期限至少留一半', () => {
    const { nowMs, lastCommitMs } = idle(midSeason);
    expect(shouldArchive(updated, committed, { nowMs: nowMs - 1, lastCommitMs })).toBe(false);
    expect(IDLE_ARCHIVE_MS).toBeLessThanOrEqual(30 * 24 * 60 * 60_000);
  });
});
