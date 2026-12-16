/**
 * B 플레이 화면(`components/lab-play.tsx`)의 순수 도우미 — 진행 저장 · 상태 · 되돌리기 · 팩 요약.
 *
 * **브라우저에서도 돈다.** 서버 모듈(DB · 엔진)을 끌어오지 않는다 — 타입만 가져온다.
 * 화면 밖에서 시험할 수 있게 `localStorage` 대신 `StorageLike` 를 받는다.
 */
import type { Comparison, FloorCompare, PlayChoice } from './compare';
import type { GiftCard } from './play-api';
import type { RunConfig } from './rules';

// 런 모형이 바뀌어(0층 · 층당 보상 3회) 옛 진행과 꼴이 다르다 — 키를 갈아 옛 것을 읽지 않는다
export const STORE_PREFIX = 'lab-play2:';
export const LAST_KEY = 'lab-play:last';
export const storeKey = (deck: string, seed: number) => `${STORE_PREFIX}${deck}:${seed}`;

/** 저장 응답 — 비교 화면이 쓴다 */
export interface SavedView {
	path: string;
	comparison: Comparison;
	names: Record<string, string>;
}

/** 한 덱 · 시드의 진행. `choices[n]` 이 n 층(0 은 시작 기프트)이고, `gifts` 는 보상 회 순서다 */
export interface Stored {
	choices: PlayChoice[];
	/** 고르는 중(아직 넘기지 않은) 기프트 · 팩(키보드로 짚은 것)과 이유 */
	draft?: { gift?: string; pack?: string; note?: string };
	saved?: SavedView;
	/** 은총 단계 · 시작 키워드 — 첫 선택 전에만 바꾼다 */
	config?: RunConfig;
}

export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

const isChoice = (c: unknown): c is PlayChoice => {
	if (typeof c !== 'object' || c === null) return false;
	const x = c as Record<string, unknown>;
	if (!(x.pack === null || typeof x.pack === 'string')) return false;
	if (x.gifts !== undefined && !(Array.isArray(x.gifts) && x.gifts.every((g) => g === null || typeof g === 'string'))) return false;
	return x.note === undefined || typeof x.note === 'string';
};

/**
 * 남은 진행을 읽는다. 꼴이 깨졌으면 빈 진행이다 — 지우지는 않는다(지우는 것은 「처음부터」와
 * 사람이 고친 진행이 비었을 때뿐). 선택 하나하나의 꼴까지 본다. 꼴은 맞는데 후보 밖인 id 는
 * 서버가 400 으로 알린다(화면은 「마지막 선택 취소」로 푼다).
 */
export function readStored(storage: StorageLike, key: string): Stored {
	try {
		const raw = storage.getItem(key);
		if (raw) {
			const v = JSON.parse(raw) as Stored;
			if (v && Array.isArray(v.choices) && v.choices.every(isChoice)) {
				// 설정 꼴이 깨졌으면 설정만 버린다(은총 없음)
				const c = v.config as unknown;
				const ok = c === undefined || (typeof c === 'object' && c !== null && typeof (c as RunConfig).graces === 'object' && (c as RunConfig).graces !== null);
				if (ok) return v;
				const { config: _broken, ...rest } = v;
				return rest;
			}
		}
	} catch {
		// 깨진 JSON — 없는 것으로 본다
	}
	return { choices: [] };
}

/** 은총을 하나라도 골랐거나 시작 키워드를 정했나 */
export function hasConfig(c: RunConfig | undefined): boolean {
	return !!c && (!!c.startKeyword || Object.values(c.graces).some((l) => l > 0));
}

/** 남길 것이 없는 진행 — 선택도 고르던 것도 저장도 설정도 없다 */
export function isEmptyStored(d: Stored): boolean {
	return d.choices.length === 0 && !d.draft?.gift && !d.draft?.pack && !d.draft?.note && !d.saved && !hasConfig(d.config);
}

/**
 * 진행을 남긴다. **비었으면 키를 지운다** — 1층에서 되돌려 빈 진행이 됐는데 옛 값이 남아
 * 새로 고치면 되살아나던 것을 막는다. 남아 있던 것이 없으면 아무것도 안 한다.
 */
export function writeStored(storage: StorageLike, key: string, d: Stored): 'written' | 'removed' | 'none' {
	if (isEmptyStored(d)) {
		if (storage.getItem(key) === null) return 'none';
		storage.removeItem(key);
		return 'removed';
	}
	storage.setItem(key, JSON.stringify(d));
	return 'written';
}

// ── 덱 · 시드의 상태 ─────────────────────────────────────────

export type RunStatus = { kind: 'none' } | { kind: 'progress'; floor: number } | { kind: 'saved' };

/**
 * 진행 → 상태. `floor` 는 지금 고르는 층 — 마지막 선택이 팩을 고른 층이면 그 층(보상 중),
 * 시작 기프트 · 팩 후보가 없던 층이면 다음 층이다. 시작 기프트를 고르던 중이면 0.
 */
export function statusOf(d: Stored | null): RunStatus {
	if (!d || isEmptyStored(d)) return { kind: 'none' };
	if (d.saved) return { kind: 'saved' };
	const n = d.choices.length;
	if (n === 0) return { kind: 'progress', floor: 0 };
	const last = d.choices[n - 1]!;
	return { kind: 'progress', floor: n === 1 || last.pack === null ? n : n - 1 };
}

export function statusLabel(s: RunStatus, floors: number): string {
	if (s.kind === 'saved') return '저장됨';
	if (s.kind === 'progress') return `진행 ${s.floor}/${floors}`;
	return '미플레이';
}

export const statusKey = (deck: string, seed: number) => `${deck}:${seed}`;

/** 덱 × 시드 전부의 상태 — 화면이 처음 열릴 때 한 번 훑는다 */
export function scanStatuses(storage: StorageLike, decks: ReadonlyArray<{ key: string }>, seeds: readonly number[]): Record<string, RunStatus> {
	const out: Record<string, RunStatus> = {};
	for (const d of decks) {
		for (const s of seeds) {
			const key = storeKey(d.key, s);
			out[statusKey(d.key, s)] = storage.getItem(key) === null ? { kind: 'none' } : statusOf(readStored(storage, key));
		}
	}
	return out;
}

/**
 * 다음 미플레이 덱 · 시드 — 덱 순 × 시드 순으로 `from` 다음부터 한 바퀴 돈다. 짤 수 없는 덱은
 * 건너뛴다. 없으면 null.
 */
export function nextUnplayed(
	decks: ReadonlyArray<{ key: string; infeasible?: boolean }>,
	seeds: readonly number[],
	statuses: Readonly<Record<string, RunStatus>>,
	from?: { deck: string; seed: number } | null,
): { deck: string; seed: number } | null {
	const order = decks.filter((d) => !d.infeasible).flatMap((d) => seeds.map((seed) => ({ deck: d.key, seed })));
	if (order.length === 0) return null;
	const at = from ? order.findIndex((o) => o.deck === from.deck && o.seed === from.seed) : -1;
	for (let i = 1; i <= order.length; i++) {
		const o = order[(at + i + order.length) % order.length]!;
		if ((statuses[statusKey(o.deck, o.seed)]?.kind ?? 'none') === 'none') return o;
	}
	return null;
}

// ── 되돌리기 ─────────────────────────────────────────────────

/**
 * 한 단계 되돌리기 — 마지막 선택 하나를 뺀다. 층을 가리지 않는다.
 *
 *   보상 회가 있으면   그 층의 마지막 보상 하나
 *   보상 회가 없으면   그 층 통째(팩 · 「후보 없음」 층)
 *   0층(시작 기프트)  고른 기프트가 여럿이면 마지막 하나, 하나면 그 층 통째
 */
export function undoLast(choices: readonly PlayChoice[]): PlayChoice[] {
	if (choices.length === 0) return [];
	const last = choices.at(-1)!;
	const rest = choices.slice(0, -1);
	const gifts = last.gifts ?? [];
	if (gifts.length > 0 && (choices.length > 1 || gifts.length > 1)) return [...rest, { ...last, gifts: gifts.slice(0, -1) }];
	return rest;
}

// ── 글 ───────────────────────────────────────────────────────

/** 게임 서식 태그(`<color=…>` · `<b>` · `<sprite …>`)를 걷고 줄 끝 공백을 다듬는다 */
export function stripMarkup(s: string): string {
	return s
		.replace(/<\/?[a-zA-Z][^<>]*>/g, '')
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

/** 한 줄로 펴서 `max` 자에서 자른다(잘렸으면 「…」) */
export function shortText(s: string, max = 120): { text: string; cut: boolean } {
	const flat = s.replace(/\s+/g, ' ').trim();
	if (flat.length <= max) return { text: flat, cut: false };
	return { text: `${flat.slice(0, max).trimEnd()}…`, cut: true };
}

// ── 팩 요약 · 보유 집계 ──────────────────────────────────────

const tierRank = (t: number | null) => (t === null ? 99 : t);

export interface PackSummary {
	/** 집을 수 있는 기프트(보유 · 합성 결과물 빼고) */
	pickable: number;
	total: number;
	/** 키워드별 수 — 덱 키워드 먼저, 그다음 많은 순 · 이름 순 */
	keywords: Array<{ name: string; count: number; deck: boolean }>;
	/** 등급별 수 — 낮은 등급부터, EX 끝 */
	tiers: Array<{ label: string; count: number }>;
}

/** 키워드 순서 — 덱 키워드 먼저, 그다음 많은 순 · 이름 순 */
function keywordOrder(gifts: readonly GiftCard[]): string[] {
	const count = new Map<string, { n: number; deck: boolean }>();
	for (const g of gifts) {
		const c = count.get(g.keyword) ?? { n: 0, deck: false };
		c.n++;
		if (g.deck) c.deck = true;
		count.set(g.keyword, c);
	}
	return [...count.entries()]
		.sort(([an, a], [bn, b]) => Number(b.deck) - Number(a.deck) || b.n - a.n || an.localeCompare(bn, 'ko'))
		.map(([name]) => name);
}

/** 팩 카드 한 줄 요약 — 집을 수 있는 기프트만 센다 */
export function packSummary(gifts: readonly GiftCard[]): PackSummary {
	const pickable = gifts.filter((g) => !g.held && !g.fusion);
	const order = keywordOrder(pickable);
	const keywords = order.map((name) => ({
		name,
		count: pickable.filter((g) => g.keyword === name).length,
		deck: pickable.some((g) => g.keyword === name && g.deck),
	}));
	const tierSet = [...new Set(pickable.map((g) => g.tier))].sort((a, b) => tierRank(a) - tierRank(b));
	const tiers = tierSet.map((t) => ({
		label: t === null ? 'EX' : `${t}등급`,
		count: pickable.filter((g) => g.tier === t).length,
	}));
	return { pickable: pickable.length, total: gifts.length, keywords, tiers };
}

/** 펼친 풀의 순서 — 키워드(덱 키워드 먼저 · 요약과 같은 순) → 등급 높은 순 → 이름. 못 집는 것은 끝 */
export function sortPool(gifts: readonly GiftCard[]): GiftCard[] {
	const order = keywordOrder(gifts.filter((g) => !g.held && !g.fusion));
	const kw = (g: GiftCard) => {
		const i = order.indexOf(g.keyword);
		return i === -1 ? order.length : i;
	};
	const off = (g: GiftCard) => Number(!!g.held || !!g.fusion);
	return [...gifts].sort(
		(a, b) => off(a) - off(b) || kw(a) - kw(b) || tierRank(b.tier) - tierRank(a.tier) || a.name.localeCompare(b.name, 'ko'),
	);
}

/** 보유 중 덱 키워드별 수 — 「진동 기프트 6」. 덱 키워드 순서 그대로, 0 도 낸다 */
export function keywordTally(held: readonly GiftCard[], deckKeywords: readonly string[]): Array<{ name: string; count: number }> {
	return deckKeywords.map((name) => ({ name, count: held.filter((g) => g.keyword === name).length }));
}

// ── 이유 · 비교 ──────────────────────────────────────────────

/** 한 층의 이유에 새 이유를 잇는다 — 시작 · 팩 · 보상 회마다 적어도 앞 것을 덮지 않는다 */
export function appendNote(prev: string | undefined, next: string | undefined): string | undefined {
	const n = next?.trim();
	if (!n) return prev;
	return prev ? `${prev} / ${n}` : n;
}

/** 팩 일치 — 옛 저장은 후보가 없던 층도 boolean 이었다. 후보가 없으면 null 로 본다 */
export function packMatchOf(f: FloorCompare): boolean | null {
	return f.offeredPacks.length === 0 ? null : f.packMatch;
}

/** 어긋난 자리 한 줄 목록 — 「시작 기프트」 · 「3층 팩」 · 「5층 보상 2」 */
export function mismatches(c: Pick<Comparison, 'floors'>): string[] {
	const out: string[] = [];
	for (const f of c.floors) {
		if (packMatchOf(f) === false) out.push(`${f.floor}층 팩`);
		for (const r of f.gifts) {
			if (r.match === false) out.push(f.floor === 0 ? '시작 기프트' : `${f.floor}층 보상 ${r.round + 1}`);
		}
	}
	return out;
}
