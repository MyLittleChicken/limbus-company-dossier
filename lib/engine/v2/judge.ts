/**
 * 기프트 판정 묶음 — 절 판정(`evaluateGifts`)과 보유 기프트 연쇄(`chain`).
 *
 * **한 곳이다.** 화면(`recommendForSquad`) · MCP `check_gifts` · 런 시뮬레이터(`lib/run`)가
 * 모두 이 함수를 탄다. 따로 세면 「켜진다」가 두 가지 답을 낸다.
 *
 * **DB 를 모른다.** `EngineData` 를 받는 순수 함수다 — DB 에서 읽는 일은
 * `lib/queries/canonical/recommend.ts` 의 `judgeGifts` 가 한다.
 *
 * 연쇄가 보유에 달렸으므로 보유가 바뀌면 다시 부른다.
 */
import { chain } from './chain';
import { evaluateGifts } from './evaluate';
import type { EngineData } from './load.js';
import type { GiftVerdict, Squad } from './types.js';

export function judgeGiftsPure(
	data: EngineData,
	squad: Squad,
	heldGiftIds: string[],
): { verdicts: Map<string, GiftVerdict>; chainDepth: Map<string, number> } {
	// 판정은 절만 본다 — 폐기 5표가 하나도 안 들어간다
	const verdicts = evaluateGifts({
		squad,
		abilities: data.abilities,
		abilityConds: data.abilityConds,
		supply: data.supply,
	});
	const links = chain({
		heldGiftIds,
		giftEffects: data.giftEffects,
		effectRefs: data.effectRefs,
		giftRefs: data.giftRefs,
		verdicts,
	});
	return {
		verdicts: new Map(verdicts.map((v) => [v.giftId, v])),
		chainDepth: new Map(links.map((l) => [l.giftId, l.depth])),
	};
}
