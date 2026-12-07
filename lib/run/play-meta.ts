/**
 * B 저장 파일의 meta — 그 플레이를 어떤 세계 · 규칙 · 덱에서 했나.
 *
 * `sim:compare` 가 지금 것과 견줘, 다른 때 저장한 플레이를 일치율에 섞지 않는다(`--recompute`
 * 로 지금 세계에서 다시 셀 수 있다). 해시는 단순하게 — 내용의 JSON 을 sha256.
 *
 *   rulesHash     `RULES` 상수
 *   strengthHash  `data/identity-strength.json`(체급 표 — 편성을 정한다)
 *   engineHash    엔진 소스(런 순위 · 걸음 · 판정 · 값 모형). 읽을 수 없으면 없다
 *   dungeonVersion  캐노니컬 `mirror_dungeon.version`
 *   deck          편성 12(인격 id · 역할) · 게이트
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RULES } from './rules';
import strengthTable from './data/identity-strength.json';
import type { Deck } from './deck';
import type { World } from './world';
import { DECK_DIFF } from './compare';

export interface DeckSnapshot {
	key: string;
	label: string;
	keywords: string[];
	gate: Record<string, number>;
	slots: Array<{ identityId: string; role: string }>;
}

export interface PlayMeta {
	schema: 1;
	dungeonVersion: string;
	rulesHash: string;
	strengthHash: string;
	engineHash?: string;
	deck: DeckSnapshot;
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const RULES_HASH = sha256(JSON.stringify(RULES));
export const STRENGTH_HASH = sha256(JSON.stringify(strengthTable));

/**
 * 엔진 소스 — 런 걸음 · 후보 · 순위 · 판정 · 값 모형. B 화면 · 비교 · 기록 글(이 파일 포함)은
 * 엔진 판단을 바꾸지 않으므로 넣지 않는다.
 */
const ENGINE_FILES = ['craft', 'deck', 'fire', 'offers', 'rank', 'rng', 'rules', 'run', 'world'].map((f) => `lib/run/${f}.ts`);
const ENGINE_DIRS = ['lib/engine/v2'];

function tsFiles(root: string, dir: string): string[] {
	return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
		const rel = `${dir}/${e.name}`;
		if (e.isDirectory()) return tsFiles(root, rel);
		return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [rel] : [];
	});
}

/** 엔진 소스의 해시 — 경로 순으로 「경로 NUL 내용」을 잇는다. 읽을 수 없으면 undefined */
export function engineSourceHash(root: string): string | undefined {
	try {
		const files = [...ENGINE_FILES, ...ENGINE_DIRS.flatMap((d) => tsFiles(root, d))].sort();
		const h = createHash('sha256');
		for (const f of files) h.update(`${f}\0${readFileSync(join(root, f), 'utf8')}\0`);
		return h.digest('hex');
	} catch {
		return undefined;
	}
}

export function deckSnapshot(deck: Deck): DeckSnapshot {
	return {
		key: deck.key,
		label: deck.label,
		keywords: [...deck.keywords],
		gate: { ...deck.gate },
		slots: deck.slots.map((s) => ({ identityId: s.identityId, role: s.role })),
	};
}

export function playMeta(world: Pick<World, 'dungeonVersion'>, deck: Deck, engineHash?: string | undefined): PlayMeta {
	return {
		schema: 1,
		dungeonVersion: world.dungeonVersion,
		rulesHash: RULES_HASH,
		strengthHash: STRENGTH_HASH,
		...(engineHash ? { engineHash } : {}),
		deck: deckSnapshot(deck),
	};
}

/**
 * 저장 meta 가 지금과 다른 항목 — 비면 같다. 엔진 해시는 양쪽에 다 있을 때만 견준다.
 * 덱 편성이 다르면 `DECK_DIFF`(다시 세도 비율에 넣지 않는다).
 */
export function metaDiff(saved: PlayMeta | undefined, current: PlayMeta): string[] {
	if (!saved) return ['meta 없음(옛 저장)'];
	const out: string[] = [];
	if (saved.schema !== current.schema) out.push(`저장 꼴 ${saved.schema}→${current.schema}`);
	if (saved.dungeonVersion !== current.dungeonVersion) out.push(`던전 버전 ${saved.dungeonVersion}→${current.dungeonVersion}`);
	if (saved.rulesHash !== current.rulesHash) out.push('규칙');
	if (saved.strengthHash !== current.strengthHash) out.push('체급 표');
	if (saved.engineHash && current.engineHash && saved.engineHash !== current.engineHash) out.push('엔진');
	if (JSON.stringify(saved.deck) !== JSON.stringify(current.deck)) out.push(DECK_DIFF);
	return out;
}
