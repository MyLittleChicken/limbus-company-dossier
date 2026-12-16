'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FloorCompare, PlayChoice, RoundCompare } from '@/lib/run/compare';
import type { GiftCard } from '@/lib/run/play-api';
import {
	LAST_KEY,
	appendNote,
	keywordTally,
	mismatches,
	nextUnplayed,
	packMatchOf,
	packSummary,
	readStored,
	scanStatuses,
	shortText,
	sortPool,
	statusKey,
	statusLabel,
	statusOf,
	storeKey,
	undoLast,
	writeStored,
	type RunStatus,
	type SavedView,
	type Stored,
} from '@/lib/run/play-view';
import { KEYWORD_KO, NO_GRACE, type Keyword, type RunConfig } from '@/lib/run/rules';
import { Nothing, Panel } from './ui';
import css from './lab-play.module.css';

/**
 * B 플레이 클라이언트(`/lab/play`). 몸통은 `/api/lab/play` 가 무상태로 판정한다 — 여기서는
 * 지금까지의 선택을 들고 있다가 매번 통째로 보낸다.
 *
 * **진행은 `localStorage['lab-play2:<덱>:<시드>']` 에 남는다.** 새로 고쳐도, 덱을 바꿨다 돌아와도
 * 그 자리에서 이어진다. 되돌려 비면 키를 지운다. 덱 · 시드마다 상태(미플레이 · 진행 · 저장됨)를
 * 처음에 한 번 훑고, 고칠 때마다 고쳐 둔다.
 *
 * **플레이 중에는 엔진 순위를 받지도 않는다**(API 가 안 낸다). 저장한 뒤에만 비교 표로 본다.
 *
 * 고르기는 한 번에 하나다 — 고른 순간 `lock` 을 걸고(다음 자리를 받을 때까지) 두 번 누름을 막는다.
 * 숫자 1–3 은 지금 단계의 카드를 짚고 Enter 는 넘긴다.
 */

interface DeckInfo {
	key: string;
	label: string;
	keywords: string[];
	keywordIds?: Keyword[];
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

interface GraceInfo {
	id: string;
	name: string;
	levels: number;
	effects: string[];
	unmodeled?: string;
}

interface FusionView {
	floor: number;
	result: GiftCard;
	consumed: string[];
}

interface NextView {
	/** 0 은 시작 기프트 */
	floor: number;
	floors: number;
	done: boolean;
	stage?: 'start' | 'pack' | 'gift';
	/** 보상 단계의 회(0부터) */
	round?: number;
	/** 고르는 자리 — 시작 기프트 · 3등급 고르기 · 보상 · 보스 보상(상점 뒤) */
	kind?: 'start' | 'tier3' | 'reward' | 'boss';
	/** 층당 보상 회 수 */
	rounds: number;
	config: RunConfig & { startKeyword: Keyword };
	configLabel: string;
	held: GiftCard[];
	fusions: FusionView[];
	granted: Array<{ floor: number; gifts: GiftCard[] }>;
	offeredPacks?: PackOffer[];
	pack?: { id: string; name: string };
	offeredGifts?: GiftCard[];
}

interface Play {
	deck: string;
	seed: number;
	key: string;
	data: Stored;
	/** 사람이 고쳤나 — 읽어 온 그대로면 다시 쓰지 않는다(깨진 값을 지우지 않게) */
	dirty: boolean;
}

async function api<T>(body: unknown): Promise<T> {
	const res = await fetch('/api/lab/play', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	let json: (T & { error?: string }) | null = null;
	try {
		json = (await res.json()) as T & { error?: string };
	} catch {
		json = null;
	}
	if (!res.ok || !json) throw new Error(json?.error ?? `HTTP ${res.status}`);
	return json;
}

/** 고르기가 진행을 바꿔도 설정은 그대로 둔다 */
const keep = (d: Stored): Pick<Stored, 'config'> => (d.config ? { config: d.config } : {});

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
const isControl = (t: EventTarget | null) => t instanceof HTMLElement && /^(BUTTON|A|SUMMARY)$/.test(t.tagName);

export function LabPlay() {
	const [decks, setDecks] = useState<DeckInfo[] | null>(null);
	const [seeds, setSeeds] = useState<number[]>([1, 2, 3]);
	const [floors, setFloors] = useState(15);
	const [graces, setGraces] = useState<GraceInfo[]>([]);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [attempt, setAttempt] = useState(0);
	const [pick, setPick] = useState<{ deck: string; seed: number } | null>(null);
	const [play, setPlay] = useState<Play | null>(null);
	const [view, setView] = useState<NextView | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [nonce, setNonce] = useState(0);
	const [statuses, setStatuses] = useState<Record<string, RunStatus>>({});
	const [confirmReset, setConfirmReset] = useState(false);
	const [fullText, setFullText] = useState(false);
	/** 고르기 잠금 — 상태가 아니라 ref 라 같은 틱의 두 번째 누름도 막는다 */
	const lock = useRef(false);

	// 덱 목록 · 상태 훑기 · 마지막으로 연 덱
	useEffect(() => {
		let live = true;
		setLoadError(null);
		api<{ decks: DeckInfo[]; seeds: number[]; floors: number; graces: GraceInfo[] }>({ op: 'decks' })
			.then((r) => {
				if (!live) return;
				setDecks(r.decks);
				setGraces(r.graces);
				setSeeds(r.seeds);
				setFloors(r.floors);
				setStatuses(scanStatuses(localStorage, r.decks, r.seeds));
				let last: { deck: string; seed: number } | null = null;
				try {
					last = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null');
				} catch {
					last = null;
				}
				const ok = (k: string) => r.decks.some((d) => d.key === k && !d.infeasible);
				const first = ok('VIBRATION') ? 'VIBRATION' : r.decks.find((d) => !d.infeasible)?.key;
				if (last && ok(last.deck) && r.seeds.includes(last.seed)) setPick(last);
				else if (first) setPick({ deck: first, seed: r.seeds[0]! });
				else setLoadError('짤 수 있는 덱이 없다');
			})
			.catch((e: Error) => live && setLoadError(e.message));
		return () => {
			live = false;
		};
	}, [attempt]);

	// 덱 · 시드를 바꾸면 그 진행을 읽어 온다
	useEffect(() => {
		if (!pick) return;
		localStorage.setItem(LAST_KEY, JSON.stringify(pick));
		const key = storeKey(pick.deck, pick.seed);
		lock.current = false;
		setView(null);
		setError(null);
		setConfirmReset(false);
		setPlay({ ...pick, key, data: readStored(localStorage, key), dirty: false });
	}, [pick]);

	// 진행을 남긴다 — 비면 키를 지운다. 상태 표도 고친다
	useEffect(() => {
		if (!play?.dirty) return;
		writeStored(localStorage, play.key, play.data);
		setStatuses((s) => ({ ...s, [statusKey(play.deck, play.seed)]: statusOf(play.data) }));
	}, [play]);

	// 선택이 바뀌면 지금 자리를 묻는다
	const choicesJson = play ? JSON.stringify(play.data.choices) : null;
	const configJson = play ? JSON.stringify(play.data.config ?? NO_GRACE) : null;
	useEffect(() => {
		if (!pick || !play || choicesJson === null || configJson === null || play.key !== storeKey(pick.deck, pick.seed)) return;
		let live = true;
		setBusy(true);
		api<NextView>({ op: 'next', deckKey: pick.deck, seed: pick.seed, config: JSON.parse(configJson), choices: JSON.parse(choicesJson) })
			.then((v) => {
				if (!live) return;
				setView(v);
				setError(null);
			})
			.catch((e: Error) => {
				if (!live) return;
				// 낡은 카드를 남기지 않는다 — 눌러도 엉뚱한 자리에 붙는다
				setView(null);
				setError(e.message);
			})
			.finally(() => {
				if (!live) return;
				setBusy(false);
				lock.current = false;
			});
		return () => {
			live = false;
		};
		// play.key · choicesJson · configJson · nonce(다시 시도)가 바뀔 때만 — draft 를 고칠 때마다 묻지 않는다
	}, [pick, play?.key, choicesJson, configJson, nonce]);

	const update = useCallback((f: (d: Stored) => Stored) => {
		setPlay((p) => (p ? { ...p, data: f(p.data), dirty: true } : p));
	}, []);

	/** 진행을 바꾸는 고르기 — 잠금을 걸고 한 번만 */
	const act = (f: (d: Stored) => Stored) => {
		if (lock.current) return;
		lock.current = true;
		update(f);
	};

	const choices = play?.data.choices ?? [];
	const draft = play?.data.draft;
	const saved = play?.data.saved;

	const pickPack = (id: string) =>
		act((d) => {
			const note = appendNote(undefined, d.draft?.note);
			return { ...keep(d), choices: [...d.choices, { pack: id, ...(note ? { note } : {}) }] };
		});
	const selectGift = (id: string) => update((d) => ({ ...d, draft: { ...d.draft, gift: id } }));
	const selectPack = (id: string) => update((d) => ({ ...d, draft: { ...d.draft, pack: id } }));
	const setNote = (note: string) => update((d) => ({ ...d, draft: { ...d.draft, note } }));

	/** 한 단계 되돌리기 — 보상 회 · 팩 · 앞 층 · 시작 기프트, 층을 가리지 않는다 */
	const undo = () => {
		if (choices.length === 0 || saved) return;
		setError(null);
		act((d) => ({ ...keep(d), choices: undoLast(d.choices) }));
	};

	/** 이 단계를 마치고 다음으로 */
	const commit = () => {
		if (!view || view.done) return;
		const stage = view.stage;
		// 짚은 기프트는 지금 후보 안에 있어야 한다(낡은 짚음은 버린다)
		if ((view.offeredGifts?.length ?? 0) > 0 && !view.offeredGifts!.some((g) => g.id === draft?.gift)) return;
		act((d) => {
			const gift = d.draft?.gift ?? null;
			if (stage === 'start' && d.choices.length === 0) {
				const note = appendNote(undefined, d.draft?.note);
				return { ...keep(d), choices: [{ pack: null, gifts: [gift], ...(note ? { note } : {}) }] };
			}
			// 0층의 두 번째 시작 기프트 · 3등급 고르기도 보상 회처럼 그 층 선택에 잇는다
			if (stage === 'start' || stage === 'gift') {
				const last = d.choices.at(-1)!;
				const note = appendNote(last.note, d.draft?.note);
				const next: PlayChoice = { ...last, gifts: [...(last.gifts ?? []), gift], ...(note ? { note } : {}) };
				return { ...keep(d), choices: [...d.choices.slice(0, -1), next] };
			}
			// 팩 후보가 없던 층
			return { ...keep(d), choices: [...d.choices, { pack: null }] };
		});
	};

	const save = async () => {
		if (!pick || !play || lock.current) return;
		lock.current = true;
		setBusy(true);
		try {
			const r = await api<SavedView>({ op: 'save', deckKey: pick.deck, seed: pick.seed, config: play.data.config ?? NO_GRACE, choices: play.data.choices });
			update((d) => ({ ...d, saved: r }));
			setError(null);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(false);
			lock.current = false;
		}
	};

	const restart = () => {
		if (!play) return;
		lock.current = false;
		setConfirmReset(false);
		setView(null);
		setError(null);
		// 설정(은총)은 남긴다 — 같은 설정으로 다시 걷는 일이 잦다
		setPlay({ ...play, data: { choices: [], ...(play.data.config ? { config: play.data.config } : {}) }, dirty: true });
	};

	const upcoming = useMemo(() => (decks ? nextUnplayed(decks, seeds, statuses, pick) : null), [decks, seeds, statuses, pick]);
	const goNext = () => upcoming && setPick(upcoming);

	// 키보드 — 숫자 1–3 은 지금 단계의 카드, Enter 는 넘기기. 입력칸 · 버튼 위의 Enter 는 그쪽에 맡긴다
	const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
	onKey.current = (e: KeyboardEvent) => {
		// 받는 중에는 화면의 카드가 곧 낡는다 — 짚지도 넘기지도 않는다
		if (!view || busy || lock.current || e.altKey || e.ctrlKey || e.metaKey || isTyping(e.target)) return;
		const n = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].indexOf(e.key);
		if (n >= 0) {
			if (view.offeredGifts?.[n]) selectGift(view.offeredGifts[n].id);
			else if (view.stage === 'pack' && view.offeredPacks?.[n]) selectPack(view.offeredPacks[n].id);
			else return;
			e.preventDefault();
			return;
		}
		if (e.key !== 'Enter' || e.repeat || isControl(e.target)) return;
		e.preventDefault();
		if (view.done) {
			if (!saved) void save();
		} else if (view.stage === 'pack' && (view.offeredPacks?.length ?? 0) > 0) {
			if (draft?.pack && view.offeredPacks!.some((p) => p.id === draft.pack)) pickPack(draft.pack);
		} else commit();
	};
	useEffect(() => {
		const h = (e: KeyboardEvent) => onKey.current(e);
		window.addEventListener('keydown', h);
		return () => window.removeEventListener('keydown', h);
	}, []);

	if (!decks || !pick) {
		if (loadError) {
			return (
				<Panel title="덱을 불러오지 못했다">
					<p className={css.error} role="alert">
						{loadError}
					</p>
					<button type="button" className="ui-button ui-primary" onClick={() => setAttempt((a) => a + 1)}>
						다시 시도
					</button>
				</Panel>
			);
		}
		return <p className="emptied">덱을 불러오는 중…</p>;
	}
	const deck = decks.find((d) => d.key === pick.deck)!;
	const statusAt = (d: string, s: number) => statuses[statusKey(d, s)] ?? { kind: 'none' as const };
	const deckOption = (d: DeckInfo) =>
		d.infeasible
			? `${d.label} — 짤 수 없음: ${d.reason ?? '까닭 없음'}`
			: `${d.label} — ${seeds.map((s) => `${s} ${statusLabel(statusAt(d.key, s), floors)}`).join(' · ')}`;
	const stepLabel = view
		? view.done
			? `${view.floors}층 끝`
			: view.floor === 0
				? view.kind === 'tier3'
					? '3등급 고르기'
					: '시작 기프트'
				: view.stage === 'gift'
					? `${view.floor}/${view.floors}층 · ${view.kind === 'boss' ? '보스 보상' : `보상 ${(view.round ?? 0) + 1}/${view.rounds}`}`
					: `${view.floor}/${view.floors}층 · 팩`
		: null;
	const resetButtons = confirmReset ? (
		<span className={css.confirm} role="group" aria-label="처음부터 확인">
			<span>이 덱 · 시드의 진행과 비교를 지운다</span>
			<button type="button" className={`chip ${css.danger}`} onClick={restart}>
				지우기
			</button>
			<button type="button" className="chip" onClick={() => setConfirmReset(false)}>
				그만두기
			</button>
		</span>
	) : (
		<button type="button" className="chip" onClick={() => setConfirmReset(true)} disabled={!play || (choices.length === 0 && !saved && !draft)}>
			처음부터
		</button>
	);

	return (
		<div className={css.root}>
			<div className="filters">
				<label className={css.field}>
					<span>덱</span>
					<select value={pick.deck} onChange={(e) => setPick({ ...pick, deck: e.target.value })}>
						{decks.map((d) => (
							<option key={d.key} value={d.key} disabled={!!d.infeasible}>
								{deckOption(d)}
							</option>
						))}
					</select>
				</label>
				<span className={css.field}>
					<span>시드</span>
					{seeds.map((s) => (
						<button key={s} type="button" className="chip" aria-pressed={s === pick.seed} onClick={() => setPick({ ...pick, seed: s })}>
							{s} · {statusLabel(statusAt(pick.deck, s), floors)}
						</button>
					))}
				</span>
				<span className={css.spacer} />
				{stepLabel ? <span className="tag">{stepLabel}</span> : null}
				<button type="button" className="chip" onClick={undo} disabled={busy || choices.length === 0 || !!saved}>
					← 한 단계 되돌리기
				</button>
				{resetButtons}
				<button type="button" className="chip" onClick={goNext} disabled={!upcoming} title={upcoming ? `${upcoming.deck} 시드 ${upcoming.seed}` : '미플레이가 없다'}>
					다음 미플레이 →
				</button>
			</div>

			<ConfigPanel
				graces={graces}
				keywords={deck.keywordIds ?? []}
				config={play?.data.config ?? NO_GRACE}
				resolved={view?.configLabel}
				locked={choices.length > 0 || !!saved}
				onChange={(config) => update((d) => ({ ...d, config }))}
			/>

			<div className="grid2">
				<div>
					{error && !view ? (
						<Panel title="지금 자리를 받지 못했다" hint={`선택 ${choices.length}층`}>
							<p className={css.error} role="alert">
								{error}
							</p>
							<p className="card-meta">
								남은 진행이 지금 세계와 맞지 않거나(데이터 · 규칙이 바뀌었거나 손으로 고친 값) 서버에 닿지 않았다. 마지막 선택을
								취소해 보고, 안 되면 처음부터 한다.
							</p>
							<div className={css.actions}>
								<button type="button" className="ui-button ui-primary" onClick={undo} disabled={busy || choices.length === 0}>
									마지막 선택 취소
								</button>
								<button type="button" className="chip" onClick={() => setNonce((n) => n + 1)} disabled={busy}>
									다시 시도
								</button>
								{resetButtons}
							</div>
						</Panel>
					) : !view ? (
						<p className="emptied">{busy ? '불러오는 중…' : ''}</p>
					) : view.done ? (
						saved ? (
							<ComparisonView saved={saved} upcoming={upcoming} onNext={goNext} />
						) : (
							<Panel title={`${view.floors}층을 마쳤다`} hint={`선택 ${choices.length}층`}>
								<p>
									저장하면 같은 덱 · 시드의 엔진 판단과 층마다 견준다. 파일은 <code>var/play/{pick.seed}/</code> 에 남는다(덮어쓰지
									않는다). Enter 로도 저장한다.
								</p>
								{error ? (
									<p className={css.error} role="alert">
										{error}
									</p>
								) : null}
								<button type="button" className="ui-button ui-primary" onClick={() => void save()} disabled={busy}>
									저장하고 비교 보기
								</button>
							</Panel>
						)
					) : view.offeredGifts ? (
						<Panel
							title={
								view.stage === 'start'
									? view.kind === 'tier3'
										? `3등급 고르기(은총) — ${KEYWORD_KO[view.config.startKeyword]} 3등급 중 하나`
										: `시작 기프트 — ${KEYWORD_KO[view.config.startKeyword]} 시작 풀 중 하나`
									: view.kind === 'boss'
										? `${view.floor}층 — ${view.pack?.name ?? ''} 보스 보상(상점에서 합성한 뒤)`
										: `${view.floor}층 — ${view.pack?.name ?? ''} 보상 ${(view.round ?? 0) + 1}/${view.rounds}`
							}
							hint={
								<button type="button" className="chip" aria-pressed={fullText} onClick={() => setFullText((v) => !v)}>
									효과 글 전부
								</button>
							}
						>
							<div className={css.cards}>
								{view.offeredGifts.map((g, n) => (
									<GiftChoice key={g.id} gift={g} n={n + 1} full={fullText} pressed={draft?.gift === g.id} disabled={busy} onPick={() => selectGift(g.id)} />
								))}
							</div>
							<NoteField
								value={draft?.note ?? ''}
								floorNote={view.stage === 'gift' ? choices.at(-1)?.note : undefined}
								onChange={setNote}
								onEnter={commit}
							/>
							<div className={css.actions}>
								<span className="card-meta">숫자 1–{view.offeredGifts.length} 으로 짚고 Enter 로 넘긴다</span>
								<button
									type="button"
									className="ui-button ui-primary"
									onClick={commit}
									disabled={busy || !view.offeredGifts.some((g) => g.id === draft?.gift)}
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
										<span className="card-meta">Enter 로 넘긴다</span>
										<button type="button" className="ui-button ui-primary" onClick={commit} disabled={busy}>
											다음 층 →
										</button>
									</div>
								</>
							) : (
								<>
									<div className={css.cards}>
										{view.offeredPacks!.map((p, n) => (
											<PackCard
												key={p.id}
												pack={p}
												n={n + 1}
												pressed={draft?.pack === p.id}
												onPick={() => pickPack(p.id)}
												disabled={busy}
											/>
										))}
									</div>
									<NoteField
										value={draft?.note ?? ''}
										onChange={setNote}
										onEnter={() => {
											if (draft?.pack && view.offeredPacks!.some((p) => p.id === draft.pack)) pickPack(draft.pack);
										}}
									/>
									<p className="card-meta">숫자 1–{view.offeredPacks!.length} 으로 짚고 Enter 로 고른다. 보상 3회는 고른 팩에서 나온다.</p>
								</>
							)}
						</Panel>
					)}
				</div>

				<aside>
					<HeldPanel view={view} keywords={deck.keywords} />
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

function NoteField({
	value,
	floorNote,
	onChange,
	onEnter,
}: {
	value: string;
	floorNote?: string | undefined;
	onChange: (v: string) => void;
	onEnter?: () => void;
}) {
	return (
		<label className={css.note}>
			<span>이유(선택){floorNote ? <span className={css.floorNote}> · 이 층에 적은 것: 「{floorNote}」 — 새로 적으면 뒤에 붙는다</span> : null}</span>
			<input
				className="srch"
				type="text"
				maxLength={200}
				value={value}
				placeholder="이 팩 · 기프트를 고른 까닭 한 줄"
				onChange={(e) => onChange(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === 'Enter' && !e.nativeEvent.isComposing && onEnter) {
						e.preventDefault();
						onEnter();
					}
				}}
			/>
		</label>
	);
}

function DeckMark({ gift }: { gift: GiftCard }) {
	return gift.deck ? <span className="tag tag-mark">덱 키워드</span> : null;
}

function Effect({ text, full }: { text: string | undefined; full: boolean }) {
	if (!text) return <span className={css.effect}>효과 글 없음</span>;
	return <span className={css.effect}>{full ? text : shortText(text).text}</span>;
}

function GiftChoice({
	gift,
	n,
	full,
	pressed,
	disabled,
	onPick,
}: {
	gift: GiftCard;
	n: number;
	full: boolean;
	pressed: boolean;
	disabled: boolean;
	onPick: () => void;
}) {
	return (
		<button
			type="button"
			className={`card ${css.giftCard}`}
			aria-pressed={pressed}
			data-deck={gift.deck || undefined}
			title={gift.effect}
			disabled={disabled}
			onClick={onPick}
		>
			<span className={css.cardHead}>
				<kbd className={css.kbd}>{n}</kbd>
				<strong>{gift.name}</strong>
			</span>
			<span className={css.cardMeta}>
				<span className="card-meta">{gift.label}</span>
				<DeckMark gift={gift} />
			</span>
			<Effect text={gift.effect} full={full} />
		</button>
	);
}

function PackCard({
	pack,
	n,
	pressed,
	onPick,
	disabled,
}: {
	pack: PackOffer;
	n: number;
	pressed: boolean;
	onPick: () => void;
	disabled: boolean;
}) {
	const sum = packSummary(pack.gifts);
	const pool = sortPool(pack.gifts);
	return (
		<article className={`card ${css.packCard}`} data-pressed={pressed || undefined}>
			<span className={css.cardHead}>
				<kbd className={css.kbd}>{n}</kbd>
				<strong>{pack.name}</strong>
			</span>
			<p className={css.summary}>
				{sum.keywords.length === 0 ? (
					<Nothing kind="absent">집을 기프트 없음</Nothing>
				) : (
					sum.keywords.map((k) => (
						<span key={k.name} className={k.deck ? 'tag tag-mark' : 'tag'}>
							{k.name} {k.count}
						</span>
					))
				)}
			</p>
			<span className="card-meta">
				{sum.tiers.map((t) => `${t.label} ${t.count}`).join(' · ')} — 집을 기프트 {sum.pickable} / 전체 {sum.total}
			</span>
			<details className={css.pool}>
				<summary>기프트 풀 펼쳐 보기</summary>
				<ul>
					{pool.map((g) => (
						<li key={g.id} data-off={g.held || g.fusion || undefined} title={g.effect}>
							<span>
								{g.name} <span className="card-meta">{g.label}</span> <DeckMark gift={g} />
								{g.held ? <span className="tag">보유</span> : null}
								{g.fusion ? <span className="tag">합성 결과물</span> : null}
							</span>
							{g.effect ? <span className={css.effect}>{shortText(g.effect).text}</span> : null}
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

/** 은총 · 시작 키워드 — 첫 선택 전에만 바꾼다. A 경로도 같은 설정으로 다시 센다 */
function ConfigPanel({
	graces,
	keywords,
	config,
	resolved,
	locked,
	onChange,
}: {
	graces: GraceInfo[];
	keywords: Keyword[];
	config: RunConfig;
	resolved: string | undefined;
	locked: boolean;
	onChange: (c: RunConfig) => void;
}) {
	if (locked) {
		return (
			<p className="card-meta">
				설정: {resolved ?? '…'} <span>(바꾸려면 「처음부터」)</span>
			</p>
		);
	}
	const set = (id: string, level: number) => onChange({ ...config, graces: { ...config.graces, [id]: level } });
	return (
		<Panel title="시작 전 설정" hint={`지금: ${resolved ?? '…'} — 첫 선택 뒤에는 잠긴다. 엔진(A)도 같은 설정으로 다시 센다`}>
			<div className={css.config}>
				<label className={css.field}>
					<span>시작 키워드</span>
					<select
						value={config.startKeyword ?? ''}
						onChange={(e) => {
							const { startKeyword: _drop, ...rest } = config;
							onChange(e.target.value ? { ...rest, startKeyword: e.target.value as Keyword } : rest);
						}}
					>
						<option value="">엔진이 고름</option>
						{keywords.map((k) => (
							<option key={k} value={k}>
								{KEYWORD_KO[k]}
							</option>
						))}
					</select>
				</label>
				<ul className={css.graces}>
					{graces.map((g) => {
						const level = config.graces[g.id] ?? 0;
						return (
							<li key={g.id}>
								<strong>{g.name}</strong>{' '}
								{Array.from({ length: g.levels + 1 }, (_, l) => (
									<button key={l} type="button" className="chip" aria-pressed={level === l} onClick={() => set(g.id, l)}>
										{l === 0 ? '안 씀' : l}
									</button>
								))}
								<span className="card-meta"> {level > 0 ? g.effects[level - 1] : ''}</span>
								{g.unmodeled ? <span className="card-meta"> · 모형 밖: {g.unmodeled}</span> : null}
							</li>
						);
					})}
				</ul>
				<p className="card-meta">나머지 은총(쌓여가는 별무리 · 쌍성계 상점 · 성운의 총애 · 별빛의 인도)은 비용 · 레벨 · 능력치 · 상점만 바꿔 선택에 안 닿는다.</p>
			</div>
		</Panel>
	);
}

function HeldPanel({ view, keywords }: { view: NextView | null; keywords: string[] }) {
	const held = view?.held ?? [];
	const tally = keywordTally(held, keywords);
	const fusions = view?.fusions ?? [];
	const granted = view?.granted ?? [];
	return (
		<Panel title="보유 기프트" hint={view ? held.length : undefined}>
			{granted.length > 0 ? (
				<p className="card-meta">
					은총으로 받음: {granted.map((g) => `${g.floor}층 ${g.gifts.map((x) => x.name).join(', ')}`).join(' · ')}
				</p>
			) : null}
			<p className={css.tally}>
				{tally.map((t) => (
					<span key={t.name} className="tag tag-mark">
						{t.name} 기프트 {t.count}
					</span>
				))}
				<span className="tag">합성 {fusions.length}</span>
			</p>
			{fusions.length > 0 ? (
				<ul className={css.fusions}>
					{fusions.map((f) => (
						<li key={`${f.floor}-${f.result.id}`}>
							{f.floor}층 상점 · <strong>{f.result.name}</strong> <span className="card-meta">← {f.consumed.join(' + ')}</span>
						</li>
					))}
				</ul>
			) : null}
			{held.length === 0 ? (
				<Nothing kind="absent">아직 없음</Nothing>
			) : (
				<ol className={css.held}>
					{held.map((g) => (
						<li key={g.id} title={g.effect} data-deck={g.deck || undefined}>
							{g.name} <span className="card-meta">{g.label}</span>
						</li>
					))}
				</ol>
			)}
		</Panel>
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

function ComparisonView({
	saved,
	upcoming,
	onNext,
}: {
	saved: SavedView;
	upcoming: { deck: string; seed: number } | null;
	onNext: () => void;
}) {
	const [onlyMiss, setOnlyMiss] = useState(false);
	const { comparison: c, names } = saved;
	const name = (id: string | null | undefined) => (id ? (names[id] ?? id) : '—');
	const packRows = c.floors.filter((f) => f.floor > 0 && (!onlyMiss || packMatchOf(f) === false));
	const packHit = c.floors.filter((f) => packMatchOf(f) === true).length;
	const packOf = c.floors.filter((f) => packMatchOf(f) !== null).length;
	const giftHit = c.floors.flatMap((f) => f.gifts).filter((r) => r.match === true).length;
	const miss = mismatches(c);
	const note = (f: FloorCompare) => (f.mine.note ? <div className={css.reason}>「{f.mine.note}」</div> : null);
	// 기프트 표 — 회마다 한 행. 회가 없는 층(팩 없음 · 후보 없음)은 메모 한 행
	type GiftRow = { f: FloorCompare; r: RoundCompare | null };
	const giftRows = c.floors.flatMap((f): GiftRow[] => (f.gifts.length > 0 ? f.gifts.map((r) => ({ f, r })) : [{ f, r: null }]));
	const shownGifts = onlyMiss ? giftRows.filter((x) => x.r?.match === false) : giftRows;

	return (
		<>
			<Panel title="일치율" hint={saved.path}>
				<p>
					팩 <strong>{pct(packHit, packOf)}</strong> · 기프트 <strong>{pct(giftHit, c.giftCounted)}</strong>
				</p>
				<p className={css.missLine}>
					<span className="card-meta">어긋난 자리 {miss.length}</span> {miss.length > 0 ? miss.join(' · ') : '없음'}
				</p>
				<p className="card-meta">
					일치는 내가 선 그 층 상태에서 엔진이 1위로 꼽은 것과 같은가다. 기프트는 엔진과 같은 팩을 골랐을 때만 센다(시작 기프트는
					늘). A 경로는 엔진이 처음부터 혼자 간 길 — 참고 칸이다. 이유는 층마다 한 번 — 1층부터는 팩 표에, 시작 기프트는 기프트
					표에 싣는다.
				</p>
				<div className={css.actions}>
					<button type="button" className="chip" aria-pressed={onlyMiss} onClick={() => setOnlyMiss((v) => !v)}>
						어긋난 층만 보기
					</button>
					<button type="button" className="ui-button ui-primary" onClick={onNext} disabled={!upcoming}>
						{upcoming ? `다음 미플레이 — ${upcoming.deck} 시드 ${upcoming.seed} →` : '미플레이 없음'}
					</button>
				</div>
			</Panel>

			<Panel title="팩" hint={onlyMiss ? `${packRows.length}층` : undefined}>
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
							{packRows.map((f) => (
								<tr key={f.floor} data-miss={packMatchOf(f) === false || undefined}>
									<td>{f.floor}</td>
									<td>
										{f.offeredPacks.length === 0 ? (
											<span className="absent">{f.stepNote ?? '후보 없음'}</span>
										) : (
											f.offeredPacks.map((p) => <div key={p}>{name(p)}</div>)
										)}
									</td>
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
									<td>
										<Mark match={packMatchOf(f)} />
									</td>
								</tr>
							))}
						</tbody>
					</table>
					{packRows.length === 0 ? <p className="emptied">어긋난 층 없음</p> : null}
				</div>
			</Panel>

			<Panel title="기프트" hint={onlyMiss ? `${shownGifts.length}회` : undefined}>
				<div className={css.tableWrap}>
					<table className={css.table}>
						<thead>
							<tr>
								<th>층</th>
								<th>후보</th>
								<th>내 선택{onlyMiss ? '' : ' · 시작 이유'}</th>
								<th>그 상태 엔진 1위 · 근거</th>
								<th>A 경로</th>
								<th>일치</th>
							</tr>
						</thead>
						<tbody>
							{shownGifts.map(({ f, r }) => (
								<tr key={`${f.floor}-${r?.round ?? 'x'}`} data-miss={r?.match === false || undefined}>
									<td>{f.floor === 0 ? '시작' : r ? `${f.floor}층 보상 ${r.round + 1}` : `${f.floor}층`}</td>
									<td>
										{!r || r.offered.length === 0 ? (
											<span className="absent">{f.stepNote ?? '—'}</span>
										) : (
											r.offered.map((g) => <div key={g}>{name(g)}</div>)
										)}
									</td>
									<td>
										{r?.mine ? name(r.mine) : '—'}
										{f.floor === 0 ? note(f) : null}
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
							))}
						</tbody>
					</table>
					{shownGifts.length === 0 ? <p className="emptied">어긋난 회 없음</p> : null}
				</div>
			</Panel>
		</>
	);
}

