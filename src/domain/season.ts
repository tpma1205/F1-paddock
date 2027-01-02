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
