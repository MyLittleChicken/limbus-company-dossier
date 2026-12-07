/**
 * 실험실(`/lab/**`, `/api/lab/**`) 문 — **개발 전용**이다. 프로덕션이면 404.
 *
 * proxy 가 부르므로 의존이 없어야 한다(엔진 · DB 를 끌어오지 않는다).
 */
type Env = Record<string, string | undefined>;

/** 프로덕션이면 꺼짐 — proxy · 화면 · API 가 같은 판정을 쓴다 */
export function labEnabled(env: Env = process.env): boolean {
	return env.NODE_ENV !== 'production';
}

/** `/ko/lab` · `/en/lab/play` · `/api/lab/play` … */
export function isLabPath(pathname: string): boolean {
	return /^\/(?:api|[^/]+)\/lab(?:\/|$)/.test(pathname);
}
