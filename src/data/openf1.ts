/**
 * OpenF1 的**原始**回應形狀與合併邏輯。
 *
 * OpenF1 補足 Jolpica 沒有的兩樣東西：**車隊代表色**與**車手照片網址**。
 * 兩個 API 沒有共用的識別碼 —— OpenF1 的 team_name（"Red Bull Racing"）
 * 對不上 Jolpica 的 constructorId（"red_bull"）—— 所以用**車手三字母縮寫**
 * 當橋樑：Jolpica 的 `code` 與 OpenF1 的 `name_acronym` 是同一套官方縮寫。
 */
import type {
  ProvisionalKind,
  ProvisionalOutcome,
  ProvisionalResult,
  Session,
  SessionKind,
  TimedResult,
  TimedResults,
} from '../domain/types.ts';

export interface RawOpenF1Driver {
  driver_number: number;
  name_acronym: string;
  full_name: string;
  team_name: string;
  /** 不含 # 的六碼十六進位，例如 "F47600"；可能為 null。 */
  team_colour: string | null;
  headshot_url: string | null;
}

export interface OpenF1DriverInfo {
  /** 含 # 的十六進位色碼。 */
  teamColour: string | null;
  headshotUrl: string | null;
}

const HEX_COLOUR = /^[0-9a-fA-F]{6}$/;

/** 以縮寫為鍵整理 OpenF1 車手，供合併時查詢。 */
export const indexOpenF1Drivers = (
  drivers: ReadonlyArray<RawOpenF1Driver>,
): ReadonlyMap<string, OpenF1DriverInfo> => {
  const byCode = new Map<string, OpenF1DriverInfo>();

  for (const driver of drivers) {
    // 同一位車手可能在回應中出現多次（不同 session），保留第一筆即可。
    if (byCode.has(driver.name_acronym)) continue;

    byCode.set(driver.name_acronym, {
      teamColour:
        driver.team_colour && HEX_COLOUR.test(driver.team_colour)
          ? `#${driver.team_colour.toLowerCase()}`
          : null,
      headshotUrl: driver.headshot_url || null,
    });
  }

  return byCode;
};

/**
 * 把「最新一場」的車手清單補齊成「本季每位車手」。
 *
 * `drivers?session_key=latest` 只有**最新那一場**有出賽的人：代打車手上場的
 * 週末，被換下的正式車手不在名單裡；代打結束後，代打車手也不在了。直接用會讓
 * 這些人的照片與代表色消失。
 *
 * 依序補上：最新一場 → 上一份快照合成的清單 → 依縮寫個別查到的清單。
 * `indexOpenF1Drivers` 同一縮寫只取第一筆，所以越新的來源排越前面、優先採用。
 */
export const mergeOpenF1Drivers = (
  ...sources: ReadonlyArray<ReadonlyArray<RawOpenF1Driver>>
): RawOpenF1Driver[] => {
  const seen = new Set<string>();
  const merged: RawOpenF1Driver[] = [];
  for (const source of sources) {
    for (const driver of source) {
      if (seen.has(driver.name_acronym)) continue;
      seen.add(driver.name_acronym);
      merged.push(driver);
    }
  }
  return merged;
};

/** 本季車手中，在已知清單裡找不到照片的縮寫 —— 需要個別查詢的對象。 */
export const codesMissingHeadshot = (
  seasonCodes: ReadonlyArray<string | null | undefined>,
  known: ReadonlyArray<RawOpenF1Driver>,
): string[] => {
  const withHeadshot = new Set(known.filter((d) => d.headshot_url).map((d) => d.name_acronym));
  return [...new Set(seasonCodes)].filter((code): code is string => !!code && !withHeadshot.has(code));
};

/**
 * `drivers?name_acronym=XXX` 會回傳該車手**歷來所有場次**的紀錄（由舊到新），
 * 取最後一筆有照片的 —— 照片網址含年份與車隊，越新越貼近現況。
 */
export const latestWithHeadshot = (entries: ReadonlyArray<RawOpenF1Driver>): RawOpenF1Driver | null =>
  [...entries].reverse().find((d) => !!d.headshot_url) ?? null;

// ---------------------------------------------------------------- 場次結果

/**
 * OpenF1 補的第二樣東西：**沒有 Jolpica 來源的場次的 Result** —— FP1–FP3 與
 * 衝刺排位。排位賽／正賽／衝刺賽維持用 Jolpica，避免同一場次兩個來源。
 */

export interface RawOpenF1Session {
  session_key: number;
  meeting_key: number;
  /** "Practice 1"、"Sprint Qualifying"、"Qualifying"、"Sprint"、"Race"；季前測試是 "Day 1" 等。 */
  session_name: string;
  /** ISO 8601，含時區偏移。 */
  date_start: string;
}

export interface RawOpenF1SessionResult {
  position: number | null;
  driver_number: number;
  number_of_laps: number | null;
  dnf: boolean;
  dns: boolean;
  dsq: boolean;
  /** 練習賽是秒數；衝刺排位／排位賽是三節的陣列（未參與的節為 null）。沒時間為 null 或缺欄。 */
  duration?: number | Array<number | null> | null;
  gap_to_leader?: number | string | Array<number | string | null> | null;
}

/** OpenF1 的 session_name → 本站的場次種類。對不上（季前測試）為 undefined。 */
const SESSION_NAME_TO_KIND: Record<string, SessionKind> = {
  'Practice 1': 'fp1',
  'Practice 2': 'fp2',
  'Practice 3': 'fp3',
  'Sprint Qualifying': 'sprintQualifying',
  'Sprint Shootout': 'sprintQualifying', // 衝刺排位的舊名
  Qualifying: 'qualifying',
  Sprint: 'sprint',
  Race: 'race',
};

/** 由 OpenF1 取 Result 的場次種類。 */
export const TIMED_KINDS: ReadonlySet<SessionKind> = new Set(['fp1', 'fp2', 'fp3', 'sprintQualifying']);

/** 兩邊的開始時間偶爾差幾分鐘（改期、時區換算），容許半小時內。 */
const MATCH_TOLERANCE_MS = 30 * 60_000;

/**
 * 找出 Snapshot 的某個 Session 在 OpenF1 對應的 session_key：**種類相同且開始
 * 時間最接近**（半小時內）。OpenF1 沒有 Round 編號，時間是唯一可靠的橋樑；
 * 不比對 session_name 以外的字串。
 */
export const matchOpenF1Session = (
  session: Pick<Session, 'kind' | 'startsAt'>,
  openF1Sessions: ReadonlyArray<RawOpenF1Session>,
): number | null => {
  const target = Date.parse(session.startsAt);
  let best: { key: number; distance: number } | null = null;
  for (const candidate of openF1Sessions) {
    if (SESSION_NAME_TO_KIND[candidate.session_name] !== session.kind) continue;
    const distance = Math.abs(Date.parse(candidate.date_start) - target);
    if (distance > MATCH_TOLERANCE_MS) continue;
    if (!best || distance < best.distance) best = { key: candidate.session_key, distance };
  }
  return best?.key ?? null;
};

const toMs = (seconds: number | string | null | undefined): number | null => {
  const n = typeof seconds === 'string' ? Number(seconds) : seconds;
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 1000) : null;
};

/** 三節制（衝刺排位）：最快圈取各節最小值。 */
const bestOf = (duration: RawOpenF1SessionResult['duration']): number | null => {
  if (Array.isArray(duration)) {
    const valid = duration.map(toMs).filter((ms): ms is number => ms !== null);
    return valid.length > 0 ? Math.min(...valid) : null;
  }
  return toMs(duration);
};

/** 三節制：差距取最後參與那一節。 */
const gapOf = (gap: RawOpenF1SessionResult['gap_to_leader']): number | null => {
  if (Array.isArray(gap)) {
    const valid = gap.map(toMs).filter((ms): ms is number => ms !== null);
    return valid.at(-1) ?? null;
  }
  return toMs(gap);
};

/**
 * OpenF1 名次表 → TimedResult。
 *
 * 車手對應走 **OpenF1 自己的車號 ↔ 縮寫表**，再以縮寫對回 Jolpica 車手。
 * 不用 Jolpica 的 permanentNumber：只跑 FP1 的青年車手不在積分榜上，
 * 只有 OpenF1 的車號表認得他們；而積分榜的號碼也不保證與賽場同步（冠軍掛 1 號）。
 *
 * 沒跑出計時圈（DNS、DNF、position 為 null）的列**保留**、Best Lap 與 Gap 為
 * null、排在最後 —— 畫面顯示「無計時」而不是整列消失。
 */
export const toTimedResults = (
  rows: ReadonlyArray<RawOpenF1SessionResult>,
  numberToCode: ReadonlyMap<number, string>,
  codeToDriverId: ReadonlyMap<string, string>,
): TimedResult[] =>
  rows
    .map((row) => {
      const code = numberToCode.get(row.driver_number);
      const bestLapMs = row.dns || row.dnf || row.position === null ? null : bestOf(row.duration);
      return {
        driverId: (code && codeToDriverId.get(code)) ?? null,
        driverNumber: row.driver_number,
        position: row.position ?? Number.POSITIVE_INFINITY,
        bestLapMs,
        gapMs: bestLapMs === null ? null : gapOf(row.gap_to_leader),
        laps: row.number_of_laps ?? 0,
      };
    })
    .sort((a, b) => a.position - b.position)
    // 沒名次的列排在最後，並補上連續的名次讓表格仍能顯示序號
    .map((row, i) => ({ ...row, position: Number.isFinite(row.position) ? row.position : i + 1 }));

const outcomeOf = (row: RawOpenF1SessionResult): ProvisionalOutcome =>
  row.dsq ? 'dsq' : row.dns ? 'dns' : row.dnf ? 'dnf' : 'classified';

/** 非數字的差距原文（例如落圈）；數字或空值為 null。 */
const gapTextOf = (gap: RawOpenF1SessionResult['gap_to_leader']): string | null =>
  typeof gap === 'string' && !Number.isFinite(Number(gap)) && gap.trim() !== '' ? gap : null;

/**
 * OpenF1 名次表 → 暫定結果（排位賽、衝刺賽、正賽）。見 docs/adr/0005。
 *
 * 只轉換來源實際提供的欄位：沒有積分、起跑格、最快圈，也不推算。車手走與
 * toTimedResults 相同的「車號 → 縮寫 → Jolpica 車手」橋接；車隊取自該車手在
 * 積分榜上的車隊（`driverToTeam`），對不到就是 null，不用 OpenF1 的 team_name 猜。
 * 沒有名次的列（DNF、DNS、DSQ）保留並排在最後，名次補成連續。
 */
export const toProvisionalResults = (
  kind: ProvisionalKind,
  rows: ReadonlyArray<RawOpenF1SessionResult>,
  numberToCode: ReadonlyMap<number, string>,
  codeToDriverId: ReadonlyMap<string, string>,
  driverToTeam: ReadonlyMap<string, string>,
): ProvisionalResult[] =>
  rows
    .map((row) => {
      const code = numberToCode.get(row.driver_number);
      const driverId = (code && codeToDriverId.get(code)) || null;
      const outcome = outcomeOf(row);
      const timed = outcome === 'classified';
      const isQualifying = kind === 'qualifying';
      return {
        position: row.position ?? Number.POSITIVE_INFINITY,
        driverNumber: row.driver_number,
        driverId,
        teamId: (driverId && driverToTeam.get(driverId)) || null,
        laps: row.number_of_laps ?? 0,
        outcome,
        durationMs: !timed || isQualifying || Array.isArray(row.duration) ? null : toMs(row.duration),
        gapMs: !timed || isQualifying ? null : gapOf(row.gap_to_leader),
        gapText: !timed || isQualifying || Array.isArray(row.gap_to_leader) ? null : gapTextOf(row.gap_to_leader),
        segmentsMs: isQualifying && Array.isArray(row.duration) ? row.duration.map(toMs) : null,
      };
    })
    .sort((a, b) => a.position - b.position)
    .map((row, i) => ({ ...row, position: Number.isFinite(row.position) ? row.position : i + 1 }));

/** OpenF1 的車手清單（可跨多個 meeting）→ 車號 ↔ 縮寫。先到先得。 */
export const indexDriverNumbers = (
  drivers: ReadonlyArray<Pick<RawOpenF1Driver, 'driver_number' | 'name_acronym'>>,
): ReadonlyMap<number, string> => {
  const byNumber = new Map<number, string>();
  for (const driver of drivers) {
    if (!byNumber.has(driver.driver_number)) byNumber.set(driver.driver_number, driver.name_acronym);
  }
  return byNumber;
};

/**
 * 場次結束超過這段時間，名次表就視為定案：已經有的不再重抓；仍是 404 的，就是該場次
 * **本來就沒有名次表**（例如 2026 拉斯維加斯 FP1：濕地，全場沒有一位車手跑出計時圈）。
 *
 * 還沒超過的，就算已經有結果也重抓 —— OpenF1 在賽後幾分鐘就抄錄 F1 官網的名次表，
 * 之後若有更正，只抓一次就會永遠停在第一版。
 */
export const RESULT_SETTLE_MS = 3 * 24 * 60 * 60_000;

export const isSettled = (sessionEndMs: number, nowMs: number): boolean =>
  nowMs - sessionEndMs >= RESULT_SETTLE_MS;

/**
 * session_result 回 404 的場次是否該定案為「無計時成績」。定案後 sidecar 存空陣列：
 * 空陣列也算「上一份已有」，往後不再重抓；畫面據此顯示「沒有計時成績」而非「還沒抓到」。
 * 只認 404 —— 401（直播封鎖）、429、5xx 是暫時性的，不能據此定案。
 */
export const isSettledWithoutResult = (errorMessage: string, sessionEndMs: number, nowMs: number): boolean =>
  errorMessage.endsWith('HTTP 404') && isSettled(sessionEndMs, nowMs);

/**
 * OpenF1 在直播期間封鎖所有請求（見 openF1DriversFromSnapshot），這時新抓的名次表
 * 會缺場次：上一份 sidecar 有的補上；新抓到的優先。
 */
export const carryForwardTimedResults = (next: TimedResults, previous: TimedResults | null): TimedResults =>
  previous ? { ...previous, ...next } : next;
