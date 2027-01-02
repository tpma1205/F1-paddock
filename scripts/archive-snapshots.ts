/**
 * 決定哪些快照該被 commit 回 repo。
 *
 * 依 docs/adr/0001 與 0004：抓取到的資料**不** commit 回 repo（避免每週
 * 一個機器人 commit），例外是封存：剛公布的下一季、一季結束後的最終狀態，以及
 * repo 太久沒有 commit 的時候。判斷規則與理由見 src/domain/season.ts 的 shouldArchive。
 *
 * 只印出應納入的檔案路徑（一行一個），由呼叫端決定 commit；本腳本不碰 git 狀態。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shouldArchive } from '../src/domain/season.ts';
import type { Snapshot } from '../src/domain/types.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT_DIR = 'src/data/snapshots';

/** 以參數陣列呼叫、不經 shell —— 路徑不會被當成 shell 語法解讀。 */
const git = (...args: string[]): string => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });

/** HEAD 上的版本；檔案在 HEAD 不存在時為 null。 */
const committedVersion = (path: string): Snapshot | null => {
  try {
    return JSON.parse(git('show', `HEAD:${path}`)) as Snapshot;
  } catch {
    return null;
  }
};

const main = (): void => {
  const now = { nowMs: Date.now(), lastCommitMs: Number(git('log', '-1', '--format=%ct')) * 1000 };
  const changed = git('status', '--porcelain', '-uall', '--', SNAPSHOT_DIR)
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3).trim());
  const toArchive: string[] = [];

  for (const path of changed) {
    // 只對核心快照做判斷；sidecar（timed/<season>.json）跟著同季的核心一起封存
    if (!/\/\d{4}\.json$/.test(path) || path.includes('/timed/')) continue;
    const snapshot = JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Snapshot;
    if (shouldArchive(snapshot, committedVersion(path), now)) toArchive.push(path);
  }

  for (const path of [...toArchive]) {
    const sidecar = path.replace(/(\d{4})\.json$/, 'timed/$1.json');
    if (changed.includes(sidecar)) toArchive.push(sidecar);
  }

  for (const path of toArchive) console.log(path);
};

main();
