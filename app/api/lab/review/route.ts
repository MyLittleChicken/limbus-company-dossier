import * as z from 'zod';
import { allDeckSpecs, buildDeck, type DeckResult } from '@/lib/run/deck';
import { labEnabled } from '@/lib/lab-gate';
import { KEYWORD_KO, RULES } from '@/lib/run/rules';
import {
	answersSchema,
	DECISION_ITEMS,
	deckRows,
	emptyPacks,
	evidenceLines,
	gateSettled,
	gatePairs,
	nameTables,
	playRows,
	readAnswers,
	readSimRun,
	RULE_ITEMS,
	simReady,
	writeAnswers,
	type ReviewData,
} from '@/lib/run/review';
import { loadSourceLines } from '@/lib/run/review-source';
import { canonical } from '@/lib/db-canonical';
import { loadWorld, type World } from '@/lib/run/world';

/**
 * `/api/lab/review` — 확인 화면의 API. **개발 전용**이고 프로덕션이면 404 다.
 *
 *   { op: 'load' }                 확인 항목 · 근거 · 덱 · B 현황 · 저장된 답
 *   { op: 'run', deckKey, seed }   A 기록 한 벌(`var/sim/<seed>/<key>.json`)
 *   { op: 'save', answers }        답 통째 → `var/review/answers.json`
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let world: Promise<{ world: World; decks: DeckResult[] }> | null = null;

function load() {
	world ??= loadWorld().then((w) => ({ world: w, decks: allDeckSpecs().map((k) => buildDeck(w, k)) }));
	world.catch(() => {
		world = null;
	});
	return world;
}

const body = z.discriminatedUnion('op', [
	z.object({ op: z.literal('load') }),
	z.object({ op: z.literal('run'), deckKey: z.string(), seed: z.number().int() }),
	z.object({ op: z.literal('save'), answers: answersSchema }),
]);

const notFoundResponse = () => Response.json({ error: 'Not found' }, { status: 404 });

async function reviewData(root: string): Promise<ReviewData> {
	const { world: w, decks } = await load();
	const pairs = gatePairs(decks);
	const ids = [...new Set(pairs.map((p) => p.identityId))];
	const sources = await loadSourceLines(ids);
	const listed = new Set(
		(await canonical.identityKeyword.findMany({ where: { identityId: { in: ids } }, select: { identityId: true, keywordId: true } })).map(
			(r) => `${r.identityId}|${r.keywordId.toUpperCase()}`,
		),
	);
	const gates = pairs.map((p) => {
		const row = {
			...p,
			keywordKo: KEYWORD_KO[p.keyword],
			evidence: evidenceLines(sources.get(p.identityId) ?? [], p.keyword),
			gameList: listed.has(`${p.identityId}|${p.keyword}`),
		};
		return { ...row, settled: gateSettled(row) };
	});
	// 물어야 할 것(근거가 모자란 것)부터
	gates.sort((a, b) => Number(a.settled) - Number(b.settled));
	return {
		rules: RULE_ITEMS,
		decisions: DECISION_ITEMS,
		gates,
		emptyPacks: emptyPacks(w),
		decks: deckRows(decks),
		seeds: [...RULES.seeds],
		floors: w.floors,
		plays: playRows(root, decks, RULES.seeds),
		simReady: simReady(root),
		...nameTables(w),
	};
}

export async function POST(request: Request): Promise<Response> {
	if (!labEnabled()) return notFoundResponse();
	let raw: unknown;
	try {
		raw = await request.json();
	} catch {
		return Response.json({ error: 'JSON 이 아니다' }, { status: 400 });
	}
	const parsed = body.safeParse(raw);
	if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? '모양이 다르다' }, { status: 400 });
	const root = process.cwd();
	try {
		const req = parsed.data;
		if (req.op === 'load') return Response.json({ data: await reviewData(root), answers: readAnswers(root) });
		if (req.op === 'run') {
			const run = readSimRun(root, req.deckKey, req.seed);
			return run ? Response.json({ run }) : Response.json({ error: 'A 기록이 없다 — npm run sim:run' }, { status: 404 });
		}
		writeAnswers(root, req.answers, new Date());
		return Response.json({ ok: true, savedAt: new Date().toISOString() });
	} catch (e) {
		return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
	}
}

export function GET(): Response {
	return labEnabled() ? Response.json({ error: 'POST 만 받는다' }, { status: 405 }) : notFoundResponse();
}
