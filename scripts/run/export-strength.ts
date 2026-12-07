/**
 * 인격 체급 표 내보내기 — 연구 산출물(`unit-out.json`, git 밖)을 읽어
 * 커밋되는 `lib/run/data/identity-strength.json` 을 쓴다.
 * 입력이 없으면 오류로 끝난다.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve('var/research/power-score/proto/unit-out.json');
const OUT = resolve('lib/run/data/identity-strength.json');

if (!existsSync(SRC)) {
	console.error(`입력이 없다: ${SRC}`);
	process.exit(1);
}
const raw = JSON.parse(readFileSync(SRC, 'utf8')) as {
	units: Array<{ id: string; score: { deep: { score: number } } }>;
};
const table: Record<string, number> = {};
for (const u of [...raw.units].sort((a, b) => (a.id < b.id ? -1 : 1))) {
	table[u.id] = u.score.deep.score;
}
writeFileSync(OUT, JSON.stringify(table, null, '\t') + '\n');
console.log(`${Object.keys(table).length}행 → ${OUT}`);
