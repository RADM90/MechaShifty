/* 스킬 효과 공통 처리기 - 게임 정적 데이터 표(data/arena.json 의 skills)의 값만 읽어 발동 시점, 조건, 대상, 유지 시간, 중첩을 실행한다. 니케별 예외는 두지 않는다.
   표 만드는 법과 필드 뜻은 tools/build_skill_table.py 머리말에 있다. 대미지·회복·조준 계산은 arena-battle.js 가 맡는다. */
import { FPS, ceilF, secF, magazine, casterCutMs, framesToMs, autoInterval, START_DELAY, RECOVER } from './arena-sim.js';
import { effectiveAtk, effectiveDef, maxHpOf, buffSum, magazineOf, castThisCycle, critRateOf, tauntTarget, aimNow, blastCells, pickable, healGiven, reloadFrames, gunMagazine,
  strike, skillHit, oneAttack, restore, addShield, shieldHp, shieldOn, decoyOn, BEATS } from './arena-battle.js';

/* 표의 시간 단위는 1/100초 */
const SEC = v => ceilF(v * FPS / 100);
const TICK = FPS;
/* 버스트로 거는 기절은 사용한 뒤 늦게 걸려 2프레임 늦게 풀린다 (영상에서 잰 해제 시점: 소다 66f, 프리바티 181f, 라푼젤 64f) */
const STUN_LAG = 2;
const at = (v, lv) => (Array.isArray(v) ? v[Math.min(lv, v.length) - 1] : v) ?? 0;

const ELEMENT = { 100001: 'Fire', 200001: 'Water', 300001: 'Wind', 400001: 'Electronic', 500001: 'Iron' };
const WEAPON = { 1: 'AR', 2: 'RL', 3: 'SR', 4: 'MG', 5: 'SG', 9: 'SMG' };
const CLASS = { 1: 'Attacker', 2: 'Defender', 3: 'Supporter' };
const ONLY = { OnlyAR: 'AR', OnlyRL: 'RL', OnlySR: 'SR', OnlyMG: 'MG', OnlySG: 'SG', OnlySMG: 'SMG' };
const ridOf = v => `c${String(v).padStart(3, '0')}`;

const tableOf = sl => sl.side.data.skills;
const levelOf = (sl, slot) => sl.cfg.skills?.[slot] ?? 10;

/* ── 효과 묶음 조회 ───────────────────────────── */
/* 묶음 g 가 이 니케에게 걸려 있으면 그 효과. 같은 편이 건 것만 본다 (양 팀에 같은 니케가 있을 때 구분). */
const found = (t, g, side, f) => t.gidx.get(g)?.find(i => i.until >= f && i.by.side === side);
const stacksOn = (t, g, side, f) => found(t, g, side, f)?.stacks || 0;
const hasType = (t, type, f, kind) => t.inst.some(i => i.t === type && i.until >= f && (!kind || kind(i)));

/* ── 발동 시점 ───────────────────────────── */
const MATCH = new Set(['OnFunctionOn', 'OnFunctionOff', 'OnFullCount', 'OnEnterBurstStep', 'OnSkillUse', 'OnBrokenBarrier', 'OnFunctionBuffCheck', 'OnFunctionBuffEtcCheck',
  'OnFunctionDamageCriticalHit', 'OnNikkeDead', 'OnResurrection']);
const CHANCE = new Set(['OnShotRatio', 'OnKillRatio', 'OnCoverHurtRatio', 'OnHurtRatio']);
const COUNT = new Set(['OnUseAmmo', 'OnHitNum', 'OnHitNumExceptCore', 'OnPelletHitNum', 'OnPelletCriticalHitNum', 'OnCriticalHitNum', 'OnFullChargeShotNum', 'OnFullChargeHitNum',
  'OnFullChargeNum', 'OnHurtCount', 'OnUseTeamAmmo', 'OnBurstSkillUseNum']);
const OVER = new Set(['OnHitNumberOver', 'OnPelletHitPerShot']);

/* 발동에 필요한 값 - '발동 횟수 N ▼' 효과(TimingTriggerValueChange)를 더한다 */
function needOf(sl, r) {
  let need = r.need;
  if (!sl.trigMods) return need;
  for (const i of sl.inst) if (i.t === 'TimingTriggerValueChange' && i.forG === r.d.g) need = i.d.pct ? need * (1 + i.base / 10000) : need + i.base;
  return need;
}

/* 이번 사건으로 몇 번 발동하는지 */
function due(sl, r, amt, ev) {
  if (MATCH.has(r.name)) {
    const hit = Array.isArray(amt) ? amt.includes(r.need) : amt === r.need;
    if (!hit || r.name !== 'OnFunctionDamageCriticalHit') return hit ? 1 : 0;
    r.seen += ev.crit || 0;
    if (r.seen < 1) return 0;
    r.seen -= 1;
    return 1;
  }
  if (OVER.has(r.name)) return amt >= r.need ? 1 : 0;
  if (CHANCE.has(r.name)) {
    r.seen += amt * r.need / 10000;
    const n = Math.floor(r.seen + 1e-9);
    r.seen -= n;
    return n;
  }
  if (COUNT.has(r.name)) {
    const need = Math.max(1, needOf(sl, r));
    r.seen += amt;
    if (r.seen + 1e-9 < need) return 0;
    if (amt === 1) { r.seen = 0; return 1; }
    const n = Math.floor(r.seen / need + 1e-9);
    r.seen -= n * need;
    return n;
  }
  return 1;
}

/* names: { 발동 시점: 값 }. 등록한 순서대로 훑는다. ev.tg 는 시점마다 다른 Target 목록. */
export function trigger(sl, names, ev) {
  if ((ev.depth || 0) > 12) return;
  for (let i = 0, n = sl.regs.length; i < n; i++) {
    const r = sl.regs[i];
    const amt = names[r.name];
    if (amt === undefined) continue;
    for (let k = due(sl, r, amt, ev); k > 0; k--) fire(sl, r, ev);
  }
}
export const listens = (sl, name) => sl.regNames.has(name);

function fire(sl, r, ev) {
  const log = { fx: new Set(), until: 0 };
  run(sl, r.key, r.lv, r.slot, { f: ev.f, targets: ev.tg?.[r.name] ?? ev.targets ?? [], hit: ev.hit, depth: (ev.depth || 0) + 1, trig: r.name, log });
  writeLog(sl, ev.f, r.slot, r.key, log);
}

function register(sl, key, slot, f) {
  const d = tableOf(sl).fn[key];
  if (sl.regs.some(r => r.key === key)) return;
  const lv = levelOf(sl, slot);
  sl.regs.push({ key, d, slot, lv, name: d.on[0], need: at(d.on[1], lv), basis: d.on[2], seen: 0, last: f, armed: null, lastAt: f - 1 });
  sl.regNames.add(d.on[0]);
}

/* 화면 타임라인 기록 */
const FX = {
  Damage: 'damage', DefIgnoreDamage: 'damage', CoreDamage: 'damage', DurationDamage: 'damage', HealCharacter: 'heal', DrainHpBuff: 'heal', HealBarrier: 'shield', HealDecoy: 'shield',
  HealCover: 'shield', CoverResurrection: 'shield', Stun: 'control', Taunt: 'control', Attention: 'control', ImmuneDamage: 'control', Immortal: 'control', Hide: 'control',
  BuffRemove: 'debuff', BurstGaugeCharge: 'gauge', FirstBurstGaugeSpeedUp: 'gauge',
};
const SILENT = new Set(['None', 'RemoveFunctionGroup', 'FunctionOverlapChange', 'UseCharacterSkillId', 'TargetGroupid', 'Transformation', 'DamageShareInstant', 'CycleUse', 'StatAccuracyCircle',
  'ChangeUseBurstSkill', 'ChangeChangeBurstStep', 'RepeatUseBurstStep', 'AddFunctionTimer', 'GrayScale', 'ChangeWeaponMaxAmmo', 'ChangeMaxTargetingCount', 'FocusAttack']);
export function writeLog(sl, f, slot, src, log) {
  if (log.fx.size) sl.side.events.push({ f, pos: sl.pos, skill: slot, src, fx: [...log.fx], until: log.until > f ? log.until : null });
}
function noteFx(ev, d, until) {
  if (!ev.log || SILENT.has(d.t)) return;
  ev.log.fx.add(FX[d.t] || (d.b === 'DeBuff' ? 'debuff' : 'buff'));
  ev.log.until = Math.max(ev.log.until, Number.isFinite(until) ? until : ev.f + 600 * FPS);
}

/* ── 준비 ───────────────────────────── */
/* 애장품 스킬은 단계(fav.phase)가 열린 것만 바꾼다. cfg.treasureLevel 이 없으면 최고 단계(2)로 본다. */
export function setupSkills(sl) {
  Object.assign(sl, { inst: [], gidx: new Map(), regs: [], regNames: new Set(), acts: [], limUsed: new Map(), jobs: [], queue: [], cycleAt: new Map(), burstKey: null, burstAt: null, burstCut: 0,
    mode: null, trigMods: 0, hitMarks: [], countMarks: [], stuck: 0, strikes: 0, skillHits: 0, hurtBy: null });
  const n = tableOf(sl)?.nikkes[sl.rid];
  if (!n) return;
  const level = sl.cfg.treasureLevel ?? 2;
  for (const slot of ['s1', 's2', 'burst']) {
    const phase = sl.d.fav?.phase?.[slot];
    const src = sl.cfg.treasure && n.fav?.[slot] && (phase ?? 1) <= level + 1 ? n.fav[slot] : n[slot];
    if (!src) continue;
    if (src[0] === 'state') {
      for (const k of src[1]) if (tableOf(sl).fn[k]?.on) register(sl, String(k), slot, 0);
    } else if (slot === 'burst') sl.burstKey = src[1];
    else sl.acts.push({ key: src[1], slot, at: 0, cut: 0, cd: at(tableOf(sl).sk[src[1]].cd || 0, levelOf(sl, slot)) / 100 });
  }
}
/* 풀 차지 공격이 자기 차지 속도를 바꾸는 니케 (에밀리아 S1): 다음 차지는 그 효과가 걸린 뒤에 정한다 */
export const shotSetsCharge = sl => sl.regs.some(r => r.name.startsWith('OnFullChargeShot') && /ChargeTime$/.test(tableOf(sl).fn[r.key].t));
/* 버스트 스킬 최대 재사용 시간 (초) */
export const burstCdOf = (sl, f) => Math.max(0, (sl.burstKey ? at(tableOf(sl).sk[sl.burstKey].cd, levelOf(sl, 'burst')) / 100 : sl.d.burstCd ?? 40) + buffSum(sl, 'burstCdMax', f));
/* 버스트를 다시 쓸 수 있는 프레임 */
export const burstReadyAt = (sl, f) => (sl.burstAt == null ? -1 : sl.burstAt + secF(burstCdOf(sl, f)) - sl.burstCut);

/* ── 조건 ───────────────────────────── */
const ratioOf = (t, f) => t.hp / maxHpOf(t, f) * 10000;
const squadCount = sl => sl.side.slots.filter(x => x && x.d.squad && x.d.squad === sl.d.squad).length;
const deadCount = sl => sl.side.slots.filter(x => x && !x.alive).length;
const reloading = (sl, f) => sl.hidden[f] === 1;
const inFull = (side, f) => side.fullBurst != null && side.fbUntil >= f;

function condOk(c, who, sl, ev, grp, lv) {
  const [name] = c, v = at(c[1], lv), f = ev.f, side = sl.side;
  switch (name) {
    case 'IsFunctionOn': return stacksOn(who, v, side, f) > 0;
    case 'IsFunctionOff': return stacksOn(who, v, side, f) === 0;
    case 'IsFullCount': { const i = found(who, v, side, f); return !!i && i.stacks >= i.max; }
    case 'IsCheckFunctionOverlap': return stacksOn(who, grp, side, f) === v;
    case 'IsCheckFunctionOverlapUp': return stacksOn(who, grp, side, f) >= v;
    case 'IsCheckFunctionOverlapUnder': return stacksOn(who, grp, side, f) <= v;
    case 'IsFunctionBuffCheck': return hasType(who, v, f, i => i.b.startsWith('Buff'));
    case 'IsFunctionTypeOffCheck': return !hasType(who, v, f);
    case 'IsSearchElementId': return who.d.element === ELEMENT[v];
    case 'IsWeaponType': return who.d.weapon === WEAPON[v];
    case 'IsClassType': return who.d.cls === CLASS[v];
    case 'IsCheckPosition': return who.pos + 1 === v;
    case 'IsCheckCharacter': return who.rid === ridOf(v);
    case 'IsAlive': return who.alive;
    case 'IsBurstStepState': return v === 4 ? inFull(side, f) : side.stageNow === v;
    case 'IsBurstStepCheck': return who.d.step === v;
    case 'IsBurstMember': return castThisCycle(who);
    case 'IsNotBurstMember': return !castThisCycle(who);
    case 'IsFirstBurstMember': return !!side.firstCast?.includes(who.pos);
    case 'IsNotFirstBurstMember': return !!side.firstCast && !side.firstCast.includes(who.pos);
    case 'IsCheckTeamBurstNextStep': return side.slots.some(x => x && x.d.step === v);
    case 'IsNotCheckTeamBurstNextStep': return !side.slots.some(x => x && x.d.step === v);
    case 'IsCheckTeamBurstNextStepExSelf': return side.slots.some(x => x && x !== sl && x.d.step === v);
    case 'IsNotCheckTeamBurstNextStepExSelf': return !side.slots.some(x => x && x !== sl && x.d.step === v);
    case 'IsHpRatioUp': return ratioOf(who, f) >= v - 1e-6;
    case 'IsHpRatioUnder': return ratioOf(who, f) <= v + 1e-6;
    case 'IsHaveBarrier': return shieldHp(who.shields, f) > 0;
    case 'IsNotHaveBarrier': return !(shieldHp(who.shields, f) > 0);
    case 'IsHaveDecoy': return decoyOn(who, f);
    case 'IsHaveCover': return who.cover > 0;
    case 'IsNotHaveCover': return !(who.cover > 0);
    case 'IsStun': return who.stunUntil >= f;
    case 'IsDefUnder': return who !== sl && effectiveDef(who, f) < effectiveDef(sl, f);
    case 'IsSameSqaud': return !!who.d.squad && who.d.squad === sl.d.squad;
    case 'IsSameSqaudUp': return squadCount(sl) >= v;
    case 'IsSameSqaudCount': return squadCount(sl) === v;
    case 'IsCheckTeamDeadNumUp': return deadCount(sl) >= v;
    case 'IsCheckTeamDeadNumUnder': return deadCount(sl) <= v;
    case 'IsFullCharge': return sl.fullNow === f;
    case 'IsCharging': return sl.d.charge > 0 && !reloading(sl, f) && f >= (sl.shotAt == null ? START_DELAY : sl.shotAt + RECOVER);
    case 'IsAmmoCount': return Math.max(0, sl.mode?.own ? sl.mode.ammo : sl.st.ammo) === v;
    case 'IsExplosiveCircuitOff': return !(sl.bomb?.t.alive && sl.bomb.until >= f);
    case 'IsCaster': return who !== sl;
    case 'IsCheckEnemyNikke': case 'IsCharacter': return true;
    /* 랩쳐·타겟·코어·파츠 조건은 아레나에 해당 없음 */
    default: return false;
  }
}

/* 중첩 수 조건(IsCheckFunctionOverlap*)이 보는 묶음: 같은 효과의 다른 조건에 적힌 묶음, 없으면 부모 효과의 묶음 */
const overlapGroup = (d, ev, lv) => {
  const c = d.if?.find(x => x[0] === 'IsFunctionOn' || x[0] === 'IsFullCount');
  return c ? at(c[1], lv) : ev.parentG;
};

/* ── 효과 한 줄 실행 ───────────────────────────── */
/* 연결 효과·스킬이 가리키는 효과. 시점이 따로 적힌 효과는 OnStart 이거나 부모와 같은 시점이면 바로, 아니면 그때부터 그 시점을 기다린다. */
function runRef(sl, key, lv, slot, ev) {
  const d = tableOf(sl).fn[key];
  if (d?.on && d.on[0] !== 'OnStart' && d.on[0] !== ev.trig) return register(sl, String(key), slot, ev.f);
  return run(sl, key, lv, slot, ev);
}

const HIT_DAMAGE = new Set(['Damage', 'DefIgnoreDamage', 'CoreDamage', 'DurationDamage']);
const COVER_TO = new Set(['UserCover', 'TargetCover']);
function targetsOf(d, sl, targets) {
  switch (d.to) {
    case 'AllCharacter': return sl.side.slots.filter(x => x?.alive);
    case 'AllMonster': return sl.side.foe.slots.filter(x => x?.alive);
    case 'Target': case 'TargetCover': return d.t === 'Resurrection' ? targets : targets.filter(x => x.alive);
    default: return [sl];
  }
}

export function run(sl, key, lv, slot, ev) {
  const d = tableOf(sl).fn[key];
  if (!d || (ev.depth || 0) > 24) return;
  let targets = ev.targets || [];
  const grp = d.if ? overlapGroup(d, ev, lv) : 0;
  for (const c of d.if || []) {
    if (c[2] === 'FunctionTarget') continue;
    if (c[2] === 'TriggerTarget') {
      targets = targets.filter(t => condOk(c, t, sl, ev, grp, lv));
      if (!targets.length) return;
    } else if (!condOk(c, sl, sl, ev, grp, lv)) return;
  }
  let list = targetsOf(d, sl, targets);
  for (const c of d.if || []) if (c[2] === 'FunctionTarget') list = list.filter(t => condOk(c, t, sl, ev, grp, lv));
  /* 디코이나 보호막에 막힌 단일 대상 사격에는 '명중 시 대상에게' 대미지가 없다 (영상 확인) */
  if (ev.hit && d.to === 'Target' && HIT_DAMAGE.has(d.t)) list = list.filter(t => !(t.guardBy === sl && t.guardF === ev.f));
  if (!list.length) return;
  if (d.lim) {
    const used = sl.limUsed.get(key) || 0;
    if (used >= d.lim) return;
    sl.limUsed.set(key, used + 1);
  }
  const sub = { ...ev, targets };
  if (d.dl) later(sl, ev.f + SEC(d.dl), slot, key, ev, e2 => exec(sl, key, d, lv, slot, list.filter(t => t.alive || d.t === 'Resurrection'), { ...sub, ...e2 }));
  else exec(sl, key, d, lv, slot, list, sub);
}

/* 지연 실행 - 시전자가 쓰러지면 취소한다. fn 에는 그 프레임의 문맥(f, log, defer 해제)을 넘긴다. */
function later(sl, when, slot, src, ev, fn) {
  sl.queue.push({ at: when, fn: () => {
    const log = { fx: new Set(), until: 0 };
    fn({ f: when, log, hit: false, sk: null, scope: null, depth: 0, defer: ev.defer && sl.side.fullBurst == null });
    writeLog(sl, when, slot, src, log);
  } });
}

function exec(sl, key, d, lv, slot, list, ev) {
  const got = [];
  ev = { ...ev, casterHp: maxHpOf(sl, ev.f) };   // 한 번에 여럿에게 걸 때 시전자 최대 체력은 거는 순간의 값 하나
  for (const t of list) if (apply(sl, t, key, d, lv, slot, ev, list)) got.push(t);
  if (!got.length) return;
  if (d.c) {
    const raw = at(d.v, lv);
    const sub = { ...ev, parentG: d.g, depth: (ev.depth || 0) + 1, targets: d.to === 'Self' ? ev.targets : got,
      forG: d.t === 'TargetGroupid' || d.t === 'DamageFunctionTargetGroupId' ? raw : ev.forG };
    if (d.t === 'CycleUse') {
      const i = sl.cycleAt.get(key) || 0;
      sl.cycleAt.set(key, (i + 1) % d.c.length);
      runRef(sl, d.c[i], lv, slot, sub);
    } else for (const c of d.c) runRef(sl, c, lv, slot, sub);
  }
  /* 효과를 받은 같은 편 니케의 '효과 적용 시' 발동 */
  for (const t of got) {
    if (t.side !== sl.side) continue;
    const names = {};
    let any = false;
    if (listens(t, 'OnFunctionOn')) { names.OnFunctionOn = d.g; any = true; }
    if (t.justFull?.has(d.g) && listens(t, 'OnFullCount')) { names.OnFullCount = d.g; any = true; }
    if (d.b === 'Buff' && listens(t, 'OnFunctionBuffCheck')) { names.OnFunctionBuffCheck = d.t; any = true; }
    if (d.b === 'BuffEtc' && listens(t, 'OnFunctionBuffEtcCheck')) { names.OnFunctionBuffEtcCheck = d.t; any = true; }
    const full = t.justFull?.delete(d.g);
    if (any) trigger(t, names, { f: ev.f, targets: ev.targets, depth: (ev.depth || 0) + 1 });
    if (full && d.x) cancelFull(t, found(t, d.g, sl.side, ev.f), ev.f);
  }
}

/* 표에 '최대 중첩이 되면 해제'(x)로 적힌 묶음은 최대 중첩 발동 뒤 지운다 */
const cancelFull = (t, i, f) => { if (i?.d.x && i.stacks >= i.max) drop(t, i, f); };

/* ── 유지되는 효과 ───────────────────────────── */
/* 니케 필드로 바로 읽는 상태. 걸리거나 풀릴 때마다 남은 효과에서 다시 계산한다. */
const FIELD = { Stun: 'stunUntil', ImmuneDamage: 'invulnUntil', Immortal: 'undyingUntil', Hide: 'stealthUntil', HealShare: 'healShareUntil', Attention: 'tauntUntil' };
function sync(t, type) {
  const field = FIELD[type];
  if (!field) return;
  let until = -1;
  for (const i of t.inst) if (i.t === type && i.until > until) until = i.until;
  t[field] = until;
}

const HP_KIND = new Set(['maxHp', 'maxHpFlat']);
/* 효과 d 를 t 에게 건다. kind 는 엔진 능력치 버프 이름(없으면 상태만), value 는 중첩 1개의 값. */
function put(t, sl, key, d, lv, slot, kind, value, ev, extra) {
  const f = ev.f, dv = at(d.d[1], lv);
  let until = f, shots = 0, reloads = 0;
  switch (d.d[0]) {
    case 'TimeSec': case 'TimeSecVer2': if (dv > 0) until = f + SEC(dv) + (d.t === 'Stun' && slot === 'burst' ? STUN_LAG : 0); break;
    case 'Battles': case 'TimeSecBattles': until = Infinity; break;
    case 'Shots': until = Infinity; shots = Math.max(1, dv); break;
    case 'ReloadAllAmmoCount': until = Infinity; reloads = Math.max(1, dv); break;
    default:
  }
  const n = at(d.n ?? 1, lv), max = n > 1000 ? 1 : n;
  let list = t.gidx.get(d.g);
  if (!list) t.gidx.set(d.g, list = []);
  let i = list.find(x => x.by === sl && x.forG === ev.forG && x.until >= f);
  if (!i) {
    i = { t: d.t, g: d.g, key, d, by: sl, slot, lv, b: d.b, r: d.r, forG: ev.forG, kind, base: value, value, stacks: 1, max, until, at: f, offIf: d.off ? d.if : null, parentG: ev.parentG, ...extra };
    list.push(i);
    t.inst.push(i);
    if (kind) t.buffs.push(i);
    if (d.t === 'TimingTriggerValueChange') t.trigMods += 1;
  } else {
    i.max = max;
    if (max > 1) i.stacks = Math.min(max, i.stacks + 1);
    /* 같은 묶음의 다른 효과는 큰 쪽이 남고, 같은 효과를 다시 걸면 지금 값으로 바꾼다 */
    if (key === i.key || max > 1 || Math.abs(value) >= Math.abs(i.base)) Object.assign(i, { base: value, key, d, lv, offIf: d.off ? d.if : null, ...extra });
    i.value = i.base * i.stacks;
    i.until = Math.max(i.until, until);
    i.at = f;
  }
  if (max > 1 && i.stacks >= max && !i.full) { i.full = true; (t.justFull ||= new Set()).add(d.g); }
  if (i.stacks < max) i.full = false;
  if (shots) { i.shotsLeft = shots; i.mark = t.afterShot ? t.shots : null; }
  if (reloads) i.reloadsLeft = reloads;
  if (ev.scope && until === f && kind) ev.scope.push([t, i]);
  if (d.t === 'Attention') t.tauntFrom = f;
  sync(t, d.t);
  noteFx(ev, d, until);
  return i;
}

export function drop(t, i, f, quiet = false) {
  const k = t.inst.indexOf(i);
  if (k < 0) return;
  t.inst.splice(k, 1);
  const list = t.gidx.get(i.g);
  list.splice(list.indexOf(i), 1);
  if (i.kind) t.buffs.splice(t.buffs.indexOf(i), 1);
  if (i.t === 'TimingTriggerValueChange') t.trigMods -= 1;
  if (i.coverAdd) { t.coverMax = Math.max(0, t.coverMax - i.coverAdd); t.cover = Math.min(t.cover, t.coverMax); }
  i.until = Math.min(i.until, f - 1);
  sync(t, i.t);
  if (!quiet && t.alive && listens(t, 'OnFunctionOff')) trigger(t, { OnFunctionOff: i.g }, { f, targets: [], depth: 1 });
}
/* 은신은 직접 맞으면 풀린다 (나눠 받은 대미지와 지속 대미지로는 풀리지 않는다) */
export const showUp = (t, f) => { for (const i of t.inst.filter(x => x.t === 'Hide')) drop(t, i, f); };
/* 전염(Infection): 걸린 니케가 쓰러지면 값만큼의 가장 가까운 아군에게 같은 효과를 옮긴다 (하란) */
export function infect(t, f) {
  for (const i of t.inst.filter(x => x.t === 'Infection' && x.until >= f)) {
    const near = pickable(t.side.slots.filter(x => x?.alive && x !== t), f).sort(by(x => Math.abs(x.pos - t.pos)));
    if (near.length) run(i.by, i.key, i.lv, i.slot, { f, targets: near.slice(0, at(i.d.v, i.lv)) });
  }
}
/* 전투불능이 되면 걸려 있던 효과가 모두 사라진다 (부활 뒤에는 '부활 시' 효과가 다시 건다) */
export function clearAll(t) {
  t.inst = [];
  t.gidx.clear();
  t.buffs = t.buffs.filter(b => b.cube);
  t.trigMods = 0;
  for (const type of Object.keys(FIELD)) sync(t, type);
}

/* 끝난 효과와, 조건이 거짓이 된 조건부 효과(off)를 지운다 */
export function expire(side, f, onlyOff = false) {
  for (const t of side.slots) {
    if (!t?.inst.length) continue;
    for (const i of [...t.inst]) {
      if (!t.inst.includes(i)) continue;
      if (i.until < f) { if (!onlyOff) drop(t, i, f); continue; }
      if (i.offIf && !stillOk(t, i, f)) drop(t, i, f);
    }
  }
}
function stillOk(t, i, f) {
  const ev = { f, parentG: i.parentG };
  const grp = overlapGroup(i.d, ev, i.lv);
  return i.offIf.every(c => condOk(c, c[2] === 'FunctionTarget' ? t : i.by, i.by, ev, grp, i.lv));
}

/* 능력치 효과 - 값은 표의 1/100%. 부호가 있는 값은 그대로 두고, 감소로 적힌 값(재장전 시간 등)은 뒤집는다. */
const STAT = {
  AddDamage: ['dmgUp', 1], IncElementDmg: ['beatsUp', 1], StatCritical: ['critRate', 1], NormalStatCritical: ['critRateNormal', 1], StatCriticalDamage: ['critDmg', 1], FixStatCritical: ['critFix', 1],
  HealVariation: ['healUp', 1], GivingHealVariation: ['healGiven', 1], StatAmmoLoad: ['ammoPct', 1], NoOverlapStatAmmo: ['ammoPct', 1], StatReloadTime: ['reloadSpd', -1], FixStatReloadTime: ['reloadFix', -1],
  StatReloadBulletRatio: ['reloadRatio', 1], StatRateOfFire: ['rofUp', 1], StatRateOfFirePerShot: ['warmUp', 1], StatExplosion: ['rangeUp', 1], PenetrationDamage: ['pierceUp', 1],
  ProjectileExplosionDamage: ['splashUp', 1], StickyProjectileCollisionDamage: ['stickUp', 1], ShareDamageIncrease: ['splitUp', 1], DurationDamageRatio: ['dotUp', 1], DefIgnoreDamageRatio: ['ignoreUp', 1],
  InstantSequentialAttackDamageRatio: ['seqUp', 1], InstantAllBurstDamage: ['burstAoeUp', 1], SingleBurstDamage: ['burstSingleUp', 1], BarrierDamage: ['shieldDmgUp', 1], NormalDamageRatioChange: ['normalMul', 1],
  CoreShotDamageChange: ['coreUp', 1], DrainHpBuff: ['lifesteal', 1], IncBarrierHp: ['shieldUp', 1], AtkChangHpRate: ['atkPerLost', 1], DefChangHpRate: ['defPerLost', 1], ChangeHealChargeValue: ['ifakUp', 1],
  ExplosiveCircuitAccrueDamageRatio: ['bombUp', 1], FullChargeHitDamageRepeat: ['echo', 1], ChargeTimeChangetoDamage: ['overCharge', 1], StatInstantSkillRange: ['skillRange', 1],
  AtkReplaceMaxHpRate: ['atkIsHp', 1], ChangeMaxSkillCoolTimeUlti: ['burstCdMax', 1], DamageFunctionValueChange: ['fnDamage', 1],
};
/* 켜져 있는지만 보는 효과 */
const FLAG = { StatPenetration: 'pierce', ChangeNormalDefIgnoreDamage: 'ignoreDefNormal', AllAmmo: 'infiniteAmmo', StickyProjectileInstantExplosion: 'stickNow' };
const REDUCE = { ElectronicReduction: 'Electronic', WindReduction: 'Wind', WaterReduction: 'Water', FireReduction: 'Fire', IronReduction: 'Iron' };
/* 해로운 효과 면역이 막지 않는 것: 바로 들어가는 대미지와 표시용 상태 */
const NOT_BLOCKED = new Set(['Damage', 'DefIgnoreDamage', 'CoreDamage', 'None', 'RemoveFunctionGroup', 'FunctionOverlapChange', 'UseCharacterSkillId', 'DamageShareInstant', 'BuffRemove']);

const isLasting = (d, lv) => d.d[0] === 'TimeSecVer2' || d.d[0] === 'TimeSecBattles' || d.d[0] === 'Battles' || (d.d[0] === 'TimeSec' && at(d.d[1], lv) > 0);

/* 효과 하나를 대상 하나에게 적용한다. 적용되지 않으면(면역 등) false. */
function apply(sl, t, key, d, lv, slot, ev, list) {
  const f = ev.f, side = sl.side, foe = side.foe, enemy = t.side !== side, self = t === sl;
  if (enemy && d.b === 'DeBuff' && !NOT_BLOCKED.has(d.t)) {
    const guard = t.inst.find(i => i.t === 'DebuffImmune' && i.until >= f && i.left > 0);
    if (guard) { if (--guard.left <= 0) drop(t, guard, f); return false; }
  }
  /* 중첩 자리에 묶음 번호가 적혀 있으면 그 묶음의 지금 중첩 수를 곱한다 */
  const nRef = at(d.n ?? 1, lv);
  const mult = nRef > 1000 ? (stacksOn(t, nRef, side, f) || stacksOn(sl, nRef, side, f)) : 1;
  const raw = d.v == null ? 0 : typeof at(d.v, lv) === 'string' ? at(d.v, lv) : at(d.v, lv) * mult;
  const p = raw / 100;
  const add = (kind, value, extra) => put(t, sl, key, d, lv, slot, kind, value, ev, extra);
  const user = d.u === 'User';
  /* 1초마다 들어가는 효과: 비율만 저장하고 양은 들어가는 순간의 능력치로 계산한다. 다시 걸어도 간격은 이어진다. */
  const ticking = (tick, value = p, extra = {}) => { const i = add(null, value, { tick, user, ...extra }); i.next = i.next >= f ? i.next : f + TICK; return true; };

  if (STAT[d.t]) { add(STAT[d.t][0], p * STAT[d.t][1]); return true; }
  if (FLAG[d.t]) { add(FLAG[d.t], 1); return true; }
  if (REDUCE[d.t]) { add('reduceFrom', p, { element: REDUCE[d.t] }); return true; }

  switch (d.t) {
    case 'StatAtk':
      if (user && !self) add('atkFlat', (sl.stats.atkBase ?? sl.stats.atk) * p / 100); else add('atk', p);
      return true;
    case 'StatDef':
      if (COVER_TO.has(d.to)) add('coverDef', p);
      else if (user && !self) add('defFlat', sl.stats.def * p / 100); else add('def', p);
      return true;
    case 'AtkChangeMaxHpRate': add('atkFlat', ev.casterHp * p / 100); return true;
    case 'CopyAtk': add('atkFlat', Math.max(0, ...side.slots.filter(x => x?.alive && x !== t).map(x => effectiveAtk(x, f))) * p / 100); return true;
    case 'StatHp': case 'StatHpHeal': case 'FinalStatHpHeal': case 'CopyHp': {
      if (COVER_TO.has(d.to)) {
        const more = (user ? ev.casterHp : t.coverMax) * p / 100;
        t.coverMax += more;
        t.cover += more;
        add(null, more, { coverAdd: more });
        return true;
      }
      const before = maxHpOf(t, f);
      if (d.t === 'CopyHp') add('maxHpFlat', Math.max(...side.slots.filter(x => x?.alive).map(x => maxHpOf(x, f))) * p / 100);
      else if (d.t === 'FinalStatHpHeal') add('maxHpFlat', ev.casterHp * p / 100);
      else if (user && !self) add('maxHpFlat', sl.stats.hp * p / 100);
      else add('maxHp', p);
      /* '최대 체력만 ▲'(StatHp)이 아니면 늘어난 만큼 현재 체력도 는다 */
      if (d.t !== 'StatHp') t.hp += Math.max(0, maxHpOf(t, f) - before);
      return true;
    }
    case 'DamageReduction': add(p >= 0 ? 'reduce' : 'vuln', Math.abs(p)); return true;
    case 'StatAmmo': add(d.pct ? 'ammoPct' : 'ammoFlat', d.pct ? p : raw); return true;
    case 'StatShotCount': add(raw <= -100 ? 'pelletFix' : 'pellets', raw <= -100 ? 1 : raw); return true;
    case 'PlusInstantSkillTargetNum': add('extraTargets', raw); return true;
    case 'StatChargeTime': {
      if (hasType(t, raw < 0 ? 'DurationBuffCheckImmune' : 'DurationDebuffCheckImmune', f, i => i.word === 'StatChargeTime')) return false;
      /* 연속 차지 실측 주기(chargeRamp, seqBullets)에 이미 들어 있는 자기 차지 속도는 상태만 남긴다 */
      if (self && (sl.rule.chargeRamp || sl.rule.seqBullets)) add(null, 0);
      else if (!d.pct) add('chargeTime', p);
      else if (user && !self && raw < 0) add('chargeCasterMs', casterCutMs(sl.st.chargeNowMs?.() || framesToMs(sl.d.charge || 0), -p));
      else add('chargeSpd', -p);
      return true;
    }
    case 'FixStatChargeTime': add('chargeFix', p); return true;
    case 'StatChargeDamage': add(d.pct ? 'chargeMul' : 'chargeUp', p); return true;
    case 'ChargeDamageChangeMaxStatAmmo': add('chargeUp', p * magazineOf(t, f)); return true;
    case 'FirstBurstGaugeSpeedUp': add('gaugeFlat', (user ? sl : t).d.rate * p / 100); return true;
    case 'AddIncElementDmgType': add('beatsAlso', 1, { element: BEATS[ELEMENT[raw]] }); return true;
    case 'ChangeMaxSkillCoolTime2': add(d.pct ? 'act2Pct' : 'act2Sec', p); return true;
    case 'DebuffImmune': add(null, 0, { left: raw || 1 }); return true;
    case 'DurationBuffCheckImmune': case 'DurationDebuffCheckImmune': add(null, 0, { word: raw }); return true;
    case 'Stun':
      if (hasType(t, 'DurationDebuffCheckImmune', f, i => i.word === 'Stun')) return false;
      add(null, 0);
      return true;
    case 'Taunt':
      add(null, 0);
      Object.assign(t, { tauntedBy: sl, tauntedUntil: f + SEC(at(d.d[1], lv)), tauntedAt: f });
      return true;
    case 'DamageShare': add(null, raw, { cover: COVER_TO.has(d.to) }); return true;
    case 'OverHealSave': { const i = add(null, 0); t.store = { by: sl, cap: sl.stats.hp * p / 100, until: i.until }; return true; }
    case 'BarrierImmuneDamage': { const i = add(null, 0); t.shieldLock = { by: sl, skill: raw, until: i.until }; return true; }
    /* 그 묶음의 보호막을 지우고 유지되는 동안 다시 얻지 못하게 한다 (폴리 '폴리스 뱃지 제거') */
    case 'ImmuneInstallBarrier': t.shields = t.shields.filter(x => x.skill !== raw); add(null, 0, { blocks: raw }); return true;

    /* 바로 들어가거나 1초마다 들어가는 효과 */
    case 'Damage': case 'DefIgnoreDamage': case 'CoreDamage': case 'DurationDamage': {
      if (nRef > 1000 && !mult) return false;
      const fnUp = 1 + buffFor(sl, 'fnDamage', d.g, f) / 100;
      if (isLasting(d, lv)) {
        return ticking('dot', p * fnUp, { plain: !!d.plain });
      }
      const how = { ignoreDef: d.t === 'DefIgnoreDamage', core: d.t === 'CoreDamage', src: slot, ...burstHow(slot, d.to === 'AllMonster' ? 'all' : ev.sk?.span) };
      const hit = g => {
        if (!t.alive) return;
        skillHit(sl, t, p * fnUp / 100, g, side, foe, side.opts, how, ev.hit && g === f && d.to === 'Target');
        if (listens(sl, 'OnFunctionDamageCriticalHit')) trigger(sl, { OnFunctionDamageCriticalHit: d.g }, { f: g, targets: [t], crit: critRateOf(sl, g, {}), depth: (ev.depth || 0) + 1 });
      };
      /* 3버스트의 추가 대미지는 풀 버스트 시작 버프를 받은 뒤 계산한다 */
      if (ev.defer) side.pending.push({ sl, fn: hit }); else hit(f);
      noteFx(ev, d, f);
      return true;
    }
    case 'HealCharacter': {
      if (isLasting(d, lv)) return ticking('heal');
      const amount = (user ? ev.casterHp : maxHpOf(t, f)) * p / 100 * healGiven(sl, f);
      t.healedBy = sl;
      restore(t, amount, f);
      noteFx(ev, d, f);
      put(t, sl, key, d, lv, slot, null, 0, { ...ev, log: null });
      return true;
    }
    case 'HealCover': {
      if (isLasting(d, lv)) return ticking('cover');
      const amount = (user ? ev.casterHp : t.coverMax) * p / 100;
      healCover(t, amount, f);
      noteFx(ev, d, f);
      return true;
    }
    case 'CoverResurrection':
      if (t.cover > 0) return false;
      t.cover = t.coverMax * p / 100;
      noteFx(ev, d, f);
      trigger(t, { OnCoverResurrection: 1 }, { f, targets: [t], depth: (ev.depth || 0) + 1 });
      return true;
    case 'ChangeCurrentHpValue':
      if (isLasting(d, lv)) return ticking('hp');
      loseHp(t, p);
      return true;
    case 'HealBarrier': {
      if (isLasting(d, lv)) return ticking('shield');
      const amount = ev.casterHp * p / 100;
      healShield(t, sl, amount, f);
      noteFx(ev, d, f);
      return true;
    }
    case 'HealDecoy': {
      if (isLasting(d, lv)) return ticking('decoy');
      const amount = ev.casterHp * p / 100;
      healDecoy(t, amount, f);
      return true;
    }
    case 'Resurrection':
      if (t.alive) return false;
      Object.assign(t, { alive: true, downCounted: false, deathFrame: null, hp: t.stats.hp * (1 + (t.cfg.cubeHpPct || 0) / 100) * p / 100 });
      t.newStream(f + 1);
      side.events.push({ f, pos: t.pos, kind: 'revive' });
      trigger(t, { OnResurrection: 0 }, { f, targets: [t], depth: (ev.depth || 0) + 1 });
      for (const x of foe.slots) if (x?.alive) trigger(x, { OnResurrection: 1 }, { f, targets: [t], depth: (ev.depth || 0) + 1 });
      return true;

    /* 게이지, 재사용 시간, 탄 */
    case 'BurstGaugeCharge': side.gainNow[sl.pos] += p; add(null, 0); return true;
    case 'IncBurstDuration':
      /* 팀에 한 번. 풀 버스트 중이면 바로 늘리고, 아니면 다음 풀 버스트에 더한다 */
      if (t === list[0]) { if (inFull(side, f)) side.fbUntil += Math.sign(raw) * SEC(Math.abs(raw)); else side.fbBonus += Math.sign(raw) * SEC(Math.abs(raw)); }
      add(null, 0);
      return true;
    case 'ChangeCoolTimeUlti': if (t.burstAt != null) t.burstCut -= Math.sign(raw) * SEC(Math.abs(raw)); add(null, 0); return true;
    /* 재사용 시간 N% ▼ 는 발동한 시점에 남은 시간의 N% 를 줄인다 (센티 S2 영상 확인) */
    case 'ChangeCoolTimeSkill2': for (const a of t.acts) if (a.slot === 's2') a.cut += Math.max(0, a.at + secF(actPeriod(t, a, f)) - a.cut - f) * -raw / 10000; add(null, 0); return true;
    case 'GainAmmo': gainAmmo(t, d.pct ? raw / 10000 : null, raw, f); add(null, 0); return true;
    case 'AddTeamAmmo': side.spentNow += raw; return true;
    case 'ForcedReload': add(null, 0); t.reloadDue = true; return true;

    /* 다른 효과를 바꾸거나 지우는 효과 */
    case 'RemoveFunctionGroup':
      for (const i of [...(t.gidx.get(raw) || [])]) if (i.by.side === side) drop(t, i, f);
      add(null, 0);
      return true;
    case 'FunctionOverlapChange': overlapChange(sl, t, raw, at(d.n ?? 1, lv), f, ev); add(null, 0); return true;
    case 'DurationValueChange': {
      const conds = (d.if || []).filter(c => c[0] === 'IsFunctionOn');
      const own = conds.filter(c => c[2] === 'FunctionTarget');
      for (const c of own.length ? own : conds) { const i = found(t, at(c[1], lv), side, f); if (i && Number.isFinite(i.until)) { i.until += SEC(raw); sync(t, i.t); } }
      return true;
    }
    case 'BuffRemove': noteFx(ev, d, f); return removeMany(t, raw, f, i => i.b === 'Buff');
    case 'DebuffRemove': noteFx(ev, d, f); return removeMany(t, raw, f, i => i.b === 'DeBuff');

    /* 스킬 사용 */
    case 'UseCharacterSkillId':
      add(null, 0);
      /* 연사 무기는 사격 이벤트(rule.stream)가 쏘고, 이 스킬의 사용 전 효과만 첫 연사 발에 건다 (startStream) */
      if (sl.rule.stream && tableOf(sl).sk[d.s]?.k === 'ChangeWeapon') { sl.streamSkill = { key: d.s, lv, slot }; return true; }
      useSkill(sl, d.s, lv, slot, { ...ev, mult: mult * (ev.mult || 1), depth: (ev.depth || 0) + 1 });
      return true;
    case 'UseSkill1': case 'UseSkill2': {
      const own = d.t === 'UseSkill1' ? 's1' : 's2';
      for (const a of t.acts) if (a.slot === own) useSkill(t, a.key, levelOf(t, own), own, { f, targets: [], depth: (ev.depth || 0) + 1, log: ev.log });
      return true;
    }
    case 'DamageShareInstant': if (ev.sk) ev.sk.split = d.to; return true;
    case 'DefIgnoreSkillDamageInstant': if (ev.sk) ev.sk.ignoreDef = true; return true;
    case 'StickyProjectileExplosion': explodeStuck(sl, f); return true;
    /* 다른 묶음의 중첩 수를 옮겨 담는다 - 그 수를 곱하는 대미지가 읽는다 (신데렐라 '아름다움 중첩 복사') */
    case 'FullCountDamageRatio': { const i = add(null, 0); i.stacks = mult; return true; }
    /* 상태만 남기는 효과와 아레나에 영향이 없는 효과 */
    default: add(null, typeof raw === 'number' ? raw : 0); return true;
  }
}

const buffFor = (sl, kind, g, f) => sl.buffs.reduce((v, b) => v + (b.kind === kind && b.forG === g && b.until >= f ? b.value : 0), 0);
/* 버스트 스킬 대미지의 광역·단일 구분 */
const burstHow = (slot, span) => (slot === 'burst' ? { burstAoe: span === 'all', burstSingle: span === 'one' } : {});

function healCover(t, amount, f) {
  if (!(t.cover > 0)) return;
  t.cover = Math.min(t.coverMax, t.cover + amount);
  t.coverHealedAt = f;
}
/* 현재 체력 N% ▼ - 이것으로 쓰러지지는 않는다 */
const loseHp = (t, p) => { t.hp = Math.max(1, t.hp * (1 + p / 100)); };
function healShield(t, by, amount, f) {
  const own = t.shields.find(s => s.by === by && s.skill !== 'store' && shieldOn(s, f));
  if (own) own.hp += amount;
}
const healDecoy = (t, amount, f) => { if (decoyOn(t, f)) t.decoy = Math.min(t.decoyMax || Infinity, t.decoy + amount); };

/* 최근에 걸린 것부터 N개 해제. 표에 '해제 불가'(r 이 Clear 가 아님)로 적힌 효과와 조건이 맞는 동안 유지되는 효과(off, 영상 게이지로 확인)는 건너뛴다. */
function removeMany(t, n, f, test) {
  let left = n;
  for (let k = t.inst.length - 1; k >= 0 && left > 0; k--) {
    const i = t.inst[k];
    if (!i || i.r !== 'Clear' || i.until <= f || i.d.off || !test(i)) continue;
    drop(t, i, f);
    left -= 1;
    k = Math.min(k, t.inst.length);
  }
  return true;
}

/* 묶음 g 의 중첩을 n 만큼 바꾼다 (1 아래로는 내려가지 않고, 다 지우는 것은 RemoveFunctionGroup 이 한다).
   g 가 1 이면 중첩 가능한 이로운 효과 전부 ▲, 0 이면 해로운 효과 전부 ▼. */
function overlapChange(sl, t, g, n, f, ev) {
  const change = (i, k) => {
    i.stacks = Math.max(1, Math.min(i.max, i.stacks + k));
    i.value = i.base * i.stacks;
    if (i.stacks < i.max) { i.full = false; return; }
    if (i.full) return;
    i.full = true;
    if (t.side === i.by.side && listens(t, 'OnFullCount')) trigger(t, { OnFullCount: i.g }, { f, targets: [], depth: (ev.depth || 0) + 1 });
    cancelFull(t, i, f);
  };
  if (g > 1000) { const i = found(t, g, sl.side, f); if (i) change(i, n); return; }
  for (const i of [...t.inst]) if (i.max > 1 && i.until > f && (g === 1 ? i.b === 'Buff' : i.b === 'DeBuff')) change(i, g === 1 ? n : -n);
}

/* 탄환 충전·제거. 비율은 최대 장탄 기준이고 최대 장탄을 넘지 않는다. 다 비우면 바로 재장전한다. */
function gainAmmo(t, ratio, raw, f) {
  if (ratio < 0 && t.rule.stream) return;   // 연사 뒤 재장전은 사격 이벤트가 이미 처리한다 (라플라스 : 얼티밋 히어로)
  const gun = t.mode?.own && Number.isFinite(t.mode.ammo) ? t.mode : t.st;
  const max = gun === t.st ? magazineOf(t, f) : t.mode.ammoMax;
  if (!Number.isFinite(max)) return;
  gun.ammo = Math.max(0, Math.min(max, gun.ammo + (ratio != null ? Math.round(max * ratio) : raw)));
  if (gun === t.st && gun.ammo <= 0 && !t.mode?.own && t.st.phase === 'shoot') t.reloadDue = true;
}
/* 스킬로 시작한 재장전. 같은 프레임에 걸린 재장전 속도·비율이 들어가도록 효과를 모두 건 뒤에 부른다. */
export const startReloads = (side, f) => { for (const t of side.slots) if (t?.reloadDue) { t.reloadDue = false; if (t.alive) forceReload(t, f); } };
function forceReload(t, f) {
  if (t.mode?.own || reloading(t, f + 1)) return;
  const n = reloadFrames(t, f);
  t.hidden.fill(1, f + 1, Math.min(t.hidden.length, f + n + 1));
  t.aimReset = true;
  t.reloadAt = f + n;
  t.newStream(f + n);
}

/* 부착형 발사체: 붙은 발사체를 터뜨린다 (폭발 대미지 ▲ 와 폭발 범위를 받는다) */
function explodeStuck(sl, f) {
  const s = sl.stuckShot;
  if (!s || !sl.stuck) return;
  const center = s.t.alive ? s.t : aimNow(sl, f);
  if (center) for (let k = 0; k < sl.stuck; k++) blast(sl, center, s.pct, s.range, f);
  sl.stuck = 0;
}
function blast(sl, center, pct, range, f) {
  const cells = blastCells(range * (1 + buffSum(sl, 'rangeUp', f) / 100));
  oneAttack(() => { for (const x of sl.side.foe.slots) if (x?.alive && Math.abs(x.pos - center.pos) <= cells - 1) skillHit(sl, x, pct, f, sl.side, sl.side.foe, sl.side.opts, { src: 's2', splash: true, via: 'area' }, false); });
}

/* ── 대상 고르기 ───────────────────────────── */
function shuffle(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const by = (score, sign = 1) => (a, b) => sign * (score(a) - score(b)) || a.pos - b.pos;
/* 능력치 순서로 고르는 대상 */
function ranked(pool, pref, sl, f) {
  const atk = x => (x.alive ? effectiveAtk(x, f) : x.stats.atk);
  const s = [...pool];
  switch (pref) {
    case 'HighAttack': return s.sort(by(atk, -1));
    case 'HighAttackFirstSelf': return s.sort((a, b) => Number(b === sl) - Number(a === sl) || by(atk, -1)(a, b));
    case 'HighAttackLastSelf': return s.sort((a, b) => Number(a === sl) - Number(b === sl) || by(atk, -1)(a, b));
    case 'LowAttack': return s.sort(by(atk));
    case 'LowHP': return s.sort(by(x => x.hp));
    case 'LowHPLastSelf': return s.sort((a, b) => Number(a === sl) - Number(b === sl) || by(x => x.hp)(a, b));
    case 'HighHP': return s.sort(by(x => x.hp, -1));
    case 'LowHPRatio': return s.sort(by(x => x.hp / maxHpOf(x, f)));
    case 'HighMaxHP': return s.sort(by(x => maxHpOf(x, f), -1));
    case 'HighDefence': return s.sort(by(x => effectiveDef(x, f), -1));
    case 'LowDefence': return s.sort(by(x => effectiveDef(x, f)));
    case 'LowHPCover': return s.sort(by(x => x.cover));
    case 'LongInitChargeTime': return s.sort(by(x => x.d.charge || 0, -1));
    default: return s.sort((a, b) => a.pos - b.pos);
  }
}
const byCond = (cond, sl) => x => {
  if (cond === 'ExcludeSelf') return x !== sl;
  if (cond === 'DestroyCover') return x.cover <= 0;
  if (cond === 'BurstStep3') return x.d.step === 3;
  if (cond === 'OnlyWind') return x.d.element === 'Wind';
  return !ONLY[cond] || x.d.weapon === ONLY[cond];
};
const TRAIT = { Attacker: x => x.d.cls === 'Attacker', Defender: x => x.d.cls === 'Defender', Supporter: x => x.d.cls === 'Supporter',
  Fire: x => x.d.element === 'Fire', Water: x => x.d.element === 'Water', Wind: x => x.d.element === 'Wind', Electronic: x => x.d.element === 'Electronic', Iron: x => x.d.element === 'Iron' };

function pickAllies(sl, [pref, cond], n, f, dead = false) {
  let pool = sl.side.slots.filter(x => x && x.alive !== dead).filter(byCond(cond, sl));
  if (TRAIT[pref]) pool = pool.filter(TRAIT[pref]);
  if (pref === 'HaveDebuff') pool = pool.filter(x => x.inst.some(i => i.b === 'DeBuff' && i.until >= f));
  if (pref === 'Random') return n >= pool.length ? pool : shuffle(pool, sl.side.rand).slice(0, n);
  return ranked(pool, pref, sl, f).slice(0, n);
}

/* 무작위 대상은 은신한 적도 고르고, 그 밖에 한 명을 골라 때리는 스킬은 은신한 적을 뺀다 (사용자 확인). 능력치 기준 대상은 도발한 니케를 맨 앞에 둔다. */
function pickFoes(sl, [pref, cond], n0, ev) {
  const f = ev.f, all = sl.side.foe.slots.filter(x => x?.alive).filter(byCond(cond, sl));
  const n = Math.max(1, n0) + buffSum(sl, 'extraTargets', f);
  if (pref === 'Random') return n >= all.length ? all : shuffle(all, sl.side.rand).slice(0, n);
  const pool = pickable(all, f);
  if (pref === 'NearAim') {
    const first = (ev.targets || []).find(x => x.side !== sl.side && x.alive) || aimNow(sl, f);
    if (!first) return [];
    return [first, ...pool.filter(x => x !== first).sort((a, b) => Math.abs(a.pos - first.pos) - Math.abs(b.pos - first.pos) || a.pos - b.pos)].slice(0, n);
  }
  let list = ranked(pool, pref, sl, f);
  if (TRAIT[pref]) list = [...list.filter(TRAIT[pref]), ...list.filter(x => !TRAIT[pref](x))];
  const taunter = tauntTarget(sl, sl.side.foe, f);
  if (taunter) list = [taunter, ...list.filter(x => x !== taunter)];
  return list.slice(0, n);
}
/* 범위 스킬: 고른 대상 주변 radius 안의 적 */
function around(sl, center, radius, f) {
  const cells = blastCells(radius * (1 + buffSum(sl, 'skillRange', f) / 100));
  return sl.side.foe.slots.filter(x => x?.alive && Math.abs(x.pos - center.pos) <= cells - 1).sort((a, b) => Math.abs(a.pos - center.pos) - Math.abs(b.pos - center.pos) || a.pos - b.pos);
}

/* ── 스킬 한 번 사용 ───────────────────────────── */
const AREA = new Set(['InstantCircle', 'InstantArea', 'InstantCircleSeparate']);
const ALLY_FORM = new Set(['SetBuff', 'InstallBarrier', 'HealCharge']);
/* 맞을 때마다 '닿은 뒤 효과' 를 따로 거는 스킬 형태 */
const OWN_HIT = new Set(['InstantSequentialAttack', 'TargetingSequentialAttack', 'AutoFireWeapon', 'LaunchWeapon', 'ChangeWeapon', 'LaserBeam', 'TargetHitCountGetBuff']);
export function useSkill(sl, key, lv, slot, ev0) {
  const s = tableOf(sl).sk[key];
  if (!s || (ev0.depth || 0) > 24) return;
  const f = ev0.f, side = sl.side, v = s.v.map(x => at(x, lv)), sk = { split: null, ignoreDef: false, span: null };
  const scope = [];
  const ev = { ...ev0, sk, scope, parentG: undefined, forG: undefined, depth: (ev0.depth || 0) + 1 };
  const each = (keys, targets, extra) => { for (const k of keys || []) runRef(sl, k, lv, slot, { ...ev, targets, ...extra }); };

  /* 사용 전 효과. 대상에게 거는 것이 있으면 대상을 먼저 고른다 */
  const early = (s.bu || []).some(k => tableOf(sl).fn[k].to === 'Target');
  let picks = early ? choose(sl, s, v, ev) : null;
  each(s.bu, picks || ev0.targets || []);
  picks ??= choose(sl, s, v, ev);
  sk.span = s.k === 'InstantAll' || s.k === 'InstantAllParts' || s.k === 'InstantAllProjectile' ? 'all' : !ALLY_FORM.has(s.k) && picks.length === 1 ? 'one' : null;
  /* 대상을 지정한 스킬은 디코이가 대신 맞아 닿을 때의 효과(기절 등)도 걸리지 않는다. 폭발형은 디코이와 니케를 함께 맞힌다 (영상 확인) */
  const via = sk.span === 'all' ? null : AREA.has(s.k) ? 'area' : 'target';
  const reached = via === 'target' ? picks.filter(t => t.side === side || !decoyOn(t, f)) : picks;
  each(s.bh, reached);
  if (sk.split === 'AllMonster') picks = side.foe.slots.filter(x => x?.alive);

  const until = f + (s.d[0] === 'TimeSec' ? SEC(at(s.d[1], lv)) : s.d[0] === 'Battles' ? Infinity : 0);
  const near = s.p[0] === 'NearAim';
  const hitAll = (list, pct, extra = {}) => {
    if (!(pct > 0)) return;
    const how = { src: slot, via, split: !!sk.split, ignoreDef: sk.ignoreDef, ...burstHow(slot, sk.span), ...extra };
    const share = sk.split ? list.length : 1, rate = pct * (ev0.mult || 1) / 10000 / share;
    ev.log?.fx.add('damage');
    /* 풀 버스트 시작에 들어가는 버스트 본체 대미지 (헬름, 영상 실측): 풀 버스트 대미지 보너스는 받지 않는다 */
    if (ev.defer && sl.rule.burstAtFull) { side.pending.push({ sl, main: true, fn: g => { for (const t of list) if (t.alive) skillHit(sl, t, rate, g, side, side.foe, side.opts, { ...how, noFb: true }, false); } }); return; }
    oneAttack(() => { for (const t of list) if (t.alive) skillHit(sl, t, rate, f, side, side.foe, side.opts, how, false); });
  };
  const after = { hit: ev.hit && near };

  switch (s.k) {
    case 'InstantNumber': case 'InstantAll': case 'InstantAllParts': case 'InstantAllProjectile': case 'InstantCircle': case 'InstantArea': case 'InstantCircleSeparate':
      hitAll(picks, v[0]);
      break;
    case 'InstantSequentialAttack': case 'TargetingSequentialAttack': {
      if (s.k === 'TargetingSequentialAttack') { sl.lockOn = { pct: v[0], g: v[1], gap: v[2], lv, slot, key }; break; }
      const count = v[4] > 1000 ? stacksOn(sl, v[4], side, f) : v[1];
      sequence(sl, count, v[2], slot, key, ev, e2 => {
        const t = pickFoes(sl, s.p, 1, e2)[0];
        if (!t) return;
        e2.log?.fx.add('damage');
        const open = !decoyOn(t, e2.f);
        skillHit(sl, t, v[0] * (ev0.mult || 1) / 10000, e2.f, side, side.foe, side.opts, { src: slot, via, count: 1, ignoreDef: sk.ignoreDef, noFb: slot === 'burst', ...burstHow(slot, null) }, false);
        if (open) for (const k of s.ah || []) runRef(sl, k, lv, slot, { ...ev, ...e2, targets: [t], sk: { span: null } });
      });
      break;
    }
    case 'InstallBarrier': {
      const hp = maxHpOf(sl, f) * v[1] / 10000 * (1 + buffSum(sl, 'shieldUp', f) / 100);
      ev.log?.fx.add('shield');
      if (ev.log) ev.log.until = Math.max(ev.log.until, Math.min(until, f + 600 * FPS));
      if (s.shared) { addShield(side.shared, sl, s.g, hp, until, f); for (const x of side.slots) if (x?.alive) x.shieldedAt = f; }
      else for (const t of picks) if (!hasType(t, 'ImmuneInstallBarrier', f, i => i.blocks === s.g)) { addShield(t.shields, sl, s.g, hp, until, f); t.shieldedAt = f; }
      /* '다음 보호막 체력 ▲' 은 한 번 쓰면 끝난다 */
      for (const i of [...sl.inst]) if (i.t === 'IncBarrierHp') drop(sl, i, f);
      break;
    }
    case 'InstallDecoy':
      sl.decoy = Math.max(decoyOn(sl, f) ? sl.decoy : 0, maxHpOf(sl, f) * v[0] / 10000);
      sl.decoyMax = Math.max(sl.decoyMax || 0, sl.decoy);
      sl.decoyUntil = Math.max(sl.decoyUntil, until);
      ev.log?.fx.add('shield');
      break;
    case 'HealCharge': for (const t of picks) t.ifak = { sum: 0, cap: effectiveAtk(sl, f) * v[0] / 10000 * (1 + buffSum(sl, 'ifakUp', f) / 100), until }; break;
    case 'Stigma': if (picks[0]) { sl.stigma = { t: picks[0], until, sum: 0, cap: v[0] / 100 }; picks[0].stigmaRef = sl.stigma; ev.log?.fx.add('debuff'); } break;
    case 'ExplosiveCircuit': if (picks[0]) { sl.bomb = { t: picks[0], until, cap: v[0] / 100, range: v[1], sum: 0 }; ev.log?.fx.add('debuff'); } break;
    case 'HitMonsterGetBuff': {
      /* 표식이 있는 적을 맞힌 아군이 받는 효과: 첫 번째가 본체 명중, 두 번째는 파츠 명중(아레나 해당 없음) */
      const body = s.ref?.[0];
      for (const t of picks) t.hitMarks.push({ by: sl, key: body, lv, slot, until });
      break;
    }
    case 'TargetHitCountGetBuff': for (const t of pickFoes(sl, s.p, v[2], ev)) t.countMarks.push({ by: sl, keys: s.ref || [], lv, slot, need: v[1], base: t.hitCount, until }); break;
    case 'AutoFireWeapon': case 'LaunchWeapon': launch(sl, s, v, lv, slot, key, until, f); ev.log?.fx.add('damage'); if (ev.log) ev.log.until = Math.max(ev.log.until, until); break;
    case 'ChangeWeapon': case 'LaserBeam': changeWeapon(sl, s, v, lv, slot, until, ev); break;
    default: break;   // SetBuff: 고른 아군에게 연결 효과만 건다
  }
  /* 사용 후 효과, 대상에게 닿은 뒤 효과 순서 (아스카 : WILLE '효과 적용 후 안티 AT 필드 제거') */
  each(s.au, picks, after);
  if (!OWN_HIT.has(s.k)) each(s.ah, reached, after);
  for (const [t, i] of scope) drop(t, i, f, true);
  if (listens(sl, 'OnSkillUse')) trigger(sl, { OnSkillUse: s.g }, { f, targets: picks, depth: ev.depth });
}

function choose(sl, s, v, ev) {
  const f = ev.f, foes = () => sl.side.foe.slots.filter(x => x?.alive);
  switch (s.k) {
    case 'SetBuff':
      /* 화면에서 직접 고른 링크 대상이 있으면 그 자리로 한다 (자칼) */
      if (sl.rule.link && sl.cfg.linkManual && s.p[0] === 'HighAttackFirstSelf') return [sl, ...sl.cfg.linkSlots.map(p => sl.side.slots[p]).filter(x => x?.alive)];
      return pickAllies(sl, s.p, v[1], f, v[3] === 1);
    /* 네 번째 값이 10000 이면 우선 순위대로 고른 아군, 아니면 자신에게 (또는 공용 보호막) 설치한다 - 27건 모두 원문과 맞는다 */
    case 'InstallBarrier': return v[3] === 10000 ? pickAllies(sl, s.p, v[2], f) : [sl];
    case 'HealCharge': return pickAllies(sl, s.p, 1, f);
    case 'InstantAll': case 'InstantAllParts': return foes();
    case 'InstantAllProjectile': return [];   // 파괴 가능한 발사체 전체 - 니케는 대상이 아니다
    case 'InstantNumber': return pickFoes(sl, s.p, v[1], ev);
    case 'InstantCircle': case 'InstantArea': case 'InstantCircleSeparate': {
      const center = pickFoes(sl, s.p, 1, ev)[0];
      const limit = s.k === 'InstantCircleSeparate' ? v[3] : s.k === 'InstantCircle' ? v[1] : 0;
      const list = center ? around(sl, center, v[2], f) : [];
      return limit ? list.slice(0, limit) : list;
    }
    case 'ChangeWeapon': case 'InstallDecoy': return [sl];
    case 'TargetingSequentialAttack': return foes();
    default: return pickFoes(sl, s.p, 1, ev);
  }
}

/* 간격을 두고 이어지는 순차 공격 - 첫 발은 지금, 나머지는 간격(1/100초)마다 */
function sequence(sl, count, gap, slot, src, ev, fn) {
  for (let k = 0; k < count; k++) {
    if (k === 0) fn(ev);
    else later(sl, ev.f + SEC(gap * k), slot, src, ev, e2 => fn({ ...ev, ...e2 }));
  }
}
/* 풀 차지 사격 때 장전한 수만큼 이어 쏘는 순차 공격 (스노우 화이트 : 헤비암즈 '오토 파이어 레디') */
export function fireLockOn(sl, f) {
  const q = sl.lockOn;
  if (!q) return;
  /* '순차 공격 대미지 ▲ [1발 유지]' 는 쏘는 순간의 값이 이어지는 공격 전부에 적용된다 */
  const side = sl.side, count = stacksOn(sl, q.g, side, f), seqUp = buffSum(sl, 'seqUp', f);
  sequence(sl, count, q.gap, q.slot, q.key, { f, targets: [], log: { fx: new Set(), until: 0 } }, e2 => {
    const t = pickFoes(sl, ['Random', 'None'], 1, e2)[0];
    if (t) { e2.log.fx.add('damage'); skillHit(sl, t, q.pct / 10000, e2.f, side, side.foe, side.opts, { src: q.slot, via: 'target', count: 1, seqUp }, false); }
  });
}

/* 소환한 무기의 자동 공격. 총구를 차례로 쓰면(together 2) 분당 발사 수 x 총구 수로 쏜다. */
function launch(sl, s, v, lv, slot, key, until, f) {
  const auto = s.k === 'AutoFireWeapon', w = tableOf(sl).weapon[auto ? v[1] : v[2]];
  const perMin = auto ? at(w.rof[0], lv) * (w.together === 2 ? w.muzzle : 1) : v[1];
  sl.jobs.push({ from: f, k: 1, gap: FPS * 60 / perMin, until, slot, key, shot: g => {
    for (let n = auto ? 1 : v[3]; n > 0; n--) {
      const t = pickFoes(sl, s.p, 1, { f: g, targets: [] })[0];
      if (t) skillHit(sl, t, v[0] / 10000, g, sl.side, sl.side.foe, sl.side.opts, { src: slot, via: 'target', ...burstHow(slot, null) }, false);
    }
  } });
}

export function startStream(sl, f) {
  const k = sl.streamSkill;
  if (k) useSkill(sl, k.key, k.lv, k.slot, { f, targets: [] });
}

/* ── 사용 무기 변경 ───────────────────────────── */
/* 무기 제원은 표의 weapon 을 쓴다. 총구를 함께 쏘는 무기는 표시 대미지에 총구 수를 곱한다. */
function changeWeapon(sl, s, v, lv, slot, until, ev) {
  const f = ev.f, w = tableOf(sl).weapon[v[2]], beam = s.k === 'LaserBeam', d = sl.d;
  const charge = at(w.charge, lv), shots = s.d[0] === 'Shots' ? Math.max(1, at(s.d[1], lv)) : null;
  if (w.fire === 'StickyProjectileDirect') return stick(sl, w, v, slot, f, ev);
  if (sl.rule.stream) return undefined;
  const rpm = beam ? v[3] : v[1];
  /* 무기 종류, 분당 발사 수, 차지 시간이 원래 무기와 같으면 원래 사격 흐름을 그대로 쓴다 */
  const same = !beam && !shots && w.weapon === d.weapon && !charge && !d.charge && (w.weapon === 'MG' ? w.rof[0] === d.rof0 : rpm === d.rof);
  const fix = sl.rule.weaponShot || {};
  const m = {
    until: shots ? Infinity : until, own: !same, at: f, w, weapon: w.weapon, beam, slot,
    pct: v[0] / 100 * (w.together === 1 ? w.muzzle : 1), tick: beam ? v[1] / 100 : null,
    range: !beam && w.weapon === 'RL' ? w.range : 0, fullCharge: at(w.full, lv) / 100, pierce: w.pierce > 0, allTargets: w.fire === 'MultiTarget',
    ah: s.ah, lv, chargeMs: charge * 10, rpm, warm: w.weapon === 'MG' && !beam ? { now: w.rof[0], step: w.rof[2] } : null,
    first: beam ? secF(0.5) : fix.first ?? null, shotsLeft: shots, count: 0, reload: at(w.reload, lv) / 100, next: null,
    units: w.weapon === 'SG' ? w.shots * w.muzzle : w.muzzle, rate: w.energy[0] / 10000,
  };
  /* 장탄 99·999 는 표에서 '무한' 을 뜻한다 */
  m.ammoMax = m.ammo = shots || !w.ammo || w.ammo === 99 || w.ammo >= 900 ? Infinity : gunMagazine(sl, w.ammo, { ...sl.cfg, ammoMax: null }, f);
  sl.mode = sl.gun = m;
  sl.aimReset = true;
  ev.log?.fx.add('mode');
  if (ev.log && Number.isFinite(m.until)) ev.log.until = Math.max(ev.log.until, m.until);
  if (m.own) { sl.st.t = Infinity; sl.hidden.fill(0, f + 1); sl.reloadAt = null; }   // 원래 무기는 멈춘다
  return m;
}

/* 부착형 유탄 한 발 (라피 : 레드 후드): 부착 대미지는 바로, 폭발은 '즉시 폭발' 상태면 바로, 아니면 쌓아 둔다 */
function stick(sl, w, v, slot, f, ev) {
  const t = aimNow(sl, f);
  if (!t) return;
  const pct = v[0] / 10000;
  ev.log?.fx.add('damage');
  skillHit(sl, t, pct * (1 + buffSum(sl, 'stickUp', f) / 100), f, sl.side, sl.side.foe, sl.side.opts, { src: slot, via: 'target' }, false);
  sl.stuckShot = { t, pct, range: w.range };
  if (buffSum(sl, 'stickNow', f) > 0) blast(sl, t, pct, w.range, f); else sl.stuck += 1;
}

/* ── 프레임마다 ───────────────────────────── */
const actPeriod = (sl, a, f) => Math.max(1, a.cd * (1 + (a.slot === 's2' ? buffSum(sl, 'act2Pct', f) : 0) / 100) + (a.slot === 's2' ? buffSum(sl, 'act2Sec', f) : 0));

/* 1초마다 들어가는 효과 */
export function runTicks(side, f) {
  for (const t of side.slots) {
    if (!t?.alive) continue;
    for (const i of [...t.inst]) {
      if (!i.tick || i.next > f || f > i.until) continue;
      i.next += TICK;
      const part = base => i.value / 100 * (i.user ? maxHpOf(i.by, f) : base);
      switch (i.tick) {
        case 'dot': strike(i.by, t, i.value / 100, f, i.by.side, side, side.opts, i.plain ? { src: 'dot' } : { dot: true, src: 'dot' }); break;
        case 'heal': t.healedBy = i.by; restore(t, part(maxHpOf(t, f)) * healGiven(i.by, f), f); break;
        case 'cover': healCover(t, part(t.coverMax), f); break;
        case 'hp': loseHp(t, i.value); break;
        case 'shield': healShield(t, i.by, part(maxHpOf(i.by, f)), f); break;
        case 'decoy': healDecoy(t, part(maxHpOf(i.by, f)), f); break;
        default:
      }
      if (!t.alive) break;
    }
  }
}

/* 체력 비율 감시. 'N% 이하 도달'은 위에서 아래로, 'N% 이상 도달'은 아래에서 위로 닿는 순간이다. */
function watchHp(sl, r, f) {
  const team = r.name.startsWith('OnTeam'), up = r.name.endsWith('Up');
  const pool = team ? sl.side.slots.filter(x => x?.alive) : [sl];
  const full = r.need >= 10000;
  const on = t => (up ? ratioOf(t, f) >= r.need - 1e-6 : full ? ratioOf(t, f) < 10000 - 1e-6 : ratioOf(t, f) <= r.need + 1e-6);
  const first = !r.armed;
  r.armed ??= {};
  for (const t of pool) {
    const now = on(t), was = r.armed[t.pos] ?? (up && !team ? false : now);
    r.armed[t.pos] = full && !up ? false : now;
    if (full && !up) {
      /* 최대 체력에서 깎이는 순간 */
      const wasFull = r.fullAt?.[t.pos] ?? true;
      (r.fullAt ||= {})[t.pos] = !now;
      if (now && wasFull) fire(sl, r, { f, targets: [t] });
    } else if (now && !was) fire(sl, r, { f, targets: [t] });
  }
  return first;
}
const HP_WATCH = new Set(['OnHpRatioUnder', 'OnHpRatioUp', 'OnTeamHpRatioUnder', 'OnTeamHpRatioUp']);

/* 프레임 시작의 발동: 전투 시작, 버스트 단계, 지연 실행, 풀 버스트 종료, 체력·회복·보호막 감시, 시간 주기, 재장전, 액티브 스킬 */
export function runTriggers(side, foe, f) {
  const alive = () => side.slots.filter(x => x?.alive);
  const all = names => { for (const sl of alive()) trigger(sl, names, { f, targets: [] }); };
  /* OnSpawnEnemy 는 랩쳐 등장이라 아레나에서 발동하지 않는다: 표가 상대 니케용 경로를 따로 둔다 (OnStart + IsCheckEnemyNikke, IsCharacter) */
  if (f === 0) all({ OnStart: 1 });
  if (side.full != null && f === side.full + 1) all({ OnEnterBurstStep: 1 });
  if (side.fullBurst === f) {
    /* 버스트 본체 대미지는 풀 버스트 시작 버프보다 먼저 들어간다 (영상 확인) */
    const main = side.pending.filter(q => q.main);
    side.pending = side.pending.filter(q => !q.main);
    for (const q of main) if (q.sl.alive) q.fn(f);
    all({ OnEnterBurstStep: 4 });
    const list = side.pending;
    side.pending = [];
    for (const q of list) if (q.sl.alive) q.fn(f);
  }
  for (const sl of side.slots) {
    if (!sl?.queue.length) continue;
    const now = sl.queue.filter(q => q.at <= f);
    if (!now.length) continue;
    sl.queue = sl.queue.filter(q => q.at > f);
    for (const q of now) if (sl.alive) q.fn();
  }
  if (side.fullBurst != null && side.fbUntil === f) all({ OnEndFullBurst: 1, OnEnterBurstStep: 0 });

  for (const sl of side.slots) {
    if (!sl?.alive) continue;
    for (let k = 0, n = sl.regs.length; k < n; k++) {
      const r = sl.regs[k];
      if (HP_WATCH.has(r.name)) watchHp(sl, r, f);
      else if (r.name === 'OnCheckTime') { if (f - r.last >= Math.max(1, SEC(needOf(sl, r)))) { r.last = f; fire(sl, r, { f, targets: [] }); } }
      else if (r.name === 'OnBrokenBarrier') {
        const has = sl.shields.some(s => s.skill === r.need && shieldOn(s, f));
        if (r.had && !has) fire(sl, r, { f, targets: [] });
        r.had = has;
      } else if (r.name === 'OnInstallBarrier') { if (sl.shieldedAt > r.lastAt && sl.shieldedAt < f) { r.lastAt = sl.shieldedAt; fire(sl, r, { f, targets: [] }); } }
      else if (r.name === 'OnHealedBy') { if (sl.healedAt > r.lastAt && sl.healedAt < f) { r.lastAt = sl.healedAt; fire(sl, r, { f, targets: sl.healedFrom ? [sl.healedFrom] : [] }); } }
      else if (r.name === 'OnHealCover') { if (sl.coverHealedAt > r.lastAt && sl.coverHealedAt < f) { r.lastAt = sl.coverHealedAt; fire(sl, r, { f, targets: [] }); } }
    }
    if (sl.reloadAt != null && sl.reloadAt <= f) {
      sl.reloadAt = null;
      for (const i of [...sl.inst]) if (i.reloadsLeft && --i.reloadsLeft <= 0) drop(sl, i, f);
      trigger(sl, { OnEndReload: 1 }, { f, targets: [] });
    }
    /* 기절 중에는 액티브 스킬만 멈춘다 (사용자 확인) */
    if (sl.stunUntil < f) {
      for (const a of sl.acts) {
        if (!a.cd || f < a.at + secF(actPeriod(sl, a, f)) - a.cut) continue;
        a.at = f;
        a.cut = 0;
        castSkill(sl, a.key, a.slot, { f, targets: [] });
      }
    }
    for (const j of sl.jobs) {
      while (j.from + ceilF(j.k * j.gap) <= f && f <= j.until) { j.k += 1; j.shot(f); }
    }
    sl.jobs = sl.jobs.filter(j => j.until > f);
  }
  /* 명중 횟수를 채운 표식 (일레그 : 붐 앤 쇼크 빙의) */
  for (const t of foe.slots) {
    if (!t?.countMarks.length) continue;
    for (const m of t.countMarks) if (m.by.alive && t.hitCount - m.base >= m.need) { m.done = true; for (const k of m.keys) runRef(m.by, k, m.lv, m.slot, { f, targets: [t], depth: 1 }); }
    t.countMarks = t.alive ? t.countMarks.filter(m => !m.done && m.until >= f) : [];
  }
}

/* 스킬 한 번을 타임라인 기록과 함께 쓴다 */
export function castSkill(sl, key, slot, ev) {
  const log = { fx: new Set(), until: 0 };
  useSkill(sl, key, levelOf(sl, slot), slot, { ...ev, log });
  writeLog(sl, ev.f, slot, slot === 'burst' ? 'burst' : key, log);
}

/* 사격 한 발이 끝난 뒤: '[N발 유지]' 효과를 줄인다. 이 사격의 대미지 뒤에 새로 걸린 것은 다음 사격부터 센다. */
export function countShot(sl, f) {
  for (const i of [...sl.inst]) {
    if (!(i.shotsLeft > 0)) continue;
    if (i.mark === sl.shots) { i.mark = null; continue; }
    if (--i.shotsLeft <= 0) drop(sl, i, f);
  }
}

/* 바뀐 무기에 맞은 적에게 거는 효과 (무기 변경 스킬의 ah) */
export function hitWith(sl, m, targets, f) {
  const log = { fx: new Set(), until: 0 };
  for (const k of m.ah) runRef(sl, k, m.lv, m.slot, { f, targets, hit: true, depth: 1, log });
  writeLog(sl, f, m.slot, 'gun', log);
}

/* 표식이 있는 적을 맞힌 아군에게 효과를 건다 (D : 킬러 와이프 타겟 섬멸) */
export function markedHit(sl, t, f) {
  for (const m of t.hitMarks) if (m.until >= f && m.by.side === sl.side) runRef(m.by, m.key, m.lv, m.slot, { f, targets: [sl], depth: 1 });
}

/* 받는 대미지를 나누는 아군 묶음. 여러 묶음에 들면 가장 나중에 걸린 것. 몫은 표의 값으로 정한다: (10000 + 값) 비율 (베이: 자신 4, 아군 1.5, 엄폐물 131). */
export function shareGroup(t, f) {
  let own = null;
  for (const i of t.inst) if (i.t === 'DamageShare' && !i.cover && i.until >= f && (!own || i.at >= own.at)) own = i;
  if (!own) return null;
  const parts = [], covers = [];
  for (const m of t.side.slots) {
    if (!m?.alive) continue;
    for (const i of m.inst) if (i.t === 'DamageShare' && i.by === own.by && i.until >= f) (i.cover ? covers : parts).push([m, 1 + i.base / 10000]);
  }
  return { by: own.by, group: parts.map(x => x[0]), parts, covers };
}

/* 이번 프레임에 맞은 횟수로 발동하는 스킬. 받는 대미지를 나눈 아군의 피격도 세는 니케(rule.link, 자칼)는 묶인 아군 몫을 더한다. */
export const hurtCount = (sl, f) => {
  let n = sl.hitNow + sl.skillHits;
  if (sl.rule.link) { const g = shareGroup(sl, f); if (g?.by === sl) for (const x of g.group) if (x !== sl) n += x.hitNow + x.skillHits; }
  return n;
};

/* 전투 시작에 조건 없이 자신에게 걸리는 공격력 ▲: { pct: 공격력 비율, hp: 최대 체력 비례 } (화면의 최종 공격력 표시용) */
export function startAttack(data, rid, cfg = {}) {
  const t = data.skills, n = t.nikkes[rid], out = { pct: 0, hp: 0 };
  if (!n) return out;
  const phase = cfg.treasure ? data.nikkes[rid].fav?.phase || {} : {};
  const started = new Set();
  for (const slot of ['s1', 's2']) {
    const root = phase[slot] && (cfg.treasureLevel ?? 2) + 1 >= phase[slot] ? n.fav?.[slot] || n[slot] : n[slot];
    if (root[0] !== 'state') continue;
    for (const k of root[1]) {
      const d = t.fn[k], on = d.on?.[0];
      if (!(on === 'OnStart' || (on === 'OnFunctionOn' && started.has(d.on[1]))) || d.d[0] !== 'Battles'
        || !['Self', 'AllCharacter'].includes(d.to) || d.if?.some(c => c[0] !== 'IsAlive')) continue;
      started.add(d.g);
      const v = at(d.v, cfg.skills?.[slot] ?? 10) / 10000;
      if (d.t === 'StatAtk') out.pct += v;
      else if (d.t === 'AtkChangeMaxHpRate') out.hp += v;
    }
  }
  return out;
}
