/**
 * 시드 난수 — 같은 시드 · 같은 데이터면 출력이 바이트 단위로 같다.
 */

/** 문자열 해시(xmur3 변형) → 32비트 시드 */
function hashSeed(text: string): number {
	let h = 1779033703 ^ text.length;
	for (let i = 0; i < text.length; i++) {
		h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
		h = (h << 13) | (h >>> 19);
	}
	h = Math.imul(h ^ (h >>> 16), 2246822507);
	h = Math.imul(h ^ (h >>> 13), 3266489909);
	return (h ^ (h >>> 16)) >>> 0;
}

/** mulberry32 */
function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** 부분들을 이어 시드로 삼는 난수. 같은 부분이면 같은 수열이다 */
export function rngOf(...parts: Array<string | number>): () => number {
	return mulberry32(hashSeed(parts.map((p) => `${typeof p}:${p}`).join('\u0001')));
}

/**
 * 비복원 표본. 입력 순서와 무관하게 결정적이다 — 입력을 정렬한 뒤 섞는다.
 * `k` 가 길이보다 크면 전부 돌려준다.
 */
export function sample<T>(items: readonly T[], k: number, rng: () => number): T[] {
	const pool = [...items].sort((a, b) => {
		const x = String(a);
		const y = String(b);
		return x < y ? -1 : x > y ? 1 : 0;
	});
	// 부분 피셔–예이츠
	const n = Math.min(Math.max(0, k), pool.length);
	for (let i = 0; i < n; i++) {
		const j = i + Math.floor(rng() * (pool.length - i));
		const tmp = pool[i] as T;
		pool[i] = pool[j] as T;
		pool[j] = tmp;
	}
	return pool.slice(0, n);
}
