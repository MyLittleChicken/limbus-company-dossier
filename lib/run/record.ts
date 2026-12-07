/**
 * 런 기록을 마크다운으로 — 사람(전문가)이 자기 플레이와 견주어 읽는 문서다.
 *
 * 머리(덱 · 시드 · 난이도) → 편성 표(12행) → 층별 선택 표 → 끝 요약(보유 기프트).
 * 같은 기록이면 같은 글자다 — 시각 · 환경에 달린 것을 넣지 않는다.
 */
import type { Deck, DeckResult } from './deck';
import { giftName, keywordKo, tierKo } from './rank';
import { KEYWORD_KO, RULES } from './rules';
import type { FloorStep, RunRecord } from './run';
import type { World } from './world';

const ROLE_KO: Record<Deck['slots'][number]['role'], string> = { gate: '게이트', free: '자유', backup: '대기' };

/** 표 칸 — 세로줄과 줄바꿈을 막는다 */
function cell(s: string): string {
	return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function row(cells: string[]): string {
	return `| ${cells.map(cell).join(' | ')} |`;
}

const f2 = (x: number) => x.toFixed(2);

function packWhy(s: FloorStep): string {
	if (s.chosenPack === null) return s.note ?? '—';
	return s.packRanking.find((p) => p.packId === s.chosenPack)?.why.join(' · ') ?? '—';
}

function giftWhy(s: FloorStep): string {
	if (s.chosenPack === null) return '—';
	if (s.chosenGift === null) return s.note ?? '—';
	return s.giftRanking.find((g) => g.giftId === s.chosenGift)?.why.join(' · ') ?? '—';
}

export function runToMarkdown(world: World, deck: Deck, run: RunRecord): string {
	const out: string[] = [];
	const who = run.kind === 'A' ? '엔진 기록 A' : '사람 기록 B';
	out.push(`# ${deck.label} — 시드 ${run.seed} · ${run.difficulty} · ${who}`);
	out.push('');
	out.push(
		`게이트: ${deck.keywords.map((k) => `${KEYWORD_KO[k]} ${deck.gate[k] ?? 0}/${RULES.fieldSize}`).join(' · ')} · 층 ${run.steps.length}`,
	);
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
	out.push(row(['층', '팩 후보(점수)', '고른 팩', '왜', '기프트 후보(점수)', '고른 기프트', '왜', '보유 수']));
	out.push(row(['---', '---', '---', '---', '---', '---', '---', '---']));
	for (const s of run.steps) {
		const packs = s.packRanking.length > 0 ? s.packRanking.map((p) => `${p.name} ${f2(p.score)}`).join('<br>') : '—';
		const gifts =
			s.giftRanking.length > 0
				? s.giftRanking.map((g) => `${g.name} ${f2(g.score)}`).join('<br>')
				: '—';
		out.push(
			row([
				String(s.floor),
				packs,
				s.chosenPack === null ? '—' : (world.packNames.get(s.chosenPack) ?? s.chosenPack),
				packWhy(s),
				gifts,
				s.chosenGift === null ? '—' : giftName(world, s.chosenGift),
				giftWhy(s),
				String(s.heldAfter.length),
			]),
		);
	}
	out.push('');

	// 끝 — 얻은 순서대로
	const last = run.steps.at(-1)?.heldAfter ?? [];
	const gotAt = new Map<string, number>();
	for (const s of run.steps) if (s.chosenGift !== null) gotAt.set(s.chosenGift, s.floor);
	const own = (id: string) => {
		const kw = world.gifts.get(id)?.keywordId ?? null;
		return deck.keywords.some((k) => kw?.toUpperCase() === k);
	};
	out.push('## 끝 — 보유 기프트');
	out.push('');
	out.push(`${last.length}개 · 덱 키워드 ${last.filter(own).length}개`);
	out.push('');
	out.push(row(['#', '기프트', '키워드', '등급', '얻은 층']));
	out.push(row(['---', '---', '---', '---', '---']));
	last.forEach((id, n) => {
		const g = world.gifts.get(id);
		out.push(
			row([
				String(n + 1),
				giftName(world, id),
				keywordKo(g?.keywordId ?? null),
				tierKo(g?.tier ?? null),
				String(gotAt.get(id) ?? '—'),
			]),
		);
	});
	out.push('');
	return out.join('\n');
}

/** 28덱 목차 — 덱마다 시드별 기록 링크. 못 짜는 덱은 까닭을 적는다 */
export function indexMarkdown(results: DeckResult[], runs: RunRecord[]): string {
	const seeds = [...new Set(runs.map((r) => r.seed))].sort((a, b) => a - b);
	const cols = seeds.length > 0 ? seeds : [...RULES.seeds];
	const byKey = new Map(runs.map((r) => [`${r.deckKey}|${r.seed}`, r]));
	const out: string[] = [];
	out.push('# 엔진 시뮬레이션 기록 A');
	out.push('');
	out.push(`덱 ${results.length} · 시드 ${cols.join(', ')} · ${RULES.difficulty}. 칸은 「보유 수 · 덱 키워드 수」다.`);
	out.push('');
	out.push('## 덱');
	out.push('');
	out.push(row(['덱', '게이트', ...cols.map((s) => `시드 ${s}`)]));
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
					const last = r.steps.at(-1)?.heldAfter.length ?? 0;
					const fit = r.steps
						.flatMap((st) => st.giftRanking.filter((g) => g.giftId === st.chosenGift))
						.filter((g) => d.keywords.some((k) => g.keywordId?.toUpperCase() === k)).length;
					return `[${last} · ${fit}](${s}/${d.key}.md)`;
				}),
			]),
		);
	}
	out.push('');
	return out.join('\n');
}
