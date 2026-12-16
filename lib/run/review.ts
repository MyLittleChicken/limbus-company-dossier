/**
 * `/lab/review` — 사람이 확인할 것을 한 화면에 모으고, 답을 `var/review/answers.json` 에 남긴다.
 * **개발 전용**(라우트가 `labEnabled` 로 막는다).
 *
 * 확인할 것 다섯 묶음:
 *   1. 게임 규칙 가정(`rules.ts` 상수) — 맞음 · 틀림 · 실제 값
 *   2. 키워드 인격 — 덱에 넣은 인격이 정말 그 키워드를 쓰는가. 스킬 · 패시브 설명을 같이 띄운다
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
		current: `시작 전에 고른 키워드의 시작 기프트 3개(모두 2등급) 중 ${RULES.startGiftPicks}개를 고릅니다. 가호(쏟아지는 유성우 · 완전한 가능성)를 쓰면 더 고릅니다.`,
		impact: '처음 가진 기프트가 달라지고, 그 뒤 합성과 팩 선택이 전부 따라 달라집니다.',
	},
	{
		id: 'floorFlow',
		title: '한 층의 진행',
		current: `팩 ${RULES.packOffers}개 중 1개를 고르고(가호를 쓰면 더 많이 나옴) → 보상 2번 → 상점 → 보스 보상 1번. 보상마다 기프트 ${RULES.giftOffers}개 중 1개를 고릅니다.`,
		impact: '한 층에서 얻는 기프트 수가 달라지고, 런이 끝날 때 가진 기프트 수와 합성 횟수가 따라 달라집니다.',
	},
	{
		id: 'shop',
		title: '상점',
		current: '층마다 보스 바로 앞에 한 번 있습니다. 엔진은 상점에서 합성만 하고, 기프트를 사는 것은 아직 계산하지 않습니다.',
		impact: '상점에서 기프트를 사는 길이 빠져 있어, 엔진은 팩 보상으로만 기프트를 모읍니다.',
	},
	{
		id: 'keywordWeight',
		title: '덱 키워드 기프트가 보상에 나올 확률',
		current: `덱 키워드 기프트가 다른 기프트보다 ${RULES.keywordWeight}배 자주 나온다고 가정했습니다(확인 안 됨).`,
		impact: '팩 점수와 실제로 받는 기프트가 달라집니다.',
	},
	{
		id: 'fusion',
		title: '합성',
		current: '상점에서만 합니다. 재료로 쓴 기프트는 사라지고, 다시 보상으로 나오지 않습니다.',
		impact: '합성 시점, 가진 기프트, 합성으로 만든 기프트 수가 달라집니다.',
	},
	{
		id: 'universal',
		title: '어느 덱에서나 쓸 수 있는 키워드 기프트',
		current:
			'네뷸라이저는 얻기만 하면 효과가 납니다. 네잎클로버 · 명경지수는 출격 인격 중 호흡을 쓰는 인격이 있거나 네뷸라이저를 가졌을 때만 추천합니다. 미적 감각은 출격 인격 중 침잠을 쓰는 인격이 있거나 한겨울 밤의 악몽 · 고장난 나침반 · 서릿발 발자국을 가졌을 때만 추천합니다. E.G.O 로 호흡 · 침잠을 얻는 경우는 아직 계산하지 않습니다.',
		impact: '이 4개를 호흡 · 침잠과 관계없는 덱에서도 추천하느냐가 달라집니다.',
	},
];

export interface DecisionItem {
	id: string;
	title: string;
	detail: string;
}

export const DECISION_ITEMS: DecisionItem[] = [
	{ id: 'undoAfterSave', title: '직접 플레이: 저장 뒤 되돌리기 버튼', detail: '저장한 뒤 오류 창이 뜨면, 거기 있는 되돌리기 버튼을 눌러도 아무 일도 일어나지 않습니다.' },
	{ id: 'saveShape', title: '직접 플레이: 브라우저에 남은 진행 읽기', detail: '브라우저에 남은 진행 기록이 깨져 있으면 화면이 멈출 수 있습니다.' },
	{ id: 'mismatchFilter', title: '직접 플레이: 「엔진과 다른 층만 보기」', detail: '기프트만 엔진과 달랐던 층에서는 내가 적은 이유가 안 보입니다.' },
	{ id: 'statusLag', title: '직접 플레이: 15층을 마친 직후 표시', detail: '15층을 마친 직후 진행 표시가 한 박자 늦게 바뀝니다.' },
	{ id: 'compareAbort', title: '여러 판 모아 보기(sim:compare)', detail: '저장 파일 중 하나라도 깨져 있으면 모아 보기 전체가 멈춥니다.' },
	{ id: 'rulesHash', title: '규칙 버전 표시', detail: '규칙 내용은 그대로인데 파일 안 순서만 바꿔도 「규칙이 바뀐 옛 기록」으로 표시됩니다.' },
	{ id: 'mcpTiming', title: 'MCP 속도 시험 2건(이번 작업 전부터 있던 문제)', detail: '이미지 폴더(data/assets)가 있는 컴퓨터에서는 MCP 속도 시험 2건이 실패합니다.' },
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

/** 실제로 거는 문장(「부여 · 얻음 · 증가」)인가 — 「대상에게 파열이 있으면」 같은 조건 문장과 가른다 */
export function appliesLine(text: string, keyword: Keyword): boolean {
	return KEYWORD_WORDS[keyword].some((w) => new RegExp(`${w}[^.,/]*?(부여|얻|증가)`).test(text));
}

/** 원문 줄 중 키워드 낱말이 든 것만 — 같은 글은 한 번만. 거는 문장을 위로, 조건 문장을 아래로 */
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
	return out
		.map((l, i) => ({ l, i, w: appliesLine(l.text, keyword) ? 0 : 1 }))
		.sort((a, b) => a.w - b.w || a.i - b.i)
		.map((x) => x.l);
}

/** 사람에게 물을 필요가 없는 쌍 — 게임의 인격 키워드 목록에도 있고, 실제로 거는 문장도 있다 */
export function gateSettled(row: Pick<GateRow, 'gameList' | 'evidence' | 'keyword'>): boolean {
	return row.gameList && row.evidence.some((e) => appliesLine(e.text, row.keyword));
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
	/** 게임이 이 인격에 붙여 둔 키워드 목록(identity_keyword)에 있나 */
	gameList: boolean;
	/** 묻지 않아도 되는가(`gateSettled`) */
	settled: boolean;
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

const ROLE_KO = { gate: '키워드 담당', free: '자유', backup: '대기' } as const;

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
