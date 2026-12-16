import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripMarkup, hasMarkup } from './markup.js';

test('style 태그를 지운다', () => {
	assert.equal(stripMarkup('<style="highlight">합 위력 +1</style>'), '합 위력 +1');
});

test('여는 태그와 닫는 태그를 둘 다 지운다', () => {
	assert.equal(stripMarkup('<b>굵게</b> 보통 <i>기울임</i>'), '굵게 보통 기울임');
});

test('리터럴 꺾쇠는 보존한다 — 게임 텍스트다', () => {
	assert.equal(stripMarkup('<Bloodfiend> 를 처치'), '<Bloodfiend> 를 처치');
	assert.equal(stripMarkup('<La Manchaland>'), '<La Manchaland>');
	assert.equal(stripMarkup('<Mechanical> 부품'), '<Mechanical> 부품');
});

test('대괄호 토큰은 건드리지 않는다', () => {
	assert.equal(stripMarkup('[Sinking] 3 부여'), '[Sinking] 3 부여');
});

test('마크업이 없으면 그대로다', () => {
	assert.equal(stripMarkup('그냥 문장'), '그냥 문장');
});

test('중첩과 속성이 섞여도 지운다', () => {
	assert.equal(
		stripMarkup('<color=#ff0000><size=120%>빨강</size></color>'),
		'빨강',
	);
});

test('hasMarkup 이 마크업만 참이다', () => {
	assert.equal(hasMarkup('<style="x">a</style>'), true);
	assert.equal(hasMarkup('<Bloodfiend>'), false);
	assert.equal(hasMarkup('[Sinking]'), false);
	assert.equal(hasMarkup('그냥 문장'), false);
});

test('hasMarkup 은 여러 번 불러도 같은 답이다 — 정규식 상태가 안 샌다', () => {
	const t = '<b>x</b>';
	assert.equal(hasMarkup(t), true);
	assert.equal(hasMarkup(t), true);
	assert.equal(hasMarkup(t), true);
});

// Incremental ETL must produce display text without losing the source tokens.
test('descOf localizes known tokens and preserves the exact raw description', async () => {
 const { descOf } = await import('./markup.js');
 const raw = '[BeforeAttack] <b>[Charge]</b> 5 얻음\n[UnknownToken]';
 const dict = new Map([['BeforeAttack', '[공격 전]'], ['Charge', '충전']]);
 assert.deepEqual(descOf(raw, dict), {
  desc: '[공격 전] 충전 5 얻음\n[UnknownToken]', descRaw: raw,
 });
 assert.deepEqual(descOf(null, dict), {desc:null,descRaw:null});
 assert.deepEqual(descOf('[UnknownToken]', dict), {desc:'[UnknownToken]',descRaw:null});
});

test('표시 사전 — term 이 먼저, term 에 없는 키만 같은 로케일 상태 이름으로 채운다', async () => {
	const { displayDictionaries, substituteTokens } = await import('./markup.js');
	const dicts = displayDictionaries(
		[{ termId: 'OnUse', locale: 'ko', name: '[사용시]' }, { termId: 'Charge', locale: 'ko', name: '충전(term)' }],
		[
			{ statusId: 'Charge', locale: 'ko', name: '충전' }, // term 이 이긴다
			{ statusId: 'ChargeRougeAlly', locale: 'ko', name: '맥동' },
			{ statusId: 'ChargeRougeAlly', locale: 'en', name: 'Pulsation' },
			{ statusId: 'Empty', locale: 'ko', name: ' ' }, // 빈 이름은 안 넣는다
		],
	);
	const ko = dicts.get('ko')!;
	assert.equal(ko.get('Charge'), '충전(term)');
	assert.equal(ko.get('ChargeRougeAlly'), '맥동');
	assert.equal(ko.has('Empty'), false);
	// 다른 로케일 이름을 빌리지 않는다 — 사전에 없는 표기는 그대로 남는다
	assert.deepEqual(
		substituteTokens('[OnUse] [ChargeRougeAlly] 3 얻음 [Empty] [OnSucceedAttack]', ko),
		{ text: '[사용시] 맥동 3 얻음 [Empty] [OnSucceedAttack]', misses: ['Empty', 'OnSucceedAttack'] },
	);
	assert.equal(dicts.get('en')!.get('ChargeRougeAlly'), 'Pulsation');
});
