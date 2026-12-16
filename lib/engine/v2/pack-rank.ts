import type { EngineData } from './load';
import { Profile } from './profile';
import type { GiftVerdict, Squad } from './types';
import {
	axisSupplyOf,
	fitOf,
	fusionOf,
	scorePack,
	valueOf,
	type AxisSupply,
	type PackScore,
	type ScoreGift,
} from './score';

/**
 * 팩 점수의 순수 본체 — DB 를 안 문다.
 *
 * 화면(`recommendForSquadDetailed`)과 런 시뮬레이터가 **같은 함수**로 팩을 센다.
 * 둘이 따로 세면 한쪽만 고쳐질 때 조용히 갈린다. DB 에서 재료를 모으는 일은
 * 호출자가 하고, 여기는 축 공급 · `ScoreGift` 조립 · `fusionOf` · `scorePack` 만 한다.
 */
export interface PackRankInput {
	data: EngineData;
	squad: Squad;
	heldGiftIds: string[];
	verdicts: Map<string, GiftVerdict>;
	chainDepth: Map<string, number>;
	packs: Array<{ id: string; giftIds: string[] }>;
	gifts: Map<string, { keywordId: string | null; tier: number | null }>;
	/** `${giftId}|${packId}` — 팩마다 다르다 */
	exclusive: Set<string>;
	/** 합성 결과물 id → keywordId. 결과물은 팩 밖에 있을 수 있다 */
	resultKeyword: Map<string, string | null>;
}

export interface RankedGift {
	id: string;
	keywordId: string | null;
	tier: number | null;
	/** 켜짐. `!fireable` → off · 모든 근거가 확정이고 충족 → on · 그 외 possible */
	fire: 'on' | 'possible' | 'off';
	/** `valueOf` — 이 덱의 축 공급으로 잰 값 */
	value: number;
	exclusive: boolean;
	owned: boolean;
	chainDepth: number | null;
	verdict: GiftVerdict | undefined;
}

export interface RankedPack {
	id: string;
	score: PackScore;
	gifts: RankedGift[];
	fusion: number;
}

function fireOf(v: GiftVerdict | undefined): 'on' | 'possible' | 'off' {
	// 판정이 없는 기프트는 트리거가 아예 없는 것이라 켜질 수 있다고 본다
	if (!v) return 'possible';
	if (!v.fireable) return 'off';
	const allSure =
		v.reasons.length > 0 &&
		v.reasons.every((r) => r.verdict === 'satisfied' && r.certainty === 'certain');
	return allSure && v.satisfied >= v.total ? 'on' : 'possible';
}

export function rankPacksPure(input: PackRankInput): {
	packs: RankedPack[];
	axisSupply: AxisSupply;
	rankable: boolean;
	/** 편성이 공급하는 축 표 — 화면의 막대 */
	supplyRows: Array<{ refKind: string; refId: string; count: number }>;
} {
	const { data, squad, heldGiftIds, verdicts, chainDepth } = input;
	const profile = new Profile(squad, data.capabilities, heldGiftIds);

	// 축 공급을 먼저 접는다 — 팩마다 다시 세지 않는다
	const supplyRows = [...new Set(data.capabilities.map((c) => `${c.refKind}|${c.refId}`))]
		.map((k) => {
			const [refKind = '', refId = ''] = k.split('|');
			return { refKind, refId, count: profile.count(refKind, refId) };
		})
		.filter((s) => s.count > 0)
		.sort((a, b) => b.count - a.count || a.refId.localeCompare(b.refId));
	// 분모는 출격 인원 — 덱과 무관한 고정된 자다(설계 §4.3). 최댓값 정규화는 회귀다
	const axisSupply = axisSupplyOf(supplyRows, squad.field.length);
	const ownedSet = new Set(heldGiftIds);

	// 합성 도달 C 는 결과물의 순수 적합도만 본다(설계 §7)
	const resultFit = new Map<string, number>(
		[...input.resultKeyword].map(([id, kw]) => [id, fitOf(kw, axisSupply)]),
	);

	const packs: RankedPack[] = input.packs.map((p) => {
		const rows = p.giftIds.map((id) => {
			const v = verdicts.get(id);
			const meta = input.gifts.get(id);
			const g: ScoreGift & { id: string; verdict: GiftVerdict | undefined } = {
				id,
				verdict: v,
				keywordId: meta?.keywordId ?? null,
				tier: meta?.tier ?? null,
				total: v?.total ?? 0,
				satisfied: v?.satisfied ?? 0,
				reasons: v?.reasons ?? [],
				chainDepth: chainDepth.get(id) ?? null,
				owned: ownedSet.has(id),
				fireable: v?.fireable ?? true,
				exclusive: input.exclusive.has(`${id}|${p.id}`),
			};
			return g;
		});
		// 등급 · 충족 수 순. **점수가 아니라 정렬 기준이다** — 순위를 뜻하지 않는다
		rows.sort(
			(a, b) =>
				(a.verdict?.grade ?? 'C').localeCompare(b.verdict?.grade ?? 'C') ||
				b.satisfied - a.satisfied ||
				Number(a.id) - Number(b.id),
		);

		// 보유 ∪ 이 팩. 「이 팩을 고르면 재료가 얼마나 모이나」를 묻는다
		const have = new Set([...ownedSet, ...p.giftIds]);
		const fusion = fusionOf({
			recipes: data.recipes,
			resultFit,
			have,
			owned: ownedSet,
			candidates: rows.filter((g) => !g.owned && g.fireable).length,
		});
		const score = scorePack(rows, axisSupply, fusion);

		const gifts: RankedGift[] = rows.map((g) => ({
			id: g.id,
			keywordId: g.keywordId,
			tier: g.tier,
			fire: g.fireable ? fireOf(g.verdict) : 'off',
			value: valueOf(g, axisSupply),
			exclusive: g.exclusive,
			owned: g.owned,
			chainDepth: g.chainDepth,
			verdict: g.verdict,
		}));
		return { id: p.id, score, gifts, fusion };
	});

	// **점수 순이다.** 순위를 못 매기는 덱이면 팩 id 순으로 둔다 — 0 점을
	// 늘어놓은 순서가 의미 있는 것처럼 보이면 안 된다
	packs.sort((a, b) =>
		axisSupply.max > 0
			? b.score.score - a.score.score || a.id.localeCompare(b.id)
			: a.id.localeCompare(b.id),
	);

	return { packs, axisSupply, rankable: axisSupply.max > 0, supplyRows };
}
