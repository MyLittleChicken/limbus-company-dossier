/**
 * 자동 합성 — 기프트를 하나 집을 때마다, 레시피의 재료가 전부 보유에 있으면 바로 만든다.
 *
 * 결과물을 보유에 더하고 쓴 재료는 뺀다(`RULES_NOTE` 의 가정 — 게임에서는 사람이 고른다).
 * 이미 가진 결과물은 다시 안 만든다. 만든 결과물이 다른 레시피의 재료면 이어서 만든다.
 * 레시피 순서(결과물 id · 레시피 순)대로 보므로 결정적이다.
 */
import type { World } from './world';

export interface Fusion {
	resultId: string;
	/** 쓴 재료 — 칸 순서 */
	consumed: string[];
}

/** 칸마다 서로 다른 보유 재료 하나 — 못 채우면 null */
function materialsFor(slots: ReadonlyArray<ReadonlyArray<string>>, held: readonly string[]): string[] | null {
	const used = new Set<string>();
	const out: string[] = [];
	for (const options of slots) {
		const m = options.find((o) => held.includes(o) && !used.has(o));
		if (m === undefined) return null;
		used.add(m);
		out.push(m);
	}
	return out;
}

/** `held` 를 고쳐 쓴다(얻은 순서 유지 — 재료는 빠지고 결과물은 끝에 붙는다). 만든 것을 돌려준다 */
export function autoFuse(world: World, held: string[]): Fusion[] {
	const made: Fusion[] = [];
	for (;;) {
		let crafted = false;
		for (const r of world.data.recipes) {
			if (r.slots.length === 0 || held.includes(r.giftId)) continue;
			const consumed = materialsFor(r.slots, held);
			if (!consumed) continue;
			for (const m of consumed) held.splice(held.indexOf(m), 1);
			held.push(r.giftId);
			made.push({ resultId: r.giftId, consumed });
			crafted = true;
			break;
		}
		if (!crafted) return made;
	}
}
