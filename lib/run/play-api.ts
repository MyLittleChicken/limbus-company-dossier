/**
 * `/api/lab/play` 몸통 — `app/api/lab/play/route.ts` 가 부른다(route 파일은 HTTP 메서드 외 export 를 못 한다).
 *
 * **개발 전용이다.** `NODE_ENV === 'production'` 이면 라우트가 404 를 낸다(`labEnabled`).
 *
 * **서버는 무상태다.** 클라이언트가 지금까지의 선택을 매번 통째로 보내고, 서버는 그것을 다시 걸어
 * 지금 층의 후보를 낸다. 플레이 중에는 **엔진 순위 · 점수 · 근거를 내보내지 않는다**(사람이 엔진
 * 판단에 끌려가지 않게). 엔진 판단은 끝에 `save` 가 비교로만 낸다.
 *
 *   { op: 'decks' }                          덱 28(못 짜는 덱은 까닭) · 시드 · 층 수
 *   { op: 'next', deckKey, seed, choices }   지금 자리 — 시작 기프트 후보 · 팩 후보(+기프트 풀) · 고른 팩의 보상 회 후보
 *   { op: 'save', deckKey, seed, choices }   B 재생 · A 경로 · 비교 → var/play/<seed>/<key>-<시각>.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as z from 'zod';
import { compareRuns, playState, replayChoices, type Comparison } from './compare';
import { giftName, keywordKo, tierKo } from './rank';
import { engineChooser, simulateRun } from './run';
import { KEYWORD_KO, RULES } from './rules';
import type { Deck, DeckResult } from './deck';
import type { World } from './world';

export { labEnabled } from '@/lib/lab-gate';

export interface PlayContext {
	world: World;
	decks: DeckResult[];
	/** 저장 기준 경로. 라우트는 `process.cwd()` */
	root: string;
	now: () => Date;
}

const ROLE_KO = { gate: '게이트', free: '자유', backup: '대기' } as const;

const choice = z.object({
	pack: z.string().min(1).nullable(),
	gifts: z.array(z.string().min(1).nullable()).max(RULES.giftPicksPerFloor).optional(),
	note: z.string().max(500).optional(),
});
const body = z.discriminatedUnion('op', [
	z.object({ op: z.literal('decks') }),
	z.object({
		op: z.enum(['next', 'save']),
		deckKey: z.string(),
		seed: z.number().int(),
		choices: z.array(choice).max(64),
	}),
]);

export interface GiftCard {
	id: string;
	name: string;
	tier: number | null;
	keywordId: string | null;
	/** 「진동 · 3등급」 */
	label: string;
	/** 이미 보유 — 팩에서 다시 안 나온다 */
	held?: boolean;
	/** 합성 결과물 — 팩에서 못 집는다 */
	fusion?: boolean;
}

function giftCard(world: World, id: string, held?: ReadonlySet<string>): GiftCard {
	const g = world.gifts.get(id);
	const tier = g?.tier ?? null;
	const keywordId = g?.keywordId ?? world.resultKeyword.get(id) ?? null;
	const card: GiftCard = { id, name: giftName(world, id), tier, keywordId, label: `${keywordKo(keywordId)} · ${tierKo(tier)}` };
	if (held?.has(id)) card.held = true;
	if (world.fusionResults.has(id)) card.fusion = true;
	return card;
}

/** 비교 표가 쓰는 id → 이름 */
function namesOf(world: World, c: Comparison): Record<string, string> {
	const out: Record<string, string> = {};
	const pack = (id: string | null | undefined) => {
		if (id) out[id] = world.packNames.get(id) ?? id;
	};
	const gift = (id: string | null | undefined) => {
		if (id) out[id] = giftName(world, id);
	};
	for (const f of c.floors) {
		f.offeredPacks.forEach(pack);
		pack(f.mine.pack);
		pack(f.aPath.pack);
		pack(f.engineAtMine.pack?.packId);
		for (const r of f.gifts) {
			r.offered.forEach(gift);
			gift(r.mine);
			gift(r.aPath);
			gift(r.engine?.giftId);
		}
	}
	return out;
}

const bad = (error: string) => ({ status: 400, body: { error } });

export async function handlePlay(raw: unknown, ctx: PlayContext): Promise<{ status: number; body: unknown }> {
	const parsed = body.safeParse(raw);
	if (!parsed.success) return bad('요청 꼴이 맞지 않다');
	const req = parsed.data;
	const { world } = ctx;

	if (req.op === 'decks') {
		return {
			status: 200,
			body: {
				floors: world.floors,
				seeds: RULES.seeds,
				decks: ctx.decks.map((d) =>
					'infeasible' in d
						? { key: d.key, label: d.label, infeasible: true, reason: d.reason }
						: {
								key: d.key,
								label: d.label,
								gate: d.keywords.map((k) => `${KEYWORD_KO[k]} ${d.gate[k] ?? 0}/${RULES.fieldSize}`).join(' · '),
								slots: d.slots.map((s) => ({
									name: s.name,
									role: ROLE_KO[s.role],
									grants: s.grants.map((k) => KEYWORD_KO[k]),
									strength: s.strength,
								})),
							},
				),
			},
		};
	}

	const deck = ctx.decks.find((d): d is Deck => d.key === req.deckKey && !('infeasible' in d));
	if (!deck) return bad(`덱 ${req.deckKey} 가 없거나 짤 수 없다`);
	if (!(RULES.seeds as readonly number[]).includes(req.seed)) return bad(`시드 ${req.seed} 는 ${RULES.seeds.join(', ')} 밖이다`);
	// 0층(시작 기프트) + 층 수
	if (req.choices.length > world.floors + 1) return bad(`선택이 층 수(0–${world.floors})보다 많다`);

	let s;
	try {
		s = playState(world, deck, req.seed, req.choices);
	} catch (e) {
		return bad((e as Error).message);
	}

	if (req.op === 'next') {
		const held = new Set(s.held);
		return {
			status: 200,
			body: {
				floor: s.floor,
				floors: world.floors,
				done: s.done,
				...(s.stage ? { stage: s.stage } : {}),
				...(s.round !== undefined ? { round: s.round } : {}),
				rounds: RULES.giftPicksPerFloor,
				held: s.held.map((id) => giftCard(world, id)),
				...(s.offeredPacks
					? {
							offeredPacks: s.offeredPacks.map((id) => ({
								id,
								name: world.packNames.get(id) ?? id,
								gifts: (world.packGifts.get(id) ?? []).map((g) => giftCard(world, g, held)),
							})),
						}
					: {}),
				...(s.pack !== undefined ? { pack: { id: s.pack, name: world.packNames.get(s.pack) ?? s.pack } } : {}),
				...(s.offeredGifts ? { offeredGifts: s.offeredGifts.map((g) => giftCard(world, g)) } : {}),
			},
		};
	}

	// save — 끝 층까지 다 골랐어야 한다
	if (!s.done) return bad(`${world.floors}층을 다 고른 뒤에 저장한다`);
	let run;
	try {
		run = replayChoices(world, deck, req.seed, req.choices);
	} catch (e) {
		return bad((e as Error).message);
	}
	const at = ctx.now().toISOString();
	run.createdAt = at;
	const a = simulateRun(world, deck, req.seed, engineChooser());
	const comparison = compareRuns(run, a);
	const names = namesOf(world, comparison);
	const rel = join('var', 'play', String(req.seed), `${deck.key}-${at.replace(/:/g, '-')}.json`);
	const abs = join(ctx.root, rel);
	mkdirSync(dirname(abs), { recursive: true });
	writeFileSync(abs, `${JSON.stringify({ run, comparison, names }, null, 2)}\n`);
	return { status: 200, body: { path: rel, comparison, names } };
}
