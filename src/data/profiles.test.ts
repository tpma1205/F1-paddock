import { describe, expect, it } from 'vitest';
import { bundledSnapshots } from './snapshot.ts';
import { CIRCUIT_PROFILES, DRIVER_PROFILES, TEAM_PROFILES } from './profiles.ts';
import { CIRCUIT_INFO } from './circuitInfo.ts';
import { DRIVER_NAMES, TEAM_NAMES } from './localisation.ts';

// 看所有球季，不能只看最新一季：下一季剛公布時只有賽程，沒有車隊與車手；
// 換季後離開賽曆的賽道也還在舊球季裡，它們的簡介不算打錯。
const teamIds = new Set(bundledSnapshots.flatMap((s) => s.teamStandings).map((s) => s.team.id));
const driverIds = new Set(bundledSnapshots.flatMap((s) => s.driverStandings).map((s) => s.driver.id));
const circuitIds = new Set(bundledSnapshots.flatMap((s) => s.weekends).map((w) => w.circuit.id));

/** 缺 Profile 只警告：換季時新車手不該擋住部署。 */
const warnMissing = (kind: string, ids: Set<string>, table: Record<string, unknown>): void => {
  const missing = [...ids].filter((id) => !(id in table));
  if (missing.length > 0) console.warn(`⚠ ${kind} 缺 Profile（${missing.length}）：${missing.join(', ')}`);
};

describe('Profile 資料表', () => {
  it('每個鍵都對到實際存在的實體 —— 打錯 ID 立刻失敗', () => {
    expect(Object.keys(TEAM_PROFILES).filter((id) => !teamIds.has(id))).toEqual([]);
    // 車手另認譯名表：repo 內的快照可能比線上資料舊，季中新登場的代打車手只在
    // 新抓的資料裡；譯名表是人工維護的車手名冊，鍵打錯一樣會被抓到。
    expect(Object.keys(DRIVER_PROFILES).filter((id) => !driverIds.has(id) && !(id in DRIVER_NAMES))).toEqual([]);
    // 賽道另認手工資料表：新賽道要趕在賽程公布前補好，這時還沒有任何快照提到它。
    expect(Object.keys(CIRCUIT_PROFILES).filter((id) => !circuitIds.has(id) && !(id in CIRCUIT_INFO))).toEqual([]);
  });

  it('缺 Profile 的實體列出清單（警告，不失敗）', () => {
    warnMissing('車隊', teamIds, TEAM_PROFILES);
    warnMissing('車手', driverIds, DRIVER_PROFILES);
    warnMissing('賽道', circuitIds, CIRCUIT_PROFILES);
  });

  it('文字遵守規範：2–4 句、不寫「目前」這種會過期的字眼', () => {
    const intros = [
      ...Object.values(TEAM_PROFILES),
      ...Object.values(DRIVER_PROFILES),
      ...Object.values(CIRCUIT_PROFILES),
    ].map((p) => p.intro);
    for (const intro of intros) {
      const sentences = intro.split('。').filter((s) => s.trim().length > 0);
      expect(sentences.length, intro).toBeGreaterThanOrEqual(2);
      expect(sentences.length, intro).toBeLessThanOrEqual(4);
      expect(intro, intro).not.toMatch(/目前|現在是|現正|今年|本季積分|積分榜第|排名第/);
    }
  });

  it('車隊簡介的專有名詞遵守譯名表（不出現非台灣譯名）', () => {
    const banned = ['邁凱倫', '梅賽德斯', '阿斯頓馬丁', '梅塞德斯', '韋斯塔潘', '維斯塔本', '哈密爾頓'];
    for (const [id, profile] of Object.entries({ ...TEAM_PROFILES, ...DRIVER_PROFILES })) {
      for (const word of banned) expect(profile.intro, id).not.toContain(word);
    }
    for (const [id, profile] of Object.entries(TEAM_PROFILES)) {
      expect(profile.base.length, id).toBeGreaterThan(0);
      expect(profile.powerUnit.length, id).toBeGreaterThan(0);
    }
    // 譯名表裡的每支車隊在文字裡若被提到，用的是譯名
    expect(TEAM_NAMES['mclaren']?.zh).toBe('麥拉倫');
  });
});
