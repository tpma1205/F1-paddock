import { describe, expect, it } from 'vitest';
import { buildFixtureSnapshot, fixtureInput } from './__fixtures__/buildFixtureSnapshot.ts';
import type { RaceResult, Snapshot } from '../domain/types.ts';
import {
  fetchCurrentRaces,
  markUnknownGrids,
  normaliseSeason,
  openF1DriversFromSnapshot,
  pitLaneStartsFromEntries,
  pitLaneStartsFromSnapshot,
  type RawDriverStandingsResponse,
  type RawRacesResponse,
  type RawTeamStandingsResponse,
} from './jolpica.ts';

describe('normaliseSeason', () => {
  const snapshot = buildFixtureSnapshot();

  it('讀出球季與已完成的站次，而非寫死年份', () => {
    expect(snapshot.season).toBe('2026');
    expect(snapshot.completedRound).toBe(13);
  });

  it('產出完整賽程並依站次排序', () => {
    expect(snapshot.weekends).toHaveLength(23);
    expect(snapshot.weekends.map((w) => w.round)).toEqual(
      Array.from({ length: 23 }, (_, i) => i + 1),
    );
  });

  it('保留賽道識別資訊供後續賽道頁使用', () => {
    const madrid = snapshot.weekends.find((w) => w.round === 14);
    expect(madrid?.name).toBe('Spanish Grand Prix');
    expect(madrid?.circuit).toMatchObject({
      id: 'madring',
      locality: 'Madrid',
      country: 'Spain',
    });
    expect(typeof madrid?.circuit.lat).toBe('number');
  });

  it('一般週末產出 FP1／FP2／FP3／排位／正賽五個場次', () => {
    const australia = snapshot.weekends.find((w) => w.round === 1);
    expect(australia?.sessions.map((s) => s.kind)).toEqual([
      'fp1',
      'fp2',
      'fp3',
      'qualifying',
      'race',
    ]);
  });

  it('Sprint Weekend 產出衝刺排位與衝刺賽，且不含 FP2／FP3', () => {
    const china = snapshot.weekends.find((w) => w.round === 2);
    expect(china?.sessions.map((s) => s.kind)).toEqual([
      'fp1',
      'sprintQualifying',
      'sprint',
      'qualifying',
      'race',
    ]);
  });

  it('每個週末的場次依時間排序', () => {
    for (const weekend of snapshot.weekends) {
      const times = weekend.sessions.map((s) => Date.parse(s.startsAt));
      expect(times).toEqual([...times].sort((a, b) => a - b));
    }
  });

  it('把日期與時間合併為 ISO UTC 字串', () => {
    const madrid = snapshot.weekends.find((w) => w.round === 14);
    expect(madrid?.sessions[0]?.startsAt).toBe('2026-09-11T11:30:00.000Z');
    expect(madrid?.sessions.at(-1)?.startsAt).toBe('2026-09-13T13:00:00.000Z');
  });

  it('正規化車手積分榜', () => {
    const leader = snapshot.driverStandings[0];
    expect(leader).toMatchObject({
      position: 1,
      points: 267,
      wins: 7,
    });
    expect(leader?.driver.familyName).toBe('Antonelli');
    expect(leader?.driver.code).toBe('ANT');
    expect(leader?.teams[0]?.id).toBe('mercedes');
  });

  it('正規化車隊積分榜', () => {
    expect(snapshot.teamStandings[0]).toMatchObject({
      position: 1,
      points: 468,
    });
    expect(snapshot.teamStandings[0]?.team.id).toBe('mercedes');
    expect(snapshot.teamStandings).toHaveLength(11);
  });

  it('積分與名次是數字，不是字串', () => {
    for (const standing of snapshot.driverStandings) {
      expect(typeof standing.points).toBe('number');
      expect(typeof standing.position).toBe('number');
    }
  });
});

describe('OpenF1 合併 —— 以車手縮寫為橋樑', () => {
  const snapshot = buildFixtureSnapshot();
  const teamOf = (id: string) => snapshot.teamStandings.find((s) => s.team.id === id)?.team;
  const driverOf = (id: string) => snapshot.driverStandings.find((s) => s.driver.id === id)?.driver;

  it('每支車隊由其車手取得代表色，正規化為含 # 的小寫十六進位', () => {
    expect(teamOf('mclaren')?.colour).toBe('#f47600');
    expect(teamOf('mercedes')?.colour).toBe('#00d7b6');
    expect(teamOf('cadillac')?.colour).toBe('#909090');
  });

  it('本季每支車隊都有代表色', () => {
    const missing = snapshot.teamStandings.filter((s) => s.team.colour === null).map((s) => s.team.id);
    expect(missing).toEqual([]);
  });

  it('車手積分榜內的車隊參照也帶有代表色', () => {
    const norris = snapshot.driverStandings.find((s) => s.driver.id === 'norris');
    expect(norris?.teams[0]?.colour).toBe('#f47600');
  });

  it('車手照片來自 OpenF1', () => {
    expect(driverOf('norris')?.headshotUrl).toMatch(/^https:\/\/media\.formula1\.com\//);
  });

  it('OpenF1 的 headshot_url 為 null 時，車手照片為 null（真實案例：角田）', () => {
    expect(driverOf('tsunoda')?.headshotUrl).toBeNull();
  });

  it('不在最新 session 的車手沒有照片，但其車隊仍由隊友取得顏色（真實案例：Hadjar）', () => {
    const hadjar = snapshot.driverStandings.find((s) => s.driver.id === 'hadjar');
    expect(hadjar?.driver.headshotUrl).toBeNull();
    expect(hadjar?.teams.at(-1)?.colour).not.toBeNull();
  });

  it('省略 OpenF1 資料時仍能產出快照，只是沒有顏色與照片', () => {
    const withoutOpenF1 = normaliseSeason({
      races: { MRData: { RaceTable: { season: '2026', Races: [] } } },
      driverStandings: {
        MRData: {
          StandingsTable: {
            season: '2026',
            round: '1',
            StandingsLists: [
              {
                DriverStandings: [
                  {
                    position: '1',
                    points: '25',
                    wins: '1',
                    Driver: {
                      driverId: 'x',
                      code: 'XXX',
                      givenName: 'X',
                      familyName: 'Y',
                      nationality: 'Z',
                    },
                    Constructors: [{ constructorId: 't', name: 'T', nationality: 'Z' }],
                  },
                ],
              },
            ],
          },
        },
      },
      teamStandings: {
        MRData: { StandingsTable: { season: '2026', round: '1', StandingsLists: [] } },
      },
      fetchedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(withoutOpenF1.driverStandings[0]?.driver.headshotUrl).toBeNull();
    expect(withoutOpenF1.driverStandings[0]?.teams[0]?.colour).toBeNull();
  });
});

describe('逐站賽果 —— 分頁合併', () => {
  const snapshot = buildFixtureSnapshot();
  const resultsOf = (round: number) => snapshot.weekends.find((w) => w.round === round)?.results;

  it('已完成的 13 站都有賽果，未舉行的沒有（null 而非空陣列）', () => {
    const withResults = snapshot.weekends.filter((w) => w.results !== null).map((w) => w.round);
    expect(withResults).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
    expect(resultsOf(14)).toBeNull();
  });

  it('跨頁的站次合併後完整 —— 第 5 站與第 10 站各被切在兩頁', () => {
    expect(resultsOf(5)).toHaveLength(22);
    expect(resultsOf(10)).toHaveLength(22);
  });

  it('依分類序號排序，冠軍在最前', () => {
    const r13 = resultsOf(13)!;
    expect(r13[0]).toMatchObject({ position: 1, positionText: '1', classified: true, points: 25 });
    expect(r13[0]?.driverId).toBe('antonelli');
    expect(r13[0]?.teamId).toBe('mercedes');
    expect(r13[0]?.time).toBe('1:51:15.281');
    expect(r13.map((r) => r.position)).toEqual([...r13].map((r) => r.position).sort((a, b) => a - b));
  });

  it('退賽者 positionText 非數字、classified 為 false，但仍保留分類序號與退賽狀態', () => {
    const dnf = resultsOf(13)!.find((r) => r.positionText === 'R');
    expect(dnf).toBeDefined();
    expect(dnf?.classified).toBe(false);
    expect(dnf?.status).toBe('Retired');
    expect(dnf?.position).toBeGreaterThan(0);
  });

  it('賽果只存 ID、不內嵌車手與車隊物件 —— 快照體積由此控制', () => {
    const winner = resultsOf(13)![0]!;
    expect(winner).not.toHaveProperty('driver');
    expect(winner).not.toHaveProperty('team');
    expect(typeof winner.driverId).toBe('string');
  });

  it('最速圈只有一位', () => {
    expect(resultsOf(13)!.filter((r) => r.fastestLap)).toHaveLength(1);
  });
});

describe('頒獎台統計 —— 由完整賽果推導', () => {
  const snapshot = buildFixtureSnapshot();
  const podiumsOf = (id: string) =>
    snapshot.driverStandings.find((s) => s.driver.id === id)?.podiums;

  it('統計每位車手的前三名完賽次數', () => {
    // 13 站 × 3 個名次 = 39 個頒獎台名次
    const total = snapshot.driverStandings.reduce((sum, s) => sum + (s.podiums ?? 0), 0);
    expect(total).toBe(39);
    expect(podiumsOf('antonelli')).toBe(11);
    expect(podiumsOf('russell')).toBe(7);
  });

  it('沒上過頒獎台的車手是 0，不是 null —— 資料在，只是次數為零', () => {
    expect(podiumsOf('bottas')).toBe(0);
  });

  it('未提供賽果資料時為 null —— 讓畫面能區分「零次」與「不知道」', () => {
    const noResults = normaliseSeason({
      races: { MRData: { RaceTable: { season: '2026', Races: [] } } },
      driverStandings: {
        MRData: {
          StandingsTable: {
            season: '2026',
            round: '1',
            StandingsLists: [
              {
                DriverStandings: [
                  {
                    position: '1',
                    points: '25',
                    wins: '1',
                    Driver: { driverId: 'x', givenName: 'X', familyName: 'Y', nationality: 'Z' },
                    Constructors: [{ constructorId: 't', name: 'T', nationality: 'Z' }],
                  },
                ],
              },
            ],
          },
        },
      },
      teamStandings: {
        MRData: { StandingsTable: { season: '2026', round: '1', StandingsLists: [] } },
      },
      fetchedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(noResults.driverStandings[0]?.podiums).toBeNull();
  });
});

/**
 * 資料異常時的降級行為。
 *
 * 當前球季的所有場次都有時間，這些路徑只在 API 資料殘缺時才走到 ——
 * 正因為它們不會自然發生，才必須明確地測。
 */
describe('normaliseSeason 的降級行為', () => {
  const emptyDriverStandings: RawDriverStandingsResponse = {
    MRData: { StandingsTable: { season: '2026', round: '0', StandingsLists: [] } },
  };
  const emptyTeamStandings: RawTeamStandingsResponse = {
    MRData: { StandingsTable: { season: '2026', round: '0', StandingsLists: [] } },
  };

  const seasonWith = (race: RawRacesResponse['MRData']['RaceTable']['Races'][number]) =>
    normaliseSeason({
      races: { MRData: { RaceTable: { season: '2026', Races: [race] } } },
      driverStandings: emptyDriverStandings,
      teamStandings: emptyTeamStandings,
      fetchedAt: '2026-01-01T00:00:00.000Z',
    });

  const baseRace = {
    season: '2026',
    round: '1',
    raceName: 'Test Grand Prix',
    Circuit: {
      circuitId: 'test',
      circuitName: 'Test Circuit',
      Location: { lat: '0', long: '0', locality: 'Nowhere', country: 'Testland' },
    },
    date: '2026-03-08',
    time: '04:00:00Z',
  };

  it('捨棄缺少時間的練習賽，而非捏造一個看似真實的開賽時間', () => {
    const snapshot = seasonWith({
      ...baseRace,
      FirstPractice: { date: '2026-03-06' },
      SecondPractice: { date: '2026-03-06', time: '05:00:00Z' },
    });

    expect(snapshot.weekends[0]?.sessions.map((s) => s.kind)).toEqual(['fp2', 'race']);
  });

  it('正賽缺少時間時退回當日午夜，因為捨棄它會讓整個站次消失', () => {
    const { time: _omitted, ...raceWithoutTime } = baseRace;
    const snapshot = seasonWith(raceWithoutTime);
    const sessions = snapshot.weekends[0]?.sessions;

    expect(sessions).toHaveLength(1);
    expect(sessions?.[0]).toEqual({ kind: 'race', startsAt: '2026-03-08T00:00:00.000Z', leader: null });
  });

  it.each([
    ['../../../evil', '路徑片段'],
    ['2026/../../etc', '夾帶斜線'],
    ['20261', '五位數'],
    ['', '空字串'],
    ['abcd', '非數字'],
  ])('拒絕不合法的球季 %j（%s）', (season) => {
    const races: RawRacesResponse = { MRData: { RaceTable: { season, Races: [baseRace] } } };

    expect(() =>
      normaliseSeason({
        races,
        driverStandings: emptyDriverStandings,
        teamStandings: emptyTeamStandings,
        fetchedAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toThrow(/球季格式不合法/);
  });

  it('球季尚未開賽時 completedRound 為 null 而非 0', () => {
    expect(seasonWith(baseRace).completedRound).toBeNull();
  });

  it('積分榜為空時回傳空陣列而非拋錯', () => {
    const snapshot = seasonWith(baseRace);

    expect(snapshot.driverStandings).toEqual([]);
    expect(snapshot.teamStandings).toEqual([]);
  });

  it('車手缺少三字母縮寫時為 null，不由姓氏捏造', () => {
    const snapshot = normaliseSeason({
      races: { MRData: { RaceTable: { season: '2026', Races: [baseRace] } } },
      driverStandings: {
        MRData: {
          StandingsTable: {
            season: '2026',
            round: '1',
            StandingsLists: [
              {
                DriverStandings: [
                  {
                    position: '1',
                    points: '25',
                    wins: '1',
                    Driver: {
                      driverId: 'nocode',
                      givenName: 'No',
                      familyName: 'Codeman',
                      nationality: 'Testish',
                    },
                    Constructors: [
                      { constructorId: 'test', name: 'Test', nationality: 'Testish' },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
      teamStandings: emptyTeamStandings,
      fetchedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(snapshot.driverStandings[0]?.driver.code).toBeNull();
    expect(snapshot.driverStandings[0]?.driver.permanentNumber).toBeNull();
  });
});

describe('markUnknownGrids —— 賽後 Jolpica 還沒補起跑位置', () => {
  const row = (position: number, grid: number | null): RaceResult => ({
    position,
    positionText: String(position),
    classified: true,
    points: 0,
    status: 'Finished',
    laps: 71,
    grid,
    time: null,
    fastestLap: false,
    driverId: `d${position}`,
    teamId: 't',
  });

  it('整場起跑位置全是 0 或空值 → 全部改為 null（不是全員維修道起跑）', () => {
    expect(markUnknownGrids([row(1, 0), row(2, 0), row(3, null)]).map((r) => r.grid)).toEqual([null, null, null]);
  });

  it('只有部分車手為 0 → 是真的維修道起跑，保留', () => {
    expect(markUnknownGrids([row(1, 1), row(2, 0), row(3, 2)]).map((r) => r.grid)).toEqual([1, 0, 2]);
  });

  it('沒有賽果時原樣回傳', () => {
    expect(markUnknownGrids([])).toEqual([]);
  });
});

describe('維修道起跑 —— Jolpica 把它排在正規格位之後，只能靠旗標辨認', () => {
  const entry = (type: string, round: number, abbreviation: string, isPitLaneStart: boolean) => ({
    is_pit_lane_start: isPitLaneStart,
    session: { type },
    round: { number: round },
    driver: { abbreviation },
  });
  const input = fixtureInput();
  const gridOf = (snapshot: ReturnType<typeof normaliseSeason>, round: number, driverId: string) =>
    snapshot.weekends.find((w) => w.round === round)?.results?.find((r) => r.driverId === driverId)?.grid;

  // 2026 義大利站：Alonso（格位 21）與 Lawson（22）從維修道起跑，數字都沒超過車數
  const pitLaneStarts = pitLaneStartsFromEntries(
    [entry('R', 13, 'ALO', true), entry('R', 13, 'LAW', true), entry('R', 13, 'BOT', false), entry('SR', 11, 'ALO', true)],
    input.driverStandings,
  );
  const snapshot = normaliseSeason({ ...input, pitLaneStarts });

  it('有旗標的車手記為 0（維修道），其他人的格位不動', () => {
    const before = buildFixtureSnapshot();
    expect(gridOf(before, 13, 'alonso')).toBeGreaterThan(0);
    expect(gridOf(snapshot, 13, 'alonso')).toBe(0);
    expect(gridOf(snapshot, 13, 'lawson')).toBe(0);
    expect(gridOf(snapshot, 13, 'bottas')).toBe(gridOf(before, 13, 'bottas'));
  });

  it('只套用到該站該場次：同一位車手的其他站不受影響', () => {
    expect(gridOf(snapshot, 12, 'alonso')).toBe(gridOf(buildFixtureSnapshot(), 12, 'alonso'));
  });

  it('衝刺賽與正賽分開認定', () => {
    const only = pitLaneStartsFromEntries([entry('SR', 2, 'ALB', true)], input.driverStandings);
    const china = normaliseSeason({ ...input, pitLaneStarts: only }).weekends.find((w) => w.round === 2);
    expect(china?.sprintResults?.find((r) => r.driverId === 'albon')?.grid).toBe(0);
    expect(china?.results?.find((r) => r.driverId === 'albon')?.grid).not.toBe(0);
  });

  it('可由上一份快照還原，供旗標抓取失敗時沿用', () => {
    const carried = normaliseSeason({ ...input, pitLaneStarts: pitLaneStartsFromSnapshot(snapshot) });
    expect(carried).toEqual(snapshot);
  });
});

describe('openF1DriversFromSnapshot —— OpenF1 被直播封鎖時，沿用上一份快照的代表色與照片', () => {
  const previous = buildFixtureSnapshot();
  const rebuild = (driverStandings: RawDriverStandingsResponse) =>
    normaliseSeason({
      ...fixtureInput(),
      driverStandings,
      openF1Drivers: openF1DriversFromSnapshot(previous, driverStandings),
    });
  const standingOf = (snapshot: Snapshot, driverId: string) =>
    snapshot.driverStandings.find((s) => s.driver.id === driverId)!;

  it('積分榜沒有異動時，代表色與照片全部還原', () => {
    const rebuilt = rebuild(fixtureInput().driverStandings);
    expect(rebuilt.driverStandings).toEqual(previous.driverStandings);
    expect(rebuilt.teamStandings).toEqual(previous.teamStandings);
  });

  it('車手換隊後，照片跟著車手、代表色跟著車隊 —— 不會把舊東家的顏色帶到新車隊', () => {
    // 上一份可能是上一季的：新球季首站剛結束、第一次有積分榜時就碰上直播封鎖
    const swapped = structuredClone(fixtureInput().driverStandings);
    const rows = swapped.MRData.StandingsTable.StandingsLists[0]!.DriverStandings;
    const row = (id: string) => rows.find((r) => r.Driver.driverId === id)!;
    [row('hamilton').Constructors, row('alonso').Constructors] = [row('alonso').Constructors, row('hamilton').Constructors];

    const rebuilt = rebuild(swapped);
    expect(standingOf(rebuilt, 'hamilton').teams.map((t) => t.id)).toEqual(['aston_martin']); // 確認真的換了
    expect(standingOf(rebuilt, 'hamilton').driver.headshotUrl).toBe(standingOf(previous, 'hamilton').driver.headshotUrl);
    expect(rebuilt.teamStandings).toEqual(previous.teamStandings);
  });

  it('上一份沒有的車手與車隊留空，不猜', () => {
    const changed = structuredClone(fixtureInput().driverStandings);
    const rows = changed.MRData.StandingsTable.StandingsLists[0]!.DriverStandings;
    const row = rows.find((r) => r.Driver.driverId === 'hamilton')!;
    row.Driver = { ...row.Driver, driverId: 'rookie', code: 'ROO' };
    row.Constructors = [{ ...row.Constructors[0]!, constructorId: 'new_team' }];

    const rookie = standingOf(rebuild(changed), 'rookie');
    expect(rookie.driver.headshotUrl).toBeNull();
    expect(rookie.teams[0]?.colour).toBeNull();
  });
});

describe('fetchCurrentRaces —— `/current/` 只看日曆，元旦就跳到新球季，賽程卻可能還沒公布', () => {
  const published = fixtureInput().races;
  const seasonOf = (season: string, Races = published.MRData.RaceTable.Races): RawRacesResponse => ({
    MRData: { RaceTable: { season, Races } },
  });

  /** 假的 Jolpica：依 `current` 或年份回應，並記下問過哪些。 */
  const jolpica = (responses: Record<string, RawRacesResponse>) => {
    const asked: string[] = [];
    const fetchRaces = async (season: string): Promise<RawRacesResponse> => {
      asked.push(season);
      return responses[season]!;
    };
    return { asked, fetchRaces };
  };

  it('新球季還沒有賽程（合法的 200 加 0 站）時，改用前一季', async () => {
    const { asked, fetchRaces } = jolpica({ current: seasonOf('2027', []), '2026': published });
    expect(await fetchCurrentRaces(fetchRaces)).toEqual({ season: '2026', races: published });
    expect(asked).toEqual(['current', '2026']);
  });

  it('新球季一有賽程就用它，不再問前一季', async () => {
    const next = seasonOf('2027');
    const { asked, fetchRaces } = jolpica({ current: next, '2026': published });
    expect(await fetchCurrentRaces(fetchRaces)).toEqual({ season: '2027', races: next });
    expect(asked).toEqual(['current']);
  });

  it('連前一季都沒有賽程是來源異常：丟出錯誤，讓抓取端沿用既有快照', async () => {
    const { fetchRaces } = jolpica({ current: seasonOf('2027', []), '2026': seasonOf('2026', []) });
    await expect(fetchCurrentRaces(fetchRaces)).rejects.toThrow(/沒有賽程/);
  });

  it('球季會成為後續請求的網址與快照檔名，不合法就拒絕', async () => {
    const { fetchRaces } = jolpica({ current: seasonOf('../../evil') });
    await expect(fetchCurrentRaces(fetchRaces)).rejects.toThrow(/球季格式不合法/);
  });
});
