/* 아레나 버스트 타이밍 시뮬레이터 (Draft, 화면 없음). 니케마다 프레임별 충전 이벤트를 만들어 팀 게이지가 100 에 닿는 프레임과 버스트 체인을 구한다.
   아레나는 30FPS 로 돌아가므로(AR 6f·SG 42f·MG 상한 2f·차지 단축 2f 단위, 60fps 영상 기준) 1프레임 = 1/30초다. 소수 프레임은 다음 정수 프레임으로 올린다.
   발당 충전량·탄창·재장전·차지 시간은 CDN(data/arena.json) 값이고, 공격 간격·착탄 지연·체인 간격은 영상 실측값이다(주석의 숫자는 60fps 영상 프레임). */

export const FPS = 30;
/* 초 → 프레임, 60fps 영상 프레임 → 프레임 (소수는 올림, 부동소수 오차 1e-9 는 뺀다) */
export const ceilF = x => Math.ceil(x - 1e-9);
export const secF = s => ceilF(s * FPS);
export const fromVideo = f60 => ceilF(f60 * FPS / 60);
export const RL_FRAMES = 38;
export const HORIZON = 450;

/* 게이지 100 → 1버스트는 게이지 가득 섬광부터 1단계 사용까지의 최빈값(25f, 53건 중 47건이 23~26f)이다.
   다음 버스트까지는 컷신을 끈 영상의 HUD 단계 전환 간격(31~33f)이다. */
export const FIRST_BURST_DELAY = 13;   // 게이지 100 → 1버스트 (영상 25f, nikke-synergy 0.433초)
export const NEXT_BURST_DELAY = 16;    // 다음 버스트까지 (영상 32f)
export const FULL_BURST_DELAY = 3;   // 3버스트 → 풀 버스트 시작 (새 UI 영상의 단계 카운트다운 실측 6f)
/* 전투 시작 → 첫 사격. 영상에서 전투 시작 효과 뒤 11f 동안 사격이 없고, 12f 에 총구 섬광·대미지 숫자·탄 수 감소가 함께 뜬다(MG·AR·SMG·SG 첫 탄 11-13f, 82건). */
export const START_DELAY = 6;
/* RL·SR 풀 차지 사격 → 다음 차지 시작 (사용자 로스터로 차지 시간을 아는 영상의 탄 수 감소 간격 실측). 이 동안 숨지 않는다. 무기 변경 모드 사격도 같은 값을 쓴다. */
export const RECOVER = 6;

/* 무기별 실제 공격 간격 (프레임, 영상 AR 6f·SMG 4f·SG 42f). 표기 연사 속도보다 약간 길다. */
const AUTO_INTERVAL = { 720: 3, 1440: 2, 90: 21 };
export const autoInterval = rof => AUTO_INTERVAL[rof] ?? fromVideo(Math.ceil(3600 / rof) + 1);

/* 차지 시간 (2026-12-11 사용자 지시, 사격장 HUD 차지 배율 증가량 실측 2차 보고서의 H4 모델).
   같은 수치의 차지 속도 ▲ 끼리 묶고, 묶음마다 '기본 차지 초 x 묶음 합 %' 를 0.01초 단위로 반올림해 기본 차지에서 뺀다.
   차지는 30FPS 한 프레임에 33ms(round(1000/30)) 씩 쌓이므로 프레임 = ceil(차지 ms / 33) 이다 (1초 31프레임, 리버렐리오 1.3초 40프레임). */
export const CHARGE_TICK_MS = Math.round(1000 / FPS);
/* 엔진 프레임 -> ms (데이터 차지는 초 x 30: 1초 30, 1.5초 45, 0.3초 9) */
export const framesToMs = f => Math.round(f * 1000 / FPS);
export const chargeTicks = ms => Math.max(1, Math.ceil(ms / CHARGE_TICK_MS - 1e-9));
/* 차지 단축 ms. 값은 basis point 정수로 묶어 반올림 경계가 부동소수 오차로 흔들리지 않게 한다. 100% 이상이면 차지 없이 쏜다(최소 1프레임). */
export function chargeCutMs(values, baseMs) {
  const groups = new Map();
  for (const v of values) if (v > 0) { const bp = Math.round(v * 100); groups.set(bp, (groups.get(bp) || 0) + 1); }
  let cut = 0;
  for (const [bp, n] of groups) cut += Math.floor((baseMs * bp * n + 50000) / 100000) * 10;
  return Math.min(cut, baseMs);
}
/* 시전자 기준 차지 속도: 시전자 차지 ms x N% 를 0.01초 단위로 반올림한 ms (반올림은 옵션 묶음과 같게 둔 가정) */
export const casterCutMs = (ownMs, pct) => Math.round(ownMs * pct / 1000) * 10;

/* 차지 속도 ▼ 합(음수) - 차지 시간이 그 비율만큼 늘어난다 (에이다 특수 개조 300% ▼) */
export const slowOf = values => values.reduce((s, v) => s + (v < 0 ? -v : 0), 0);

/* 차지 속도 ▲ 합 (화면 표시용): 옵션·큐브·버프의 실제 값을 반올림 없이 모두 더한다. 차지 계산은 chargeCutMs 가 묶음별로 한다. */
export function sumChargeSpeed(values) {
  return values.reduce((t, v) => t + (v > 0 ? v : 0), 0);
}

/* 로켓이 맞기까지의 지연 (쏘는 RL 의 자리, 영상 16f·14f). 공격·방어 공통으로 P1~P3 이 P4·P5 보다 늦다. */
export function landDelay(pos) {
  return pos <= 2 ? 8 : 7;
}

/* 폭발 반경 → 로켓 1발의 타격 단위 (명중 대상 수 x 2). */
function rocketUnits(range) {
  if (range >= 750) return 6;
  if (range >= 500) return 4;
  return 2;
}

function baseUnits(n) {
  switch (n.weapon) {
    case 'RL': return n.charge ? rocketUnits(n.range) * n.muzzle : 4;
    case 'SG': return n.shots * n.muzzle;
    case 'SMG': case 'AR': case 'MG': case 'SR': return n.muzzle;
    default: return 1;
  }
}

/* { skill, values } 를 스킬 레벨로 찾는다. */
const atLevel = (lvRule, skills) =>
  lvRule ? (lvRule.values[(skills?.[lvRule.skill] ?? 10) - 1] ?? 0) : 0;

/* 규칙 + 애장품 규칙. */
export function ruleOf(data, rid, treasure) {
  const r = data.rules[rid];
  if (!r) return {};
  return treasure && r.fav ? { ...r, ...r.fav } : r;
}

/* 재장전 프레임. RELOAD_DELAY 는 숨는 지연과 나오는 지연(데이터 0.2초씩)의 합이다 (영상 실측).
   ratio(%)는 한 번에 채우는 탄의 비율이다. 100 보다 작은 클립 장전은 다 찰 때까지 반복하고, 첫 탄이 차기 전에 한 번만큼의 준비 동작이 붙는다. */
export const RELOAD_DELAY = 10;
const CLIP_PREP = 1;
export function reloadSpan(seconds, pct, ratio, max) {
  const ms = seconds * 1000 * (1 - pct / 100);
  if (ms <= 0) return 1;
  const clips = ratio < 100 ? Math.ceil(max / Math.max(1, Math.round(max * ratio / 100))) + CLIP_PREP : 1;
  return RELOAD_DELAY + chargeTicks(ms) * clips;
}
export const hasTreasureRule = (data, rid) => !!data.rules[rid]?.fav;

/* 니케 한 명의 충전 이벤트 [{ f, gain, units }].
   cfg: { chargeValues: [%...], gaugePct, ammoPct | ammoParts | ammoMax, reloadPct, skills, treasure } */

/* 최대 장탄. 게임은 같은 단계 옵션끼리 묶어 '발 수'로 반올림(.5 올림)한 뒤 더한다 (nipago/effective.js 와 같은 모델).
   소장품·큐브도 묶음 하나로 본다. 영상의 최대 장탄 25명으로 확인했다. ammoMax 는 영상에서 읽은 값을 그대로 쓴다. */
export function magazine(base, cfg) {
  if (cfg.ammoMax) return cfg.ammoMax;
  const parts = cfg.ammoParts || (cfg.ammoPct ? [cfg.ammoPct] : []);
  return Math.max(1, base + parts.reduce((s, p) => s + Math.floor((2 * base * Math.round(p * 100) + 10000) / 20000), 0));
}
/* 사격 이벤트 생성기. 결정 프레임(st.t)마다 WAIT 를 내고, 전투(arena-battle.js)는 그 프레임이 되면 이어서 뽑는다.
   live 가 있으면 사격마다 전투 중 버프(차지 속도·최대 장탄·재장전 속도·펠릿)를 읽고, st.ammo 는 탄환 충전이 바로 바꾼다.
   이벤트 phase 는 같은 프레임 안 처리 순서다 (0 사격, 1 주기 충전, 2 지속 대미지). { cover: [a, b] } 는 엄폐 구간. */
export const WAIT = Symbol('wait');
export function* shotStream(data, rid, cfg, pos, side, horizon = HORIZON, live = null, st = {}, start = 0) {
  const n = data.nikkes[rid];
  if (!n) return;
  const rule = ruleOf(data, rid, cfg.treasure);
  /* 스킬 효과(자기 게이지 충전 속도, 차지 속도 중첩, 발당 추가 충전)는 전투 중(live)에는 arena-func.js 가 걸고, 전투 밖 타임라인에서만 규칙 값으로 넣는다 */
  const own = live ? {} : rule;
  const multNow = () => (1 + (cfg.gaugePct || 0) / 100) * (1 + atLevel(own.selfGauge, cfg.skills) / 100);
  let seq = 0;
  const buf = [];
  const add = (f, units, flat = 0, bullets = 0, phase = 0) => {
    if (f > horizon) return null;
    const e = { f: ceilF(f), gain: units * (n.rate * multNow()) + flat, units, bullets, phase, seq: seq++ };
    buf.push(e);
    return e;
  };
  function* flush() { while (buf.length) yield buf.shift(); }
  const liveCharge = () => live?.charge?.() || [];
  const ammoMaxNow = () => rule.noReload ? Infinity
    : live ? magazine(n.ammo, { ...cfg, ammoParts: [...(cfg.ammoParts || (cfg.ammoPct ? [cfg.ammoPct] : [])), ...(live.ammoParts?.() || [])] }) + (live.ammoFlat?.() || 0)
    : magazine(n.ammo, cfg);
  /* 재장전 속도 합이 100% 를 넘으면 즉시 재장전으로 본다 (최소 1프레임) */
  const reloadNow = () => live?.reloadFrames?.() ?? reloadSpan(n.reload, cfg.reloadPct || 0, n.clip ?? 100, ammoMaxNow());
  const load = () => { if (!st.keepAmmo || !(st.ammo > 0)) st.ammo = ammoMaxNow(); };
  /* 엄폐 모션 (진단용 cfg.coverMotion = {pre, post, shift}): 엄폐마다 들어가는 모션 post f 와 나오는 모션 pre f 를 엄폐 구간에 붙인다 */
  const CM = cfg.coverMotion;
  const motion = CM ? (CM.pre || 0) + (CM.post || 0) : 0;
  const motionShift = CM?.shift ? motion : 0;   // shift: 사격 재개도 모션만큼 늦춘다

  const p = rule.periodic;
  if (p && !st.resumed) for (let t0 = start + p.first; t0 <= horizon; t0 += p.every) for (const o of p.offsets) add(t0 + o, p.units, 0, 0, 1);
  /* 무기 변경 '장탄 수 무한' 동안은 탄을 쓰지 않는다 */
  const spend = n0 => (live?.infinite?.() ? 0 : n0);
  yield* flush();

  if (n.weapon === 'MG') {
    /* 연사 공식: 표기 시작 연사에서 발마다 빨라지고, 프레임당 1발이 상한이다(30FPS 라 초당 30발, 아레나 영상 2f 1발).
       탄창을 비우면 재장전한 뒤 예열부터 다시 한다. */
    const mult = rule.hits || 1;
    let f = start, rpm = n.rof0, fired = 0;
    load();
    while (f <= horizon) {
      st.t = ceilF(f);
      yield WAIT;
      add(f, mult, 0, 1);
      st.ammo -= spend(1);
      /* 탄충 큐브: 10발 사격마다 탄환 N발 충전 (N = 큐브 수치, 큐브 레벨에 따라 1·2·3발) */
      if (cfg.bastion && ++fired % BASTION_EVERY === 0) st.ammo += cfg.bastion;
      yield* flush();
      st.t = ceilF(f) + 1;
      st.phase = 'decide';
      yield WAIT;
      st.phase = 'shoot';
      if (st.ammo <= 0) {
        const reloadFrames = reloadNow();
        st.ammo = ammoMaxNow();
        rpm = n.rof0;
        yield { cover: [ceilF(f) + 1, ceilF(f + reloadFrames) + motion] };
        f += reloadFrames + motionShift;
      } else {
        st.ammo = Math.min(st.ammo, ammoMaxNow());
        /* 발마다 연사를 먼저 올리고 그 연사의 간격을 프레임으로 올린다. 아레나 MG 약 45건의 n발째 영상 프레임 0, 23, 37, 49, 56, 64, 71, 78, 82, 86, 90 과 맞는다.
           머신건 예열 속도 ▲/▼ 는 발마다 오르는 연사 폭을 바꾼다 */
        rpm = Math.min(n.rof, rpm + n.rofStep * Math.max(0, 1 + (live?.warm?.() || 0) / 100));
        f += Math.max(ceilF(FPS * 60 / rpm), 1);
      }
    }
    return;
  }

  const speeds = cfg.chargeValues || [];
  const charged = n.charge > 0 || rule.first != null;
  const baseCharge = rule.baseCharge ?? n.charge;
  /* 단축량은 무기 자신의 차지 시간으로 계산한다. 차지 시간 ▲·▼(초)와 시전자 기준 차지 속도(chargeCasterMs)도 ms 로 더하고 뺀다. */
  const baseMs = framesToMs(baseCharge);
  const chargeMsOf = extra => {
    const all = [...speeds, ...extra, ...liveCharge()];
    return Math.max(0, (baseMs - chargeCutMs(all, baseMs)) * (1 + slowOf(all) / 100) + (live?.chargeTime?.() || 0) * 1000
      - (live?.chargeCasterMs?.() || 0));
  };
  /* 차지 시간 고정(아니스 : 스타 버스트 0.7초 등)은 지금처럼 초 x 30 을 올린 프레임이다(33ms 단위 적용 여부 미확인) */
  const fixedNow = () => live?.chargeFix?.() ?? (rule.fixedCharge ? baseCharge : null);
  const chargeFrames = extra => fixedNow() ?? chargeTicks(chargeMsOf(extra));
  /* 이 니케의 지금 차지 ms - 시전자 기준 차지 속도 버프를 줄 때 시전자 쪽에서 읽는다 */
  if (st) st.chargeNowMs = () => (!charged ? 0 : fixedNow() != null ? framesToMs(fixedNow()) : chargeMsOf([]));
  /* 연속 차지 사격 니케(연사 속도 rof > 60)는 쏘고 바로 다음 차지에 들어간다 */
  const recover = rule.recover ?? ((n.rof ?? 60) > 60 ? 0 : RECOVER);
  const land = cfg.noLand ? 0
    : rule.land ?? (n.weapon === 'RL' && rule.first == null ? landDelay(pos, side) : 0);

  const hitsPerShot = rule.hits ?? baseUnits(n);
  const flat = atLevel(own.flat, cfg.skills);
  const interval = charged ? 0 : (rule.interval ?? autoInterval(n.rof));
  const everyHits = rule.everyHits || [];
  const everyShots = rule.everyShots || [];
  const hitCounters = everyHits.map(() => 0);
  /* firstWait: 첫 차지 뒤 사격까지 고정 대기 (레이븐·A2 실측 첫 사격에서 데이터 차지를 뺀 나머지) */
  let t = start + (charged ? (rule.first ?? chargeFrames([]) + (rule.firstWait || 0)) : (rule.first ?? 0));
  load();
  let shots = 0, fired = 0;
  let dotStart = null;
  const dot = rule.dot || rule.dotAfterHits;
  const startDot = f0 => {
    dotStart = f0;
    if (st.dotOn) return;
    st.dotOn = true;
    for (let f = dotStart + dot.every; f <= horizon; f += dot.every) add(f, dot.units, 0, 0, 2);
  };

  while (t + land <= horizon) {
    st.t = ceilF(t);
    yield WAIT;
    shots += 1;
    /* 펠릿 개수 ▲ (샷건) - 타격 단위와 대미지가 펠릿 수에 비례한다 */
    /* 펠릿 개수 N개로 고정(도로시 : 세렌디피티)이면 늘린 펠릿 대신 그 수 */
    const fixP = n.weapon === 'SG' ? live?.pelletFix?.() : null;
    const pellets = n.weapon === 'SG' && live?.pellets ? live.pellets() * n.muzzle : 0;
    const base0 = shots === 1 && rule.firstHits != null ? rule.firstHits
      : rule.pattern ? rule.pattern[(shots - 1) % rule.pattern.length]
      : hitsPerShot;
    const units = fixP != null ? fixP * n.muzzle : base0 + pellets;
    /* 순환 사격(seqBullets)은 남은 탄만큼만 쏜다. 탄이 떨어지면 순환 도중에 재장전하고, 재장전 뒤에는 차지 1발부터 다시 시작한다 (베스티 : 택티컬 업). */
    const seq0 = rule.seqBullets ? rule.seq.slice(0, Math.max(1, Math.min(rule.seq.length, Math.ceil(st.ammo)))) : rule.seq || [[0, units]];
    let lastShot = null;
    seq0.forEach(([offset, u], i) => {
      const e = add(t + land + offset, u, i === 0 ? flat : 0, i === 0 || rule.seqBullets ? 1 : 0);
      if (e && units !== base0 && n.weapon === 'SG' && !rule.seq) e.pelletMul = units / base0;
      if (e?.bullets) lastShot = e;
    });

    const landed = seq0.reduce((sum, [, u]) => sum + u, 0);
    if (shots === 1 && rule.firstExtra && !st.resumed) add(t + land, rule.firstExtra);
    if (rule.firstShotsExtra && !st.resumed && shots <= rule.firstShotsExtra.n) add(t + land, rule.firstShotsExtra.units);
    everyHits.forEach((rowRule, i) => {
      hitCounters[i] += landed;
      while (hitCounters[i] >= rowRule.n) {
        hitCounters[i] -= rowRule.n;
        add(t + land, rowRule.units);
      }
    });
    for (const row of everyShots) {
      if (shots % row.n === 0) add(t + land + (row.delay || 0), row.units);
    }

    /* 탄은 공격 한 번에 1발 - 순환 사격(seqBullets, 베스티 : 택티컬 업 차지 1발 + 3발)은 발마다 1발씩 쓴다 */
    const used = rule.seqBullets ? seq0.length : 1;
    st.ammo -= spend(used);
    if (cfg.bastion) {
      st.ammo += (Math.floor((fired + used) / BASTION_EVERY) - Math.floor(fired / BASTION_EVERY)) * cfg.bastion;
      fired += used;
    }
    if (st.ammo <= 0 && lastShot) lastShot.last = true;
    if (st.ammo <= 0 && rule.lastBullet) add(t + land + fromVideo(12), rule.lastBullet);

    if (rule.stream && shots >= rule.stream.after) {
      const s = rule.stream;
      /* 연사 탄창은 무기가 바뀌는 순간의 최대 장탄 (라플라스 : 얼티밋 히어로 S1 '사용 무기 변경 시 최대 장탄 수 효과 갱신') */
      const count = magazine(s.count, cfg);
      for (let k = 1; k <= count; k++) {
        const e = add(t + land + k * s.every, 0, 0, 1);
        if (e) { e.gain = s.gain * multNow(); e.streamPct = atLevel(s.pct, cfg.skills) / 100; e.streamFirst = k === 1; e.streamLast = k === count; }
      }
    }
    if (dot && dotStart == null) {
      if (rule.dot) startDot(t + land);
      else if (shots * landed >= rule.dotAfterHits.n) startDot(t + land);
    }
    yield* flush();
    if (rule.stream && shots >= rule.stream.after) {
      /* 연사를 다 쏘면 남은 탄환이 제거되어 재장전하고, 예열(차지 속도 중첩)부터 다시 쌓는다 (라플라스 : 얼티밋 히어로 S1) */
      const end = t + land + rule.stream.every * magazine(rule.stream.count, cfg);
      const reload = reloadNow();
      yield { cover: [ceilF(end) + 1, ceilF(end + reload) + motion] };
      t = end + reload + motionShift + chargeFrames([]);
      shots = 0;
      st.ammo = ammoMaxNow();
      continue;
    }

    /* 다음 사격은 한 프레임 뒤에 정한다 - 이번 사격의 탄환 충전(스킬)이 먼저 들어가야 재장전 여부가 맞다 */
    st.t = ceilF(t) + 1 + (st.landWait && !rule.rampGaps && rule.cycle == null ? ceilF(land) : 0);
    st.phase = 'decide';
    yield WAIT;
    st.phase = 'shoot';
    const extra = [];
    if (own.chargeAfterFirst) extra.push(atLevel(own.chargeAfterFirst, cfg.skills));
    if (rule.chargeRamp) extra.push(rule.chargeRamp * Math.min(shots, 4));
    if (own.chargeStack) {
      const v = atLevel(own.chargeStack, cfg.skills);
      for (let i = 0; i < Math.min(shots, own.chargeStack.max); i++) extra.push(v);
    }
    /* rampGaps: 차지 속도 옵션이 없을 때 실측한 풀 차지 사이 간격(N발째 -> N+1발째). 옵션이 있으면 그 몫만큼 당긴다. */
    const measured = rule.rampGaps?.[shots - 1];
    /* 공격 속도 ▲ 는 차지 없는 무기의 공격 간격을 줄인다 */
    const fix = live?.chargeFix?.();
    const next = !charged ? Math.max(1, ceilF(interval / (1 + (live?.rof?.() || 0) / 100)))
      : fix != null ? fix + (rule.cycle != null ? rule.cycle - baseCharge : recover)
      : measured != null
        ? Math.max(1, measured - (chargeTicks(baseMs - chargeCutMs(extra, baseMs)) - chargeTicks(chargeMsOf(extra))))
        : (rule.cycle ?? (chargeFrames(extra) + recover));

    if (st.ammo <= 0) {
      const reload = reloadNow();
      st.ammo = ammoMaxNow();
      /* 순환 사격은 마지막으로 쏜 발 뒤에 재장전한다 */
      const tail = rule.seqBullets ? seq0.at(-1)[0] : 0;
      yield { cover: [ceilF(t + tail) + 1, ceilF(t + tail + reload) + motion] };
      t += tail + reload + motionShift;
      /* 차지 시간은 차지를 시작하는 프레임(재장전 끝)의 버프로 정한다 */
      if (charged && ceilF(t) > st.t) { st.t = ceilF(t); yield WAIT; }
      t += charged ? chargeFrames(extra) : 0;
    } else {
      st.ammo = Math.min(st.ammo, ammoMaxNow());
      if (charged && fix == null && measured == null && rule.cycle == null) {
        /* 일반 차지 무기는 사격 뒤 recover 가 지나 차지를 시작하는 프레임의 버프로 차지 시간을 정한다 (풀 버스트 시작 직후 홍련 : 흑영 간격 32f 실측) */
        t += recover;
        if (ceilF(t) > st.t) { st.t = ceilF(t); yield WAIT; }
        t += chargeFrames(extra);
      } else t += next;
    }
  }
}

/* 니케 한 명의 충전 이벤트 전부 (전투 밖 타임라인용). 순서는 사격, 주기 충전, 지속 대미지. */
export function nikkeEvents(data, rid, cfg, pos, side, horizon = HORIZON) {
  const out = [];
  out.cover = [];
  for (const e of shotStream(data, rid, cfg, pos, side, horizon, null, {}, START_DELAY)) {
    if (e === WAIT) continue;
    if (e.cover) out.cover.push(e.cover);
    else out.push(e);
  }
  const sorted = out.map((e, i) => [e, i]).sort((a, b) => a[0].phase - b[0].phase || a[1] - b[1]).map(x => x[0]);
  sorted.cover = out.cover;
  return sorted;
}

/* 체인 순서 - P1 부터 차례로 훑어 그 단계를 쓸 수 있는 첫 니케를 고른다. 전 단계 버스트(레드 후드)도 후보이고, out(pos) 가 참인 칸은 뺀다.
   재진입 니케는 순수하게 그 단계인 다른 니케가 있어야 이어진다. 필수 재진입(티아 등)이 없으면 체인이 끊기고, 아니스 : 스타는 건너뛴다.
   partial: 후보가 없는 단계 앞까지의 체인을 partial 표시와 함께 돌려준다 (그 단계 차례에 살아 있는 니케는 버스트를 쓴다, 사용자 확인). */
export function burstChain(data, team, out = () => false, noReuse = false, partial = false) {
  /* assistStep: 기본 버스트 단계가 그 단계인 다른 아군이 없으면 그 단계로 바뀐다 (라피 : 레드 후드 전투 보조) */
  const base = team.map(s => s?.rid && data.nikkes[s.rid]?.step);
  const stepOf = (rid, pos) => {
    const n = data.nikkes[rid];
    return n?.assistStep && !base.some((b, i) => i !== pos && b === n.assistStep) ? n.assistStep : n?.step;
  };
  const slots = team.map((s, pos) => (s?.rid ? { ...s, pos, step: stepOf(s.rid, pos) } : null))
    .filter(x => x && !out(x.pos));
  const used = new Set();
  const take = (test, again = null) => {
    const s = slots.find(x => (!used.has(x.pos) || x.pos === again) && test(x));
    if (s) used.add(s.pos);
    return s || null;
  };
  const chain = [];
  const cut = () => (partial && chain.length ? Object.assign(chain, { partial: true }) : null);
  for (let stage = 1; stage <= 3; stage++) {
    /* 레드 후드(burstReuse): 앞 단계를 쓴 뒤 재사용 시간이 초기화되어 다음 단계 후보로 다시 들어간다 (자리 순서는 그대로) */
    const prev = chain.at(-1);
    const reuse = !noReuse && prev && stage >= 2 && data.nikkes[prev.rid]?.burstReuse ? prev.pos : null;
    const s = take(x => x.step === stage || x.step === 0, reuse);
    if (!s) return cut();
    chain.push(s);
    const re = ruleOf(data, s.rid, s.cfg?.treasure).reenter;
    if (!re) continue;
    const again = take(x => x.step === re.step);
    if (again) {
      chain.push(again);
      stage = re.step;
    } else if (re.mode === 'required') return cut();
  }
  return chain;
}

/* 어느 자리를 맞히는가 - 번호는 0(P1)~4(P5). 비어 있으면 그쪽에서 가장 가까운 니케가 맞는다. */
export function hitPositions(data, rid, cfg) {
  const n = data.nikkes[rid];
  const rule = ruleOf(data, rid, cfg?.treasure);
  if (rule.targets) return rule.targets;
  if (n.weapon === 'SR') return [4];
  if (n.weapon === 'RL') return n.range >= 750 ? [0, 1, 2] : n.range >= 500 ? [0, 1] : [0];
  return [0];
}

function resolveSlot(pos, occupied) {
  if (occupied.includes(pos)) return pos;
  if (!occupied.length) return null;
  return pos >= 3 ? occupied.at(-1) : occupied[0];
}

/* 상대 공격이 내 슬롯별로 몇 타씩 들어오는지 프레임별로 센다. */
function incomingHits(data, team, opp, horizon) {
  const hits = team.map(() => new Float64Array(horizon + 1));
  const occupied = team.flatMap((s, i) => (s?.rid ? [i] : []));
  if (!opp?.team || !occupied.length) return hits;
  opp.team.forEach((s, pos) => {
    if (!s?.rid) return;
    const isRocket = data.nikkes[s.rid].weapon === 'RL';
    const targets = [...new Set(hitPositions(data, s.rid, s.cfg)
      .map(t => resolveSlot(t, occupied)))];
    for (const e of nikkeEvents(data, s.rid, s.cfg || {}, pos, opp.side, horizon)) {
      const count = isRocket ? (e.bullets ? 1 : 0) : e.units;
      if (!count) continue;
      for (const t of targets) hits[t][e.f] += count;
    }
  });
  return hits;
}

/* opp: { team, side } - 상대 편성. 없으면 피격 충전은 0 이다. */
export function simulateTeam(data, team, side, opp = null, horizon = HORIZON) {
  const perSlot = team.map((s, pos) =>
    (s?.rid ? nikkeEvents(data, s.rid, s.cfg || {}, pos, side, horizon) : []));

  /* 아니스 : 스타 같은 아군 전체 가산은 타격 단위마다 붙는다. */
  let aura = 0;
  team.forEach(s => {
    if (!s?.rid) return;
    const r = ruleOf(data, s.rid, s.cfg?.treasure);
    if (r.aura) aura += data.nikkes[s.rid].rate * atLevel(r.aura, s.cfg?.skills) / 100;
  });

  const gainByFrame = new Float64Array(horizon + 1);
  const slotByFrame = perSlot.map(() => new Float64Array(horizon + 1));
  perSlot.forEach((events, i) => {
    for (const e of events) {
      const g = e.gain + aura * e.units;
      gainByFrame[e.f] += g;
      slotByFrame[i][e.f] += g;
    }
  });

  /* 피격 반격 - 자칼은 N회마다, 홍련은 확률 기댓값으로 충전한다. */
  const taken = incomingHits(data, team, opp, horizon);
  team.forEach((s, i) => {
    if (!s?.rid) return;
    const rule = ruleOf(data, s.rid, s.cfg?.treasure);
    if (!rule.counter) return;
    const c = rule.counter;
    const unit = (data.nikkes[s.rid].rate * (1 + (s.cfg?.gaugePct || 0) / 100) + aura) * c.units;
    const every = atLevel(c.every, s.cfg?.skills);
    const chance = atLevel(c.chance, s.cfg?.skills) / 100;
    let count = 0;
    for (let f = 0; f <= horizon; f++) {
      if (chance) {
        if (!taken[i][f]) continue;
        const g = taken[i][f] * chance * unit;
        gainByFrame[f] += g;
        slotByFrame[i][f] += g;
      } else if (every) {
        count += taken[i][f];
        /* 링크로 묶인 아군이 맞은 타격도 함께 센다. */
        for (const p of s.cfg?.linkSlots || []) if (p !== i) count += taken[p]?.[f] || 0;
        while (count >= every) {
          count -= every;
          gainByFrame[f] += unit;
          slotByFrame[i][f] += unit;
        }
      }
    }
  });

  /* 아군이 소비한 탄 합계로 충전하는 효과 - 편성 전체의 탄을 세어 시전자 칸에 더한다. */
  const bulletsByFrame = new Int32Array(horizon + 1);
  perSlot.forEach(events => { for (const e of events) bulletsByFrame[e.f] += e.bullets || 0; });
  team.forEach((s, i) => {
    if (!s?.rid) return;
    const rule = ruleOf(data, s.rid, s.cfg?.treasure);
    if (!rule.ammoBurst) return;
    const every = atLevel(rule.ammoBurst.n, s.cfg?.skills);
    const pct = atLevel(rule.ammoBurst.gain, s.cfg?.skills);
    if (!every || !pct) return;
    let spent = 0;
    for (let f = 0; f <= horizon; f++) {
      spent += bulletsByFrame[f];
      while (spent >= every) {
        spent -= every;
        gainByFrame[f] += pct;
        slotByFrame[i][f] += pct;
      }
    }
  });

  const gauge = new Float64Array(horizon + 1);
  let sum = 0;
  let full = null;
  for (let f = 0; f <= horizon; f++) {
    sum = Math.round((sum + gainByFrame[f]) * 1000) / 1000;
    if (sum >= 100 && full == null) full = f;
    gauge[f] = Math.min(100, sum);
  }

  const chain = burstChain(data, team);
  const bursts = [];
  if (chain && full != null) {
    chain.forEach((s, i) => bursts.push({
      f: full + FIRST_BURST_DELAY + i * NEXT_BURST_DELAY,
      rid: s.rid,
      pos: s.pos,
      stage: i + 1,
    }));
  }
  /* 슬롯별 누적 충전 - 표에서 고른 시점의 기여도로 쓴다. */
  const cumulative = slotByFrame.map(row => {
    const c = new Float64Array(horizon + 1);
    let s = 0;
    for (let f = 0; f <= horizon; f++) { s += row[f]; c[f] = s; }
    return c;
  });

  return {
    gauge,
    full,
    chain,
    bursts,
    fullBurst: bursts.length ? bursts.at(-1).f + FULL_BURST_DELAY : null,
    cumulative,
  };
}

/* 한 명의 시점별 충전량 - 자동 편성 점수와 표 대조에 쓴다. */
export function soloGainAt(data, rid, cfg, frame, pos = 0, side = 'attack') {
  const events = nikkeEvents(data, rid, cfg, pos, side, frame);
  const r = ruleOf(data, rid, cfg.treasure);
  const aura = r.aura ? data.nikkes[rid].rate * atLevel(r.aura, cfg.skills) / 100 : 0;
  return events.reduce((sum, e) => sum + e.gain + aura * e.units, 0);
}

/* 탄충 큐브의 사격 수 조건 (원문 '10발 사격 시') */
const BASTION_EVERY = 10;

/* 시뮬레이터가 쓰는 큐브 효과. 수치는 data.cubes[tid].values (data/cubes.json, 큐브 레벨 1~15).
   명중(엔진은 모든 탄이 명중)·파츠(아레나에 파츠 없음) 큐브는 전투 효과가 없고 스탯만 전투력 계산에 들어간다. */
const CUBE_EFFECT = { 1000302: 'chargeDmg', 1000303: 'reload', 1000304: 'bastion', 1000305: 'charge', 1000306: 'ammo', 1000307: 'gauge',
  1000308: 'hpPct', 1000309: 'defPct', 1000310: 'healGiven', 1000311: 'reduce', 1000312: 'lowHp', 1000314: 'pierce', 1000315: 'ignore',
  1000316: 'coverHp', 1000317: 'split', 1000318: 'maxOnly' };

/* 무기군 소장품 효과 { chargeMul, def, reduce, coverHp, ... } (%). data.collection 은 data/weapons.json 의 collection.
   애장품은 SR 15 와 같다. kind: 'R' | 'SR' | '애장품' | 'none', level: 0~15 */
export function collectionEffects(data, weapon, kind, level) {
  const rare = kind === '애장품' ? 'SR' : kind;
  const row = data.collection?.[rare]?.[weapon];
  if (!row) return {};
  const lv = kind === '애장품' ? 15 : Math.max(0, Math.min(15, parseInt(level, 10) || 0));
  const phase = row.phase[lv] || 1;
  const out = {};
  for (const [k, v] of Object.entries(row)) if (k !== 'phase') out[k] = v[phase - 1] || 0;
  return out;
}

/* 내 니케 스펙 → 시뮬레이터 입력. 아레나 탭이므로 아레나 큐브를 본다. */
export function configFromRoster(data, entry, weapon) {
  const opts = { charge: [], ammo: new Map() };
  for (const g of entry.gear || []) {
    for (const o of g.options || []) {
      if (o.name === '차속') opts.charge.push(data.options.charge[o.level - 1]);
      if (o.name === '장탄') opts.ammo.set(o.level, (opts.ammo.get(o.level) || 0) + data.options.ammo[o.level - 1]);
    }
  }
  const cfg = {
    chargeValues: opts.charge,
    ammoParts: [...opts.ammo.values()],
    gaugePct: 0,
    reloadPct: 0,
    skills: entry.skills,
    treasure: entry.collection?.kind === '애장품',
    /* 애장품 단계 0~2 - 스킬 교체(arena-battle.js withFavorite)에 쓴다 */
    treasureLevel: entry.collection?.kind === '애장품' ? Math.max(0, Math.min(2, parseInt(entry.collection.level, 10) || 0)) : null,
    cubeTid: entry.arena_cube?.tid || null,
    cubeLevel: entry.arena_cube?.level || 0,
  };
  const effect = CUBE_EFFECT[cfg.cubeTid];
  const values = cfg.cubeTid && data.cubes?.[String(cfg.cubeTid)]?.values;
  if (effect && values && cfg.cubeLevel) {
    const value = values[cfg.cubeLevel - 1] || 0;
    if (effect === 'gauge') cfg.gaugePct = value;
    if (effect === 'charge') cfg.chargeValues = [...cfg.chargeValues, value];
    if (effect === 'ammo') cfg.ammoParts.push(value);
    if (effect === 'reload') cfg.reloadPct = value;
    if (effect === 'reduce') cfg.cubeReduce = value;
    if (effect === 'coverHp') cfg.coverCasterPct = value;
    if (effect === 'chargeDmg') cfg.cubeChargeDmg = value;
    if (effect === 'bastion') cfg.bastion = Math.round(value);
    if (effect === 'hpPct') cfg.cubeHpPct = value;
    if (effect === 'defPct') cfg.cubeDefPct = value;
    if (effect === 'healGiven') cfg.cubeHealGiven = value;
    if (effect === 'pierce') cfg.cubePierce = value;
    if (effect === 'ignore') cfg.cubeIgnore = value;
    if (effect === 'lowHp') cfg.cubeLowHp = value;
    if (effect === 'split') cfg.cubeSplit = value;
    if (effect === 'maxOnly') cfg.cubeMaxOnly = value;
  }
  cfg.doll = weapon ? collectionEffects(data, weapon, entry.collection?.kind, entry.collection?.level) : {};
  if (cfg.doll.ammo) cfg.ammoParts.push(cfg.doll.ammo);
  return cfg;
}

/* 스펙을 모르는 니케(상대 기본값). */
export const blankConfig = () => ({ chargeValues: [], ammoPct: 0, gaugePct: 0, reloadPct: 0, treasure: false, doll: {} });
