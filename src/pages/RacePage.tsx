import type { JSX } from 'react';
import type { ViewModel } from '../domain/types.ts';
import { SURFACE, NEUTRAL_ACCENT } from '../app/tokens.ts';
import { Link, useParams } from 'react-router';
import { motion } from 'motion/react';
import {
  timedKey,
  type ProvisionalView,
  type QualifyingView,
  type ResultView,
  type SessionKind,
  type SessionView,
  type TimedResultView,
  type WeekendView,
} from '../domain/types.ts';
import { toTimedResultViews } from '../domain/viewModel.ts';
import { SessionTabs } from '../app/SessionTabs.tsx';
import { useTimedResults } from '../app/useTimedResults.ts';
import { useEntrance } from '../app/motion.ts';
import { BilingualName } from '../app/BilingualName.tsx';
import { DriverPhoto } from '../app/DriverPhoto.tsx';
import { Flag } from '../app/Flag.tsx';
import { SessionPanel } from '../app/SessionPanel.tsx';
import { readableOn } from '../app/colour.ts';
import { localisedCircuit, localisedDriver, localisedRaceWeekend, localisedTeam } from '../data/localisation.ts';
import { SESSION_SHORT_LABEL, formatRaceDate } from '../app/formatting.ts';


/** Jolpica 的狀態字串 → 介面文字。未列的原樣顯示。 */
/** 起跑位置：0 是維修道起跑；null 是 Jolpica 還沒補上（見 RaceResult.grid）。 */
const gridLabel = (grid: number | null): string => (grid === null ? '—' : grid > 0 ? `P${grid}` : '維修道');

const STATUS_LABEL: Record<string, string> = {
  Finished: '完賽',
  Lapped: '落後一圈以上',
  Retired: '退賽',
  'Did not start': '未起跑',
  Disqualified: '失格',
  Withdrew: '退出',
};

interface RacePageProps {
  viewModel: ViewModel;
  nextRound: number | null;
  /** View Model 的 Next Session 種類；本頁只在該站是下一站時把它交給場次面板。 */
  nextSessionKind: SessionKind | null;
  msUntilNext: number;
  timeZone: string;
  timeZoneLabel: string;
}

export const RacePage = ({
  viewModel,
  nextRound,
  nextSessionKind,
  msUntilNext,
  timeZone,
  timeZoneLabel,
}: RacePageProps): JSX.Element => {
  const { round } = useParams();
  const { season, weekends } = viewModel;
  const weekend = weekends.find((w) => String(w.round) === round);
  const { container, item } = useEntrance();
  const timed = useTimedResults(season);

  if (!weekend) {
    return (
      <section className="listing">
        <h1 className="listing__title">找不到這一站</h1>
        <p className="hero__note">
          <Link to="/calendar">回到賽程表</Link>
        </p>
      </section>
    );
  }

  const race = weekend.sessions.find((s) => s.kind === 'race');
  const panelNextKind = weekend.round === nextRound ? nextSessionKind : null;

  return (
    <motion.article className="race-detail" variants={container} initial="hidden" animate="shown">
      <motion.header className="race-detail__head" variants={item}>
        <p className="hero__eyebrow">
          {season} 賽季第 {weekend.round} 站
          {race && <>，{formatRaceDate(race.startsAt, timeZone)}</>}
        </p>
        <h1 className="hero__title hero__title--compact">
          <BilingualName
            canonical={weekend.name}
            localised={localisedRaceWeekend(weekend.name)}
            variant="hero"
          />
        </h1>
        <p className="race-detail__place">
          <Flag country={weekend.circuit.country} />
          <Link to={`/circuits/${weekend.circuit.id}`}>
            <BilingualName
              canonical={weekend.circuit.name}
              localised={localisedCircuit(weekend.circuit.id)}
            />
          </Link>
        </p>
      </motion.header>

      <motion.div variants={item}>
        <SessionTabs
          key={weekend.round}
          weekend={weekend}
          timeZone={timeZone}
          renderPanel={(session) => (
            <SessionResult
              session={session}
              weekend={weekend}
              timed={timed === null ? null : toTimedResultViews(timed[timedKey(weekend.round, session.kind)] ?? [], viewModel)}
              timedLoaded={timed !== null}
              timedSettledEmpty={timed?.[timedKey(weekend.round, session.kind)]?.length === 0}
            />
          )}
        />
      </motion.div>

      {weekend.raceStatus !== 'finished' && (
        <SessionPanel
          weekend={weekend}
          nextSessionKind={panelNextKind}
          msUntilNext={msUntilNext}
          timeZone={timeZone}
          timeZoneLabel={timeZoneLabel}
        />
      )}
    </motion.article>
  );
};

interface SessionResultProps {
  session: SessionView;
  weekend: WeekendView;
  /** 該場次的 sidecar 名次表（已解析）；sidecar 還在載入時為 null。 */
  timed: TimedResultView[] | null;
  timedLoaded: boolean;
  /** sidecar 把該場次定案為空表：場次本來就沒有名次表（例如濕地無人跑出計時圈）。 */
  timedSettledEmpty: boolean;
}

const NOT_YET = <p className="hero__note">結果還沒抓到。網站每天自動更新，場次剛結束時可按頁尾的「立即更新」。</p>;
const NO_TIMES = <p className="hero__note">本場次沒有計時成績（例如濕地或中斷，沒有車手跑出計時圈）。</p>;

/** 暫定結果的標示：來源是 OpenF1 名次、尚未被正式結果取代。 */
const PROVISIONAL_NOTE = (
  <p className="provisional-note">
    來自 OpenF1 的名次，尚未經正式結果確認；積分、起跑格與最速圈待正式結果公布後補上。
  </p>
);

/** 一個已結束場次的 Result —— 依場次種類選對的表。 */
const SessionResult = ({ session, weekend, timed, timedLoaded, timedSettledEmpty }: SessionResultProps): JSX.Element => {
  switch (session.kind) {
    case 'race':
    case 'sprint': {
      const kind = session.kind;
      const rows = kind === 'race' ? weekend.results : weekend.sprintResults;
      if (!rows) {
        const draft = weekend.provisional[kind];
        if (!draft) return NOT_YET;
        return (
          <>
            <h2 className="section-title">
              {SESSION_SHORT_LABEL[session.kind]} 賽果 <span className="pill pill--provisional">暫定</span>
            </h2>
            {PROVISIONAL_NOTE}
            <ol className="results">
              {draft.map((row) => (
                <ProvisionalRow key={row.driverNumber} row={row} kind={kind} />
              ))}
            </ol>
          </>
        );
      }
      return (
        <>
          <h2 className="section-title">{SESSION_SHORT_LABEL[session.kind]} 賽果</h2>
          <ol className="results">
            {rows.map((result) => (
              <ResultRow key={result.driver.id} result={result} />
            ))}
          </ol>
        </>
      );
    }
    case 'qualifying': {
      if (!weekend.qualifying) {
        const draft = weekend.provisional.qualifying;
        if (!draft) return NOT_YET;
        return (
          <>
            <h2 className="section-title">
              排位結果 <span className="pill pill--provisional">暫定</span>
            </h2>
            {PROVISIONAL_NOTE}
            <ol className="results results--qualifying">
              {draft.map((row) => (
                <ProvisionalRow key={row.driverNumber} row={row} kind="qualifying" />
              ))}
            </ol>
          </>
        );
      }
      return (
        <>
          <h2 className="section-title">排位結果</h2>
          <ol className="results results--qualifying">
            {weekend.qualifying.map((row) => (
              <QualifyingRow key={row.driver.id} row={row} />
            ))}
          </ol>
        </>
      );
    }
    case 'fp1':
    case 'fp2':
    case 'fp3':
    case 'sprintQualifying': {
      if (!timedLoaded) return <p className="hero__note" aria-busy="true">載入中…</p>;
      if (!timed || timed.length === 0) return timedSettledEmpty ? NO_TIMES : NOT_YET;
      return (
        <>
          <h2 className="section-title">
            {session.kind === 'sprintQualifying' ? '衝刺排位結果' : `${SESSION_SHORT_LABEL[session.kind]} 練習結果`}
          </h2>
          <ol className="results results--timed">
            {timed.map((row) => (
              <TimedRow key={`${row.driverNumber}`} row={row} />
            ))}
          </ol>
        </>
      );
    }
  }
};

const teamStyle = (colour: string | null): React.CSSProperties => {
  const accent = colour ?? NEUTRAL_ACCENT;
  return { '--team-colour': accent, '--team-text': readableOn(accent, SURFACE) } as React.CSSProperties;
};

const OUTCOME_LABEL = { classified: '', dnf: '退賽', dns: '未起跑', dsq: '失格' } as const;

/**
 * 暫定結果一列。只顯示來源實際提供的欄位；積分、起跑格、最速圈沒有就是「—」，
 * 不補 0 也不推算（見 docs/adr/0005）。
 */
const ProvisionalRow = ({ row, kind }: { row: ProvisionalView; kind: 'qualifying' | 'sprint' | 'race' }): JSX.Element => {
  const { driver, team } = row;
  const colour = team?.colour ?? null;
  const outcome = row.outcome === 'classified' ? (row.time ?? '—') : OUTCOME_LABEL[row.outcome];
  return (
    <li className={`result result--provisional ${row.outcome === 'classified' ? '' : 'result--unclassified'}`} style={teamStyle(colour)}>
      <details className="result__details">
        <summary className="result__row">
          <span className="result__position">{row.position}</span>
          {driver ? (
            <DriverPhoto driver={driver} colour={colour ?? NEUTRAL_ACCENT} />
          ) : (
            <span className="driver-photo driver-photo--card driver-photo--number" aria-hidden="true">
              #{row.driverNumber}
            </span>
          )}
          <span className="result__driver">
            {driver ? (
              <>
                <BilingualName
                  canonical={`${driver.givenName} ${driver.familyName}`}
                  localised={localisedDriver(driver.id)}
                  variant="panel"
                />
                {team && (
                  <span className="result__team">
                    <BilingualName canonical={team.name} localised={localisedTeam(team.id)} />
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="bilingual__canonical">#{row.driverNumber}</span>
                <span className="result__team">未登錄車手</span>
              </>
            )}
          </span>
          {kind === 'qualifying' ? (
            (['Q1', 'Q2', 'Q3'] as const).map((label, i) => (
              <span key={label} className="result__cell result__cell--secondary result__cell--time">
                <span className="result__label">{label}</span>
                {row.segments?.[i] ?? '—'}
              </span>
            ))
          ) : (
            <>
              <span className="result__cell result__cell--secondary">
                <span className="result__label">起跑</span>—
              </span>
              <span className="result__cell result__cell--secondary">
                <span className="result__label">圈數</span>
                {row.laps}
              </span>
              <span className="result__cell result__cell--secondary result__cell--outcome">
                <span className="result__label">時間／狀態</span>
                {outcome}
              </span>
            </>
          )}
          <span className="result__points">
            <span className="stat__value stat__value--time">{kind === 'qualifying' ? (row.best ?? '—') : '—'}</span>
            <span className="stat__label">{kind === 'qualifying' ? '最快圈' : '積分'}</span>
          </span>
        </summary>
        <dl className="result__more">
          <div>
            <dt>圈數</dt>
            <dd>{row.laps}</dd>
          </div>
          <div>
            <dt>狀態</dt>
            <dd>{row.outcome === 'classified' ? '完賽' : OUTCOME_LABEL[row.outcome]}</dd>
          </div>
        </dl>
      </details>
    </li>
  );
};

/** 排位賽一列：名次／車手／Q1／Q2／Q3。被淘汰的節次以「—」呈現。 */
const QualifyingRow = ({ row }: { row: QualifyingView }): JSX.Element => {
  const { driver, team } = row;
  return (
    <li className="result" style={teamStyle(team.colour)}>
      <details className="result__details">
        <summary className="result__row">
          <span className="result__position">{row.position}</span>
          <DriverPhoto driver={driver} colour={team.colour ?? NEUTRAL_ACCENT} />
          <span className="result__driver">
            <BilingualName
              canonical={`${driver.givenName} ${driver.familyName}`}
              localised={localisedDriver(driver.id)}
              variant="panel"
            />
            <span className="result__team">
              <BilingualName canonical={team.name} localised={localisedTeam(team.id)} />
            </span>
          </span>
          {(['q1', 'q2', 'q3'] as const).map((segment) => (
            <span key={segment} className="result__cell result__cell--secondary result__cell--time">
              <span className="result__label">{segment.toUpperCase()}</span>
              {row[segment] ?? '—'}
            </span>
          ))}
          <span className="result__points">
            <span className="stat__value stat__value--time">{row.best ?? '—'}</span>
            <span className="stat__label">最快圈</span>
          </span>
        </summary>
        <dl className="result__more">
          {(['q1', 'q2', 'q3'] as const).map((segment) => (
            <div key={segment}>
              <dt>{segment.toUpperCase()}</dt>
              <dd>{row[segment] ?? '—'}</dd>
            </div>
          ))}
        </dl>
      </details>
    </li>
  );
};

/** 練習賽／衝刺排位一列：名次／車手／Best Lap／Gap／圈數。對不到車手的只顯示車號。 */
const TimedRow = ({ row }: { row: TimedResultView }): JSX.Element => {
  const { driver, team } = row;
  const colour = team?.colour ?? null;
  return (
    <li className={`result ${row.bestLap === null ? 'result--unclassified' : ''}`} style={teamStyle(colour)}>
      <details className="result__details">
        <summary className="result__row">
          <span className="result__position">{row.position}</span>
          {driver ? (
            <DriverPhoto driver={driver} colour={colour ?? NEUTRAL_ACCENT} />
          ) : (
            <span className="driver-photo driver-photo--card driver-photo--number" aria-hidden="true">
              #{row.driverNumber}
            </span>
          )}
          <span className="result__driver">
            {driver ? (
              <>
                <BilingualName
                  canonical={`${driver.givenName} ${driver.familyName}`}
                  localised={localisedDriver(driver.id)}
                  variant="panel"
                />
                {team && (
                  <span className="result__team">
                    <BilingualName canonical={team.name} localised={localisedTeam(team.id)} />
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="bilingual__canonical">#{row.driverNumber}</span>
                <span className="result__team">未登錄車手</span>
              </>
            )}
          </span>
          <span className="result__cell result__cell--secondary">
            <span className="result__label">差距</span>
            {row.gap || (row.bestLap === null ? '—' : '')}
          </span>
          <span className="result__cell result__cell--secondary">
            <span className="result__label">圈數</span>
            {row.laps}
          </span>
          <span className="result__points">
            <span className="stat__value stat__value--time">{row.bestLap ?? '無計時'}</span>
            <span className="stat__label">最快圈</span>
          </span>
        </summary>
        <dl className="result__more">
          <div>
            <dt>差距</dt>
            <dd>{row.gap || '—'}</dd>
          </div>
          <div>
            <dt>圈數</dt>
            <dd>{row.laps}</dd>
          </div>
        </dl>
      </details>
    </li>
  );
};

/**
 * 一列賽果。窄螢幕只保留名次／車手／積分，其餘收進可展開的 <details>；
 * 桌機版所有欄位攤平顯示、展開機制以 CSS 停用。
 */
const ResultRow = ({ result }: { result: ResultView }): JSX.Element => {
  const { driver, team } = result;
  const accent = team.colour ?? NEUTRAL_ACCENT;
  const style = {
    '--team-colour': accent,
    '--team-text': readableOn(accent, SURFACE),
  } as React.CSSProperties;
  const statusLabel = STATUS_LABEL[result.status] ?? result.status;
  const outcome = result.classified ? (result.time ?? statusLabel) : statusLabel;

  return (
    <li className={`result ${result.classified ? '' : 'result--unclassified'}`} style={style}>
      <details className="result__details">
        <summary className="result__row">
          <span className="result__position">{result.positionText}</span>
          <DriverPhoto driver={driver} colour={accent} />
          <span className="result__driver">
            <BilingualName
              canonical={`${driver.givenName} ${driver.familyName}`}
              localised={localisedDriver(driver.id)}
              variant="panel"
            />
            <span className="result__team">
              <BilingualName canonical={team.name} localised={localisedTeam(team.id)} />
            </span>
          </span>
          <span className="result__cell result__cell--secondary">
            <span className="result__label">起跑</span>
            {gridLabel(result.grid)}
          </span>
          <span className="result__cell result__cell--secondary">
            <span className="result__label">圈數</span>
            {result.laps}
          </span>
          <span className="result__cell result__cell--secondary result__cell--outcome">
            <span className="result__label">時間／狀態</span>
            {outcome}
            {result.fastestLap && (
              <span className="result__fastest" title="最速圈">
                FL
              </span>
            )}
          </span>
          <span className="result__points">
            <span className="stat__value">{result.points}</span>
            <span className="stat__label">積分</span>
          </span>
        </summary>

        <dl className="result__more">
          <div>
            <dt>起跑</dt>
            <dd>{gridLabel(result.grid)}</dd>
          </div>
          <div>
            <dt>圈數</dt>
            <dd>{result.laps}</dd>
          </div>
          <div>
            <dt>時間／狀態</dt>
            <dd>
              {outcome}
              {result.fastestLap && '，最速圈'}
            </dd>
          </div>
        </dl>
      </details>
    </li>
  );
};
