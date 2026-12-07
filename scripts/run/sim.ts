/**
 * 엔진 시뮬레이션 기록 A — 28덱 × 시드 3. 0층(시작 기프트) + 1–15층 · 층당 보상 3회.
 *
 *   npm run sim:run
 *
 * `var/sim/` 을 비우고 다시 쓴다(git 밖).
 *   var/sim/decks.json            덱 28개(못 짜는 덱은 까닭)
 *   var/sim/<seed>/<key>.json     런 기록
 *   var/sim/<seed>/<key>.md       사람이 읽는 기록
 *   var/sim/index.md              목차
 *
 * 같은 데이터면 두 번 돌려도 바이트 단위로 같다 — 시각을 안 적는다.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonical } from '@/lib/db-canonical';
import { loadWorld } from '@/lib/run/world';
import { allDeckSpecs, buildDeck, type Deck } from '@/lib/run/deck';
import { engineChooser, simulateRun, type RunRecord } from '@/lib/run/run';
import { indexMarkdown, runToMarkdown } from '@/lib/run/record';
import { RULES } from '@/lib/run/rules';

const OUT = join(process.cwd(), 'var', 'sim');

const started = performance.now();
const world = await loadWorld();
const loaded = performance.now();

const results = allDeckSpecs().map((k) => buildDeck(world, k));
const decks = results.filter((d): d is Deck => !('infeasible' in d));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'decks.json'), `${JSON.stringify(results, null, 2)}\n`);

const runs: RunRecord[] = [];
for (const seed of RULES.seeds) {
	const dir = join(OUT, String(seed));
	mkdirSync(dir, { recursive: true });
	for (const deck of decks) {
		const run = simulateRun(world, deck, seed, engineChooser());
		runs.push(run);
		writeFileSync(join(dir, `${deck.key}.json`), `${JSON.stringify(run, null, 2)}\n`);
		writeFileSync(join(dir, `${deck.key}.md`), runToMarkdown(world, deck, run));
	}
}
writeFileSync(join(OUT, 'index.md'), indexMarkdown(world, results, runs));

const done = performance.now();
console.log(
	`덱 ${results.length}(가능 ${decks.length}) × 시드 ${RULES.seeds.length} = 런 ${runs.length} · ` +
		`적재 ${((loaded - started) / 1000).toFixed(1)}s · 시뮬 ${((done - loaded) / 1000).toFixed(1)}s → ${OUT}`,
);
await canonical.$disconnect();
