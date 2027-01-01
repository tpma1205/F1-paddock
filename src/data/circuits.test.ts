import { describe, expect, it } from 'vitest';
import { bundledSnapshots } from './snapshot.ts';
import { circuitOutlineFor } from './circuits.ts';
import { CIRCUIT_INFO, circuitInfoFor } from './circuitInfo.ts';
import { localisedCircuit } from './localisation.ts';
import { projectOutline } from '../domain/trackGeometry.ts';

// 另認手工資料表：新賽道要趕在賽程公布前補好，這時還沒有任何快照提到它。
const circuitIds = [
  ...new Set([...bundledSnapshots.flatMap((s) => s.weekends).map((w) => w.circuit.id), ...Object.keys(CIRCUIT_INFO)]),
];

describe('賽道資料涵蓋率 —— 每條賽道都要有外框與手工資料', () => {
  it('每條賽道都有 vendor 進來的外框', () => {
    const missing = circuitIds.filter((id) => circuitOutlineFor(id) === null);
    expect(missing).toEqual([]);
  });

  it('每條賽道都有彎道數與圈數', () => {
    const missing = circuitIds.filter((id) => circuitInfoFor(id) === null);
    expect(missing).toEqual([]);
  });

  it('每條賽道都有中文名', () => {
    const missing = circuitIds.filter((id) => localisedCircuit(id) === null);
    expect(missing).toEqual([]);
  });

  it('每條外框都能投影成有效的 SVG path', () => {
    for (const id of circuitIds) {
      const outline = circuitOutlineFor(id)!;
      const track = projectOutline(outline.coordinates);
      expect(track, id).not.toBeNull();
      expect(track!.d, id).toMatch(/^M /);
      expect(track!.width, id).toBeGreaterThan(0);
      expect(track!.height, id).toBeGreaterThan(0);
    }
  });

  it('F1 賽道都是閉合環 —— 每條 path 都以 Z 結尾', () => {
    const open = circuitIds.filter(
      (id) => !projectOutline(circuitOutlineFor(id)!.coordinates)!.d.endsWith('Z'),
    );
    expect(open).toEqual([]);
  });

  it('外框帶有長度與海拔', () => {
    const madring = circuitOutlineFor('madring');
    expect(madring?.lengthMetres).toBe(5474);
    expect(madring?.altitudeMetres).toBe(646);
  });

  it('更正來源標錯的海拔 —— 重新下載外框後仍要是對的', () => {
    expect(circuitOutlineFor('bahrain')?.altitudeMetres).toBe(16); // 來源寫成 -16
    expect(circuitOutlineFor('portimao')?.altitudeMetres).toBe(110); // 來源寫成 44
  });

  it('查無資料時回傳 null 而非拋錯', () => {
    expect(circuitOutlineFor('atlantis')).toBeNull();
    expect(circuitInfoFor('atlantis')).toBeNull();
  });
});
