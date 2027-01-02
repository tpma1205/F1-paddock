import { SESSION_DURATION_MINUTES, type Session, type Snapshot } from './types.ts';

const MINUTE_MS = 60_000;

/**
 * Session 的結束時間 —— **由慣例時長推導，API 不提供**。
 * 見 SESSION_DURATION_MINUTES 的說明。
 */
export const endOf = (session: Session): number =>
  Date.parse(session.startsAt) + SESSION_DURATION_MINUTES[session.kind] * MINUTE_MS;

/** 該季所有場次都已結束。沒有任何場次的快照視為已結束（沒東西可等）。 */
export const seasonFinished = (snapshot: Snapshot, nowMs: number): boolean =>
  snapshot.weekends.every((w) => w.sessions.every((s) => endOf(s) <= nowMs));

/** 有積分榜的快照。下一季剛公布時只有賽程，直到首站結束才有。 */
export const hasStandings = (snapshot: Snapshot): boolean => snapshot.driverStandings.length > 0;

/**
 * 最近一份有積分榜的快照。代表色、照片、出道年都掛在積分榜上，抓取失敗要沿用時
 * 只看「最新一份」會拿到只有賽程的下一季，等於全部清空。
 */
export const latestWithStandings = (snapshots: ReadonlyArray<Snapshot>): Snapshot | null =>
  snapshots.filter(hasStandings).sort((a, b) => b.season.localeCompare(a.season))[0] ?? null;

/** repo 超過這段時間沒有 commit，就不等賽季結束、先封存一次（原因見 docs/adr/0004）。 */
export const IDLE_ARCHIVE_MS = 30 * 24 * 60 * MINUTE_MS;

/** 兩份快照除了 fetchedAt 之外是否相同。 */
const materiallyEqual = (a: Snapshot, b: Snapshot): boolean =>
  JSON.stringify({ ...a, fetchedAt: null }) === JSON.stringify({ ...b, fetchedAt: null });

/**
 * 剛抓到的快照該不該 commit 進 repo。`committed` 是 repo 裡現有的版本，沒有則為 null。
 *
 * - repo 裡沒有：剛公布的下一季賽程，要封存，本機開發的基準才倒數得到下一季。
 * - 該季已結束且有實質變動：凍結最終狀態。「實質」不含 fetchedAt —— 賽季結束後每次
 *   抓取仍會重寫它，也算的話，從賽末到跨年每次部署都會 commit。
 * - repo 太久沒有 commit：不論賽季狀態都封存一次，免得排程被 GitHub 停用。
 */
export const shouldArchive = (
  snapshot: Snapshot,
  committed: Snapshot | null,
  { nowMs, lastCommitMs }: { nowMs: number; lastCommitMs: number },
): boolean => {
  if (!committed || nowMs - lastCommitMs >= IDLE_ARCHIVE_MS) return true;
  return seasonFinished(snapshot, nowMs) && !materiallyEqual(committed, snapshot);
};
