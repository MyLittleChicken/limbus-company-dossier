/**
 * 사람 플레이 기록 B 전부를 A·B 비교 문서 하나로.
 *
 *   npm run sim:compare                 저장한 비교 그대로
 *   npm run sim:compare -- --recompute  지금 세계로 비교를 다시 낸다
 *
 * `var/play/**\/*.json`(B 플레이 화면이 저장한 것) → `var/compare.md`. 몸통은 `lib/run/compare.ts`
 * 의 `compareMarkdown`.
 *
 *   - 덱 · 시드마다 **마지막 저장만** 센다
 *   - 저장 meta(던전 버전 · 규칙 · 체급 · 엔진 · 덱 편성)가 지금과 다르면 따로 적고 비율에서 뺀다
 *   - 덱 × 시드 중 저장이 없는 것을 미플레이로 적는다
 *   - `--recompute` — 플레이마다 지금 세계로 다시 재생한다. 선택이 후보 밖이 된 플레이는 그 플레이만
 *     실패로 적고(stderr 에도) 나머지를 이어 간다. 실패가 있으면 종료 코드 1
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { canonical } from '@/lib/db-canonical';
import { compareMarkdown, latestPlays, recomputePlay, type SavedPlay } from '@/lib/run/compare';
import { allDeckSpecs, buildDeck, type Deck } from '@/lib/run/deck';
import { engineSourceHash, metaDiff, playMeta } from '@/lib/run/play-meta';
import { RULES } from '@/lib/run/rules';
import { loadWorld } from '@/lib/run/world';

const ROOT = process.cwd();
const VAR = join(ROOT, 'var');
const PLAY = join(VAR, 'play');
const recompute = process.argv.includes('--recompute');

function jsonFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true })
		.flatMap((e) => (e.isDirectory() ? jsonFiles(join(dir, e.name)) : e.name.endsWith('.json') ? [join(dir, e.name)] : []))
		.sort();
}

let failures = 0;
const plays: SavedPlay[] = [];
for (const f of jsonFiles(PLAY)) {
	try {
		plays.push(JSON.parse(readFileSync(f, 'utf8')) as SavedPlay);
	} catch (e) {
		failures++;
		console.error(`읽기 실패 ${relative(ROOT, f)}: ${(e as Error).message}`);
	}
}

const world = await loadWorld();
const results = allDeckSpecs().map((k) => buildDeck(world, k));
const decks = new Map(results.filter((d): d is Deck => !('infeasible' in d)).map((d) => [d.key, d]));
const engineHash = engineSourceHash(ROOT);
const current = new Map([...decks].map(([k, d]) => [k, playMeta(world, d, engineHash)]));

const recomputed = new Map<SavedPlay, SavedPlay | { error: string }>();
if (recompute) {
	for (const p of latestPlays(plays).latest) {
		const at = `${p.comparison.deckKey} 시드 ${p.comparison.seed}`;
		const deck = decks.get(p.comparison.deckKey);
		try {
			if (!deck) throw new Error(`덱 ${p.comparison.deckKey} 를 지금 짤 수 없다`);
			recomputed.set(p, recomputePlay(world, deck, p));
		} catch (e) {
			failures++;
			const error = (e as Error).message;
			recomputed.set(p, { error });
			console.error(`다시 셈 실패 ${at}: ${error}`);
		}
	}
}

const out = join(VAR, 'compare.md');
writeFileSync(
	out,
	compareMarkdown(plays, {
		metaDiff: (p) => {
			const now = current.get(p.comparison.deckKey);
			return now ? metaDiff(p.meta, now) : ['지금 짤 수 없는 덱'];
		},
		expected: { decks: results.map((d) => ({ key: d.key, infeasible: 'infeasible' in d })), seeds: RULES.seeds },
		...(recompute ? { recomputed } : {}),
	}),
);
const { latest, superseded } = latestPlays(plays);
console.log(
	`플레이 ${latest.length}(옛 저장 ${superseded} 뺌)${recompute ? ` · 다시 셈 ${recomputed.size}` : ''}` +
		`${failures > 0 ? ` · 실패 ${failures}` : ''} → ${out}`,
);
await canonical.$disconnect();
if (failures > 0) process.exitCode = 1;
