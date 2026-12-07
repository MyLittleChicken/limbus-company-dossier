/**
 * 사람 플레이 기록 B 전부를 A·B 비교 문서 하나로.
 *
 *   npm run sim:compare
 *
 * `var/play/**\/*.json`(B 플레이 화면이 저장한 것) → `var/compare.md`. 덱별 · 층별 일치율과
 * 어긋난 층 · 이유 목록이다. 몸통은 `lib/run/compare.ts` 의 `compareMarkdown`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareMarkdown, type SavedPlay } from '@/lib/run/compare';

const VAR = join(process.cwd(), 'var');
const PLAY = join(VAR, 'play');

function jsonFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true })
		.flatMap((e) => (e.isDirectory() ? jsonFiles(join(dir, e.name)) : e.name.endsWith('.json') ? [join(dir, e.name)] : []))
		.sort();
}

const files = jsonFiles(PLAY);
const plays = files.map((f) => JSON.parse(readFileSync(f, 'utf8')) as SavedPlay);
const out = join(VAR, 'compare.md');
writeFileSync(out, compareMarkdown(plays));
console.log(`플레이 ${plays.length} → ${out}`);
