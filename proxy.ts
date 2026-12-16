import { NextResponse, type NextRequest } from 'next/server';
import { DOCUMENT_PATH_HEADER } from './lib/locale';
import { isLabPath, labEnabled } from './lib/lab-gate';

/** Carry the real document path to the server root layout, including document 404s. */
export function proxy(request: NextRequest) {
	// 실험실은 개발 전용. 화면의 notFound() 는 [locale]/loading 이 먼저 스트리밍을 열어 상태가 200 으로
	// 나가므로, 상태 404 는 여기서 낸다(라우트 쪽 판정은 그대로 둔다 — 두 겹)
	if (!labEnabled() && isLabPath(request.nextUrl.pathname)) {
		return new NextResponse('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
	}
	const requestHeaders = new Headers(request.headers);
	requestHeaders.set(DOCUMENT_PATH_HEADER, request.nextUrl.pathname);
	return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
	// Do not exclude arbitrary dotted paths: /en/missing.html is still a document.
	// No public files currently exist; only actual serving namespaces bypass this proxy.
	// /mcp is the MCP endpoint (JSON-RPC over HTTP), not a document.
	matcher: ['/((?!media(?:/|$)|_next(?:/|$)|mcp(?:/|$)).*)'],
};
