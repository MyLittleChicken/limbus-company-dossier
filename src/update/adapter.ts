/** Assets-only records adapted to existing builder inputs; never fabricate missing lore. */
import { arr, str, type RawIndex } from '../v2/source.js';
export const obj = (v:unknown):Record<string,unknown> => typeof v==='object'&&v!==null&&!Array.isArray(v)?v as Record<string,unknown>:{};
/** Exact source names only; a duplicate name is not evidence for either ID. */
function namedIds(rows:RawIndex, field:string):Map<string,string[]> {
 const names=new Map<string,string[]>();
 for(const [id,row] of rows){const name=str(row,field);if(name)names.set(name,[...(names.get(name)??[]),id]);}
 return names;
}
function tagIds(tags:unknown[], names:Map<string,string[]>, entity:string):string[] {
 return [...new Set(tags.flatMap(tag=>{
  if(typeof tag!=='string')return [];
  const ids=names.get(tag)??[];
  if(ids.length>1)throw Error(`Ambiguous identity tag ${entity}: ${tag}`);
  return ids;
 }))];
}
/**
 * 소속 어휘 보강 — mj `associations.json` 에 없지만 게임이 소속으로 부르는 UnitKeyword.
 *
 * 2026-08-20 이후 갱신기로 들어온 인격 10명이 소속 0행이었다. assets `tags` 가
 * 「Le Noir」·「Le Rouge」·「Sisyphe」·「Wedge Office」인데 소속 어휘(mj 64종)에 없어
 * `tagIds` 가 아무것도 못 찾았다. 게임 텍스트가 넷 다 「소속」이라 부른다(ko 원문):
 *   LE_NOIR   「르누아르 소속」  — 스킬 1031501·1031503, 상태 VibrationFocusing 등
 *   LE_ROUGE  「르루주 소속」    — 스킬 1101601·1071705, 상태 BoneNailSinclair 등
 *   SISYPHE   「시지프 소속」    — 상태 SewingKingMark
 *   WEDGE     「쐐기 사무소 소속」 — 스킬 1111602·1111605, 패시브 1111603
 * 소속 어휘와 UnitKeyword 는 같은 id 공간이다(DAWN · CINQ 도 `UnitKeyword_<ID>` 가 있다).
 * 「오트쿠튀르」는 인격 이름 머리말이지 소속 id 가 아니다 — 게임 어휘에 그런 id 가 없다.
 *
 * **이름은 여기 적지 않는다.** 각 로케일 `UnitKeyword_<ID>` 의 content 를 그대로 쓴다.
 * mj 가 같은 id 를 갖게 되면 mj 가 이긴다.
 */
export const UNIT_KEYWORD_ASSOCIATIONS=['LE_NOIR','LE_ROUGE','SISYPHE','WEDGE'] as const;
export function withUnitKeywordAssociations(associations:RawIndex,unitKeywords:{en:RawIndex;ko:RawIndex},ids:readonly string[]=UNIT_KEYWORD_ASSOCIATIONS):RawIndex {
 const out:RawIndex=new Map(associations);
 for(const id of ids){
  if(out.has(id))continue;
  const name=str(unitKeywords.en.get(`UnitKeyword_${id}`)??{},'content');
  if(!name)continue; // 영문 표시명이 없으면 태그와 맞출 수 없다 — 만들지 않는다
  const nameKo=str(unitKeywords.ko.get(`UnitKeyword_${id}`)??{},'content');
  out.set(id,nameKo?{name,nameKo}:{name});
 }
 return out;
}
export function supplement(identities:RawIndex, details:RawIndex, skills:RawIndex, passives:RawIndex, assets:RawIndex, assetDetails:RawIndex,
 vocabulary:{associations:RawIndex;unitKeywords:RawIndex}={associations:new Map(),unitKeywords:new Map()}):void {
 const associations=namedIds(vocabulary.associations,'name');
 const units=namedIds(new Map([...vocabulary.unitKeywords].filter(([id])=>id.startsWith('UnitKeyword_'))),'content');
 for(const [id,a] of assets){
  const d=assetDetails.get(id);if(!d)throw Error(`Missing identity detail ${id}`);
  if(!identities.has(id)) identities.set(id,{
   sinnerId:a['sinnerId'],star:a['rank'],hp:obj(a['hp'])['base'],season:a['season'],stagger:a['breakSection'],resists:a['resists'],
   keywords:arr(a,'skillKeywordList'),
   associations:arr(a,'associations').length ? arr(a,'associations') : arr(d,'associations').length ? arr(d,'associations') : tagIds(arr(a,'tags'),associations,id),
   // eligibility cannot be inferred from an asset record. Remains false, explicitly reported.
  });
  if(!details.has(id))details.set(id,{
   attackSkills:arr(a,'skillTypes').map((v,i)=>({skillId:obj(v)['id'],slot:i+1,copies:obj(v)['num']})),
   unitKeywords:arr(a,'unitKeywords').length ? arr(a,'unitKeywords') : arr(d,'unitKeywords').length ? arr(d,'unitKeywords') : tagIds(arr(a,'tags').filter(tag=>typeof tag==='string'&&!associations.has(tag)),units,id).map(key=>key.slice('UnitKeyword_'.length)), panicSkill:a['panicSkill'] ?? d['panicSkill'],
   defenseSkills:arr(a,'defenseSkillTypes').map(v=>obj(v)['id']),
   battlePassives:arr(d,'combatPassives').map(v=>({level:obj(v)['uptie'],passives:obj(v)['passives']})),
   supporterPassives:arr(d,'supportPassives').map(v=>({level:obj(v)['uptie'],passives:obj(v)['passives']})),
  });
  for(const [pid,p] of Object.entries(obj(d['passiveData'])))if(!passives.has(pid))passives.set(pid,obj(p));
  for(const [sid,s] of Object.entries(obj(d['skills']))){
   if(skills.has(sid))continue;
   const rows=arr(obj(s),'data');const first=obj(rows[0]);
   // Assets 'none' means no affinity; canonical Skill.sin is nullable (Sin has seven values).
   skills.set(sid,{sin:first['affinity']==='none'?null:first['affinity'],attackType:first['atkType'],defType:first['defType'],skillTier:obj(s)['tier'] ?? first['skillTier'],levels:rows.map(v=>({...obj(v),level:obj(v)['uptie']}))});
  }
 }
}
export function supplementEgos(mj:RawIndex,details:RawIndex,assets:RawIndex,assetDetails:RawIndex,passiveLocEn:RawIndex=new Map()):void {
 const names=namedIds(passiveLocEn,'name');
 for(const [id,a] of assets){
  const d=assetDetails.get(id);if(!d)throw Error(`Missing ego detail ${id}`);
  if(!mj.has(id))mj.set(id,{sinnerId:a['sinnerId'],name:a['name'],rarity:str(a,'rank')?.toLowerCase(),sin:obj(a['awakeningType'])['affinity'],attackType:obj(a['awakeningType'])['type'],resourceCost:a['cost'],season:a['season']});
  if(!details.has(id))details.set(id,{attributeResists:a['resists'],awakeningPassives:[...new Set(arr(d,'passiveList').map(v=>{
   const explicit=typeof v==='string'||typeof v==='number'?v:obj(v)['id'];
   if(typeof explicit==='number'&&Number.isFinite(explicit))return String(explicit);
   if(typeof explicit==='string'&&explicit.length)return explicit;
   const name=str(obj(v),'name');const matches=name?names.get(name)??[]:[];
   if(matches.length!==1)throw Error(`Unresolved ego passive ${id}: ${name??'(missing name)'} (${matches.length} matches)`);
   return matches[0]!;
  }))]});
 }
}
