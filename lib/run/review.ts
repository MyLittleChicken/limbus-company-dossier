/**
 * `/lab/review` — 사람이 확인할 것을 한 화면에 모으고, 답을 `var/review/answers.json` 에 남긴다.
 * **개발 전용**(라우트가 `labEnabled` 로 막는다).
 *
 * 확인할 것 다섯 묶음:
 *   1. 게임 규칙 가정(`rules.ts` 상수) — 맞음 · 틀림 · 실제 값
 *   2. 덱 게이트 인격 — 이 인격이 정말 그 키워드를 거는가. 스킬 · 패시브 원문 근거를 같이 띄운다
 *   3. 기프트 데이터가 없는 팩 — 실제로 무엇이 나오는가
 *   4. A 기록(덱 28 × 시드 3) — 편성 · 경로 납득 여부, 층마다 메모
 *   5. 남은 결정(고침 · 둠)
 * B 플레이 현황은 `var/play/` 저장을 세어 같이 보인다.
 *
 * 서버는 답을 해석하지 않는다 — 모양만 검사해 그대로 쓴다. 읽는 쪽은 사람(과 Claude)이다.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as z from 'zod';
import { KEYWORD_KO, KEYWORDS, RULES, type Keyword } from './rules';
import type { DeckResult } from './deck';
import type { World } from './world';
import type { SavedPlay } from './compare';

// ── 확인 항목(고정) ─────────────────────────────────────────

export interface RuleItem {
	id: string;
	title: string;
	/** 지금 시뮬레이터가 쓰는 가정 */
	current: string;
	/** 틀리면 무엇이 바뀌나 */
	impact: string;
}

export const RULE_ITEMS: RuleItem[] = [
	{
		id: 'startGift',
		title: '시작 기프트',
		current: `고른 시작 키워드의 시작 기프트 풀(DB start_gift, 키워드마다 2등급 3개)에서 ${RULES.startGiftPicks}개 고른다. 은총(쏟아지는 유성우 · 완전한 가능성)이 고르는 수를 더한다.`,
		impact: '0층 보유가 달라지고, 그 뒤 합성 재료 · 팩 점수가 전부 따라 바뀐다.',
	},
	{
		id: 'floorFlow',
		title: '층 진행',
		current: `팩 후보 ${RULES.packOffers}개(은총이 더함) 중 1개 → 보상 ${RULES.giftPicksPerFloor - 1}회 → 상점 → 보스 보상 1회. 회마다 후보 ${RULES.giftOffers}개 중 1개.`,
		impact: '층당 얻는 기프트 수 — 런 끝 보유 수 · 합성 횟수가 이 수에 비례한다.',
	},
	{
		id: 'shop',
		title: '상점',
		current: '층마다 보스 직전에 한 번. 합성은 상점에서만, 되는 레시피는 전부 한다. 구매는 모형에 없다.',
		impact: '상점 구매가 빠져 있다 — 엔진이 팩 보상만으로 원하는 기프트를 노린다.',
	},
	{
		id: 'keywordWeight',
		title: '덱 키워드 기프트가 후보에 나올 확률',
		current: `덱 키워드 기프트는 다른 기프트보다 ×${RULES.keywordWeight} 자주 뽑힌다(비복원 가중 표본).`,
		impact: '팩 점수(「보상 후보에 덱 키워드가 낄 확률」)와 실제 받는 기프트가 바뀐다.',
	},
	{
		id: 'fusion',
		title: '합성',
		current: '상점에서만 한다. 재료는 사라지고, 사라진 재료는 다시 후보로 나오지 않는다.',
		impact: '합성 시점 · 보유 목록 · 합성 결과물 수가 바뀐다.',
	},
	{
		id: 'universal',
		title: '범용 키워드 기프트',
		current:
			'네뷸라이저는 늘 켜짐. 네잎클로버 · 명경지수는 출격에 호흡 인격이 있거나 네뷸라이저를 가졌을 때만, 미적 감각은 출격에 침잠 인격이 있거나 한겨울 밤의 악몽 · 고장난 나침반 · 서릿발 발자국을 가졌을 때만 켜짐. E.G.O 원천은 모형 밖.',
		impact: '이 4개가 원천 없는 덱에서 꺼짐 처리되느냐가 갈린다.',
	},
];

export interface DecisionItem {
	id: string;
	title: string;
	detail: string;
}

export const DECISION_ITEMS: DecisionItem[] = [
	{ id: 'undoAfterSave', title: 'B: 저장 뒤 오류 패널의 되돌리기', detail: '저장한 뒤 뜬 오류 패널에서 되돌리기를 눌러도 아무 일이 없다.' },
	{ id: 'saveShape', title: 'B: 저장 파일 모양 검사', detail: '브라우저에 남은 진행을 읽을 때 모양을 검사하지 않는다 — 깨진 값이면 화면이 멎을 수 있다.' },
	{ id: 'mismatchFilter', title: 'B: 불일치 필터', detail: '기프트만 어긋난 층에서 이유 칸이 가려진다.' },
	{ id: 'statusLag', title: 'B: 15/15 상태 표시', detail: '15층을 마친 직후 진행 표시가 한 박자 늦다.' },
	{ id: 'compareAbort', title: 'sim:compare 가 깨진 파일에서 멈춤', detail: '`var/play` 에 깨진 파일이 하나 있으면 집계 전체가 멈춘다.' },
	{ id: 'rulesHash', title: '규칙 해시가 키 순서에 기댐', detail: '`rules.ts` 의 키 순서만 바꿔도 「버전 다름」으로 갈린다.' },
	{ id: 'mcpTiming', title: 'MCP 속도 시험 2건(기존 문제)', detail: '`data/assets` 가 있으면 `list_statuses` 10ms · 200ms 시험이 실패한다. 이번 작업 전부터다.' },
];

// ── 근거 글 ─────────────────────────────────────────────────

/** 키워드의 상태 이름 — 원문에서 찾을 낱말 */
export const KEYWORD_WORDS: Record<Keyword, string[]> = {
	COMBUSTION: ['화상'],
	LACERATION: ['출혈'],
	VIBRATION: ['진동'],
	BURST: ['파열'],
	SINKING: ['침잠'],
	BREATH: ['호흡'],
	CHARGE: ['충전'],
};

export interface SourceLine {
	/** 「스킬 2 · 코인 1」 · 「패시브」 … */
	where: string;
	text: string;
}

/** 원문 줄 중 키워드 낱말이 든 것만 — 같은 글은 한 번만 */
export function evidenceLines(lines: readonly SourceLine[], keyword: Keyword): SourceLine[] {
	const words = KEYWORD_WORDS[keyword];
	const seen = new Set<string>();
	const out: SourceLine[] = [];
	for (const l of lines) {
		if (!words.some((w) => l.text.includes(w))) continue;
		const k = `${l.where}|${l.text}`;
		if (seen.has(k)) continue;
		seen.add(k);
		out.push(l);
	}
	return out;
}

// ── 화면 데이터 ─────────────────────────────────────────────

export interface GateRow {
	identityId: string;
	name: string;
	keyword: Keyword;
	keywordKo: string;
	/** 이 인격을 그 키워드 게이트로 쓴 덱 */
	decks: string[];
	evidence: SourceLine[];
}

export interface EmptyPack {
	id: string;
	name: string;
	floors: number[];
}

export interface DeckRow {
	key: string;
	label: string;
	infeasible?: string;
	slots: Array<{ order: number; name: string; role: string; grants: string[]; strength: number }>;
	gate: Record<string, number>;
}

export interface PlayRow {
	deckKey: string;
	seed: number;
	saved: number;
	packAgree?: number;
	packCounted?: number;
	giftAgree?: number;
	giftCounted?: number;
}

export interface ReviewData {
	rules: RuleItem[];
	decisions: DecisionItem[];
	gates: GateRow[];
	emptyPacks: EmptyPack[];
	decks: DeckRow[];
	seeds: number[];
	floors: number;
	plays: PlayRow[];
	/** `var/sim` 에 기록이 있나 — 없으면 `npm run sim:run` 안내 */
	simReady: boolean;
	/** 기프트(팩 기프트 · 합성 결과물) id → 이름 */
	giftNames: Record<string, string>;
	packNames: Record<string, string>;
}

const ROLE_KO = { gate: '게이트', free: '자유', backup: '대기' } as const;

export function deckRows(decks: readonly DeckResult[]): DeckRow[] {
	return decks.map((d) =>
		'infeasible' in d
			? { key: d.key, label: d.label, infeasible: d.reason, slots: [], gate: {} }
			: {
					key: d.key,
					label: d.label,
					gate: d.gate,
					slots: d.slots.map((s, i) => ({
						order: i + 1,
						name: s.name,
						role: ROLE_KO[s.role],
						grants: s.grants.map((g) => KEYWORD_KO[g]),
						strength: s.strength,
					})),
				},
	);
}

/** 덱의 게이트 자리(출격 중 그 덱 키워드를 거는 인격) — 인격 × 키워드 하나에 한 줄 */
export function gatePairs(decks: readonly DeckResult[]): Array<{ identityId: string; name: string; keyword: Keyword; decks: string[] }> {
	const by = new Map<string, { identityId: string; name: string; keyword: Keyword; decks: string[] }>();
	for (const d of decks) {
		if ('infeasible' in d) continue;
		for (const s of d.slots.slice(0, RULES.fieldSize)) {
			for (const k of s.grants) {
				if (!d.keywords.includes(k)) continue;
				const key = `${s.identityId}|${k}`;
				const row = by.get(key) ?? { identityId: s.identityId, name: s.name, keyword: k, decks: [] };
				if (!row.decks.includes(d.key)) row.decks.push(d.key);
				by.set(key, row);
			}
		}
	}
	return [...by.values()].sort(
		(a, b) => KEYWORDS.indexOf(a.keyword) - KEYWORDS.indexOf(b.keyword) || a.name.localeCompare(b.name, 'ko'),
	);
}

/** 기프트가 하나도 없는 팩과 그 팩이 나오는 층 */
export function emptyPacks(world: Pick<World, 'floorPacks' | 'packGifts' | 'packNames'>): EmptyPack[] {
	const by = new Map<string, EmptyPack>();
	for (const [floor, ids] of world.floorPacks) {
		for (const id of ids) {
			if ((world.packGifts.get(id) ?? []).length > 0) continue;
			const row = by.get(id) ?? { id, name: world.packNames.get(id) ?? id, floors: [] };
			row.floors.push(floor);
			by.set(id, row);
		}
	}
	return [...by.values()].map((p) => ({ ...p, floors: [...p.floors].sort((a, b) => a - b) })).sort((a, b) => a.id.localeCompare(b.id));
}

/** `var/play/<seed>/<key>-*.json` — 덱 · 시드마다 저장 수와 마지막 저장의 일치 */
export function playRows(root: string, decks: readonly { key: string }[], seeds: readonly number[]): PlayRow[] {
	const rows: PlayRow[] = [];
	for (const seed of seeds) {
		const dir = join(root, 'var', 'play', String(seed));
		const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
		for (const d of decks) {
			const mine = files.filter((f) => f.startsWith(`${d.key}-`)).sort();
			const row: PlayRow = { deckKey: d.key, seed, saved: mine.length };
			const last = mine.at(-1);
			if (last) {
				try {
					const play = JSON.parse(readFileSync(join(dir, last), 'utf8')) as SavedPlay;
					const c = play.comparison;
					Object.assign(row, { packAgree: c.packAgree, packCounted: c.packCounted, giftAgree: c.giftAgree, giftCounted: c.giftCounted });
				} catch {
					// 깨진 저장은 수만 센다
				}
			}
			rows.push(row);
		}
	}
	return rows;
}

/** A 기록 한 벌(`var/sim/<seed>/<key>.json`). 없으면 null */
export function readSimRun(root: string, deckKey: string, seed: number): unknown {
	if (!/^[A-Z+]+$/.test(deckKey) || !Number.isInteger(seed)) return null;
	const path = join(root, 'var', 'sim', String(seed), `${deckKey}.json`);
	return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as unknown) : null;
}

export function nameTables(world: Pick<World, 'gifts' | 'resultNames' | 'packNames'>): Pick<ReviewData, 'giftNames' | 'packNames'> {
	const giftNames: Record<string, string> = {};
	for (const [id, g] of world.gifts) giftNames[id] = g.name;
	for (const [id, n] of world.resultNames) giftNames[id] = n;
	return { giftNames, packNames: Object.fromEntries(world.packNames) };
}

export function simReady(root: string): boolean {
	return existsSync(join(root, 'var', 'sim', 'index.md'));
}

// ── 답 ──────────────────────────────────────────────────────

const verdict = z.enum(['ok', 'wrong', 'unsure']).optional();
const memo = z.string().max(4000).optional();

export const answersSchema = z.object({
	rules: z.record(z.string(), z.object({ verdict, actual: memo, memo })).default({}),
	gates: z.record(z.string(), z.object({ verdict, memo })).default({}),
	packs: z.record(z.string(), z.object({ verdict: z.enum(['hasGifts', 'noGifts', 'unsure']).optional(), memo })).default({}),
	runs: z
		.record(
			z.string(),
			z.object({
				deck: verdict,
				path: verdict,
				memo,
				floors: z.record(z.string(), z.string().max(2000)).default({}),
			}),
		)
		.default({}),
	decisions: z.record(z.string(), z.object({ choice: z.enum(['fix', 'leave']).optional(), memo })).default({}),
	general: memo,
});
export type Answers = z.infer<typeof answersSchema>;

export const emptyAnswers = (): Answers => answersSchema.parse({});

export const answersPath = (root: string) => join(root, 'var', 'review', 'answers.json');

export function readAnswers(root: string): Answers {
	const path = answersPath(root);
	if (!existsSync(path)) return emptyAnswers();
	const parsed = answersSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
	if (!parsed.success) throw new Error(`answers.json 모양이 다르다: ${parsed.error.issues[0]?.message ?? ''}`);
	return parsed.data;
}

/** 통째로 쓴다 — 임시 파일에 쓰고 이름을 바꾼다(반쯤 쓰인 파일을 남기지 않는다) */
export function writeAnswers(root: string, answers: Answers, now: Date): void {
	const path = answersPath(root);
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.tmp`;
	writeFileSync(tmp, `${JSON.stringify({ ...answers, savedAt: now.toISOString() }, null, '\t')}\n`);
	renameSync(tmp, path);
}
