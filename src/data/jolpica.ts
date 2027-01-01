import {
  TIMED_KINDS,
  indexDriverNumbers,
  indexOpenF1Drivers,
  matchOpenF1Session,
  toTimedResults,
  type OpenF1DriverInfo,
  type RawOpenF1Driver,
  type RawOpenF1Session,
  type RawOpenF1SessionResult,
} from './openf1.ts';
import {
  isPodium,
  sessionOrder,
  type DriverRef,
  type DriverStanding,
  type QualifyingResult,
  type RaceResult,
  type RaceWeekend,
  type Session,
  type SessionKind,
  type Snapshot,
  type TeamRef,
  type TeamStanding,
  type TimedResults,
  timedKey,
} from '../domain/types.ts';

/**
 * Jolpica-F1（Ergast 繼任者）的**原始**回應形狀。
 *
 * 這些型別只存在於本檔案，用來把巢狀且欄位為字串的 API 回應轉成
 * 內部的 Snapshot。其他程式不應認得這裡的任何型別。
 */
interface RawLocation {
  lat: string;
  long: string;
  locality: string;
  country: string;
}

interface RawCircuit {
  circuitId: string;
  circuitName: string;
  Location: RawLocation;
}

interface RawSessionTime {
  date: string;
  time?: string;
}

interface RawRace extends RawSessionTime {
  season: string;
  round: string;
  raceName: string;
  Circuit: RawCircuit;
  FirstPractice?: RawSessionTime;
  SecondPractice?: RawSessionTime;
  ThirdPractice?: RawSessionTime;
  SprintQualifying?: RawSessionTime;
  Sprint?: RawSessionTime;
  Qualifying?: RawSessionTime;
}

interface RawDriver {
  driverId: string;
  code?: string;
  permanentNumber?: string;
  givenName: string;
  familyName: string;
  /** YYYY-MM-DD */
  dateOfBirth?: string;
  /** 新登場的代打車手，Jolpica 有時先建檔、晚點才補國籍（2026 平川亮即是）。 */
  nationality?: string;
}

interface RawConstructor {
  constructorId: string;
  name: string;
  nationality: string;
}

interface RawDriverStanding {
  position: string;
  points: string;
  wins: string;
  Driver: RawDriver;
  Constructors: RawConstructor[];
}

interface RawConstructorStanding {
  position: string;
  points: string;
  wins: string;
  Constructor: RawConstructor;
}

export interface RawRacesResponse {
  MRData: { RaceTable: { season: string; Races: RawRace[] } };
}

interface RawResult {
  position: string;
  positionText: string;
  points: string;
  /** 賽後剛上線時可能缺漏或為空字串。 */
  grid?: string;
  laps: string;
  status: string;
  Driver: RawDriver;
  Constructor: RawConstructor;
  Time?: { time: string };
  FastestLap?: { rank: string };
}

/**
 * `/results/`、`/sprint/`、`/qualifying/` 的回應（整季，分頁）。Jolpica 把
 * limit 上限鎖在 100，同一站可能跨頁，合併時必須依 round 分組。
 * 三個端點的差別只在 Races[] 內裝結果的欄位名。
 */
interface RawPagedResponse<Key extends string, Row> {
  MRData: {
    total: string;
    RaceTable: { season: string; Races: Array<RawRace & Record<Key, Row[]>> };
  };
}

export type RawResultsResponse = RawPagedResponse<'Results', RawResult>;
export type RawSprintResponse = RawPagedResponse<'SprintResults', RawResult>;

interface RawQualifyingResult {
  position: string;
  Driver: RawDriver;
  Constructor: RawConstructor;
  Q1?: string;
  Q2?: string;
  Q3?: string;
}

export type RawQualifyingResponse = RawPagedResponse<'QualifyingResults', RawQualifyingResult>;

export interface RawDriverStandingsResponse {
  MRData: {
    StandingsTable: {
      season: string;
      round: string;
      StandingsLists: { DriverStandings: RawDriverStanding[] }[];
    };
  };
}

export interface RawTeamStandingsResponse {
  MRData: {
    StandingsTable: {
      season: string;
      round: string;
      StandingsLists: { ConstructorStandings: RawConstructorStanding[] }[];
    };
  };
}

/**
 * 原始回應的欄位名 → 內部的 SessionKind。
 *
 * 正賽不在此表中 —— 它的時間放在 RawRace 的頂層 date/time。
 */
const SESSION_FIELDS: ReadonlyArray<[keyof RawRace, SessionKind]> = [
  ['FirstPractice', 'fp1'],
  ['SecondPractice', 'fp2'],
  ['ThirdPractice', 'fp3'],
  ['SprintQualifying', 'sprintQualifying'],
  ['Sprint', 'sprint'],
  ['Qualifying', 'qualifying'],
];

/** 合併 API 分開提供的日期與時間為 ISO 8601 UTC 字串。 */
const toIso = (slot: RawSessionTime): string | null => {
  if (!slot.time) return null;
  const parsed = new Date(`${slot.date}T${slot.time}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

/**
 * 取出一個 Race Weekend 的場次。
 *
 * **場次組成一律由資料決定** —— Sprint Weekend 沒有 FP2／FP3，
 * 一般週末沒有衝刺賽，不可假設固定五個場次（見 CONTEXT.md 的 Sprint Weekend）。
 *
 * 正賽與其他場次對「缺少時間」的處理**刻意不同**：
 *
 * - 練習賽／排位／衝刺賽缺少時間時**捨棄該場次**。捏一個午夜 UTC 出來會讓
 *   畫面顯示一個看似真實、實際錯誤的開賽時間，比不顯示更糟。
 * - 正賽缺少時間時**退回當日午夜 UTC**。Race Weekend 必須至少有正賽，
 *   捨棄它會讓整站少掉一個站次；日期本身仍是正確的資訊。
 *
 * 當前球季的所有場次都有時間，這條路徑只在資料異常時才會走到。
 */
const toSessions = (race: RawRace): Session[] => {
  const sessions: Session[] = [];

  for (const [field, kind] of SESSION_FIELDS) {
    const slot = race[field];
    if (!slot || typeof slot !== 'object') continue;
    const startsAt = toIso(slot as RawSessionTime);
    if (startsAt) sessions.push({ kind, startsAt, leader: null });
  }

  const raceStartsAt = toIso(race) ?? new Date(`${race.date}T00:00:00Z`).toISOString();
  sessions.push({ kind: 'race', startsAt: raceStartsAt, leader: null });

  return sessions.sort(
    (a, b) =>
      Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
      sessionOrder(a.kind) - sessionOrder(b.kind),
  );
};

type ColourByTeam = ReadonlyMap<string, string>;

const toTeamRef = (raw: RawConstructor, colours: ColourByTeam): TeamRef => ({
  id: raw.constructorId,
  name: raw.name,
  nationality: raw.nationality,
  colour: colours.get(raw.constructorId) ?? null,
});

/**
 * 由車手推導每支車隊的代表色。
 *
 * 一位車手的 OpenF1 代表色，歸給他在 Jolpica **最後一支**車隊 —— 賽季中
 * 轉隊的車手會有多支車隊，最後一支才是現況。同隊兩位車手的顏色相同，
 * 先到先得。沒有任何車手能對上的車隊（例如兩位都不在最新 session）
 * 就沒有顏色，由畫面降級處理。
 */
const deriveTeamColours = (
  standings: ReadonlyArray<RawDriverStanding>,
  openF1: ReadonlyMap<string, OpenF1DriverInfo>,
): ColourByTeam => {
  const colours = new Map<string, string>();

  for (const standing of standings) {
    const code = standing.Driver.code;
    const team = standing.Constructors.at(-1);
    if (!code || !team) continue;

    const colour = openF1.get(code)?.teamColour;
    if (colour && !colours.has(team.constructorId)) colours.set(team.constructorId, colour);
  }

  return colours;
};

/**
 * 由上一份快照還原出「等價於 OpenF1 回應」的車手清單，供 OpenF1 抓不到時沿用。
 *
 * OpenF1 在**直播期間會封鎖所有未認證請求，連歷史資料也擋**（實測 401："Live F1
 * session in progress. Global API access (including past sessions) is restricted to
 * authenticated users until the session ends."）。顏色與照片一週內幾乎不會變，沿用
 * 遠好過清空；形狀與 OpenF1 原始回應一致，normalise 不需知道差別。
 *
 * 名單與所屬車隊取自**這次**的積分榜：照片跟著車手，代表色跟著車隊。上一份可能是
 * 上一季的，若照車手帶色，轉隊的人會把舊東家的顏色帶到新車隊。
 */
export const openF1DriversFromSnapshot = (
  previous: Snapshot,
  driverStandings: RawDriverStandingsResponse,
): RawOpenF1Driver[] => {
  const headshots = new Map(previous.driverStandings.map((s) => [s.driver.id, s.driver.headshotUrl]));
  const colours = new Map(previous.teamStandings.map((s) => [s.team.id, s.team.colour]));

  return (driverStandings.MRData.StandingsTable.StandingsLists[0]?.DriverStandings ?? []).flatMap(
    ({ Driver, Constructors }) => {
      if (!Driver.code) return [];
      const team = Constructors.at(-1);
      return [
        {
          driver_number: Number(Driver.permanentNumber ?? 0),
          name_acronym: Driver.code,
          full_name: `${Driver.givenName} ${Driver.familyName}`,
          team_name: team?.name ?? '',
          team_colour: (team && colours.get(team.constructorId)?.replace(/^#/, '')) ?? null,
          headshot_url: headshots.get(Driver.driverId) ?? null,
        },
      ];
    },
  );
};

/** driverId → 出道球季（見 DriverRef.debutSeason）。 */
export type Debuts = Readonly<Record<string, string | null>>;

const toDriverRef = (raw: RawDriver, openF1: ReadonlyMap<string, OpenF1DriverInfo>, debuts: Debuts): DriverRef => ({
  id: raw.driverId,
  code: raw.code ?? null,
  permanentNumber: raw.permanentNumber ?? null,
  givenName: raw.givenName,
  familyName: raw.familyName,
  nationality: raw.nationality ?? '',
  headshotUrl: (raw.code && openF1.get(raw.code)?.headshotUrl) || null,
  dateOfBirth: raw.dateOfBirth ?? null,
  debutSeason: debuts[raw.driverId] ?? null,
});

const CLASSIFIED = /^\d+$/;

const toRaceResult = (raw: RawResult): RaceResult => ({
  position: Number(raw.position),
  positionText: raw.positionText,
  classified: CLASSIFIED.test(raw.positionText),
  points: Number(raw.points),
  status: raw.status,
  laps: Number(raw.laps),
  grid: raw.grid !== undefined && raw.grid !== '' && Number.isFinite(Number(raw.grid)) ? Number(raw.grid) : null,
  time: raw.Time?.time ?? null,
  fastestLap: raw.FastestLap?.rank === '1',
  driverId: raw.Driver.driverId,
  teamId: raw.Constructor.constructorId,
});

const toQualifyingResult = (raw: RawQualifyingResult): QualifyingResult => ({
  position: Number(raw.position),
  driverId: raw.Driver.driverId,
  teamId: raw.Constructor.constructorId,
  q1: raw.Q1 ?? null,
  q2: raw.Q2 ?? null,
  q3: raw.Q3 ?? null,
});

/**
 * 把分頁的回應依 round 合併。Jolpica 每頁最多 100 筆，一站 22 筆，
 * 所以同一站常被切在兩頁 —— 不合併的話那一站會少掉一半的車手。
 * 三個端點（正賽／衝刺賽／排位賽）共用這條，只差結果欄位名與轉換函式。
 */
const groupByRound = <Key extends string, Row, Out extends { position: number }>(
  pages: ReadonlyArray<RawPagedResponse<Key, Row>> | undefined,
  key: Key,
  toRow: (raw: Row) => Out,
): ReadonlyMap<number, Out[]> | null => {
  if (!pages || pages.length === 0) return null;
  const byRound = new Map<number, Out[]>();

  for (const page of pages) {
    for (const race of page.MRData.RaceTable.Races) {
      const round = Number(race.round);
      const existing = byRound.get(round) ?? [];
      byRound.set(round, [...existing, ...race[key].map(toRow)]);
    }
  }

  for (const rows of byRound.values()) rows.sort((a, b) => a.position - b.position);
  return byRound;
};

/**
 * 整場比賽的起跑位置都是 0 或空值 → 當成「Jolpica 還沒補」，全部改為 null。
 *
 * 0 本來代表維修道起跑，但現實中不可能全員都從維修道出發；Jolpica 賽後會先上
 * 名次、晚幾小時才補起跑位置，這段期間抓到的資料就是全 0。只有部分車手為 0
 * 時是真的維修道起跑，保留不動。
 */
export const markUnknownGrids = (rows: RaceResult[]): RaceResult[] =>
  rows.length > 0 && rows.every((r) => !r.grid) ? rows.map((r) => ({ ...r, grid: null })) : rows;

/**
 * Jolpica alpha API `/core/session-entries/` 的一筆，只列用得到的欄位。
 *
 * 相容 Ergast 的 `/results/` 自 Jolpica 起就不再用 grid 0 表示維修道起跑，而是把
 * 這些車手排在正規格位之後（22 台車可能是 20–23），單看數字與最後一排無法分辨；
 * 明確的旗標只有這個端點有。見 Jolpica 的 docs/ergast_differences.md。
 */
export interface RawSessionEntry {
  is_pit_lane_start?: boolean;
  session: { type: string };
  round: { number: number | null };
  driver: { abbreviation?: string | null };
}

/** 維修道起跑名單，鍵為 `pitLaneKey`。 */
export type PitLaneStarts = ReadonlySet<string>;

const pitLaneKey = (session: 'race' | 'sprint', round: number, driverId: string): string =>
  `${session}:${round}:${driverId}`;

const PIT_LANE_SESSIONS: Readonly<Record<string, 'race' | 'sprint'>> = { R: 'race', SR: 'sprint' };

/** 由旗標建名單。alpha API 的車手 ID 與 Ergast 的不同，以縮寫對應。 */
export const pitLaneStartsFromEntries = (
  entries: ReadonlyArray<RawSessionEntry>,
  driverStandings: RawDriverStandingsResponse,
): PitLaneStarts => {
  const codeToDriverId = new Map(
    (driverStandings.MRData.StandingsTable.StandingsLists[0]?.DriverStandings ?? []).flatMap((s) =>
      s.Driver.code ? [[s.Driver.code, s.Driver.driverId] as const] : [],
    ),
  );
  return new Set(
    entries.flatMap((entry) => {
      const session = PIT_LANE_SESSIONS[entry.session.type];
      const driverId = codeToDriverId.get(entry.driver.abbreviation ?? '');
      if (!entry.is_pit_lane_start || !session || !driverId || entry.round.number === null) return [];
      return [pitLaneKey(session, entry.round.number, driverId)];
    }),
  );
};

/** 由上一份快照還原名單 —— 旗標抓取失敗時沿用。 */
export const pitLaneStartsFromSnapshot = (previous: Snapshot): PitLaneStarts => {
  const keys = (session: 'race' | 'sprint', round: number, rows: RaceResult[] | null): string[] =>
    (rows ?? []).filter((r) => r.grid === 0).map((r) => pitLaneKey(session, round, r.driverId));
  return new Set(
    previous.weekends.flatMap((w) => [...keys('race', w.round, w.results), ...keys('sprint', w.round, w.sprintResults)]),
  );
};

const groupRaceResults = <Key extends 'Results' | 'SprintResults'>(
  pages: ReadonlyArray<RawPagedResponse<Key, RawResult>> | undefined,
  key: Key,
  pitLaneStarts: PitLaneStarts = new Set(),
): ReadonlyMap<number, RaceResult[]> | null => {
  const byRound = groupByRound(pages, key, toRaceResult);
  if (!byRound) return null;
  const session = key === 'Results' ? 'race' : 'sprint';
  return new Map(
    [...byRound].map(([round, rows]) => [
      round,
      markUnknownGrids(rows).map((r) => (pitLaneStarts.has(pitLaneKey(session, round, r.driverId)) ? { ...r, grid: 0 } : r)),
    ]),
  );
};

interface PerRound {
  results: ReadonlyMap<number, RaceResult[]> | null;
  sprints: ReadonlyMap<number, RaceResult[]> | null;
  qualifying: ReadonlyMap<number, QualifyingResult[]> | null;
}

const toWeekend =
  (perRound: PerRound) =>
  (race: RawRace): RaceWeekend => {
    const round = Number(race.round);
    return {
      round,
      name: race.raceName,
      circuit: {
        id: race.Circuit.circuitId,
        name: race.Circuit.circuitName,
        locality: race.Circuit.Location.locality,
        country: race.Circuit.Location.country,
        lat: Number(race.Circuit.Location.lat),
        long: Number(race.Circuit.Location.long),
      },
      sessions: toSessions(race),
      results: perRound.results?.get(round) ?? null,
      sprintResults: perRound.sprints?.get(round) ?? null,
      qualifying: perRound.qualifying?.get(round) ?? null,
    };
  };

/**
 * 由完整賽果統計每位車手的頒獎台次數（有正式名次且在前三）。
 * 回傳 null（而非空 Map）代表賽果資料未提供，讓畫面能區分「零次」與「不知道」。
 */
const tallyPodiums = (
  resultsByRound: ReadonlyMap<number, RaceResult[]> | null,
): ReadonlyMap<string, number> | null => {
  if (resultsByRound === null) return null;

  const tally = new Map<string, number>();
  for (const results of resultsByRound.values()) {
    for (const result of results) {
      if (!isPodium(result)) continue;
      tally.set(result.driverId, (tally.get(result.driverId) ?? 0) + 1);
    }
  }
  return tally;
};

const toDriverStanding =
  (
    colours: ColourByTeam,
    openF1: ReadonlyMap<string, OpenF1DriverInfo>,
    podiums: ReadonlyMap<string, number> | null,
    debuts: Debuts,
  ) =>
  (raw: RawDriverStanding): DriverStanding => ({
    position: Number(raw.position),
    points: Number(raw.points),
    wins: Number(raw.wins),
    podiums: podiums === null ? null : (podiums.get(raw.Driver.driverId) ?? 0),
    driver: toDriverRef(raw.Driver, openF1, debuts),
    teams: raw.Constructors.map((team) => toTeamRef(team, colours)),
  });

const toTeamStanding =
  (colours: ColourByTeam) =>
  (raw: RawConstructorStanding): TeamStanding => ({
    position: Number(raw.position),
    points: Number(raw.points),
    wins: Number(raw.wins),
    team: toTeamRef(raw.Constructor, colours),
  });

/**
 * Season 必須是四位數年份。
 *
 * 這是領域不變量，但驗證的位置更關鍵：season 會成為快照的**檔名**
 * （`snapshots/<season>.json`）與索引鍵，而它來自第三方回應。抓取腳本在
 * GitHub Actions 中以 repo 寫入權限執行，若 season 挾帶路徑片段就能寫到
 * checkout 的任意位置。在第三方資料轉為內部資料的邊界上擋掉，比在每個
 * 使用點各自防禦可靠。
 */
const assertValidSeason = (season: string): string => {
  if (!/^\d{4}$/.test(season)) {
    throw new Error(`API 回傳的球季格式不合法：${JSON.stringify(season)}（預期四位數年份）`);
  }
  return season;
};

/**
 * 現在該用哪一季，以及它的賽程。
 *
 * Jolpica 的 `/current/` 只看日曆：UTC 元旦一到就指向新的一年，不管賽程建檔了沒。還沒
 * 建檔時回的是**合法的 200 加 0 站**，不是錯誤，所以要主動檢查 —— 照單全收會寫出一份
 * 空球季，整站的賽程與賽道頁跟著消失（2027-01-01 實際發生）。這時改用前一季。
 *
 * 連前一季都沒有賽程就是來源異常，丟出錯誤讓抓取端沿用既有快照。
 */
export const fetchCurrentRaces = async (
  fetchRaces: (season: string) => Promise<RawRacesResponse>,
): Promise<{ season: string; races: RawRacesResponse }> => {
  const current = await fetchRaces('current');
  const season = assertValidSeason(current.MRData.RaceTable.season);
  if (current.MRData.RaceTable.Races.length > 0) return { season, races: current };

  const previousSeason = String(Number(season) - 1);
  const previous = await fetchRaces(previousSeason);
  if (previous.MRData.RaceTable.Races.length === 0) {
    throw new Error(`Jolpica 的 ${season} 與 ${previousSeason} 球季都沒有賽程`);
  }
  return { season: previousSeason, races: previous };
};

export interface OpenF1SessionsInput {
  sessions: ReadonlyArray<RawOpenF1Session>;
  /** 各場次的名次表，以 session_key 為鍵；沒抓到的場次不放。 */
  results: Readonly<Record<number, ReadonlyArray<RawOpenF1SessionResult>>>;
  /** 車手清單（跨 meeting），供車號對縮寫。 */
  drivers: ReadonlyArray<Pick<RawOpenF1Driver, 'driver_number' | 'name_acronym'>>;
}

/**
 * OpenF1 的名次表 → TimedResults sidecar。與 normaliseSeason 分開：sidecar
 * 另存一檔、可獨立 carry-forward；核心快照只從它摘要每個場次的第一名。
 */
export const normaliseTimedResults = (
  { races, driverStandings }: Pick<NormaliseInput, 'races' | 'driverStandings'>,
  openF1: OpenF1SessionsInput,
): TimedResults => {
  const standings = driverStandings.MRData.StandingsTable.StandingsLists[0]?.DriverStandings ?? [];
  const numberToCode = indexDriverNumbers(openF1.drivers);
  const codeToDriverId = new Map(
    standings.flatMap((s) => (s.Driver.code ? [[s.Driver.code, s.Driver.driverId] as const] : [])),
  );
  const timed: TimedResults = {};
  for (const race of races.MRData.RaceTable.Races) {
    const round = Number(race.round);
    for (const session of toSessions(race)) {
      if (!TIMED_KINDS.has(session.kind)) continue;
      const key = matchOpenF1Session(session, openF1.sessions);
      const rows = key === null ? undefined : openF1.results[key];
      if (rows) timed[timedKey(round, session.kind)] = toTimedResults(rows, numberToCode, codeToDriverId);
    }
  }
  return timed;
};

/** 把 sidecar 的第一名摘要到核心快照的 Session 上。 */
const attachLeaders = (weekends: RaceWeekend[], timed: TimedResults): void => {
  for (const weekend of weekends) {
    for (const session of weekend.sessions) {
      const first = timed[timedKey(weekend.round, session.kind)]?.[0];
      if (first) session.leader = first;
    }
  }
};

export interface RoundResultsInput {
  results?: RawResultsResponse;
  sprints?: RawSprintResponse;
  qualifying?: RawQualifyingResponse;
}

/**
 * 單站端點（`/{season}/{round}/results` 等）的回應 → 該站的正式 Result。
 * 執行期補抓用；回應沒有那一站（Jolpica 尚未匯入）時對應欄位為 null。
 */
export const normaliseRoundResults = (
  round: number,
  { results, sprints, qualifying }: RoundResultsInput,
): { results: RaceResult[] | null; sprintResults: RaceResult[] | null; qualifying: QualifyingResult[] | null } => ({
  results: groupRaceResults(results && [results], 'Results')?.get(round) ?? null,
  sprintResults: groupRaceResults(sprints && [sprints], 'SprintResults')?.get(round) ?? null,
  qualifying: groupByRound(qualifying && [qualifying], 'QualifyingResults', toQualifyingResult)?.get(round) ?? null,
});

/**
 * 執行期更新積分榜：把新的 Jolpica 積分榜套在上一份 Snapshot 上。
 *
 * 代表色、車手照片與出道年 OpenF1／出道查詢才有，這裡沿用 `previous` 的 ——
 * 不為了更新積分榜再打 OpenF1。頒獎台次數由（可能剛更新過的）正賽賽果重算。
 * 回應沒有積分榜（空的 StandingsLists）時為 null。
 */
export const normaliseStandingsUpdate = (
  previous: Snapshot,
  drivers: RawDriverStandingsResponse,
  teams: RawTeamStandingsResponse,
): Pick<Snapshot, 'driverStandings' | 'teamStandings'> & { round: number } | null => {
  const rawDrivers = drivers.MRData.StandingsTable.StandingsLists[0]?.DriverStandings;
  const rawTeams = teams.MRData.StandingsTable.StandingsLists[0]?.ConstructorStandings;
  const round = Number(drivers.MRData.StandingsTable.round);
  if (!rawDrivers || !rawTeams || !Number.isFinite(round)) return null;

  const openF1 = new Map<string, OpenF1DriverInfo>();
  const debuts: Record<string, string | null> = {};
  for (const standing of previous.driverStandings) {
    debuts[standing.driver.id] = standing.driver.debutSeason;
    if (standing.driver.code) {
      openF1.set(standing.driver.code, {
        teamColour: standing.teams.at(-1)?.colour ?? null,
        headshotUrl: standing.driver.headshotUrl,
      });
    }
  }

  const resultsByRound = new Map(previous.weekends.flatMap((w) => (w.results ? [[w.round, w.results] as const] : [])));
  const podiums = resultsByRound.size > 0 ? tallyPodiums(resultsByRound) : null;
  const colours = deriveTeamColours(rawDrivers, openF1);

  return {
    round,
    driverStandings: rawDrivers
      .map(toDriverStanding(colours, openF1, podiums, debuts))
      .sort((a, b) => a.position - b.position),
    teamStandings: rawTeams.map(toTeamStanding(colours)).sort((a, b) => a.position - b.position),
  };
};

export interface NormaliseInput {
  races: RawRacesResponse;
  driverStandings: RawDriverStandingsResponse;
  teamStandings: RawTeamStandingsResponse;
  /** 可省略 —— OpenF1 失效時仍能產出沒有顏色與照片的快照。 */
  openF1Drivers?: ReadonlyArray<RawOpenF1Driver>;
  /** 整季賽果的分頁回應；可省略，屆時 results 與頒獎台次數皆為 null。 */
  results?: ReadonlyArray<RawResultsResponse>;
  /** 整季衝刺賽的分頁回應；可省略。 */
  sprints?: ReadonlyArray<RawSprintResponse>;
  /** 整季排位賽的分頁回應；可省略。 */
  qualifying?: ReadonlyArray<RawQualifyingResponse>;
  /** 練習賽／衝刺排位的名次表 sidecar（見 normaliseTimedResults）；可省略，屆時 Session.leader 皆為 null。 */
  timedResults?: TimedResults;
  /** 維修道起跑名單；可省略，屆時一律顯示 Jolpica 給的格位數字。 */
  pitLaneStarts?: PitLaneStarts;
  /** 各車手的出道球季；可省略，屆時 debutSeason 皆為 null。 */
  debuts?: Debuts;
  fetchedAt: string;
}

/**
 * 把三份原始回應正規化為一份 Snapshot。
 *
 * **球季來自回應本身，絕不寫死年份** —— 抓取端由 `/current/` 決定球季
 * （fetchCurrentRaces），跨年時自行換季（見 docs/adr/0004）。
 */
export const normaliseSeason = ({
  races,
  driverStandings,
  teamStandings,
  openF1Drivers = [],
  results,
  sprints,
  qualifying,
  pitLaneStarts,
  timedResults,
  debuts = {},
  fetchedAt,
}: NormaliseInput): Snapshot => {
  const raceTable = races.MRData.RaceTable;
  const rawDrivers = driverStandings.MRData.StandingsTable.StandingsLists[0]?.DriverStandings ?? [];
  const rawTeams = teamStandings.MRData.StandingsTable.StandingsLists[0]?.ConstructorStandings ?? [];

  const openF1 = indexOpenF1Drivers(openF1Drivers);
  const colours = deriveTeamColours(rawDrivers, openF1);
  const perRound: PerRound = {
    results: groupRaceResults(results, 'Results', pitLaneStarts),
    sprints: groupRaceResults(sprints, 'SprintResults', pitLaneStarts),
    qualifying: groupByRound(qualifying, 'QualifyingResults', toQualifyingResult),
  };
  const podiums = tallyPodiums(perRound.results);
  const completedRound = Number(driverStandings.MRData.StandingsTable.round);

  const weekends = raceTable.Races.map(toWeekend(perRound)).sort((a, b) => a.round - b.round);
  if (timedResults) attachLeaders(weekends, timedResults);

  return {
    season: assertValidSeason(raceTable.season),
    completedRound: Number.isFinite(completedRound) && completedRound > 0 ? completedRound : null,
    fetchedAt,
    weekends,
    driverStandings: rawDrivers
      .map(toDriverStanding(colours, openF1, podiums, debuts))
      .sort((a, b) => a.position - b.position),
    teamStandings: rawTeams.map(toTeamStanding(colours)).sort((a, b) => a.position - b.position),
  };
};
