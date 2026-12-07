'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Comparison, FloorCompare, PlayChoice } from '@/lib/run/compare';
import type { GiftCard } from '@/lib/run/play-api';
import { Nothing, Panel } from './ui';
import css from './lab-play.module.css';

/**
 * B 플레이 클라이언트(`/lab/play`). 몸통은 `/api/lab/play` 가 무상태로 판정한다 — 여기서는
 * 지금까지의 선택을 들고 있다가 매번 통째로 보낸다.
 *
 * **진행은 `localStorage['lab-play:<덱>:<시드>']` 에 남는다.** 새로 고쳐도, 덱을 바꿨다 돌아와도
 * 그 자리에서 이어진다. 지우는 것은 「처음부터」 버튼뿐이다.
 *
 * **플레이 중에는 엔진 순위를 받지도 않는다**(API 가 안 낸다). 저장한 뒤에만 비교 표로 본다.
 */

interface DeckInfo {
	key: string;
	label: string;
	infeasible?: true;
	reason?: string;
	gate?: string;
	slots?: Array<{ name: string; role: string; grants: string[]; strength: number }>;
}

interface PackOffer {
	id: string;
	name: string;
	gifts: GiftCard[];
}

interface NextView {
	/** 0 은 시작 기프트 */
	floor: number;
	floors: number;
	done: boolean;
	stage?: 'start' | 'pack' | 'gift';
	/** 보상 단계의 회(0부터) */
	round?: number;
	/** 층당 보상 회 수 */
	rounds: number;
	held: GiftCard[];
	offeredPacks?: PackOffer[];
	pack?: { id: string; name: string };
	offeredGifts?: GiftCard[];
}

interface Saved {
	path: string;
	comparison: Comparison;
	names: Record<string, string>;
}

/** 한 덱 · 시드의 진행. `choices[n]` 이 n 층(0 은 시작 기프트)이고, `gifts` 는 보상 회 순서다 */
interface Stored {
	choices: PlayChoice[];
	/** 고르는 중(아직 다음 층으로 안 넘긴) 기프트와 이유 */
	draft?: { gift?: string; note?: string };
	saved?: Saved;
}

const LAST = 'lab-play:last';
// 런 모형이 바뀌어(0층 · 층당 보상 3회) 옛 진행과 꼴이 다르다 — 키를 갈아 옛 것을 읽지 않는다
const storeKey = (deck: string, seed: number) => `lab-play2:${deck}:${seed}`;

function readStored(key: string): Stored {
	try {
		const raw = localStorage.getItem(key);
		if (raw) {
			const v = JSON.parse(raw) as Stored;
			if (Array.isArray(v.choices)) return v;
		}
	} catch {
		// 깨진 값은 없는 것으로 본다(지우지는 않는다 — 지우는 것은 「처음부터」뿐)
	}
	return { choices: [] };
}

async function api<T>(body: unknown): Promise<T> {
	const res = await fetch('/api/lab/play', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	const json = (await res.json()) as T & { error?: string };
	if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
	return json;
}

export function LabPlay() {
	const [decks, setDecks] = useState<DeckInfo[] | null>(null);
	const [seeds, setSeeds] = useState<number[]>([1, 2, 3]);
	const [pick, setPick] = useState<{ deck: string; seed: number } | null>(null);
	const [play, setPlay] = useState<{ key: string; data: Stored } | null>(null);
	const [view, setView] = useState<NextView | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	// 덱 목록 · 마지막으로 연 덱
	useEffect(() => {
		api<{ decks: DeckInfo[]; seeds: number[] }>({ op: 'decks' })
			.then((r) => {
				setDecks(r.decks);
				setSeeds(r.seeds);
				let last: { deck: string; seed: number } | null = null;
				try {
					last = JSON.parse(localStorage.getItem(LAST) ?? 'null');
				} catch {
					last = null;
				}
				const ok = (k: string) => r.decks.some((d) => d.key === k && !d.infeasible);
				setPick(last && ok(last.deck) && r.seeds.includes(last.seed) ? last : { deck: ok('VIBRATION') ? 'VIBRATION' : r.decks.find((d) => !d.infeasible)!.key, seed: r.seeds[0]! });
			})
			.catch((e: Error) => setError(e.message));
	}, []);

	// 덱 · 시드를 바꾸면 그 진행을 읽어 온다
	useEffect(() => {
		if (!pick) return;
		localStorage.setItem(LAST, JSON.stringify(pick));
		const key = storeKey(pick.deck, pick.seed);
		setView(null);
		setPlay({ key, data: readStored(key) });
	}, [pick]);

	// 진행을 남긴다 — 빈 진행은 쓰지 않는다(「처음부터」가 지운 자리를 다시 채우지 않게)
	useEffect(() => {
		if (!play) return;
		const d = play.data;
		if (d.choices.length === 0 && !d.draft && !d.saved) return;
		localStorage.setItem(play.key, JSON.stringify(d));
	}, [play]);

	// 선택이 바뀌면 지금 층을 묻는다
	const choicesJson = play ? JSON.stringify(play.data.choices) : null;
	useEffect(() => {
		if (!pick || !play || choicesJson === null || play.key !== storeKey(pick.deck, pick.seed)) return;
		let live = true;
		setBusy(true);
		api<NextView>({ op: 'next', deckKey: pick.deck, seed: pick.seed, choices: JSON.parse(choicesJson) })
			.then((v) => {
				if (live) {
					setView(v);
					setError(null);
				}
			})
			.catch((e: Error) => live && setError(e.message))
			.finally(() => live && setBusy(false));
		return () => {
			live = false;
		};
		// play.key · choicesJson 이 바뀔 때만 — draft 를 고칠 때마다 묻지 않는다
	}, [pick, play?.key, choicesJson]);

	const update = useCallback((f: (d: Stored) => Stored) => {
		setPlay((p) => (p ? { ...p, data: f(p.data) } : p));
	}, []);

	const pickPack = (id: string) => update((d) => ({ choices: [...d.choices, { pack: id }] }));
	/** 한 걸음 되돌리기 — 이 층의 보상을 하나 지우거나, 보상이 없으면 팩을 지운다 */
	const undoStep = () =>
		update((d) => {
			const last = d.choices.at(-1);
			if (last?.gifts && last.gifts.length > 0) {
				return { choices: [...d.choices.slice(0, -1), { ...last, gifts: last.gifts.slice(0, -1) }] };
			}
			return { choices: d.choices.slice(0, -1) };
		});
	const selectGift = (id: string) => update((d) => ({ ...d, draft: { ...d.draft, gift: id } }));
	const setNote = (note: string) => update((d) => ({ ...d, draft: { ...d.draft, note } }));

	/** 이 층을 마치고 다음 층으로 */
	const commit = () => {
		if (!view) return;
		update((d) => {
			const note = d.draft?.note?.trim();
			const withNote = (c: PlayChoice): PlayChoice => (note ? { ...c, note } : c);
			const gift = d.draft?.gift ?? null;
			if (view.stage === 'start') return { choices: [withNote({ pack: null, gifts: [gift] })] };
			if (view.stage === 'gift') {
				const last = d.choices.at(-1)!;
				return { choices: [...d.choices.slice(0, -1), withNote({ ...last, gifts: [...(last.gifts ?? []), gift] })] };
			}
			// 팩 후보가 없던 층
			return { choices: [...d.choices, withNote({ pack: null })] };
		});
	};

	const save = async () => {
		if (!pick || !play) return;
		setBusy(true);
		try {
			const r = await api<Saved>({ op: 'save', deckKey: pick.deck, seed: pick.seed, choices: play.data.choices });
			update((d) => ({ ...d, saved: r }));
			setError(null);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	};

	const restart = () => {
		if (!play) return;
		if (!window.confirm('이 덱 · 시드의 진행과 비교를 지우고 1층부터 다시 한다.')) return;
		localStorage.removeItem(play.key);
		setView(null);
		setPlay({ key: play.key, data: { choices: [] } });
	};

	if (!decks || !pick) {
		return error ? <Nothing kind="missing">{error}</Nothing> : <p className="emptied">덱을 불러오는 중…</p>;
	}
	const deck = decks.find((d) => d.key === pick.deck)!;
	const data = play?.data;
	const draft = data?.draft;

	return (
		<div className={css.root}>
			<div className="filters">
				<label className={css.field}>
					<span>덱</span>
					<select value={pick.deck} onChange={(e) => setPick({ ...pick, deck: e.target.value })}>
						{decks.map((d) => (
							<option key={d.key} value={d.key} disabled={!!d.infeasible}>
								{d.label}
								{d.infeasible ? ' — 짤 수 없음' : ''}
							</option>
						))}
					</select>
				</label>
				<span className={css.field}>
					<span>시드</span>
					{seeds.map((s) => (
						<button key={s} type="button" className="chip" aria-pressed={s === pick.seed} onClick={() => setPick({ ...pick, seed: s })}>
							{s}
						</button>
					))}
				</span>
				<span className={css.spacer} />
				{view ? (
					<span className="tag">
						{view.done ? `${view.floors}층 끝` : view.floor === 0 ? '시작 기프트' : `${view.floor} / ${view.floors}층`}
					</span>
				) : null}
				<button type="button" className="chip" onClick={restart} disabled={!data || (data.choices.length === 0 && !data.saved)}>
					처음부터
				</button>
			</div>

			{error ? (
				<p className={css.error} role="alert">
					{error}
				</p>
			) : null}

			<div className="grid2">
				<div>
					{!view ? (
						<p className="emptied">{busy ? '불러오는 중…' : ''}</p>
					) : view.done ? (
						data?.saved ? (
							<ComparisonView saved={data.saved} />
						) : (
							<Panel title="15층을 마쳤다" hint={`선택 ${data?.choices.length ?? 0}층`}>
								<p>저장하면 같은 덱 · 시드의 엔진 판단과 층마다 견준다. 파일은 <code>var/play/{pick.seed}/</code> 에 남는다.</p>
								<button type="button" className="ui-button ui-primary" onClick={() => void save()} disabled={busy}>
									저장하고 비교 보기
								</button>
							</Panel>
						)
					) : view.offeredGifts ? (
						<Panel
							title={
								view.stage === 'start'
									? '시작 기프트 — 덱 키워드 최저 등급 중 하나'
									: `${view.floor}층 — ${view.pack?.name ?? ''} 보상 ${(view.round ?? 0) + 1}/${view.rounds}`
							}
							hint={`후보 ${view.offeredGifts.length}`}
						>
							{(view.offeredGifts?.length ?? 0) === 0 ? (
								<Nothing kind="absent">기프트 후보 없음</Nothing>
							) : (
								<div className={css.cards}>
									{view.offeredGifts!.map((g) => (
										<button
											key={g.id}
											type="button"
											className={`card ${css.giftCard}`}
											aria-pressed={draft?.gift === g.id}
											onClick={() => selectGift(g.id)}
										>
											<strong>{g.name}</strong>
											<span className="card-meta">{g.label}</span>
										</button>
									))}
								</div>
							)}
							<label className={css.note}>
								<span>이유(선택)</span>
								<input
									className="srch"
									type="text"
									maxLength={200}
									value={draft?.note ?? ''}
									placeholder="이 팩 · 기프트를 고른 까닭 한 줄"
									onChange={(e) => setNote(e.target.value)}
									onKeyDown={(e) => {
										if (e.key === 'Enter' && (draft?.gift || (view.offeredGifts?.length ?? 0) === 0)) commit();
									}}
								/>
							</label>
							<div className={css.actions}>
								{view.stage === 'gift' ? (
									<button type="button" className="chip" onClick={undoStep} disabled={busy}>
										{(view.round ?? 0) === 0 ? '← 팩 다시 고르기' : '← 이전 보상 다시 고르기'}
									</button>
								) : null}
								<button
									type="button"
									className="ui-button ui-primary"
									onClick={commit}
									disabled={busy || ((view.offeredGifts?.length ?? 0) > 0 && !draft?.gift)}
								>
									{view.floor === view.floors && (view.round ?? 0) === view.rounds - 1 ? '마치기' : '다음 →'}
								</button>
							</div>
						</Panel>
					) : (
						<Panel title={`${view.floor}층 — 팩 고르기`} hint={`후보 ${view.offeredPacks?.length ?? 0}`}>
							{(view.offeredPacks?.length ?? 0) === 0 ? (
								<>
									<Nothing kind="absent">후보 없음 — 이 층의 팩을 앞에서 전부 갔다.</Nothing>
									<div className={css.actions}>
										<button type="button" className="ui-button ui-primary" onClick={commit} disabled={busy}>
											다음 층 →
										</button>
									</div>
								</>
							) : (
								<div className={css.cards}>
									{view.offeredPacks!.map((p) => (
										<PackCard key={p.id} pack={p} onPick={() => pickPack(p.id)} disabled={busy} />
									))}
								</div>
							)}
						</Panel>
					)}
				</div>

				<aside>
					<Panel title="보유 기프트" hint={view ? view.held.length : undefined}>
						{!view || view.held.length === 0 ? (
							<Nothing kind="absent">아직 없음</Nothing>
						) : (
							<ol className={css.held}>
								{view.held.map((g) => (
									<li key={g.id}>
										{g.name} <span className="card-meta">{g.label}</span>
									</li>
								))}
							</ol>
						)}
					</Panel>
					<Panel title={`편성 ${deck.label}`} hint={deck.gate}>
						<ol className={css.slots}>
							{deck.slots?.map((s, n) => (
								<li key={s.name} data-backup={n >= 7 || undefined}>
									<span>{s.name}</span>
									<span className="card-meta">
										{s.role}
										{s.grants.length > 0 ? ` · ${s.grants.join('/')}` : ''} · 체급 {s.strength}
									</span>
								</li>
							))}
						</ol>
					</Panel>
				</aside>
			</div>
		</div>
	);
}

function PackCard({ pack, onPick, disabled }: { pack: PackOffer; onPick: () => void; disabled: boolean }) {
	const pickable = pack.gifts.filter((g) => !g.held && !g.fusion);
	return (
		<article className={`card ${css.packCard}`}>
			<strong>{pack.name}</strong>
			<span className="card-meta">
				집을 기프트 {pickable.length} / 전체 {pack.gifts.length}
			</span>
			<details className={css.pool}>
				<summary>기프트 풀 펼쳐 보기</summary>
				<ul>
					{pack.gifts.map((g) => (
						<li key={g.id} data-off={g.held || g.fusion || undefined}>
							{g.name} <span className="card-meta">{g.label}</span>
							{g.held ? <span className="tag">보유</span> : null}
							{g.fusion ? <span className="tag">합성 결과물</span> : null}
						</li>
					))}
				</ul>
			</details>
			<button type="button" className="ui-button ui-primary" onClick={onPick} disabled={disabled}>
				이 팩으로
			</button>
		</article>
	);
}

// ── 비교 ──────────────────────────────────────────────────────

const pct = (hit: number, of: number) => (of === 0 ? '—' : `${hit}/${of} (${Math.round((hit / of) * 100)}%)`);

function Why({ lines }: { lines: string[] }) {
	return (
		<ul className={css.why}>
			{lines.map((l, n) => (
				<li key={n}>{l}</li>
			))}
		</ul>
	);
}

function Mark({ match }: { match: boolean | null }) {
	if (match === null) return <span className="absent">—</span>;
	return <span className={match ? css.hit : css.miss}>{match ? '일치' : '다름'}</span>;
}

function ComparisonView({ saved }: { saved: Saved }) {
	const { comparison: c, names } = saved;
	const name = (id: string | null | undefined) => (id ? (names[id] ?? id) : '—');
	const packHit = c.floors.filter((f) => f.offeredPacks.length > 0 && f.packMatch).length;
	const giftHit = c.floors.flatMap((f) => f.gifts).filter((r) => r.match === true).length;
	const note = (f: FloorCompare) => (f.mine.note ? <div className={css.reason}>「{f.mine.note}」</div> : null);

	return (
		<>
			<Panel title="일치율" hint={saved.path}>
				<p>
					팩 <strong>{pct(packHit, c.packCounted)}</strong> · 기프트 <strong>{pct(giftHit, c.giftCounted)}</strong>
				</p>
				<p className="card-meta">
					일치는 내가 선 그 층 상태에서 엔진이 1위로 꼽은 것과 같은가다. 기프트는 엔진과 같은 팩을 골랐을 때만 센다. A
					경로는 엔진이 처음부터 혼자 간 길 — 참고 칸이다.
				</p>
			</Panel>

			<Panel title="팩">
				<div className={css.tableWrap}>
					<table className={css.table}>
						<thead>
							<tr>
								<th>층</th>
								<th>후보</th>
								<th>내 선택 · 이유</th>
								<th>그 상태 엔진 1위 · 근거</th>
								<th>A 경로</th>
								<th>일치</th>
							</tr>
						</thead>
						<tbody>
							{c.floors.map((f) => (
								<tr key={f.floor}>
									<td>{f.floor}</td>
									<td>{f.offeredPacks.length === 0 ? <span className="absent">{f.stepNote ?? '후보 없음'}</span> : f.offeredPacks.map((p) => <div key={p}>{name(p)}</div>)}</td>
									<td>
										{name(f.mine.pack)}
										{note(f)}
									</td>
									<td>
										{f.engineAtMine.pack ? (
											<>
												<strong>{f.engineAtMine.pack.name}</strong>{' '}
												<span className="card-meta">
													{f.engineAtMine.pack.noData ? '기프트 데이터 없음(미수집)' : f.engineAtMine.pack.score.toFixed(2)}
												</span>
												<Why lines={f.engineAtMine.pack.why} />
											</>
										) : (
											'—'
										)}
									</td>
									<td>{name(f.aPath.pack)}</td>
									<td>{f.offeredPacks.length === 0 ? <Mark match={null} /> : <Mark match={f.packMatch} />}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</Panel>

			<Panel title="기프트">
				<div className={css.tableWrap}>
					<table className={css.table}>
						<thead>
							<tr>
								<th>층</th>
								<th>후보</th>
								<th>내 선택 · 이유</th>
								<th>그 상태 엔진 1위 · 근거</th>
								<th>A 경로</th>
								<th>일치</th>
							</tr>
						</thead>
						<tbody>
							{c.floors.flatMap((f) =>
								(f.gifts.length > 0 ? f.gifts : [null]).map((r, n) => (
									<tr key={`${f.floor}-${n}`}>
										<td>{f.floor === 0 ? '시작' : r ? `${f.floor}층 보상 ${r.round + 1}` : f.floor}</td>
										<td>
											{!r || r.offered.length === 0 ? (
												<span className="absent">{f.stepNote ?? '—'}</span>
											) : (
												r.offered.map((g) => <div key={g}>{name(g)}</div>)
											)}
										</td>
										<td>
											{r?.mine ? name(r.mine) : '—'}
											{n === 0 ? note(f) : null}
										</td>
										<td>
											{r?.engine ? (
												<>
													<strong>{r.engine.name}</strong> <span className="card-meta">{r.engine.score.toFixed(2)}</span>
													{r.match === null && r.offered.length > 0 ? (
														<div className="card-meta">엔진은 다른 팩을 골랐다 — 내 팩 안의 1위</div>
													) : null}
													<Why lines={r.engine.why} />
												</>
											) : (
												'—'
											)}
										</td>
										<td>{name(r?.aPath)}</td>
										<td>
											<Mark match={r?.match ?? null} />
										</td>
									</tr>
								)),
							)}
						</tbody>
					</table>
				</div>
			</Panel>
		</>
	);
}
