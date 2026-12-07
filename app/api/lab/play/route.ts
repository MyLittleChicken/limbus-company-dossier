import { allDeckSpecs, buildDeck } from '@/lib/run/deck';
import { labEnabled } from '@/lib/lab-gate';
import { handlePlay, type PlayContext } from '@/lib/run/play-api';
import { engineSourceHash } from '@/lib/run/play-meta';
import { loadWorld } from '@/lib/run/world';

/**
 * `/api/lab/play` — B 플레이 클라이언트의 API. **개발 전용**이고 프로덕션이면 404 다.
 * 몸통은 `lib/run/play-api.ts`.
 *
 * 세계와 덱 28 은 처음 한 번만 읽어 모듈에 둔다(개발 서버가 살아 있는 동안). 실패하면 다음
 * 요청에서 다시 읽는다.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let context: Promise<PlayContext> | null = null;

function load(): Promise<PlayContext> {
	context ??= loadWorld().then((world) => ({
		world,
		decks: allDeckSpecs().map((k) => buildDeck(world, k)),
		root: process.cwd(),
		now: () => new Date(),
		// 저장 meta — 개발 서버가 뜬 뒤 엔진 소스를 고쳐도 세계와 함께 다시 읽을 때까지는 그때 값이다
		engineHash: engineSourceHash(process.cwd()),
	}));
	context.catch(() => {
		context = null;
	});
	return context;
}

const notFoundResponse = () => Response.json({ error: 'Not found' }, { status: 404 });

export async function POST(request: Request): Promise<Response> {
	if (!labEnabled()) return notFoundResponse();
	let raw: unknown;
	try {
		raw = await request.json();
	} catch {
		return Response.json({ error: 'JSON 이 아니다' }, { status: 400 });
	}
	const { status, body } = await handlePlay(raw, await load());
	return Response.json(body, { status });
}

export function GET(): Response {
	return labEnabled() ? Response.json({ error: 'POST 만 받는다' }, { status: 405 }) : notFoundResponse();
}
