/* 보정 전투력 계산기 탭. 계산은 cp.js 가 하고, 여기서는 불러온 계정(roster.js)을 입력으로 결과 표를 그린다.
   원본 스탯표(data/raw/*.json)와 규칙(data/cp_rules.json)은 탭을 처음 열 때 받는다 (syncro_stat 하나가 500KB). */

import { buildTables, compute, optionLabel, optionFullLabel, tierLabel,
  K, SLOTS, olRows, olTotals, olPct, olLevelCls } from './cp.js';
import { renderImport, OPTION_ALIAS, CHIP_AXES, badge, gradeBadge, collBadge, bondBadge,
  cubeBadge, rosterCubes } from './roster.js';
import { fold, openTip as openTipRaw, closeTip, loadError, showToast, hideToast } from './ui.js';
import { readText, writeText, dropText } from './store.js';
import { withValue, changedKeys, trialBar, trialPanel, signed } from './trial.js';

const NEED = ['syncro_stat', 'attraction_stat', 'attraction_grade', 'equip_stat',
  'equip_option', 'cube_stat', 'collection_stat', 'collection_bonus', 'cp_penalty'];
const STORE = 'cp.input';

/* 레벨이 고정되는 컨텐츠는 40(협동 작전)과 400(솔로 레이드·챔피언 아레나) 두 가지뿐이라 그 두 레벨의 전투력만 보여준다. */
const ADJ_LEVELS = [40, 400];

let ctx = null, T = null, rules = null, cubes = null, chips = null, base = './data/';
let input = null;

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const t = (k, ...a) => ctx.t(k, ...a);
const openTip = (anchor, title, body) => openTipRaw(anchor, title, body, t('cp.close'));
const fmt = v => v == null ? '-' : Math.round(v).toLocaleString();

/* data/cubes.json 의 약칭·효과는 우리가 붙인 문구다. 언어에 없는 항목은 en, 그다음 ko 로 떨어진다. */
function cubeInfo(tid) {
  const c = tid != null && cubes ? cubes[String(tid)] : null;
  return c ? { ...c.ko, ...c.en, ...c[ctx.lang] } : null;
}

/* 표는 좁은 화면에서 자기 상자 안에서만 가로 스크롤해야 한다 (페이지가 밀리지 않게) */
function scrollBox(table) {
  const d = el('div', 'cp-scroll');
  d.appendChild(table);
  return d;
}

/* ── 로드 ─────────────────────────────────────────────────── */
async function fetchJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} - ${url}`);
  return r.json();
}

async function loadAll() {
  const probe = async b => { await fetchJSON(b + 'cp_rules.json'); return b; };
  try { base = await probe('./data/'); }
  catch { base = await probe('https://raw.githubusercontent.com/RADM90/MechaShifty/main/data/'); }

  const [r, c, chip, ...tables] = await Promise.all([
    fetchJSON(base + 'cp_rules.json'),
    // 큐브 이름은 표시용이라, 없으면 레벨만 보여주고 계속 간다 (구 배포본 대비)
    fetchJSON(base + 'cubes.json').catch(() => null),
    // 스킬칩 소모량도 표시용이다
    fetchJSON(base + 'raw/skill_chip_req.json').catch(() => null),
    ...NEED.map(k => fetchJSON(`${base}raw/${k}.json`)),
  ]);
  rules = r;
  cubes = (c && c.cubes) || {};
  chips = chip?.rows || null;
  T = buildTables(Object.fromEntries(NEED.map((k, i) => [k, tables[i]])));
}

/* ── 등급별 돌파 한계 ──────────────────────────────────────────
   attraction_grade 표는 SSR 기준이라 3돌·7코강까지 다 있지만 실제 한계는 등급이 가른다.
   SR 은 2돌까지, R 은 돌파 없음, 코강은 SSR 전용 (data/cp_rules.json 의 limit_break). */
const limits = rarity => (rules.limit_break || {})[rarity] || { break: 3, core: 7 };
const gradesFor = rarity => {
  const lim = limits(rarity);
  return T.grades.filter(g => g.breaks <= lim.break && g.cores <= lim.core);
};
/* 못 가는 단계가 입력에 남아 있으면(SR 로 바꿨는데 7코강) 갈 수 있는 최고 단계로 내린다.
   그냥 두면 셀렉트가 비어 보이고 도달할 수 없는 전투력이 나온다. */
function clampGrade(grade, rarity) {
  const ok = gradesFor(rarity);
  if (ok.some(g => g.key === grade)) return grade;
  return ok.length ? ok.at(-1).key : T.grades[0].key;
}

/* ── 입력 기본값 ───────────────────────────────────────────── */
function defaults() {
  const n = ctx.nikkes.find(x => x.rid === 'c010') || ctx.nikkes[0];
  return {
    rid: n.rid,
    level: 400,
    grade: clampGrade(T.grades.at(-1)?.key || '0돌', n.rarity),
    bond: T.bondMax,
    skills: { s1: 10, s2: 10, burst: 10 },
    cube: '미착용',
    cubeTid: null,          // 표시 전용 - 계수는 레벨만 본다
    collection: { kind: 'none', level: '0' },
    console: { 공용: 0, 클래스: 0, 기업: 0 },
    gear: SLOTS.map(slot => ({ slot, tier: '', enhance: 0, options: [] })),
  };
}

function load() {
  try {
    const saved = JSON.parse(readText(STORE));
    if (saved && saved.rid && ctx.nikkes.some(n => n.rid === saved.rid)) return adopt(saved);
  } catch { /* 저장값이 깨졌으면 기본값으로 */ }
  return defaults();
}

/* 밖에서 들어온 입력(저장값·목록에서 고른 니케)을 지금 규칙에 맞춘다. */
const adopt = v => {
  const r = renameOptions(v);
  r.grade = clampGrade(r.grade, ctx.byRid.get(r.rid)?.rarity);
  return r;
};

/* 옛 약어(크피·차뎀)로 저장된 입력을 지금 이름으로 바꾼다 - 안 그러면 셀렉트가 '없음'으로 떨어진다. */
function renameOptions(v) {
  for (const g of v.gear || []) {
    for (const o of g.options || []) if (OPTION_ALIAS[o.name]) o.name = OPTION_ALIAS[o.name];
  }
  return v;
}
/* 니케를 한 번이라도 골랐는지 - 아니면 목록 첫 줄을 보여 준다 */
const picked = () => readText(STORE) != null;
/* 예시 계정은 저장하지 않는다 */
const save = () => { if (!importApi?.isSample()) writeText(STORE, JSON.stringify(input)); };

/* 선택한 니케의 고정 속성을 입력에 얹는다. */
function resolved(src = input) {
  const n = ctx.byRid.get(src.rid);
  if (!n) return null;
  return {
    ...src,
    rarity: n.rarity, class: n.class, corporation: n.corporation,
    weapon: n.weapon_type,
    defWeapon: rules.def_weapon_override?.[n.rid] || n.weapon_type,
    _nikke: n,
  };
}

/* 니케 하나에 쓰는 성장 항목 중 한 단계에 전투력이 가장 많이 오르는 것 (목록의 '최대 상승' 열).
   콘솔은 여러 니케에 함께 걸리는 값이라 뺀다. 옵션은 올릴 단계가 남은 줄이 있을 때만 센다. */
const STEP_LEVEL = ADJ_LEVELS.at(-1);
function bestStep(src) {
  const n = resolved(src), m = n && marginRows(n, STEP_LEVEL);
  if (!m) return null;
  const left = pick => (n.gear || []).some(g => g.tier === '오버로드' && (g.options || []).some(o => pick(o.name) && o.level < 15));
  return [['brk', m.brk], ['core', m.core], ['elem', left(x => x === '우코') ? m.elem : 0], ['other', left(x => x !== '우코') ? m.other : 0]]
    .filter(([, gain]) => gain > 0).map(([kind, gain]) => ({ kind, gain }))
    .sort((a, b) => b.gain - a.gain)[0] || { kind: null, gain: 0 };
}

/* ── 한 단계당 전투력 증가 ─────────────────────────────────────
   "콘솔을 1레벨 더 올리면 얼마나 오르나"를 컨텐츠 레벨(40·400)에서 보여 준다. */
function marginRows(n, lv) {
  const base = compute(T, n, lv);
  if (!base) return null;
  const bump = kind => {
    const alt = { ...n, console: { ...n.console, [kind]: (n.console?.[kind] || 0) + 1 } };
    const r = compute(T, alt, lv);
    return r ? r.cp - base.cp : null;
  };
  const lim = limits(n.rarity);
  const bumpGrade = kind => {
    const g = T.grades.find(x => x.key === n.grade) || T.grades[0];
    // 코강은 그 등급에 있고(SSR 만) 최대 돌파를 찍은 뒤에야 열린다
    if (kind === 'core' && (!lim.core || g.breaks < lim.break)) return null;
    if (kind === 'break' ? g.breaks >= lim.break : g.cores >= lim.core) return 0;
    const next = T.grades.find(x => (kind === 'break'
      ? x.breaks === g.breaks + 1 && x.cores === g.cores
      : x.breaks === g.breaks && x.cores === g.cores + 1));
    if (!next) return null;
    const r = compute(T, { ...n, grade: next.key }, lv);
    return r ? r.cp - base.cp : null;
  };
  const parts = base.parts.total;
  return {
    brk: bumpGrade('break'), core: bumpGrade('core'),
    공용: bump('공용'), 클래스: bump('클래스'), 기업: bump('기업'),
    elem: parts * K.ELEM_DMG / 100,
    other: parts * K.OTHER_OPT / 100,
  };
}

function renderMargin(n, trial) {
  const box = el('div', 'cp-detailRow');
  box.appendChild(el('h4', 'cp-rowLbl', t('cp.margin')));

  const per = ADJ_LEVELS.map(lv => marginRows(n, lv));
  const tbl = el('table', 'grid cp-marginTbl');
  const thead = el('thead'), hr = el('tr');
  hr.appendChild(el('th', null, t('cp.marginWhat')));
  for (const lv of ADJ_LEVELS) hr.appendChild(el('th', 'num', t('cp.lv', lv)));
  thead.appendChild(hr);
  tbl.appendChild(thead);

  const body = el('tbody');
  /* 돌파·코강을 맨 위에 둔다 - 여기서 붙는 전투력이 콘솔·옵션보다 한 자리 크다. */
  const lim = limits(n.rarity);
  const lines = [
    [t('cp.marginBreak'), r => r?.brk,
      null, lim.break ? null : t('cp.marginNoBreak')],
    [t('cp.marginCore'), r => r?.core, null, lim.core ? null : t('cp.marginNoCore')],
    [t('cp.console_공용'), r => r?.공용],
    [t('cp.console_클래스'), r => r?.클래스],
    [t('cp.console_기업'), r => r?.기업],
    [t('cp.marginElem'), r => r?.elem],
    [t('cp.marginOther'), r => r?.other],
  ];
  for (const [label, get, , whyNone] of lines) {
    const tr = el('tr');
    const vals = per.map(get);
    const none = whyNone && vals.every(v => !v);
    const name = el('td', null, label);
    if (none) name.appendChild(el('small', 'cp-marginWhy', whyNone));
    tr.appendChild(name);
    for (const v of vals) {
      /* 0 은 '못 구했다'가 아니라 '더 올릴 수 없다'는 뜻이다 */
      tr.appendChild(el('td', 'num', v == null || none ? '-' : v ? '+' + fmt(v) : t('cp.marginMax')));
    }
    body.appendChild(tr);
  }
  tbl.appendChild(body);
  box.appendChild(scrollBox(tbl));
  box.appendChild(el('p', 'cp-note', (trial ? t('cp.marginTrial') + ' ' : '') + t('cp.marginHint')));
  return box;
}

/* ── 오버로드 옵션 집계 ───────────────────────────────────────
   합치는 규칙은 cp.js 의 olTotals 하나가 정한다 - 장탄만 단계 묶음 반올림, 나머지는 소수점까지. */
/* hover 로는 원표 값을 그대로 보여준다 - 반올림 때문에 잃는 정보가 없게. */
const pctExact = v => (v * 100).toFixed(2) + '%';

function overloadTotals(gear) {
  const lines = (gear || []).filter(g => g.tier === '오버로드')
    .flatMap(g => (g.options || []).map(o => ({ name: o.name, level: o.level })));
  return olTotals(lines, (name, level) => T.optionValue.get(`${name}|${level}`));
}

function renderOverload(n) {
  const box = el('div', 'cp-detailRow');
  box.appendChild(el('h4', 'cp-rowLbl', t('cp.olTotal')));
  const totals = overloadTotals(n.gear);
  if (!totals.length) {
    box.appendChild(el('p', 'cp-note', t('cp.olNone')));
    return box;
  }
  /* 인게임 옵션 창처럼 한 줄에 하나씩 - 왼쪽에 [정식 명칭], 오른쪽에 합계. */
  const list = el('div', 'cp-olList');
  for (const o of totals) {
    const row = el('div', 'cp-olRow' + olLevelCls(o.top));
    row.title = `${o.parts} · ${t('cp.olExact', pctExact(o.exact))}`;
    const name = el('span', 'cp-olName', `[${optionFullLabel(o.name, ctx.lang)}]`);
    // 몇 부위에 붙어 나온 합인지 - 같은 %라도 한 부위에 몰린 것과 다르다
    if (o.count > 1) name.appendChild(el('span', 'cp-olCount', ' ×' + o.count));
    row.append(name, el('span', 'cp-olVal', olPct(o)));
    list.appendChild(row);
  }
  box.appendChild(list);
  return box;
}

/* ── 옵션작 탭으로 넘기기 ─────────────────────────────────────
   니파고(옵션작) 탭은 니케 한 명의 네 부위를 함께 계산한다 - 오버로드 부위를 한 번에 넘긴다.
   계산기 자료에는 영구 잠금 정보가 없어 니파고 쪽에서 '미확인'으로 받는다. */
function simButton(n, trial) {
  const ol = SLOTS.map(slot => (n.gear || []).find(g => g.slot === slot))
    .filter(g => g && g.tier === '오버로드' && g.options?.length);

  const btn = el('button', 'cp-simBtn', t('cp.olSim'));
  btn.type = 'button';
  btn.disabled = !ol.length || !ctx.goTab;
  if (btn.disabled) return btn;

  btn.setAttribute('aria-expanded', 'false');
  btn.onclick = () => {
    const body = el('div', 'cp-tipBody cp-simAsk');
    body.appendChild(el('p', 'cp-simHint', (trial ? t('cp.olSimReal') + ' ' : '') + t('cp.olSimAsk', ol.length)));
    const row = el('div', 'cp-simBtns');
    const yes = el('button', 'cp-simYes', t('cp.olSimGo'));
    yes.type = 'button';
    yes.onclick = () => {
      closeTip();
      /* 니파고는 계산기와 따로 불러오는 모듈이라 여기서 직접 집어넣는다. */
      import('./nipago.js').then(m => m.seedGear({ rid: n.rid, gear: n.gear })).finally(() => ctx.goTab('nipago'));
    };
    const no = el('button', 'cp-simNo', t('cp.cancel'));
    no.type = 'button';
    no.onclick = () => { closeTip(); btn.focus({ preventScroll: true }); };
    row.append(yes, no);
    body.appendChild(row);
    openTip(btn, t('cp.olSim'), body);
    yes.focus({ preventScroll: true });
  };
  return btn;
}

/* 부위별 상세 - 어느 장비에 무엇이 붙어 있는지 그대로 편다. */
/* own: 실제 값. 옵션작 탭에는 바꿔 본 장비가 아니라 실제 장비를 보낸다 */
function renderOverloadBySlot(n, own, trial) {
  const box = el('div', 'cp-detailRow');
  const head = el('div', 'cp-rowHead');
  head.append(el('h4', 'cp-rowLbl', t('cp.olBySlot')), simButton(own ? resolved(own) : n, trial));
  box.appendChild(head);

  const ol = (n.gear || []).filter(g => g.tier === '오버로드' && g.options?.length);
  if (!ol.length) {
    box.appendChild(el('p', 'cp-note', t('cp.olNone')));
    return box;
  }
  /* 인게임 옵션 창과 같은 배치 - 부위가 열, 옵션 칸이 행(오버로드는 부위마다 최대 3개). */
  const grid = el('div', 'cp-olGrid');
  SLOTS.forEach((slot, col) => {
    const g = (n.gear || []).find(x => x.slot === slot);
    const head = el('div', 'cp-olHead', t('cp.slot_' + slot));
    head.style.gridColumn = col + 1;
    head.style.gridRow = 1;
    grid.appendChild(head);

    // 오버로드가 아니면 옵션 자리 자체가 없다 - 무엇을 끼고 있는지만 알린다
    if (!g || g.tier !== '오버로드') {
      const cell = el('div', 'cp-olCell is-off', g && g.tier ? tierLabel(g.tier, t) : t('cp.none'));
      cell.style.gridColumn = col + 1;
      cell.style.gridRow = '2 / span 3';
      grid.appendChild(cell);
      return;
    }
    /* 부위에 실제로 붙은 값이라 원표 그대로 쓰고, 빈 칸은 비워 둔다. */
    const rows = olRows(g.options);
    for (let i = 0; i < 3; i++) {
      const o = rows[i];
      const cell = el('div', 'cp-olCell' + (o ? olLevelCls(o.level) : ' is-empty'));
      cell.style.gridColumn = col + 1;
      cell.style.gridRow = i + 2;
      if (o) {
        const raw = T.optionValue.get(`${o.name}|${o.level}`) || 0;
        cell.append(el('span', 'cp-olName', `[${optionLabel(o.name, ctx.lang)}]`),
          el('span', 'cp-olVal', pctExact(raw)));
        cell.title = `Lv.${o.level}`;
      } else {
        cell.textContent = t('cp.olNoEffect');
      }
      grid.appendChild(cell);
    }
  });
  box.appendChild(grid);
  return box;
}

/* 부위별 칸이 한 줄에 들어가는지는 언어와 폭이 가른다 ('[공증] 9.70%' 는 들어가고 'Crit.Rate' 는 안 들어간다). */
function fitOlGrid(root) {
  for (const grid of root.querySelectorAll('.cp-olGrid')) {
    grid.classList.remove('is-stacked');
    /* scrollWidth 는 정수로 반올림돼 1px 안쪽의 잘림을 놓친다 - 글자 상자를 소수점까지 잰다 */
    const range = document.createRange();
    const tight = [...grid.querySelectorAll('.cp-olName')].some(n => {
      range.selectNodeContents(n);
      return range.getBoundingClientRect().width > n.getBoundingClientRect().width + 0.05;
    });
    grid.classList.toggle('is-stacked', tight);
  }
}

/* 툴팁 속 내용 - 스탯 3종 + 계산 분해. */
function cpBreakdown(r) {
  const box = el('div', 'cp-tipBody');

  const stats = el('div', 'cp-stats');
  for (const [k, lab] of [['hp', 'HP'], ['atk', t('cp.atk')], ['def', t('cp.def')]]) {
    const c = el('div', 'cp-stat');
    c.appendChild(el('span', 'cp-statLbl', lab));
    c.appendChild(el('span', 'cp-statNum', fmt(r.stats[k])));
    stats.appendChild(c);
  }
  box.appendChild(stats);

  const tb = el('table', 'grid cp-break');
  const body = el('tbody');
  const rows = [
    [t('cp.b1'), fmt(r.parts.survive)],
    [t('cp.b2'), fmt(r.parts.atk)],
    [t('cp.b4'), r.c4.toFixed(4)],
    [t('cp.b5'), r.c5.toFixed(4)],
    [t('cp.b6'), fmt(r.cp)],
  ];
  rows.forEach(([k, v], i) => {
    const tr = el('tr', i === rows.length - 1 ? 'cp-total' : null);
    tr.appendChild(el('td', null, k));
    tr.appendChild(el('td', 'num', v));
    body.appendChild(tr);
  });
  tb.appendChild(body);
  box.appendChild(scrollBox(tb));
  box.appendChild(el('p', 'cp-note', t('cp.breakHint', r.skillCoef.toFixed(2), r.elemDmg, r.other)));
  return box;
}

/* ── 키운 상태 배지 ──────────────────────────────────────────
   돌파·소장품·호감도·큐브는 전투력을 크게 가르는 값이다. */
function growthBadges(n) {
  const out = [];
  const named = (node, label) => {
    if (!node) return;
    node.title = `${label} - ${node.title}`;
    out.push(node);
  };
  named(gradeBadge(n.grade, t), t('cp.grade'));

  const c = n.collection || { kind: 'none' };
  const coll = collBadge(c, t);
  // 미착용은 감추지 않고 회색 자리로 남긴다 - 없는 것과 안 보여 준 것은 다르다
  named(coll || badge('is-round is-none', '-', t('cp.none')), t('cp.collection'));

  named(bondBadge(n.bond, t), t('cp.bond'));

  const cube = cubeBadge({ tid: n.cubeTid, level: n.cube === '미착용' ? 0 : n.cube },
    cubeInfo(n.cubeTid), ctx.iconEl);
  if (cube) {
    named(cube, t('cp.cube'));
  } else {
    const off = el('span', 'cp-cubeBadge is-off', '-');
    off.title = `${t('cp.cube')} - ${t('cp.none')}`;
    out.push(off);
  }
  return out;
}

/* ── 값 바꿔 보기 ─────────────────────────────────────────────
   바꾼 값은 계산기 입력(input)에 두고 불러온 계정의 값과 비교한다. 다른 니케를 고르면 실제 값으로 돌아간다. */
let trying = false, trySlot = SLOTS[0];
/* 고른 니케의 실제 값 */
const ownInput = n => { const v = importApi && importApi.inputFor(n._nikke); return v ? adopt(v) : null; };

function trialCtx(root, own) {
  const change = (key, val) => { hideToast('trial'); input = withValue(input, key, val, own); save(); redrawResult(root); };
  return {
    t, lang: ctx.lang, fmt, now: input, own, level: STEP_LEVEL, slot: trySlot, change,
    name: ctx.nameOf(ctx.byRid.get(own.rid)), levels: [...new Set([...ADJ_LEVELS, own.level])],
    cp: (v, lv) => cpOf(v, lv)?.cp || 0,
    grades: gradesFor(ctx.byRid.get(own.rid)?.rarity), bondMax: T.bondMax, chips,
    cubeIds: Object.keys(cubes), cubesOwned: rosterCubes(ctx.byRid.get(own.rid))?.list || [], cubeInfo,
    pickSlot: slot => { trySlot = slot; redrawResult(root); },
    reset: () => { input = own; save(); redrawResult(root); },
  };
}
function tryButton(root) {
  const b = el('button', 'cp-simBtn cp-tryBtn', t('cp.try'));
  b.type = 'button';
  b.setAttribute('aria-expanded', String(trying));
  b.onclick = () => { trying = !trying; redrawResult(root); };
  return b;
}

/* 결과 칸만 다시 그린다. 누른 칸의 포커스와 화면 위치를 지킨다.
   숫자를 고치다 다른 단추를 누르면 그 누르기가 끝난 뒤에 그린다 - 먼저 그리면 누르던 단추가 사라진다. */
let pressing = false;
addEventListener('pointerdown', () => { pressing = true; }, true);
/* 셀렉트는 목록이 열리면 pointerup 이 오지 않을 수 있어 change 에서도 끝난 것으로 본다 */
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { pressing = false; }, true);
addEventListener('change', e => { if (e.target.tagName === 'SELECT') pressing = false; }, true);
function redrawResult(root) {
  if (pressing) { addEventListener('pointerup', () => setTimeout(() => redrawResult(root)), { once: true }); return; }
  const out = root.querySelector('.cp-out'), at = document.activeElement;
  if (!out) return;
  const held = out.contains(at) ? at : null, key = held?.closest('[data-k]')?.dataset.k, part = held?.dataset.r;
  const row = key && out.querySelector(`[data-k="${key}"]`);
  const spot = row || (held && held.closest('.cp-detailNameRow, .cp-trial')), top = spot ? spot.getBoundingClientRect().top : null;
  closeTip();
  out.replaceWith(renderResult(root));
  fitOlGrid(root);
  sayTrial();
  if (!held) return;
  const next = key && root.querySelector(`[data-k="${key}"]`);
  const pick = next && [next, ...next.querySelectorAll('[data-r]')].filter(x => x.dataset.r && !x.disabled);
  const to = pick?.find(x => x.dataset.r === part) || pick?.find(x => x.dataset.r === 'v') || pick?.[0] || root.querySelector('.cp-tryBtn');
  to?.focus({ preventScroll: true });
  if (next && top != null) scrollBy(0, next.getBoundingClientRect().top - top);
}
/* 합계 증감을 화면 낭독기에 알린다 - 결과 칸은 새로 만들어지므로 따로 둔 자리에 적는다 */
const said = el('p', 'sr-only');
said.setAttribute('role', 'status');
function sayTrial() { said.textContent = mounted?.querySelector('.cp-trialTxt')?.textContent || ''; }

/* ── 상세정보 카드 ────────────────────────────────────────────
   1행 최종 전투력 3종 · 2행 오버로드 종합 · 3행 부위별 상세 · 4행 콘솔/옵션 1단계당 증가분. */
function renderDetail(root, n, r) {
  const card = el('div', 'cp-detail');

  const head = el('div', 'cp-detailHead');
  const who = el('div', 'cp-detailWho');
  const nm = ctx.nameOf(n._nikke);
  const nameEl = el('h3', 'cp-detailName', nm);
  const mark = ctx.overspecMark && ctx.overspecMark(n._nikke.corporation_sub_type);
  if (mark) nameEl.appendChild(mark);
  const own = ownInput(n), trial = !!own && changedKeys(input, own).length > 0;
  /* 단추는 이름 줄 오른쪽에 둔다 - 아래 아이콘 줄이 카드 폭을 다 쓰도록. */
  who.appendChild(el('div', 'cp-detailNameRow'));
  const back = el('button', 'cp-simBtn cp-toList', t('cp.toList'));
  back.type = 'button';
  back.onclick = () => importApi.focusCurrent();
  const acts = el('div', 'cp-headActs');
  acts.append(back, ...(own ? [tryButton(root)] : []));
  who.lastChild.append(nameEl, acts);
  /* 목록에서는 속성·버스트만 아이콘으로 찍으므로, 나머지 축은 여기서 다 보여준다. */
  const tags = el('div', 'cp-tags');
  const src = n._nikke;
  const axes = [['rarity', n.rarity], ['corporation', n.corporation], ['burst', src.burst],
    ['element', src.element], ['class', n.class], ['weapon_type', n.weapon]];
  for (const [axis, code] of axes) {
    if (!code) continue;
    const ic = ctx.iconEl(axis, code);
    if (ic) { ic.title = ctx.L(axis, code); tags.appendChild(ic); }
    else tags.appendChild(el('span', 'cp-tag', ctx.L(axis, code)));
  }
  if (n.defWeapon !== n.weapon) {
    tags.appendChild(el('span', 'cp-tag cp-tag-warn', t('cp.defOverride', n.defWeapon)));
  }
  /* 고정된 축과 키운 상태 사이에 선 하나. */
  tags.appendChild(el('span', 'cp-tagSep'));
  for (const b of growthBadges(n)) tags.appendChild(b);
  who.appendChild(tags);
  head.appendChild(who);

  card.appendChild(head);
  const tc = own && trialCtx(root, own);
  if (tc && (trying || trial)) card.appendChild(trialBar(tc));

  /* 1행 - 최종 전투력 3종. Lv.40 을 가장 크게, 이어서 Lv.400, 현재 레벨 순. */
  const row1 = el('div', 'cp-detailRow');
  const cps = el('div', 'cp-cpRow');
  const cell = (label, res, big) => {
    const c = el('div', 'cp-cpCell' + (big ? ' is-main' : ''));
    c.appendChild(el('span', 'cp-cpLbl', label));
    const btn = el('button', 'cp-cpNum', fmt(res ? res.cp : null));
    btn.type = 'button';
    if (res) {
      btn.title = t('cp.cpTipHint');
      btn.setAttribute('aria-expanded', 'false');
      btn.onclick = () => openTip(btn, `${label} · ${t('cp.cp')}`, cpBreakdown(res));
    } else {
      btn.disabled = true;
    }
    c.appendChild(btn);
    if (trial && res) {
      const was = tc.cp(own, res.level);
      c.appendChild(el('span', 'cp-cpWas' + (res.cp < was ? ' is-down' : ''), `${t('cp.trialReal', fmt(was))} (${signed(res.cp - was, fmt)})`));
    }
    return c;
  };
  for (const lv of ADJ_LEVELS) {
    cps.appendChild(cell(t('cp.lv', lv), lv === r.level ? r : compute(T, n, lv), lv === 40));
  }
  // 현재 레벨이 40·400 이면 같은 값이 두 번 나오므로 따로 붙이지 않는다
  if (!ADJ_LEVELS.includes(r.level)) cps.appendChild(cell(t('cp.lvCur', r.level), r));
  row1.appendChild(cps);
  card.appendChild(row1);
  /* 한 단계당 증가량은 값을 바꿔 볼 때만 보인다 */
  if (tc && trying) card.append(renderMargin(n, trial), trialPanel(tc));

  const info = [renderOverload(n), renderOverloadBySlot(n, own, trial)];  // 2-3행
  /* 조절하는 동안에는 읽기 전용 칸을 접어 둔다 */
  if (tc && trying) {
    const ref = fold('try:Ref', t('cp.tryRef'), false, info);
    ref.ontoggle = () => fitOlGrid(root);
    card.appendChild(ref);
  }
  else card.append(...info);
  return card;
}

/* ── 지휘관 정보 ──────────────────────────────────────────────
   싱크로 레벨과 콘솔(리사이클 룸) 아홉 칸은 니케가 아니라 계정에 붙는 값이다. */
function renderCommander(n) {
  const box = el('section', 'cp-cmdr');
  const acc = importApi && importApi.account();

  const cell = (name, axis, code, value, on) => {
    const c = el('span', 'cp-cmdrCell' + (on ? ' is-on' : ''));
    c.title = t('cp.consoleOf', name);
    const ic = axis && ctx.iconEl(axis, code);
    c.appendChild(ic || el('span', 'cp-cmdrName', name));
    c.appendChild(el('b', null, String(value || 0)));
    return c;
  };
  const line = axis => {
    const row = el('div', 'cp-cmdrRow');
    for (const code of CHIP_AXES[axis]) {
      row.appendChild(cell(ctx.L(axis, code), axis, code, research[axis][code], n && n[axis] === code));
    }
    return row;
  };

  const row1 = line('class');
  const sync = el('span', 'cp-fact');
  sync.appendChild(el('span', 'cp-factLbl', t('im.synchro')));
  sync.appendChild(el('span', 'cp-factVal',
    acc && acc.synchro_level ? String(acc.synchro_level) : '-'));
  row1.prepend(sync, el('span', 'cp-tagSep'),
    cell(t('cp.console_공용'), null, null, research.common, true));
  box.appendChild(row1);
  box.appendChild(line('corporation'));
  return box;
}

/* ── 결과 ─────────────────────────────────────────────────── */
function renderResult(root) {
  const out = el('div', 'cp-out');
  const n = resolved();
  out.appendChild(renderCommander(n));
  const r = n && compute(T, n);
  if (!r) {
    out.appendChild(el('p', 'notice notice-error', t('cp.noBase')));
    return out;
  }

  /* 스탯 3종과 계산 분해는 전투력 숫자를 누르면 뜨는 툴팁에 있다 (cpBreakdown). */
  out.appendChild(renderDetail(root, n, r));
  return out;
}

/* 니케 하나 분의 입력을 받아 전투력을 계산한다 (roster.js 가 목록을 그릴 때 쓴다). */
const cpOf = (src, lv) => {
  const n = resolved(src);
  return n && compute(T, n, lv);
};

/* 불러오기 패널은 폼과 달리 입력할 때마다 다시 그리지 않는다. */
let importEl = null, importApi = null;
function importPanel(root) {
  if (!importEl) {
    importEl = el('div', 'cp-importWrap');
    importApi = renderImport(importEl, {
      t, L: ctx.L, lang: ctx.lang, nameOf: ctx.nameOf,
      iconEl: ctx.iconEl, overspecMark: ctx.overspecMark, nikkeMatcher: ctx.nikkeMatcher,
      nikkes: ctx.nikkes, byCode: byCode(),
      bondMax: T.bondMax, levels: ADJ_LEVELS, stepLevel: STEP_LEVEL, bestStep, cpOf, cubes, olTotals: overloadTotals,
      applyResearch: (fresh, temp) => { applyResearch(fresh, temp); if (!temp && picked()) save(); },
      /* 불러온 자료가 바뀌면 고른 니케의 값도 새로 읽는다 */
      onAccount: () => {
        hideToast('trial');
        const fresh = importApi.inputFor(ctx.byRid.get(input.rid));
        if (fresh && picked()) { input = adopt(fresh); save(); }
        paint(root);
      },
      onClear: clearAccount,
      snapshot: snapshotAccount,
      onGone: () => { research = noResearch(); input = defaults(); },
      onPick: v => {
        const was = input, n = resolved(was), own = n && ownInput(n), lost = own ? changedKeys(was, own).length : 0;
        hideToast('trial');
        readNote = importApi.status();
        input = adopt(v); save(); paint(root); reveal(root);
        if (!lost) return;
        showToast(t('cp.trialLost', ctx.nameOf(n._nikke), lost), { key: 'trial', action: t('np.undoDo'), close: t('ui.close'),
          onAction: () => { input = was; trying = true; save(); paint(mounted); mounted.querySelector('.cp-tryBtn')?.focus({ preventScroll: true }); } });
      },
    });
  }
  return importEl;
}

/* 계정에서 온 계산기 입력과 콘솔 레벨을 지금 상태로 되돌리는 함수를 만든다. */
function snapshotAccount() {
  const was = JSON.stringify({ input, research }), stored = [STORE, RESEARCH_STORE].map(k => [k, readText(k)]);
  return () => { ({ input, research } = JSON.parse(was)); for (const [k, v] of stored) writeText(k, v); };
}
/* '지우기' - 계산기 입력과 콘솔 레벨도 함께 지운다. 되돌리는 함수를 돌려준다. */
function clearAccount() {
  const undo = snapshotAccount();
  dropText(STORE); dropText(RESEARCH_STORE);
  research = noResearch();
  input = defaults();
  return undo;
}

/* 한 단으로 접히는 폭(모바일)에서는 목록과 결과가 위아래로 떨어져 있다. */
const NARROW = '(max-width: 1125px)';
function reveal(root) {
  if (!matchMedia(NARROW).matches) return;
  const card = root.querySelector('.cp-out');
  if (!card) return;
  card.scrollIntoView({
    block: 'start',
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
}

/* 왼쪽에 계정 줄 -> 니케 목록, 오른쪽에 지휘관 줄 -> 고른 니케의 결과. */
function paint(root) {
  /* 툴팁은 body 에 붙어 있어 root 를 비워도 남는다. */
  closeTip();
  /* 니케 목록 스크롤 - 화면 전체 스크롤이 올라가는 것은 의도된 동작이라 그대로 둔다. */
  const listScroll = root.querySelector('.cp-roster .cp-scroll');
  const listTop = listScroll ? listScroll.scrollTop : 0;
  const held = root.contains(document.activeElement) ? document.activeElement : null;
  root.textContent = '';
  const wrap = el('div', 'cp-wrap');
  const left = el('div', 'cp-left');
  left.appendChild(importPanel(root));
  wrap.appendChild(left);
  const acc = importApi.account();
  /* 고른 니케가 이 계정에 없으면(처음 불러왔을 때) 목록 첫 줄의 니케를 고른다 */
  if (acc && (!picked() || !importApi.inputFor(ctx.byRid.get(input.rid)))) {
    const first = importApi.firstInput();
    if (first) { input = adopt(first); save(); }
  }
  /* 계정이 없으면 보여 줄 니케가 없다 - 목록 자리의 안내만 둔다 */
  if (acc) wrap.appendChild(renderResult(root));
  importApi.mark(input.rid);
  /* 한 단으로 접혔을 때 결과를 목록 위로 올릴지 (style.css). */
  wrap.classList.toggle('has-roster', !!acc);
  /* 한 단 배치에서는 불러오기 안내가 결과 아래에 있어, 새 안내는 맨 위에도 적는다 */
  const note = importApi.status();
  if (acc && note && !note.bad && note !== readNote) {
    const bar = el('div', 'cp-arrive');
    const go = el('button', 'cp-simBtn', t('cp.toList'));
    go.type = 'button';
    go.onclick = () => importApi.focusCurrent();
    bar.append(el('span', null, note.text), go);
    root.prepend(bar);
  }
  root.append(wrap, said);
  /* 같은 목록 패널이 되돌아온 경우에만 (언어가 바뀌면 새로 만들어지므로 맨 위가 맞다) */
  const back = root.querySelector('.cp-roster .cp-scroll');
  if (back && back === listScroll && listTop) back.scrollTop = listTop;

  if (held && root.contains(held)) held.focus({ preventScroll: true });

  fitOlGrid(root);
  // 폰트가 늦게 오면 글자 폭이 달라진다 - 오고 나서 한 번 더 잰다
  if (document.fonts?.ready) document.fonts.ready.then(() => fitOlGrid(root));
  /* 칸 폭은 창 크기를 따라가므로 (한 단 배치로 접히면 카드가 넓어진다) 다시 잰다. */
  mounted = root;
  if (!fitBound) {
    fitBound = true;
    addEventListener('resize', () => {
      if (mounted) fitOlGrid(mounted);
    });
  }
}
let mounted = null, fitBound = false;
let readNote = null;                 // 니케를 고른 뒤에는 다시 보이지 않을 불러오기 안내

/* 리사이클 룸 연구(콘솔) 레벨은 계정 단위 값이라 니케 입력(cp.input)과 따로 둔다. */
const RESEARCH_STORE = 'cp.research';
const noResearch = () => ({ common: 0, class: {}, corporation: {} });
let research = loadResearch();

function loadResearch() {
  try {
    const s = JSON.parse(readText(RESEARCH_STORE));
    if (s && s.class && s.corporation) return s;
  } catch { /* 깨졌으면 빈 값으로 */ }
  return noResearch();
}
const saveResearch = () => writeText(RESEARCH_STORE, JSON.stringify(research));

function applyResearch(fresh, temp) {
  if (fresh) { research = fresh; if (!temp) saveResearch(); }
  const n = ctx.byRid.get(input.rid);
  if (!n) return;
  input.console = {
    공용: research.common || 0,
    클래스: research.class[n.class] || 0,
    기업: research.corporation[n.corporation] || 0,
  };
}

/* 게임 API 는 니케를 name_code 로 부른다. */
let codeMap = null;
function byCode() {
  if (!codeMap) {
    codeMap = new Map();
    for (const n of ctx.nikkes) if (n.name_code) codeMap.set(n.name_code, n);
  }
  return codeMap;
}

/* app.js 가 부르는 유일한 진입점 */
export async function renderCalc(root, context) {
  ctx = context;
  importEl = null;          // 언어가 바뀌면 라벨을 다시 만들어야 한다
  importApi = null;
  codeMap = null;
  if (!T) {
    root.textContent = '';
    const wait = el('p', 'notice', t('cp.loading'));
    wait.setAttribute('role', 'status');
    root.appendChild(wait);
    try {
      await loadAll();
    } catch (err) {
      root.textContent = '';
      root.appendChild(loadError(t, err, () => renderCalc(root, ctx)));
      return;
    }
    input = load();
  }
  paint(root);
}
