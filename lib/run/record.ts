/**
 * 런 기록을 마크다운으로 — 사람(전문가)이 자기 플레이와 견주어 읽는 문서다.
 *
 * 머리(덱 · 시드 · 난이도) → 편성 표(12행) → 층별 선택 표 → 끝 요약(보유 기프트).
 * 같은 기록이면 같은 글자다 — 시각 · 환경에 달린 것을 넣지 않는다.
 */
import type { Deck, DeckResult } from './deck';
import { giftName, keywordKo, tierKo } from './rank';
import { KEYWORD_KO, RULES, RULES_NOTE, configLabel } from './rules';
import type { FloorStep, RunRecord } from './run';
import type { World } from './world';

const ROLE_KO: Record<Deck['slots'][number]['role'], string> = { gate: '키워드 담당', free: '자유', backup: '대기' };

/** 표 칸 — 세로줄과 줄바꿈을 막는다 */
function cell(s: string): string {
	return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function row(cells: string[]): string {
	return `| ${cells.map(cell).join(' | ')} |`;
}

const f2 = (x: number) => x.toFixed(2);

/** 기프트의 키워드 · 등급 — 합성 결과물은 팩 밖이라 따로 찾는다 */
function giftMeta(world: World, id: string): { keywordId: string | null; tier: number | null } {
	const g = world.gifts.get(id);
	if (g) return { keywordId: g.keywordId, tier: g.tier };
	return { keywordId: world.resultKeyword.get(id) ?? null, tier: world.resultTier.get(id) ?? null };
}

function isOwn(world: World, deck: Deck, id: string): boolean {
	const kw = giftMeta(world, id).keywordId?.toUpperCase();
	return deck.keywords.some((k) => kw === k);
}

/** 층별 표의 행들 — 은총으로 받음 · 팩 · 보상 회마다 · 상점(보스 보상 직전) 합성마다 한 행. 보유 수는 그 행을 마친 뒤 */
function floorRows(world: World, s: FloorStep, heldBefore: number): string[][] {
	const rows: string[][] = [];
	const f = String(s.floor);
	let held = heldBefore;
	if (s.granted?.length) {
		held += s.granted.length;
		rows.push([f, '받음(은총)', '—', s.granted.map((id) => giftName(world, id)).join(', '), '은총 효과로 받음', String(held)]);
	}
	if (s.floor > 0) {
		const packs =
			s.packRanking.length > 0
				? s.packRanking.map((p) => `${p.name} ${p.noData ? '기프트 데이터 없음(미수집)' : f2(p.score)}`).join('<br>')
				: '—';
		const why =
			s.chosenPack === null
				? (s.note ?? '—')
				: (s.packRanking.find((p) => p.packId === s.chosenPack)?.why.join(' · ') ?? '—');
		rows.push([f, '팩', packs, s.chosenPack === null ? '—' : (world.packNames.get(s.chosenPack) ?? s.chosenPack), why, String(held)]);
	}
	const shopRows = (): void => {
		if (!s.shop) return;
		if (s.shop.length === 0) {
			rows.push([f, '상점', '—', '—', '합성할 레시피 없음', String(held)]);
			return;
		}
		for (const x of s.shop) {
			held += 1 - x.consumed.length;
			rows.push([f, '상점 합성', '—', giftName(world, x.resultId), `재료가 다 모여 합성 — ${x.consumed.map((m) => giftName(world, m)).join(' + ')} 소모(다시 안 나온다)`, String(held)]);
		}
	};
	let shopped = false;
	s.gifts.forEach((r, n) => {
		if (r.kind === 'boss' && !shopped) {
			shopRows();
			shopped = true;
		}
		const stage = STAGE_KO[r.kind] ?? `보상 ${n + 1}`;
		const offered = r.ranking.length > 0 ? r.ranking.map((g) => `${g.name} ${f2(g.score)}`).join('<br>') : '—';
		const why = r.chosen === null ? (r.note ?? '—') : (r.ranking.find((g) => g.giftId === r.chosen)?.why.join(' · ') ?? '—');
		if (r.chosen !== null) held += 1;
		rows.push([f, r.kind === 'reward' ? `보상 ${n + 1}` : stage, offered, r.chosen === null ? '—' : giftName(world, r.chosen), why, String(held)]);
	});
	if (!shopped) shopRows();
	return rows;
}

const STAGE_KO: Record<string, string> = { start: '시작 기프트', tier3: '3등급 고르기(은총)', reward: '보상', boss: '보스 보상' };

export function runToMarkdown(world: World, deck: Deck, run: RunRecord): string {
	const out: string[] = [];
	const who = run.kind === 'A' ? '엔진 기록 A' : '사람 기록 B';
	out.push(`# ${deck.label} — 시드 ${run.seed} · ${run.difficulty} · ${who}`);
	out.push('');
	const last = run.steps.at(-1)?.floor ?? 0;
	out.push(
		`키워드 인격(출격 7명 중): ${deck.keywords.map((k) => `${KEYWORD_KO[k]} ${deck.gate[k] ?? 0}/${RULES.fieldSize}`).join(' · ')} · 0–${last}층(0층은 시작 기프트)`,
	);
	out.push('');
	out.push(`> ${RULES_NOTE}`);
	out.push('');
	out.push(`설정: ${configLabel(run.config)}`);
	out.push('');

	out.push('## 편성');
	out.push('');
	out.push(row(['순서', '인격', '역할', '부여', '체급', 'note']));
	out.push(row(['---', '---', '---', '---', '---', '---']));
	deck.slots.forEach((s, n) => {
		out.push(
			row([
				String(n + 1),
				s.name,
				ROLE_KO[s.role],
				s.grants.length > 0 ? s.grants.map((k) => KEYWORD_KO[k]).join('/') : '—',
				String(s.strength),
				s.note,
			]),
		);
	});
	out.push('');

	out.push('## 층별 선택');
	out.push('');
	out.push(row(['층', '단계', '후보(점수)', '고른 것', '왜', '보유 수']));
	out.push(row(['---', '---', '---', '---', '---', '---']));
	let before = 0;
	for (const s of run.steps) {
		for (const r of floorRows(world, s, before)) out.push(row(r));
		before = s.heldAfter.length;
	}
	out.push('');

	// 끝 — 얻은 순서대로
	const held = run.steps.at(-1)?.heldAfter ?? [];
	const gotAt = new Map<string, string>();
	for (const s of run.steps) {
		for (const id of s.granted ?? []) gotAt.set(id, `${s.floor === 0 ? '시작' : `${s.floor}층`} 은총`);
		for (const r of s.gifts) if (r.chosen !== null) gotAt.set(r.chosen, s.floor === 0 ? '시작' : `${s.floor}층`);
		for (const x of s.shop ?? []) gotAt.set(x.resultId, `${s.floor}층 상점 합성`);
	}
	const fusedCount = run.steps.flatMap((s) => s.shop ?? []).length;
	out.push('## 끝 — 보유 기프트');
	out.push('');
	out.push(`${held.length}개 · 덱 키워드 ${held.filter((id) => isOwn(world, deck, id)).length}개 · 합성 ${fusedCount}회`);
	out.push('');
	out.push(row(['#', '기프트', '키워드', '등급', '얻은 곳']));
	out.push(row(['---', '---', '---', '---', '---']));
	held.forEach((id, n) => {
		const g = giftMeta(world, id);
		out.push(row([String(n + 1), giftName(world, id), keywordKo(g.keywordId), tierKo(g.tier), gotAt.get(id) ?? '—']));
	});
	out.push('');
	return out.join('\n');
}

/** 28덱 목차 — 덱마다 시드별 기록 링크. 못 짜는 덱은 까닭을 적는다 */
export function indexMarkdown(world: World, results: DeckResult[], runs: RunRecord[]): string {
	const seeds = [...new Set(runs.map((r) => r.seed))].sort((a, b) => a - b);
	const cols = seeds.length > 0 ? seeds : [...RULES.seeds];
	const byKey = new Map(runs.map((r) => [`${r.deckKey}|${r.seed}`, r]));
	const out: string[] = [];
	out.push('# 엔진 시뮬레이션 기록 A');
	out.push('');
	out.push(`덱 ${results.length} · 시드 ${cols.join(', ')} · ${RULES.difficulty}. 칸은 끝 보유의 「보유 수 · 덱 키워드 수」다.`);
	out.push('');
	out.push(`> ${RULES_NOTE}`);
	out.push('');
	out.push('## 덱');
	out.push('');
	out.push(row(['덱', '키워드 인격(출격 7명 중)', ...cols.map((s) => `시드 ${s}`)]));
	out.push(row(['---', '---', ...cols.map(() => '---')]));
	for (const d of results) {
		if ('infeasible' in d) {
			out.push(row([d.label, `불가 — ${d.reason}`, ...cols.map(() => '—')]));
			continue;
		}
		const gate = d.keywords.map((k) => `${KEYWORD_KO[k]} ${d.gate[k] ?? 0}`).join(' · ');
		out.push(
			row([
				d.label,
				gate,
				...cols.map((s) => {
					const r = byKey.get(`${d.key}|${s}`);
					if (!r) return '—';
					const held = r.steps.at(-1)?.heldAfter ?? [];
					const own = held.filter((id) => isOwn(world, d, id)).length;
					return `[${held.length} · ${own}](${s}/${d.key}.md)`;
				}),
			]),
		);
	}
	out.push('');
	return out.join('\n');
}
