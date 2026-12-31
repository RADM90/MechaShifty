/* 니파고 탭 - 오버로드 옵션작 경로 추천. 니케 한 명의 네 부위를 함께 보고, 결과가 나올 때마다 다음 한 번을 다시 계산한다.
   DOM 없는 로직은 assets/nipago/ 에 있다 (rules 규칙·비용, effective 실효값, engine MDP·배분, tables 정책 파일, service 추천 조립).
   계산은 [계산] 을 눌러야 시작하고, 목표·장비를 고치면 멈춘다. 시뮬레이션 진행(실행·유지/적용·취소)은 그 계산을 이어 간다. */

import { optionLabel, optionFullLabel, olRows, SLOTS, olTotals, olPct, olLevelCls, OL_ORDER, olRank } from './cp.js';
import { rosterGearFor } from './roster.js';
import { PIECES, tryCost, fixOpt, CHARGE_RULES, EFF_OPTS, SLOT_P, FIRST_LV, MAX_LV, buildData, cleanPieceGoals, MAX_PIECE_GOALS, goalsPrecomputed } from './nipago/rules.js';
import { effValue, fmtEff as fmtEffRaw, explainEff as explainEffRaw } from './nipago/effective.js';
import { roll, progress, validateResult, effCfg } from './nipago/engine.js';
import { ITEM, itemIcon } from './items.js';
import { showToast, hideToast, trapTab, tipButton, icon, focusSig, giveFocus, loadError, rove, announce } from './ui.js';
import { readText, writeText, dropText, diskText, onExternal } from './store.js';

const STORE = 'nipago.records';
const OLD_STORE = 'nipago.input';    // ver 3 까지 쓰던 이름 - 예전 화면이 열려 있는 탭이 새 기록을 덮어쓰지 않게 이름을 나눴다
const BAK_STORE = 'nipago.records.bak';
const NEED = ['equip_option', 'equip_glossary'];
const E = () => ({ opt: '', lv: 0 });

let ctx = null, D = null, RAW = null, base = './data/', mounted = null;
let BOX = null;                      // 저장 상자 - 모드와 니케의 조합마다 기록 하나
let S = null;                        // 지금 열어 둔 기록
let pendingSeed = null;              // 탭을 열기 전에 계산기에서 넘어온 장비
let ui = { edit: null, rec: null, busy: false, cmp: null, draft: null, err: null, logOpen: false,
  lvPick: null, remoteMin: loadRemoteMin(), askProf: null, askScope: false, pgEdit: false, recMoved: false, sim: null, sameAsk: false,
  imp: null, impErr: null, note: null };

/* ── 작은 도우미 ─────────────────────────────────────────── */
function h(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  if (typeof attrs === 'string') n.className = attrs;
  else if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n[k] = v;
      else if (k === 'text') n.textContent = v;
      else if (k in n && typeof v !== 'string') n[k] = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : String(k));
  return n;
}
const btn = (cls, text, onclick, extra = {}) => h('button', { type: 'button', class: cls, onclick, ...extra }, text);
const t = (k, ...a) => ctx.t(k, ...a);
/* 실효값 표시 - 장탄에는 언어별 '발' 단위를 붙인다 */
const fmtEff = (cfg, v) => fmtEffRaw(cfg, v, t('np.shot'));
const explainEff = (cfg, res) => explainEffRaw(cfg, res, t('np.shot'));
const opt = id => D.byId[id];
const short = id => optionLabel(id, ctx.lang);
const pctOf = (id, lv) => (opt(id).vals[lv - 1] * 100).toFixed(2) + '%';
const num = v => (v == null || !Number.isFinite(v) ? '-' : v >= 100 || Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v).toLocaleString() : v.toFixed(1));
/* 레벨 색은 계산기 탭과 같다 (cp.js olLevelCls - 12~14 파랑, 15 검정) */
const lvCls = lv => olLevelCls(lv).trim();
/* 목표 칩·목록 순서 - 오버로드 종합과 같은 순서(cp.js OL_ORDER), 3열 그리드로 3×3 */
const GOAL_ORDER = OL_ORDER;
const goalOrder = () => [...GOAL_ORDER.filter(id => D.byId[id]), ...D.opts.map(o => o.id).filter(id => !GOAL_ORDER.includes(id))];
const nikkeOf = rid => (rid && (ctx.nikkes || []).find(n => n.rid === rid)) || null;
const nikkeName = n => (n ? n.name[ctx.lang] || n.name.en || n.name.ko : '');

/* 리모컨 접힘은 보는 사람 편의라 브라우저에만 둔다 */
/* ui 초기값이 모듈 맨 위에서 이 함수를 부르므로 아래 const 가 아니라 문자열을 그대로 쓴다 */
/* 고른 적이 없으면 좁은 화면(폰)에서는 접은 채로 시작한다 - 펼치면 화면 아래를 크게 가린다 */
function loadRemoteMin() {
  const v = readText('nipago.remoteMin');
  return v == null ? matchMedia('(max-width: 640px)').matches : v === '1';
}
const REMOTE_STORE = 'nipago.remoteMin';

/* ── 로드 ─────────────────────────────────────────────────── */
async function fetchJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} - ${url}`);
  return r.json();
}
async function loadAll() {
  const probe = async b => { await fetchJSON(b + 'raw/equip_glossary.json'); return b; };
  try { base = await probe('./data/'); }
  catch { base = await probe('https://raw.githubusercontent.com/RADM90/MechaShifty/main/data/'); }
  const [option, glossary] = await Promise.all(NEED.map(k => fetchJSON(`${base}raw/${k}.json`)));
  RAW = { option, glossary };
  D = buildData(option, glossary);
}

/* ── 계산 - 워커, 안 되면 같은 코드를 화면 쪽에서 ───────────── */
let worker = null, wid = 0, inline = null;
const waiting = new Map();
async function compute(type, payload) {
  if (worker === null) {
    try {
      worker = new Worker(new URL('./nipago/worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = e => {
        const w = waiting.get(e.data.id);
        if (!w) return;
        waiting.delete(e.data.id);
        e.data.ok ? w.res(e.data.out) : w.rej(new Error(e.data.err));
      };
      worker.onerror = () => { worker = false; for (const w of waiting.values()) w.rej(new Error('worker')); waiting.clear(); };
      await post('init', { ...RAW, base: absBase() });
    } catch { worker = false; }
  }
  if (worker) {
    try { return await post(type, payload); } catch { worker = false; }
  }
  if (!inline) inline = (await import('./nipago/service.js')).createService(RAW.option, RAW.glossary, { base: absBase() });
  if (type === 'sim') return inline.simulate(payload.st, payload.piece);
  return type === 'compare' ? inline.compare(payload.st, payload.keep, payload.acc, payload.piece) : inline.recommend(payload.st);
}
/* 워커 안에서는 상대 주소가 워커 파일 기준이 된다 - 절대 주소로 넘긴다 */
const absBase = () => new URL(base, location.href).href;
function post(type, payload) {
  return new Promise((res, rej) => {
    const id = ++wid;
    waiting.set(id, { res, rej });
    worker.postMessage({ id, type, payload });
  });
}

/* ── 상태 ─────────────────────────────────────────────────── */
const emptyPiece = slot => ({ slot, overloaded: false, lines: [E(), E(), E()], perm: [false, false, false] });
const defaults = () => ({
  nikke: { rid: null, baseAmmo: null, chargeTime: null },
  gear: PIECES.map(emptyPiece),
  goals: { mode: 'opt', items: {} },
  keep: { allowDrop: false },
  pref: 'balanced',
  armed: false,                     // [계산] 을 누른 뒤 입력을 고치지 않았다
  source: 'real',                   // 탐색 모드 - 기본은 실전 기록
  base: null,                       // 첫 실행 직전 장비 - 계정 자료가 없을 때 종합의 비교 기준
  from: null,                       // 자동으로 채운 장비의 표식 - 손대지 않은 기록은 다시 열 때 새 장비로 채운다
  spent: { mod: 0, key: 0 },
  log: [],
  old: PIECES.map(() => ({ n: 0, mod: 0, key: 0 })),   // 기록 목록에서 밀려난 시도 - 부위별 횟수와 비용
  pending: null,
  scope: 'all',                     // 'all' 전체 부위 최적화 | 'piece' 선택한 부위만 최적화
  scopeAsked: false,                // 범위를 한 번 물었다
  focus: null,                      // 사용자가 고른 부위 번호
  pieceGoals: {},                   // 선택한 부위만 최적화 - 부위별 목표 { [p]: [{ opt, m, o }] } (o: 선택 목표)
  pieceNeed: {},                    // 부위별 선택 목표 최소 충족 개수 { [p]: n }
  plan: null,                       // 선택 부위의 실행 설정 { piece, kind, prot: { [line]: 'perm' | 'key' }, auto, sig }
  stateNo: 1,
  goalNo: 1,
});

/* 저장 형식 ver 4 - { source, cur: { real, sim }, recs: { real: { [rid]: 기록 }, sim: { … } } }. 니케를 고르지 않은 기록의 이름은 '-' 다. */
const MODES = ['real', 'sim'];
const keyOf = rid => rid || '-';
const modeOf = v => (v === 'sim' ? 'sim' : 'real');
const emptyBox = () => ({ ver: 4, source: 'real', cur: { real: '-', sim: '-' }, recs: { real: {}, sim: {} } });
const gearSig = gear => JSON.stringify(gear.map(g => [g.overloaded, g.lines.map(l => [l.opt, l.lv])]));

/* 저장된 글자 → 저장 상자. 형식을 알 수 없거나 읽지 못하는 기록이 섞여 있으면 null */
function readBox(raw) {
  try {
    const v = JSON.parse(raw), box = emptyBox();
    if (v?.ver === 4) {
      for (const m of MODES) {
        for (const [k, rec] of Object.entries(v.recs[m])) box.recs[m][k] = normalize(rec);
        if (typeof v.cur?.[m] === 'string') box.cur[m] = v.cur[m];
      }
      box.source = modeOf(v.source);
      return box;
    }
    /* 기록이 하나뿐이던 형식 - 저장할 때 고른 모드의 기록으로 옮긴다 */
    const old = v?.ver === 3 ? normalize(v) : v && Array.isArray(v.slots) ? fromV2(v) : null;
    if (!old) return null;
    const m = modeOf(old.source);
    box.source = m; box.cur[m] = keyOf(old.nikke.rid); box.recs[m][box.cur[m]] = old;
    return box;
  } catch { return null; }
}
/* 읽지 못하는 원본을 따로 둔다. 자리가 모자라면 원래 자리를 비우고 옮긴다 */
function backup(raw) {
  if (writeText(BAK_STORE, raw)) return;
  if (diskText(STORE) === raw) dropText(STORE);
}

function load() {
  const raw = readText(STORE), old = raw == null ? readText(OLD_STORE) : null, text = raw ?? old;
  BOX = text == null ? emptyBox() : readBox(text);
  if (!BOX) { backup(text); BOX = salvage(text); }
  seen = diskText(STORE);
  const key = BOX.cur[BOX.source];
  return openRec(BOX.source, key === '-' ? null : key);
}

/* 일부만 읽을 수 있을 때 - 읽히는 기록만 남긴다 */
function salvage(raw) {
  const box = emptyBox();
  let v = null;
  try { v = JSON.parse(raw); } catch { return box; }
  if (v?.ver !== 4) return box;
  box.source = modeOf(v.source);
  for (const m of MODES) {
    for (const [k, rec] of Object.entries(v.recs?.[m] || {})) {
      try { box.recs[m][k] = normalize(rec); } catch { /* 원본은 따로 보관했다 */ }
    }
    if (box.recs[m][v.cur?.[m]]) box.cur[m] = v.cur[m];
  }
  return box;
}

/* 자동으로 채울 장비 - 시뮬레이션은 같은 니케의 실전 기록, 그다음 계정 자료 */
function seedFor(source, rid) {
  const real = source === 'sim' ? BOX.recs.real[keyOf(rid)] : null;
  if (real) {
    const n = normalize(real);
    if (n.gear.some(g => g.overloaded)) return { gear: gearCopy(n.gear), goals: n.goals };
  }
  const acct = rosterGearFor(nikkeOf(rid));
  return acct ? { gear: piecesFrom(acct) } : null;
}
const oldOf = (st, k) => (st.old || []).reduce((s, x) => s + x[k], 0);
/* 시도 횟수 - 기록 목록에서 밀려난 것까지 */
const tries = (st = S) => st.log.length + oldOf(st, 'n');
const untouched = st => !tries(st) && !st.pending && !st.spent.mod && !st.spent.key;

/* 모드 source 의 니케 rid 기록을 연다. 없으면 새로 만들고, 재화 우선순위 같은 보기 설정은 지금 것을 잇는다. */
function openRec(source, rid) {
  const prev = S, key = keyOf(rid), raw = BOX.recs[source][key];
  const st = raw ? normalize(raw) : defaults();
  st.source = source;
  if (st.nikke.rid !== rid) st.nikke = { rid, baseAmmo: null, chargeTime: null };
  if (untouched(st) && (!raw || st.from === gearSig(st.gear))) {
    const seed = seedFor(source, rid);
    if (seed) {
      if (gearSig(seed.gear) !== gearSig(st.gear)) { st.gear = seed.gear; st.base = null; st.plan = null; st.focus = null; st.armed = false; }
      if (!raw && seed.goals) st.goals = JSON.parse(JSON.stringify(seed.goals));
      st.from = gearSig(st.gear);
    }
  }
  if (prev) {
    st.pref = prev.pref; st.keep = { ...prev.keep }; st.scopeAsked = prev.scopeAsked || st.scopeAsked;
    if (!raw) st.scope = prev.scope;
    /* 번호가 겹치면 이전 기록에서 돌던 계산 결과를 이 기록의 결과로 잘못 받는다 */
    st.stateNo = Math.max(st.stateNo, prev.stateNo) + 1; st.goalNo = Math.max(st.goalNo, prev.goalNo) + 1;
  }
  BOX.source = source; BOX.cur[source] = key;
  return st;
}
/* 다시 만들 수 있는 기록은 저장하지 않는다 (자동으로 채운 장비뿐이고 목표가 없다) */
const disposable = r => !(r.log?.length || oldOf(r, 'n') || r.pending || r.spent?.mod || r.spent?.key || Object.keys(r.goals?.items || {}).length)
  && (r.from ? r.from === gearSig(r.gear) : !r.gear?.some(g => g.overloaded));
/* 기록의 내용 - 보기 설정과 계산 번호는 뺀다. 다른 탭이 같은 기록을 바꿨는지 가린다 */
const contentOf = r => {
  const n = normalize(JSON.parse(JSON.stringify(r)));
  return JSON.stringify([n.gear, n.goals, n.log, n.old, n.pending, n.spent, n.base, n.pieceGoals, n.pieceNeed]);
};
let seen = null;                     // 이 탭이 마지막으로 읽거나 쓴 저장값
let opened = null;                   // 지금 기록의 내용 - 마지막으로 열거나 저장했을 때
let unsent = new Set();              // 저장하지 못한 기록의 [모드, 이름]

/* 다른 탭이 저장한 상자를 받는다. 이 탭의 상자에는 지금 연 기록과 저장하지 못한 기록만 남긴다.
   지금 연 기록이 다른 탭에서 바뀌었으면 true */
function pull() {
  const raw = diskText(STORE);
  if (raw === seen) return false;
  const box = raw == null ? emptyBox() : readBox(raw);
  if (!box) return false;
  seen = raw;
  for (const id of unsent) {
    const [m, k] = JSON.parse(id);
    if (BOX.recs[m][k]) box.recs[m][k] = BOX.recs[m][k];
  }
  box.source = BOX.source; box.cur = BOX.cur;
  BOX = box;
  const key = keyOf(S.nikke.rid);
  if (unsent.has(JSON.stringify([S.source, key]))) return false;
  const rec = BOX.recs[S.source][key];
  return rec ? contentOf(rec) !== opened : !disposable(S);
}
/* 다른 탭의 변경을 화면에 반영한다 */
function syncIn() {
  if (!S || !pull()) return;
  const lost = !disposable(S);
  hideNote();
  S = openRec(S.source, S.nikke.rid);
  opened = contentOf(S);
  dropUi();
  Object.assign(ui, { rec: null, err: null, sim: null, askProf: null, askScope: false, lvPick: null });
  requestRec(); paint(); loadNikkeStats();
  if (S.pending?.result) requestCompare();
  if (lost && visible()) notify(t('np.synced'));
}

/* whole: 상자 전체를 이 탭의 것으로 바꾼다 (모든 니케 기록 지우기와 그 되돌리기) */
function save(whole = false) {
  if (whole) seen = diskText(STORE); else pull();
  const key = keyOf(S.nikke.rid);
  BOX.recs[S.source][key] = S;
  for (const m of MODES) {
    for (const [k, r] of Object.entries(BOX.recs[m])) if (r !== S && disposable(r)) delete BOX.recs[m][k];
  }
  /* 읽을 수 없는 값이 그사이 들어와 있으면 덮어쓰기 전에 보관한다 */
  const there = diskText(STORE);
  if (there != null && there !== seen) backup(there);
  opened = contentOf(S);
  if (writeText(STORE, JSON.stringify(BOX))) { seen = diskText(STORE); unsent.clear(); }
  else unsent.add(JSON.stringify([S.source, key]));
}

/* 다른 기록으로 옮긴다 - 지금 기록은 저장해 두고, 돌던 계산은 버린다 */
function switchRec(source, rid) {
  save();
  hideNote();
  S = openRec(source, rid);
  dropUi();
  Object.assign(ui, { rec: null, err: null, sim: null, askProf: null, askScope: false, lvPick: null });
  save();
  requestRec();
  paint();
  loadNikkeStats();
  if (S.pending?.result) requestCompare();
}

/* 알림과 되돌리기 - 실행 줄 안에 적는다. 결과 창이 실행 줄을 가리는 동안에는 화면 공용 알림 줄에 띄운다 */
function notify(text, onAction) {
  if (S.pending) { showToast(text, { key: 'np', action: onAction && t('np.undoDo'), close: t('ui.close'), onAction }); return; }
  ui.note = { text, onAction, fresh: true };
  paint();
}
function hideNote() { hideToast('np'); ui.note = null; }
/* 단추가 없어지기 전에 포커스를 실행 줄로 옮긴다. 실행 단추에 두면 Enter 를 두 번 눌렀을 때 실행된다 */
function noteRow() {
  const { text, onAction } = ui.note;
  const leave = fn => () => { mounted.querySelector('.np-dock').focus({ preventScroll: true }); ui.note = null; waitGo = false; fn(); };
  return h('div', 'np-dnote', h('span', null, text),
    onAction ? btn('np-follow', t('np.undoDo'), leave(onAction)) : null,
    btn('np-gx', '✕', leave(paint), { 'aria-label': t('ui.close'), title: t('ui.close') }));
}

/* 지우는 동작 뒤에 되돌리기를 붙인다. 이어서 다른 값을 바꾸면 되돌리기는 사라진다 (commit). */
function withUndo(text, fn) {
  const snap = JSON.stringify(S), draft = ui.draft && ui.draft.map(l => ({ ...l }));
  fn();
  notify(text, () => {
    const no = S.stateNo, goalNo = S.goalNo;
    S = normalize(JSON.parse(snap));
    S.stateNo = Math.max(no, S.stateNo) + 1; S.goalNo = Math.max(goalNo, S.goalNo) + 1;
    dropUi();
    ui.draft = draft;
    save(); requestRec(); paint();
    if (S.pending?.result) requestCompare();
  });
}

const cleanLine = l => {
  const id = l && l.opt ? fixOpt(l.opt) : '';
  return id && opt(id) ? { opt: id, lv: Math.min(15, Math.max(1, +l.lv || FIRST_LV)) } : E();
};
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const amount = x => Math.max(0, Math.round(Number(x)) || 0);
const costOf = c => ({ ...(isObj(c) ? c : {}), mod: amount(c?.mod), key: amount(c?.key) });
const three = list => [0, 1, 2].map(i => cleanLine(list?.[i]));
/* 시도 하나 - 화면과 되돌리기가 쓰는 값이 빠져 있으면 null */
function cleanTry(x) {
  if (!isObj(x) || !PIECES[x.piece] || !['first', 'change', 'reset'].includes(x.kind) || !Array.isArray(x.before)) return null;
  return { ...x, cost: costOf(x.cost), before: three(x.before), prevPerm: [0, 1, 2].map(i => x.prevPerm?.[i] === true),
    protect: (Array.isArray(x.protect) ? x.protect : []).filter(p => isObj(p) && [0, 1, 2].includes(p.line)),
    result: Array.isArray(x.result) ? three(x.result) : null };
}
function normalize(v) {
  if (!isObj(v)) throw new Error('record');
  const d = defaults();
  const gear = PIECES.map((slot, p) => {
    const g = v.gear?.[p] || {};
    const lines = [0, 1, 2].map(i => cleanLine(g.lines?.[i]));
    const perm = [0, 1, 2].map(i => !!lines[i].opt && g.perm?.[i] === true);
    return { slot, overloaded: !!g.overloaded, lines, perm };
  });
  const items = {};
  for (const [raw, g] of Object.entries(v.goals?.items || {})) {
    const id = fixOpt(raw);
    if (!opt(id) || !isObj(g)) continue;
    const count = Math.min(4, Math.max(1, +g.count || 1));
    const minLv = clampLv(g.minLv || 12);
    items[id] = { count, minLv, lvs: fitLvs(g.lvs, count, minLv),
      eff: EFF_OPTS[id] && g.eff ? { min: +g.eff.min || 0, model: g.eff.model === 'time' ? 'time' : 'pct' } : null };
  }
  const { budget, ...rest } = v;      // 보유 재화 입력은 없앴다
  const base = Array.isArray(v.base) && v.base.length === PIECES.length
    ? v.base.map((g, p) => ({ slot: PIECES[p], overloaded: !!g?.overloaded, lines: [0, 1, 2].map(i => cleanLine(g?.lines?.[i])),
      perm: [0, 1, 2].map(i => g?.perm?.[i] === true) }))
    : null;
  const focus = Number.isInteger(v.focus) && v.focus >= 0 && v.focus < PIECES.length ? v.focus : null;
  const pieceGoals = {}, pieceNeed = {};
  for (const [p, list] of Object.entries(v.pieceGoals || {})) {
    if (!Array.isArray(list) || !PIECES[+p]) continue;
    const c = cleanPieceGoals(list, v.pieceNeed?.[p], id => !!opt(id));
    pieceGoals[p] = c.list; pieceNeed[p] = c.need;
  }
  const plan = isObj(v.plan) && v.plan.piece === focus && 'auto' in v.plan ? v.plan : null;
  const pd = cleanTry(v.pending), log = (Array.isArray(v.log) ? v.log : []).map(cleanTry).filter(Boolean);
  const pending = pd && typeof pd.tryId === 'string' ? { ...pd, unlock: Array.isArray(pd.unlock) ? pd.unlock : [] } : null;
  return { ...d, ...rest, gear, base, focus, pieceGoals, pieceNeed, plan, scope: v.scope === 'piece' ? 'piece' : 'all', scopeAsked: !!v.scopeAsked,
    goals: { mode: ['opt', 'lv', 'tier'].includes(v.goals?.mode) ? v.goals.mode : 'opt', items },
    spent: { mod: amount(v.spent?.mod), key: amount(v.spent?.key) }, armed: !!v.armed,
    pref: ['mod', 'balanced', 'key'].includes(v.pref) ? v.pref : d.pref, keep: { allowDrop: v.keep?.allowDrop === true },
    stateNo: amount(v.stateNo) || 1, goalNo: amount(v.goalNo) || 1,
    old: PIECES.map((_, p) => ({ n: amount(v.old?.[p]?.n), mod: amount(v.old?.[p]?.mod), key: amount(v.old?.[p]?.key) })),
    log, pending, nikke: { ...d.nikke, ...(isObj(v.nikke) ? v.nikke : {}) } };
}
const clampLv = v => Math.min(MAX_LV, Math.max(1, Math.round(+v) || 1));
/* 목표 단계 - 줄 수만큼. 모자라면 마지막 값(없으면 최소 단계)으로 채운다 */
const fitLvs = (lvs, n, fill) => Array.from({ length: n }, (_, i) =>
  clampLv(Array.isArray(lvs) && lvs.length ? lvs[Math.min(i, lvs.length - 1)] : fill));
/* v2 - 장비 한 부위였다. 첫 부위에 넣고 나머지는 미개조로 둔다. */
function fromV2(v) {
  const d = defaults();
  const lines = [0, 1, 2].map(i => cleanLine(v.slots[i]));
  d.gear[0] = { slot: PIECES[0], overloaded: lines.some(l => l.opt), lines,
    perm: [0, 1, 2].map(i => lines[i].opt && v.slots[i]?.lock === 'mod') };
  for (const [raw, g] of Object.entries(v.goals || {})) {
    const id = fixOpt(raw);
    if (opt(id)) { const minLv = clampLv(g.minLv || 12); d.goals.items[id] = { count: 1, minLv, lvs: [minLv], eff: null }; }
  }
  d.goals.mode = v.mode === 'lv' ? 'lv' : 'opt';
  d.spent = { mod: +v.totalMod || 0, key: +v.totalKey || 0 };
  return d;
}

/* 상태를 바꾸면 번호가 오른다.
   run: 시뮬레이션 진행 - [계산] 을 누른 상태면 이어서 다시 계산한다.
   그 밖의 입력 변경은 계산을 멈추고 [계산] 을 다시 누르길 기다린다. */
function commit(fn, { goal = false, run = false, quiet = false } = {}) {
  if (!quiet) hideNote();
  ui.impErr = null;
  fn();
  S.stateNo++;
  if (goal) { S.goalNo++; S.pieceGoals = {}; S.pieceNeed = {}; }   // 전체 목표가 바뀌면 부위별 목표는 새 배분에서 다시 잡는다
  if (!run) S.armed = false;
  save();
  paint();
  if (run && S.armed) requestRec();
}
function calc() {
  if (!Object.keys(S.goals.items).length) return;
  if (!S.scopeAsked) { ui.askScope = true; paint(); return; }
  S.armed = true;
  if (S.plan?.auto) { S.plan.kind = null; S.plan.sig = null; }   // 새로 계산하면 그 추천을 다시 골라 둔다
  save();
  requestRec();
  paint();
}
const repaint = fn => { if (fn) fn(); paint(); };

/* ── 계산기 탭에서 네 부위 채우기 ─────────────────────────── */
/* 계산기 자료(부위마다 {slot, tier, options}) → 니파고 네 부위.
   계산기 자료에는 영구 잠금 정보가 없다 - 모두 풀린 것으로 두고, 사용자가 자물쇠로 표시한다. */
function piecesFrom(gear) {
  return PIECES.map((slot, p) => {
    const g = (gear || []).find(x => x.slot === SLOTS[p]);
    if (!g || g.tier !== '오버로드' || !g.options?.length) return emptyPiece(slot);
    const lines = olRows(g.options).map(o => (o && o.name ? cleanLineRaw(o.name, o.level) : E()));
    return { slot, overloaded: true, lines, perm: [false, false, false] };
  });
}
/* 이미 표시해 둔 영구 잠금은 옵션과 단계가 그대로인 줄에만 남긴다 */
function withPerm(next, prev) {
  return next.map((g, p) => ({ ...g, perm: g.lines.map((l, i) => {
    const o = prev[p].lines[i];
    return !!l.opt && o.opt === l.opt && o.lv === l.lv && prev[p].perm[i] === true;
  }) }));
}
function applyGear(gear) {
  S.gear = withPerm(piecesFrom(gear), S.gear);
  S.plan = null; S.focus = null; S.pieceGoals = {}; S.pieceNeed = {};
  S.from = gearSig(S.gear);
  if (!tries()) S.base = null;
}
const hasGoals = () => Object.keys(S.goals.items).length > 0;

/* 계산기에서 넘어온 장비로 그 니케의 기록을 연다. 같은 니케의 목표와 기록은 그대로 둔다. */
export function seedGear(seed) {
  if (!S) { pendingSeed = seed; return; }
  applySeed(seed);
}
function applySeed({ rid, gear }) {
  if (rid !== S.nikke.rid) switchRec(S.source, rid);
  if (S.pending) { notify(t('np.seedPending')); return; }
  if (gearSig(piecesFrom(gear)) !== gearSig(S.gear)) {
    const put = () => commit(() => applyGear(gear));
    if (S.gear.some(g => g.overloaded)) withUndo(t('np.undone_seed', nikkeName(nikkeOf(rid))), put); else put();
    dropUi(); ui.rec = null;
  }
  askProfile();
}
/* 목표가 없는 니케면 추천 옵션을 목표로 둘지 묻는다 */
function askProfile() {
  ui.askProf = S.nikke.rid && !hasGoals() && !S.pending ? S.nikke.rid : null;
  loadProfiles();
  loadNikkeStats();
  paint();
}

/* 검색에서 니케를 고른다 - 저장해 둔 기록이 있으면 그 기록을, 없으면 계정 자료의 장비로 새 기록을 연다 */
function pickNikke(n) {
  if ((n ? n.rid : null) === S.nikke.rid || S.pending) return;
  switchRec(S.source, n ? n.rid : null);
  askProfile();
}

/* 종합에 적는 변화량의 기준 - 계정 자료가 있으면 그 장비, 없으면 첫 실행 직전 장비, 실행 전이면 지금 장비 */
function baseline() {
  const acct = rosterGearFor(nikkeOf(S.nikke.rid));
  if (acct) return { src: 'acct', gear: piecesFrom(acct) };
  if (S.base) return { src: 'start', gear: S.base };
  return { src: null, gear: S.gear };
}
const gearCopy = gear => gear.map(g => ({ slot: g.slot, overloaded: g.overloaded, lines: g.lines.map(l => ({ ...l })),
  perm: [0, 1, 2].map(i => g.perm?.[i] === true) }));

/* ── 초기화 ───────────────────────────────────────────────── */
/* 처음 상태 - 첫 실행 직전 장비, 없으면 계정 자료의 장비 */
function initialGear() {
  if (S.base) return S.base;
  const acct = rosterGearFor(nikkeOf(S.nikke.rid));
  return acct ? piecesFrom(acct) : null;
}
const sameGear = (a, b) => JSON.stringify(gearCopy(a)) === JSON.stringify(gearCopy(b));
const dropUi = () => { ui.cmp = null; ui.draft = null; ui.edit = null; ui.pgEdit = false; ui.recMoved = false; ui.sameAsk = false; };
const zeroRun = () => { S.spent = { mod: 0, key: 0 }; S.log = []; S.old = defaults().old; };
/* 재화 소모량과 시도 기록을 한 번에 0으로. 장비는 그대로 둔다. */
function resetRun() {
  if (S.pending) return;
  withUndo(t('np.undone_run', tries()), () => repaint(() => { zeroRun(); save(); }));
}
/* 네 부위 - to: 처음 상태(initialGear) 또는 null(모두 비움). 이 장비로 쌓은 소모량·기록도 함께 지운다. */
function resetGear(to) {
  if (S.pending) return;
  withUndo(t('np.undone_gear', tries()), () => commit(() => {
    S.gear = to ? gearCopy(to) : PIECES.map(emptyPiece);
    S.base = null; S.plan = null; zeroRun();
  }, { run: true }));
  dropUi();
}
const triesOn = p => S.log.filter(x => x.piece === p).length + S.old[p].n;
/* 한 부위를 처음 상태(to)로 - 그 부위에서 한 시도의 소모량·기록만 뺀다 */
function resetPiece(p, to) {
  if (S.pending) return;
  withUndo(t('np.undone_piece', t('np.piece_' + p), triesOn(p)), () => commit(() => {
    S.gear[p] = gearCopy([to])[0];
    for (const c of [S.old[p], ...S.log.filter(y => y.piece === p).map(y => y.cost)]) {
      S.spent.mod = Math.max(0, S.spent.mod - c.mod); S.spent.key = Math.max(0, S.spent.key - c.key);
    }
    S.old[p] = { n: 0, mod: 0, key: 0 };
    S.log = S.log.filter(y => y.piece !== p);
    S.plan = null;
  }, { run: true }));
  dropUi();
}
/* 저장 상자를 통째로 바꾸고 그 상자가 가리키는 기록을 연다. keepView: 재화 우선순위 같은 보기 설정을 잇는다 */
function replaceBox(box, keepView = false) {
  const no = S.stateNo, goalNo = S.goalNo;
  BOX = box;
  if (!keepView) S = null;
  const key = BOX.cur[BOX.source];
  S = openRec(BOX.source, key === '-' ? null : key);
  S.stateNo = Math.max(S.stateNo, no) + 1; S.goalNo = Math.max(S.goalNo, goalNo) + 1;
  dropUi(); Object.assign(ui, { rec: null, err: null, sim: null, askProf: null, askScope: false, lvPick: null, imp: null, impErr: null });
  save(true); requestRec(); paint();
  if (S.pending?.result) requestCompare();
}

/* ── 기록 파일 ────────────────────────────────────────────────
   { app, type, ver, exportedAt, recs }. recs 는 저장 상자와 같은 모양이고 계정 자료는 넣지 않는다. */
const FILE_TYPE = 'nipago.records', FILE_MAX = 20e6;
const dayText = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-');
function exportRecs() {
  save();
  const recs = Object.fromEntries(MODES.map(m => [m, Object.fromEntries(Object.entries(BOX.recs[m]).filter(([, r]) => !disposable(r)))]));
  const text = JSON.stringify({ app: 'MechaShifty', type: FILE_TYPE, ver: 4, exportedAt: new Date().toISOString(), recs });
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  h('a', { href: url, download: `mechashifty-records-${dayText(new Date())}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
/* 파일 → { list: [{ m, k, rec }], skipped, at }. 읽을 수 없으면 까닭을 담아 던진다 */
function readRecFile(text) {
  let v = null;
  try { v = JSON.parse(text); } catch { throw new Error('read'); }
  if (!isObj(v) || (v.type != null && v.type !== FILE_TYPE) || Array.isArray(v.nikkes)) throw new Error('kind');
  if (v.ver > 4) throw new Error('newer');
  const box = readBox(text) || salvage(text), list = [];
  for (const m of MODES) {
    for (const [k, rec] of Object.entries(box.recs[m])) {
      if ((k !== '-' && !nikkeOf(k)) || disposable(rec)) continue;
      Object.assign(rec, { source: m, plan: null });
      if (rec.nikke.rid !== (k === '-' ? null : k)) rec.nikke = { rid: k === '-' ? null : k, baseAmmo: null, chargeTime: null };
      for (const x of rec.log) if (!['keep', 'accept'].includes(x.choice)) x.choice = null;
      list.push({ m, k, rec });
    }
  }
  if (!list.length) throw new Error(v.ver ? 'empty' : 'kind');
  const total = v.ver === 4 ? MODES.reduce((n, m) => n + Object.keys(v.recs?.[m] || {}).length, 0) : 1;
  const at = new Date(v.exportedAt);
  return { list, skipped: total - list.length, at: isNaN(at) ? null : dayText(at) };
}
async function importRecs(file) {
  const fail = why => repaint(() => { ui.impErr = t('np.impBad_' + why); });
  hideNote();
  if (file.size > FILE_MAX) { fail('big'); return; }
  let got;
  try { got = readRecFile(await file.text()); }
  catch (err) { fail(['kind', 'newer', 'empty'].includes(err.message) ? err.message : 'read'); return; }
  if (S.pending) return;
  save();
  const add = [], diff = [];
  for (const x of got.list) {
    const mine = BOX.recs[x.m][x.k];
    if (!mine || disposable(mine)) add.push(x);
    else if (contentOf(mine) !== contentOf(x.rec)) diff.push(x);
  }
  ui.impErr = null;
  if (diff.length) { repaint(() => { ui.imp = { ...got, add, diff }; }); return; }
  if (add.length) { putRecs(add, got.skipped); return; }
  notify(t('np.impSame'));
}
/* 파일의 기록 list 를 저장 상자에 넣는다. 되돌리면 넣은 기록만 이전으로 돌아간다 */
function putRecs(list, skipped) {
  const was = list.map(({ m, k }) => ({ m, k, rec: BOX.recs[m][k] ? JSON.parse(JSON.stringify(BOX.recs[m][k])) : null }));
  const cur = { ...BOX.cur }, first = list.find(x => x.m === S.source && x.k !== '-') || list.find(x => x.k !== '-');
  const write = (items, at) => {
    pull();
    for (const { m, k, rec } of items) if (rec) BOX.recs[m][k] = rec; else delete BOX.recs[m][k];
    if (at) { BOX.source = at.m; BOX.cur[at.m] = at.k; }
    replaceBox(BOX, true);
    if (unsent.size) for (const { m, k } of items) unsent.add(JSON.stringify([m, k]));
  };
  const source = S.source, blank = !S.nikke.rid && disposable(S);
  write(list, blank ? first : null);                 // 빈 기록을 보고 있었으면 불러온 기록을 연다
  notify(t('np.impDone', list.length) + (skipped > 0 ? ' ' + t('np.impSkipped', skipped) : ''), () => write(was, { m: source, k: cur[source] }));
}
/* 같은 니케의 기록이 이미 있고 내용이 다를 때 - 어느 쪽을 남길지 묻는다 */
function renderAskImport() {
  const im = ui.imp, SHOW = 6;
  const done = list => { ui.imp = null; if (list.length) putRecs(list, im.skipped); else paint(); };
  const bg = h('div', 'np-modalbg');
  bg.onclick = e => { if (e.target === bg) done([]); };
  const box = h('div', { class: 'np-modal np-ask', tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('np.impTitle') });
  box.appendChild(h('div', 'np-modalhead', h('span', null, t('np.impTitle')), im.at ? h('span', 'np-meta', t('np.impAt', im.at)) : null));
  const body = h('div', 'np-askbody', h('p', 'np-note', t('np.impAsk', im.diff.length)));
  body.appendChild(h('ul', 'np-implist', im.diff.slice(0, SHOW).map(({ m, k, rec }) => h('li', null,
    h('b', null, k === '-' ? t('np.noNikke') : nikkeName(nikkeOf(k))), ` · ${t(m === 'sim' ? 'np.srcSim' : 'np.srcReal')} · ${t('np.impRow', tries(BOX.recs[m][k]), tries(rec))}`)),
  im.diff.length > SHOW ? h('li', null, t('np.impMore', im.diff.length - SHOW)) : null));
  const pick = (k, n, list) => btn('np-askopt np-askscope', [h('b', null, t(k)), h('span', null, t(k + 'Hint', n, im.add.length))], () => done(list));
  body.append(pick('np.impMine', im.diff.length, im.add), pick('np.impFile', im.diff.length, [...im.add, ...im.diff]));
  box.append(body, h('div', 'np-modalbtns', btn('np-mb np-mb-cancel', [t('np.cancel'), h('small', null, 'Esc')], () => done([]))));
  bg.appendChild(box);
  return bg;
}

/* 두 모드에 저장한 모든 니케의 기록을 지운다 */
function resetAll() {
  save();
  const snap = JSON.stringify(BOX), oldText = readText(OLD_STORE), n = countRecs();
  dropText(OLD_STORE);
  replaceBox(emptyBox());
  notify(t('np.undone_all', n), () => {
    /* 초기화한 뒤 다른 탭에서 새로 만든 기록은 남긴다 */
    pull();
    const box = JSON.parse(snap);
    for (const m of MODES) box.recs[m] = { ...BOX.recs[m], ...box.recs[m] };
    writeText(OLD_STORE, oldText);
    replaceBox(box);
  });
}
const countRecs = () => MODES.reduce((k, m) => k + Object.values(BOX.recs[m]).filter(x => !disposable(x)).length, 0);
/* 계정 자료를 새로 불러왔을 때 - 기록은 두고 네 부위만 계정 장비로 맞춘다 */
function gearFromAccount(acct) {
  if (S.pending) return;
  withUndo(t('np.undone_seed', nikkeName(nikkeOf(S.nikke.rid))), () => commit(() => {
    S.gear = withPerm(acct, S.gear); S.plan = null; S.from = gearSig(S.gear);
  }));
  dropUi();
}
const chip = (label, fn, extra = {}) => btn('np-rreset', label, fn, extra);
/* 네 부위 → 종합 (계산기와 같은 규칙: 장탄만 단계 묶음 반올림, 차속 실효값은 effValue 시간 모델) */
const olLines = gear => gear.filter(g => g.overloaded)
  .flatMap(g => g.lines.filter(l => l.opt && opt(l.opt)).map(l => ({ name: l.opt, level: l.lv })));
const olOf = gear => olTotals(olLines(gear), (id, lv) => opt(id)?.vals[lv - 1]);
/* 데이터를 아직 못 읽었을 때도 쓸 수 있게 - 옵션 확인은 normalize 가 한다 */
const cleanLineRaw = (name, level) => ({ opt: fixOpt(name), lv: Math.min(15, Math.max(1, +level || FIRST_LV)) });

/* 기본 장탄수·기준 차지 시간은 data/weapons.json 값을 쓰고, 니케가 바뀌면 언제나 자료 값으로 맞춘다.
   차지 무기가 아니면 차지 시간은 null 이다. */
let weapons = null;
async function loadNikkeStats() {
  const rid = S.nikke.rid;
  if (!rid) return;
  try {
    if (!weapons) weapons = (await fetchJSON(`${base}weapons.json`)).nikkes || {};
    if (S.nikke.rid !== rid) return;
    const w = weapons[rid];
    const ammo = w ? w.ammo ?? null : null, charge = w ? w.charge || null : null;
    if (S.nikke.baseAmmo === ammo && S.nikke.chargeTime === charge) return;
    const was = S.armed;
    commit(() => { S.nikke.baseAmmo = ammo; S.nikke.chargeTime = charge; }, { quiet: true });
    if (was) calc();
  } catch {}
}

/* ── 니케별 권장·종결 옵션 (data/nipago/profiles.json) ────────
   안(案)마다 줄 수가 정해진 옵션(goals, 범위면 아래쪽 값), 실효 장탄(eff), 고르는 칸 메모(notes)가 있다.
   적용하면 목표를 그 안으로 바꾼다. 줄 수만 넣고, 크리·합 N·잔여처럼 고르는 칸은 사람이 정한다. */
let PROF = null, profLoading = null, profFail = false;
function loadProfiles() {
  if (!profLoading) {
    profLoading = fetchJSON(`${base}nipago/profiles.json`)
      .then(j => { if (!j?.nikkes) throw new Error('profiles'); PROF = j; profFail = false; })
      .catch(() => { profFail = true; profLoading = null; })
      .then(() => { if (mounted?.isConnected) paint(); });
  }
  return profLoading;
}
const profOf = rid => (rid && PROF?.nikkes?.[rid]) || null;
const applicable = p => (p ? p.sets.filter(x => x.apply) : []);
const tierTag = tier => h('span', 'np-proftag np-proftag-' + tier, t('np.prof_' + tier));
const roleTag = x => { const lab = setLabel(x); return lab ? h('span', 'np-proflab', lab) : null; };

async function applySet(set) {
  /* 추천 창에서 골랐으면 검색칸 대신 다음에 누를 [계산] 으로 보낸다 */
  if (ui.askProf) backFocus = { sel: 'button.np-go', label: t('np.calc'), idx: 0, region: '.np-dock' };
  ui.askProf = null;
  if (S.pending) { paint(); return; }
  await loadNikkeStats();            // 실효 장탄은 기본 장탄수가 있어야 목표로 바꿀 수 있다
  commit(() => {
    const items = {};
    for (const [id, n] of Object.entries(set.goals)) {
      if (!D.byId[id]) continue;
      const count = Math.min(4, n);
      items[id] = { count, minLv: PROF_LV, lvs: presetLvs(id, count), eff: null };
    }
    const e = set.eff;
    if (e && D.byId[e.opt]) {
      const a = S.nikke.baseAmmo;
      const it = items[e.opt] || { count: 1, minLv: PROF_LV, lvs: presetLvs(e.opt, 1), eff: null };
      if (a && e.shots > a && EFF_OPTS[e.opt] === 'ammo') it.eff = { min: e.shots - a, model: 'pct' };
      items[e.opt] = it;
    }
    S.goals = { ...S.goals, mode: 'tier', items };
  }, { goal: true });
}
/* 추천 옵션의 기준 단계. 장비에 이미 더 높은 줄이 있으면 그 단계를 줄마다 목표로 올린다 (예: 2줄, 장비 14·11 → 14·12). */
const PROF_LV = 12;
const presetLvs = (id, count) => {
  const have = S.gear.flatMap(g => (g.overloaded ? g.lines : [])).filter(l => l.opt === id).map(l => l.lv).sort((a, b) => b - a);
  return Array.from({ length: count }, (_, i) => Math.max(PROF_LV, have[i] || 0));
};

/* 안 이름 - 한국어는 문서 말 그대로, 그 밖에는 역할만 */
const setLabel = x => !x.label ? null : ctx.lang === 'ko' ? x.label
  : /수급|부족|밀리|막히|장전/.test(x.label) ? t('np.role_gauge')
  : /지원|탱킹|방어|회복|생존/.test(x.label) ? t('np.role_support')
  : /딜|버스트/.test(x.label) ? t('np.role_dps') : t('np.role_cond');

function setChips(x) {
  const range = Object.fromEntries(x.notes.filter(n => n.k === 'range').map(n => [n.opt, n.n]));
  const span = (a, b) => (a === b ? String(a) : `${a}~${b}`);
  const names = opts => opts.map(short).join('·');
  const out = [];
  if (x.hold) out.push(h('span', { class: 'np-pchip hold', title: t('np.profHoldHint') }, t('np.profHold')));
  for (const [id, lo] of Object.entries(x.goals)) out.push(h('span', 'np-pchip', `${short(id)} ${span(lo, range[id] ? range[id][1] : lo)}`));
  if (x.eff) out.push(h('span', { class: 'np-pchip', title: t('np.profShotsHint') }, t('np.profShots', short(x.eff.opt), x.eff.shots)));
  for (const n of x.notes) {
    if (n.k === 'range' && !(n.opt in x.goals)) out.push(h('span', { class: 'np-pchip opt', title: t('np.profPickHint') }, `${short(n.opt)} ${span(n.n[0], n.n[1])}`));
    else if (n.k === 'pick') out.push(h('span', { class: 'np-pchip opt', title: t('np.profPickHint') }, `${n.opts.length ? names(n.opts) : t('np.profAux')} ${span(n.n[0], n.n[1])}`));
    else if (n.k === 'rest') out.push(h('span', { class: 'np-pchip opt', title: t('np.profPickHint') }, t('np.profRest', n.opts.length ? names(n.opts) : t('np.profFree'))));
    else if (n.k === 'cap') out.push(h('span', { class: 'np-pchip cap', title: t('np.profCapHint') }, `${short(n.opt)} 0`));
  }
  return out;
}

/* 목표 카드 맨 위 - 이 니케의 권장·종결을 한 번에 */
function profCard() {
  if (!S.nikke.rid || !PROF && !profFail) return null;
  if (!PROF) {
    return h('div', 'np-prof', h('div', 'np-profhead', h('span', 'np-profttl', t('np.prof'))),
      h('p', 'np-note', t('np.profFail'), ' ', btn('np-rreset', t('err.retry'), () => { profFail = false; loadProfiles(); paint(); })));
  }
  const p = profOf(S.nikke.rid);
  const box = h('div', 'np-prof');
  box.appendChild(h('div', 'np-profhead', h('span', 'np-profttl', t('np.prof')),
    p ? tipButton(t('np.profHelp'), [t('np.profApplyHint'), t('np.profPickHint'), t('np.profShotsHint'), t('np.profCapHint'), [t('np.profHold') + ':', t('np.profHoldHint')]], t('ui.close')) : null,
    PROF.date ? h('span', 'np-meta', t('np.profSrc', PROF.date)) : null));
  if (!p) { box.appendChild(h('p', 'np-note', t('np.profNone'))); return box; }
  for (const tier of ['rec', 'end']) {
    const sets = p.sets.filter(x => x.tier === tier);
    const list = h('div', 'np-profsets');
    if (!sets.length) list.appendChild(h('span', 'np-note', t(p.status === 'tbd' ? 'np.profTbd' : 'np.profEmpty')));
    for (const x of sets) {
      const lab = setLabel(x);
      list.appendChild(h('div', 'np-profset' + (x.hold ? ' hold' : ''),
        lab ? h('span', 'np-proflab', lab) : null,
        h('span', 'np-profchips', setChips(x)),
        x.apply ? btn('np-profapply', t('np.profApply'), () => applySet(x), { disabled: !!S.pending, title: t('np.profApplyHint') }) : null));
    }
    box.appendChild(h('div', 'np-proftier', h('span', 'np-proftag np-proftag-' + tier, t('np.prof_' + tier)), list));
  }
  if (ctx.lang === 'ko' && p.cond) box.appendChild(h('p', 'np-note np-profcond', p.cond));
  if (p.src) box.appendChild(h('a', { class: 'np-proflink', href: p.src, target: '_blank', rel: 'noopener' }, t('np.profLink')));
  return box;
}

/* 니케를 고르거나 계산기에서 넘어왔을 때 - 추천 옵션을 목표로 둘지 묻는다 */
function renderAskProf(p) {
  const close = () => { ui.askProf = null; paint(); };
  const bg = h('div', 'np-modalbg');
  bg.onclick = e => { if (e.target === bg) close(); };
  const holds = p.sets.filter(x => x.hold);
  const box = h('div', { class: 'np-modal np-ask', tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('np.profAsk'),
    'aria-describedby': holds.length ? 'np-hold' : null });
  box.appendChild(h('div', 'np-modalhead',
    h('span', null, t('np.profAskTitle', nikkeName(nikkeOf(S.nikke.rid)))),
    PROF.date ? h('span', 'np-meta', t('np.profSrc', PROF.date)) : null));
  const body = h('div', 'np-askbody');
  /* 재설정하지 말라는 권고가 있으면 고르기 전에 먼저 알린다 */
  if (holds.length) {
    body.appendChild(h('div', { class: 'np-hold', id: 'np-hold' },
      holds.map(x => h('p', 'np-holdrow', tierTag(x.tier), ' ', roleTag(x), ' ', h('b', null, t('np.profHold')))),
      h('p', null, t('np.profHoldHint'))));
  }
  body.appendChild(h('p', 'np-note', t('np.profAskDesc')));
  for (const tier of ['rec', 'end']) {
    for (const x of applicable(p).filter(y => y.tier === tier)) {
      body.appendChild(btn('np-askopt', [tierTag(tier), roleTag(x), h('span', 'np-profchips', setChips(x))], () => applySet(x)));
    }
  }
  box.appendChild(body);
  box.appendChild(h('div', 'np-modalbtns', btn('np-mb np-mb-cancel' + (holds.length ? ' np-first' : ''), [t('np.profKeep'), h('small', null, 'Esc')], close)));
  bg.appendChild(box);
  return bg;
}

/* ── 엔진에 넘길 상태 ─────────────────────────────────────── */
const engineGear = gear => gear.map(g => ({ ...g, perm: g.perm.map(x => x === true) }));
const engineState = () => ({
  gear: engineGear(S.gear),
  goals: S.goals,
  nikke: { baseAmmo: S.nikke.baseAmmo || 0, chargeTime: S.nikke.chargeTime || 1 },
  pref: S.pref, keep: S.keep, stateNo: S.stateNo, goalNo: S.goalNo, scope: S.scope, pieceGoals: S.pieceGoals, pieceNeed: S.pieceNeed,
});

let recTimer = 0;
function requestRec() {
  clearTimeout(recTimer);
  if (!S.armed || !Object.keys(S.goals.items).length) { ui.busy = false; paint(); return; }
  ui.busy = true;
  recTimer = setTimeout(async () => {
    const want = S.stateNo;
    try {
      const out = await compute('rec', { st: engineState() });
      if (out.stateNo !== S.stateNo) return;      // 그 사이 상태가 바뀌었다 - 버린다
      ui.rec = out; ui.err = null;
      adoptRec(); save();
    } catch (err) {
      if (want === S.stateNo) ui.err = String(err.message || err);
    }
    if (want === S.stateNo) { ui.busy = false; paint(); }
  }, 120);
}

/* 선택 부위의 모듈 분포·상황표 - 누를 때만 계산한다 */
const simKey = () => `${S.stateNo}:${S.focus}:${S.pref}`;
async function requestSim() {
  const key = simKey();
  ui.sim = { key, busy: true };
  paint();
  try {
    const out = await compute('sim', { st: engineState(), piece: S.focus });
    if (ui.sim?.key === key) ui.sim = { key, out: out.sim };
  } catch (err) { if (ui.sim?.key === key) ui.sim = { key, err: String(err.message || err) }; }
  paint();
}

async function requestCompare() {
  const pd = S.pending;
  if (!pd || !pd.result || pd.kind === 'first') return;
  const tryId = pd.tryId;
  ui.cmp = { busy: true, tryId };
  paint();
  const keep = engineGear(S.gear);
  const acc = keep.map((g, i) => (i === pd.piece ? { ...g, lines: pd.result.map(l => ({ ...l })) } : g));
  try {
    const out = await compute('compare', { st: engineState(), keep, acc, piece: pd.piece });
    if (S.pending?.tryId !== tryId) return;
    ui.cmp = { ...out, tryId };
  } catch (err) { ui.cmp = { err: String(err.message || err), tryId }; }
  paint();
}

/* ── 실행 · 선택 (명세 23.3~23.4, 24.5) ───────────────────── */
/* 지금 유효한 계산 결과 - 재화 우선순위에 맞는 안 하나와 그 안의 부위 p */
const recView = () => { const r = ui.rec; return r && r.stateNo === S.stateNo && r.alts && r.pick ? r.alts[r.pick] : null; };
const pieceRec = p => { const v = recView(); return v && p != null && v.pieces[p]?.ok ? v.pieces[p] : null; };
/* 부위 p 의 목표 - 선택한 부위만 최적화면 사용자가 정한 것, 아니면 전체 배분에서 맡은 몫 */
const targetsOf = p => (S.scope === 'piece' && S.pieceGoals[p]) || pieceRec(p)?.S || null;
const protMap = protect => Object.fromEntries(protect.map(x => [x.line, x.mat]));
const protKey = protect => protect.map(x => x.line + x.mat).sort().join(',');
const heldProt = g => Object.fromEntries([0, 1, 2].filter(i => g.perm[i] === true && g.lines[i].opt).map(i => [i, 'perm']));
/* 선택 부위의 실행 설정. auto: 잠금이 추천을 따라간다 (자물쇠를 직접 누르면 꺼진다) */
const newPlan = p => ({ piece: p, kind: null, prot: heldProt(S.gear[p]), auto: true, sig: null });

/* 계산 결과를 선택 부위 설정에 반영한다. 처음에는 추천 행동을 골라 두고, 실행 중에 추천이 달라지면 선택을 비워 다시 고르게 한다. */
function adoptRec() {
  const p = S.focus;
  if (p == null) { S.plan = null; return; }
  if (!S.plan || S.plan.piece !== p || !('auto' in S.plan)) S.plan = newPlan(p);
  const pr = pieceRec(p);
  if (!pr) return;
  if (S.scope === 'piece' && !S.pieceGoals[p] && !S.pending) { S.pieceGoals[p] = pr.S.map(x => ({ opt: x.opt, m: x.m, o: false })); S.pieceNeed[p] = 0; save(); }
  const a = pr.act;
  if (!a || !S.plan.auto) return;
  /* 이미 걸린 모듈 잠금은 추천이 해제를 권해도 자동으로 풀지 않는다 - 사용자가 자물쇠를 눌러야 풀린다 */
  const prot = a.kind === 'first' ? {} : { ...heldProt(S.gear[p]), ...protMap(a.protect) };
  const sig = a.kind + JSON.stringify(prot);
  /* 최초 개조 다음에는 행동이 늘 바뀌므로 새 추천을 이어서 골라 둔다 */
  const first = !S.plan.sig || S.plan.sig.startsWith('first') && a.kind !== 'first';
  if (S.plan.sig && S.plan.sig !== sig && S.plan.kind) { S.plan.kind = null; ui.recMoved = !first; }
  S.plan.prot = prot; S.plan.sig = sig;
  if (first && !S.plan.kind && matchesRec(actionFor(a.kind), a)) S.plan.kind = a.kind;
}

function selectPiece(p) {
  if (S.pending || S.focus === p) return;
  repaint(() => { S.focus = p; S.plan = newPlan(p); ui.edit = null; ui.pgEdit = false; ui.recMoved = false; save(); });
  showPiece();
}

/* 고른 부위의 타일로 화면을 옮긴다. 타일이나 상세가 이미 보이면 그대로 둔다 */
function showPiece() {
  const tile = mounted?.querySelector('.np-piece.on');
  if (!tile || !visible()) return;
  const top = Math.max(0, document.querySelector('.topbar').getBoundingClientRect().bottom);
  const bottom = mounted.querySelector('.np-dock').getBoundingClientRect().top;
  const seen = n => {
    const r = n.getBoundingClientRect();
    return Math.min(r.bottom, bottom) - Math.max(r.top, top) >= Math.min(r.height, 120);
  };
  if (!seen(tile) && !seen(mounted.querySelector('.np-panel'))) window.scrollBy(0, tile.getBoundingClientRect().top - top - 8);
}

/* 선택 부위에서 kind 를 지금 잠금 설정으로 실행할 때의 행동. opt: 엔진이 평가한 같은 행동(없으면 null) */
function actionFor(kind) {
  const p = S.focus;
  if (p == null || !S.plan || !kind) return null;
  const g = S.gear[p];
  if (!g.overloaded) return kind === 'first' ? { piece: p, kind, protect: [], unlock: [], cost: { mod: 1, key: 0 }, opt: null, best: true } : null;
  if (kind === 'first') return null;
  const protect = Object.entries(S.plan.prot || {})
    .filter(([i]) => g.lines[+i].opt)
    .map(([i, mat]) => ({ line: +i, mat, fresh: !(mat === 'perm' && g.perm[+i] === true) }))
    .sort((a, b) => a.line - b.line);
  const unlock = [0, 1, 2].filter(i => g.perm[i] === true && !protect.some(x => x.line === i));
  const o = pieceRec(p)?.options.find(x => x.kind === kind && protKey(x.protect) === protKey(protect)) || null;
  return { piece: p, kind, protect, unlock, cost: o ? o.cost : tryCost(protect, 0.1), opt: o, best: !!o?.best };
}
const currentAction = () => actionFor(S.plan?.kind);
/* 지금 설정이 추천과 같은가 */
function matchesRec(a, rec) {
  return !!a && !!rec && a.kind === rec.kind && protKey(a.protect) === protKey(rec.protect);
}
function followRec() {
  const rec = pieceRec(S.focus)?.act;
  if (!rec || S.pending) return;
  repaint(() => { S.plan = newPlan(S.focus); adoptRec(); S.plan.kind = rec.kind; ui.recMoved = false; save(); });
  showPiece();
}

function actionProblems(a) {
  if (!a) return [];
  const g = S.gear[a.piece];
  const out = [];
  if (a.kind !== 'first' && !g.lines[0].opt) out.push('line1');
  if (a.protect.length > 2) out.push('tooMany');
  if (a.kind === 'reset' && !g.lines.some((l, i) => l.opt && !a.protect.some(p => p.line === i))) out.push('nothing');
  return out;
}

function execute() {
  if (S.pending) return;                           // 버튼 두 번 - 한 번만
  const a = currentAction();
  if (!a || !S.armed || actionProblems(a).length) return;
  commit(() => {
    const g = S.gear[a.piece];
    const tryId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    if (!S.base) S.base = gearCopy(S.gear);
    S.spent.mod += a.cost.mod; S.spent.key += a.cost.key;
    const before = g.lines.map(l => ({ ...l }));
    const prevPerm = g.perm.slice();
    /* 새 영구 잠금은 지금 확정된다 - 결과를 유지해도 남는다. 락키·해제한 줄은 잠금이 없다. */
    g.perm = [0, 1, 2].map(i => a.protect.some(p => p.line === i && p.mat === 'perm'));
    const protectLines = a.protect.map(p => p.line);
    let result = null;
    if (S.source === 'sim') {
      result = roll(D, { ...g, lines: before }, a.kind, protectLines, Math.random);
    }
    S.pending = { tryId, piece: a.piece, kind: a.kind, protect: a.protect, unlock: a.unlock, cost: a.cost,
      before, prevPerm, result, followed: a.best };
    S.log.push({ tryId, at: Date.now(), piece: a.piece, kind: a.kind, protect: a.protect, cost: a.cost,
      before, prevPerm, result: null, choice: null, followed: a.best, src: S.source });
    /* 목록에는 최근 300건만 두고, 밀려난 시도는 횟수와 비용만 남긴다 */
    for (const x of S.log.splice(0, Math.max(0, S.log.length - 300))) {
      const o = S.old[x.piece];
      o.n++; o.mod += x.cost.mod; o.key += x.cost.key;
    }
  }, { run: true });
  ui.cmp = null;
  ui.draft = S.pending.result ? null : draftFrom(S.pending);
  if (S.pending.result) requestCompare();
}

function draftFrom(pd) {
  if (pd.kind === 'first') return [E(), E(), E()];
  return pd.before.map(l => ({ ...l }));
}

/* 입력칸에는 실행 전 값이 채워져 있다 - 고친 줄이 없으면 한 번 더 확인한다 */
const sameAsBefore = pd => pd.kind !== 'first' && pd.before.every((l, i) => l.opt === ui.draft[i].opt && (!l.opt || l.lv === ui.draft[i].lv));

/* 실전 기록 - 입력한 결과를 확정해 비교로 넘긴다 */
function submitDraft() {
  const pd = S.pending;
  const errs = validateResult({ lines: pd.before }, pd.kind, pd.protect.map(p => p.line), ui.draft);
  if (errs.length) return;
  if (sameAsBefore(pd) && !ui.sameAsk) { repaint(() => { ui.sameAsk = true; }); return; }
  ui.sameAsk = false;
  repaint(() => { pd.result = ui.draft.map(l => (l.opt ? { opt: l.opt, lv: pd.kind === 'first' ? FIRST_LV : l.lv } : E())); save(); });
  requestCompare();
}

function choose(choice) {
  const pd = S.pending;
  if (!pd || !pd.result) return;
  const advice = ui.cmp?.choice ? verdict(ui.cmp, pd).best : null;
  const done = t(pd.kind === 'first' ? 'np.undone_first' : 'np.undone_' + choice, t('np.piece_' + pd.piece));
  withUndo(done, () => commit(() => {
    const g = S.gear[pd.piece];
    if (choice === 'accept' || pd.kind === 'first') {
      g.lines = pd.result.map(l => ({ ...l }));
      g.overloaded = true;
      g.perm = g.perm.map((x, i) => (g.lines[i].opt ? x : false));
    }
    const rec = S.log.find(x => x.tryId === pd.tryId);
    if (rec) { rec.result = pd.result; rec.choice = pd.kind === 'first' ? 'accept' : choice; rec.advice = advice; }
    S.pending = null;
    /* 실행 설정은 이어진다 - 빈칸이 된 줄의 잠금만 뺀다 */
    if (S.plan) S.plan.prot = Object.fromEntries(Object.entries(S.plan.prot || {}).filter(([i]) => S.gear[S.plan.piece].lines[+i].opt));
  }, { run: true }));
  ui.cmp = null; ui.draft = null;
  showPiece();
}

/* 실행 취소 - 오입력 등으로 이번 시도를 없던 일로 한다. 비용·이번에 건 잠금도 되돌린다. (Esc) */
function cancelPending() {
  const pd = S.pending;
  if (!pd) return;
  withUndo(t('np.undone_try'), () => commit(() => {
    const at = S.log.findIndex(x => x.tryId === pd.tryId);
    if (at >= 0) S.log.splice(at, 1);
    if (!tries()) S.base = null;
    S.spent.mod = Math.max(0, S.spent.mod - pd.cost.mod);
    S.spent.key = Math.max(0, S.spent.key - pd.cost.key);
    S.gear[pd.piece].perm = pd.prevPerm.slice();
    S.pending = null;
  }, { run: true }));
  ui.cmp = null; ui.draft = null;
}

/* 기록 정정 - 서비스 안의 기록만 되돌린다. 게임 안 재화·장비는 돌아오지 않는다 (명세 24.5). */
function undoLast() {
  const last = S.log.at(-1);
  if (!last) return;
  withUndo(t('np.undone_last'), () => commit(() => {
    S.log.pop();
    if (!tries()) S.base = null;
    S.spent.mod = Math.max(0, S.spent.mod - last.cost.mod);
    S.spent.key = Math.max(0, S.spent.key - last.cost.key);
    const g = S.gear[last.piece];
    g.lines = last.before.map(l => ({ ...l }));
    g.perm = last.prevPerm.slice();
    if (last.kind === 'first') g.overloaded = false;
    if (S.pending?.tryId === last.tryId) S.pending = null;
  }, { run: true }));
  ui.cmp = null; ui.draft = null;
}

/* ── 렌더: 공통 입력 ──────────────────────────────────────── */
function seg(items, cur, onPick, cls = '') {
  return h('div', { class: 'np-seg ' + cls, role: 'group' },
    items.map(([v, label, title]) => btn('np-segb' + (v === cur ? ' on' : ''), label, () => onPick(v), { 'aria-pressed': String(v === cur), title })));
}
/* 고른 항목의 설명 - 마우스를 올리지 않아도 읽게 전환 단추 곁에 적는다 */
const hintOf = (items, cur) => items.find(x => x[0] === cur)?.[2] || '';
/* 문장 잇기 - 일본어는 띄어 쓰지 않는다 */
const say = (...parts) => parts.filter(Boolean).join(ctx.lang === 'ja' ? '' : ' ');
/* − [숫자] + - 가운데 칸에 바로 입력할 수도 있다 (Enter·포커스 이동 때 반영) */
function stepper(value, set, { min = 1, max = 15, label } = {}) {
  const inp = h('input', { class: 'np-stepi', type: 'number', inputmode: 'numeric', min, max, step: 1, 'aria-label': label });
  inp.value = value;
  inp.onfocus = () => inp.select();
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
  inp.onchange = () => {
    const v = Math.round(+inp.value);
    if (inp.value.trim() === '' || !Number.isFinite(v)) { inp.value = value; return; }
    const c = Math.min(max, Math.max(min, v));
    inp.value = c;
    if (c !== value) set(c);
  };
  return h('span', 'np-step',
    btn('np-stepb', '−', () => set(Math.max(min, value - 1)), { 'aria-label': label + ' −', disabled: value <= min, tabindex: '-1' }),
    inp,
    btn('np-stepb', '+', () => set(Math.min(max, value + 1)), { 'aria-label': label + ' +', disabled: value >= max, tabindex: '-1' }));
}

/* ── 렌더: 니케 검색 ──────────────────────────────────────────
   계산기 목록과 같은 검색 규칙(이름 초성·띄어쓰기 무시, 별명·스쿼드 부분 일치)에 아이콘 칩을 더한다.
   입력하는 동안 포커스·캐럿을 잃지 않게 한 번 만들어 두고 paint 마다 다시 붙인다 (언어가 바뀌면 renderNipago 가 새로 만든다). */
const SEARCH_AXES = ['corporation', 'burst', 'element', 'class', 'weapon_type'];
const SEARCH_MAX = 30;
let search = null;

function searchRow() {
  if (search) {
    search.box.inert = false;      // 다시 쓰는 요소라 창이 떠 있을 때의 비활성이 남는다
    if (document.activeElement !== search.inp) search.inp.value = nikkeName(nikkeOf(S.nikke.rid));
    return search.box;
  }
  const sel = Object.fromEntries(SEARCH_AXES.map(a => [a, new Set()]));
  const box = h('section', 'np-card np-search');
  const inp = h('input', { id: 'np-nikke', class: 'np-text np-sq', type: 'search', placeholder: t('im.filter'),
    title: t('ui.search'), autocomplete: 'off', spellcheck: 'false', role: 'combobox',
    'aria-label': t('np.nikke'), 'aria-expanded': 'false', 'aria-controls': 'np-slist' });
  inp.value = nikkeName(nikkeOf(S.nikke.rid));
  const list = h('div', { id: 'np-slist', class: 'np-slist', role: 'listbox', hidden: true });
  const st = { box, inp, list, hits: [], hi: 0 };
  search = st;

  const icon = (axis, code) => {
    const ic = code && ctx.iconEl && ctx.iconEl(axis, code);
    if (ic) ic.title = ctx.L(axis, code);
    return ic || null;
  };
  const anyChip = () => SEARCH_AXES.some(a => sel[a].size);
  const close = () => { list.hidden = true; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); };
  const choose = n => { close(); st.hi = 0; inp.value = nikkeName(n || nikkeOf(S.nikke.rid)); pickNikke(n); };
  const draw = () => {
    const q = inp.value.trim();
    if (!q && !anyChip()) { close(); return; }
    const m = q && ctx.nikkeMatcher ? ctx.nikkeMatcher(q) : null;
    const all = (ctx.nikkes || [])
      .filter(n => (!m || m(n)) && SEARCH_AXES.every(a => !sel[a].size || sel[a].has(n[a])))
      .sort((a, b) => nikkeName(a).localeCompare(nikkeName(b), ctx.lang));
    st.hits = all.slice(0, SEARCH_MAX);
    st.hi = Math.min(st.hi, Math.max(0, st.hits.length - 1));
    list.textContent = '';
    if (!all.length) list.appendChild(h('div', 'np-snone', t('np.searchNone')));
    st.hits.forEach((n, i) => {
      const row = h('button', { type: 'button', role: 'option', id: 'np-opt-' + i, tabindex: '-1', 'aria-selected': String(i === st.hi),
        class: 'np-sitem' + (i === st.hi ? ' on' : '') + (n.rid === S.nikke.rid ? ' cur' : '') },
      h('span', 'np-sname', nikkeName(n)),
      h('span', 'np-sicons', SEARCH_AXES.map(a => icon(a, n[a]))));
      row.onmousedown = e => e.preventDefault();          // 검색창 포커스를 지킨다
      row.onclick = () => choose(n);
      list.appendChild(row);
    });
    if (all.length > SEARCH_MAX) list.appendChild(h('div', 'np-snone', t('np.searchMore', all.length - SEARCH_MAX)));
    list.hidden = false;
    inp.setAttribute('aria-expanded', 'true');
    if (st.hits.length) inp.setAttribute('aria-activedescendant', 'np-opt-' + st.hi); else inp.removeAttribute('aria-activedescendant');
    list.querySelector('.np-sitem.on')?.scrollIntoView({ block: 'nearest' });
  };
  st.close = () => { close(); if (document.activeElement !== inp) inp.value = nikkeName(nikkeOf(S.nikke.rid)); };

  inp.oninput = () => { st.hi = 0; draw(); };
  inp.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) { draw(); return; }
      const n = st.hits.length;
      if (n) { st.hi = (st.hi + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; draw(); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!list.hidden && st.hits[st.hi]) choose(st.hits[st.hi]);
      else if (!inp.value.trim()) choose(null);            // 비우고 Enter - 니케 선택 해제
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      inp.value = nikkeName(nikkeOf(S.nikke.rid));
    }
  };

  /* 아이콘 칩 - 니케 리스트 탭과 같은 축 순서. 누르는 동안 검색창 포커스를 지킨다. */
  const bar = h('div', { class: 'cp-chipBar np-schips', id: 'np-schips' });
  /* 좁은 화면에서는 칩을 접어 두고 이 단추로 편다. 접힌 채로도 고른 개수를 보인다. */
  const fold = btn('btn-reset np-sfold', t('ui.filters'), () => fold.setAttribute('aria-expanded', String(box.classList.toggle('is-open'))),
    { 'aria-expanded': 'false', 'aria-controls': 'np-schips' });
  const paintFold = () => {
    const n = SEARCH_AXES.reduce((s, a) => s + sel[a].size, 0);
    fold.textContent = t('ui.filters') + (n ? ` (${n})` : '');
  };
  for (const axis of SEARCH_AXES) {
    const group = h('div', { class: 'cp-chipGroup', role: 'group', 'aria-label': t('ax.' + axis) });
    for (const code of ctx.AXES?.[axis]?.order || []) {
      const label = ctx.L(axis, code);
      const b = btn('chip chip-ic', icon(axis, code) || h('span', null, label), null,
        { title: label, 'aria-label': label, 'aria-pressed': 'false' });
      b.onmousedown = e => e.preventDefault();
      b.onclick = () => {
        sel[axis].has(code) ? sel[axis].delete(code) : sel[axis].add(code);
        b.setAttribute('aria-pressed', String(sel[axis].has(code)));
        paintFold();
        st.hi = 0;
        draw();
      };
      group.appendChild(b);
    }
    rove(group, '.chip');
    bar.appendChild(group);
  }
  box.appendChild(h('div', 'np-sline', h('div', 'np-sbox', inp, list), fold, bar));
  return box;
}

/* ── 렌더: 데이터 ─────────────────────────────────────────────
   기본 - 니케 자료(장탄·차지 시간)와 차속 분류. 옵션 - 지금 네 부위를 붙였을 때의 실효값. 손으로 고치는 칸은 없다. */
function chargeRole() {
  if (!S.nikke.rid) return { text: '-' };
  if (!S.nikke.chargeTime) return { text: '-' };                // 차지 무기가 아니다
  const cr = CHARGE_RULES[S.nikke.rid];
  if (!cr) return { text: t('np.clsS_unk'), title: t('np.clsUnkHint'), cls: 'unk' };
  if (cr.cls === 'none') return { text: '-', title: `${t('np.chargeNone')} · ${t('np.clsSrc', cr.src)}` };
  return { text: t('np.clsS_' + cr.cls), title: t('np.clsSrc', cr.src), cls: cr.cls };
}

function renderData() {
  const card = h('section', 'np-card np-data');
  card.appendChild(h('div', 'np-cardhead', h('h3', null, t('np.data'))));
  const A = S.nikke.baseAmmo || 0, C = S.nikke.chargeTime || 0;
  const lines = olLines(S.gear);
  const lvsOf = id => lines.filter(l => l.name === id).map(l => l.level);
  /* 기본 | 옵션 두 열을 세로로 늘어놓는다. 장탄·차지 시간은 두 열이 같은 행에 오게 행 번호를 못박는다. */
  const grid = h('div', 'np-dtable');
  const put = (col, row, node) => { node.style.gridColumn = String(col); node.style.gridRow = String(row); grid.appendChild(node); };
  const cell = (k, v, sub, title) => h('div', { class: 'np-dcell', title },
    h('span', 'np-dk', k), h('span', 'np-dv', v, sub ? h('small', null, sub) : null));

  const role = chargeRole();
  const roleEl = h('span', 'np-role', role.cls ? h('span', 'np-cls np-cls-' + role.cls, role.text) : role.text,
    role.title ? tipButton(t('np.dChargeCls'), [role.title], t('ui.close')) : null);
  put(1, 1, h('span', 'np-dttl', t('np.dataBase')));
  put(1, 2, cell(t('np.dAmmo'), A ? A + t('np.shot') : '-'));
  put(1, 3, cell(t('np.dCharge'), C ? C.toFixed(2) + 's' : '-'));
  put(1, 4, cell(t('np.dChargeCls'), roleEl));

  let ammo = '-', ammoSub = null;
  if (A) {
    const v = effValue({ kind: 'ammo', A }, lvsOf('장탄'), opt('장탄').bp).value;
    ammo = (A + v) + t('np.shot');
    if (v) ammoSub = `(+${v})`;
  }
  let chg = '-', chgSub = null;
  if (C) {
    const r = effValue({ kind: 'charge', model: 'time', C }, lvsOf('차속'), opt('차속').bp).value;
    chg = Math.max(0, C - r / 100).toFixed(2) + 's';
    if (r) chgSub = `(−${(r / 100).toFixed(2)}s)`;
  }
  const tot = olOf(S.gear);
  const sumOf = id => ((tot.find(o => o.name === id)?.total || 0) * 100).toFixed(2) + '%';
  put(2, 1, h('span', 'np-dttl', t('np.dataOpt')));
  put(2, 2, cell(t('np.dAmmo'), ammo, ammoSub));
  put(2, 3, cell(t('np.dCharge'), chg, chgSub));
  put(2, 4, cell(t('np.dElem'), sumOf('우코')));
  put(2, 5, cell(t('np.dAtk'), sumOf('공증')));
  card.appendChild(grid);
  return card;
}

/* ── 렌더: 오버로드 옵션 종합 ─────────────────────────────────
   계산기 탭의 종합과 같은 마크업·규칙. 기준(ref)과 달라진 옵션에만 변화량을 적고, 그때 무엇과 비교했는지(src)를 밝힌다. */
const fmtDelta = (o, d) => (d > 0 ? '+' : '−')
  + (o.rounded ? Math.round(Math.abs(d) * 100) : (Math.abs(d) * 100).toFixed(2)) + '%p';

function olCard(title, gear, { src = null, ref = null } = {}) {
  const card = h('section', 'np-card np-olsum');
  const totals = olOf(gear);
  const rows = totals.map(o => ({ o, d: ref ? o.total - (ref.get(o.name)?.total || 0) : 0 }));
  /* 기준에는 있었는데 지금은 없는 옵션 - 0 으로 남겨 빠진 것을 보인다 */
  if (ref) {
    for (const [name, r] of ref) {
      if (!totals.some(o => o.name === name)) rows.push({ o: { ...r, total: 0, exact: 0, count: 0, top: 0 }, d: -r.total, gone: true });
    }
    rows.sort((a, b) => olRank(a.o.name) - olRank(b.o.name));
  }
  const moved = rows.some(x => Math.abs(x.d) >= 1e-9);
  card.appendChild(h('div', 'np-cardhead', h('h3', null, title), moved && src ? h('span', 'np-meta', src) : null));
  if (!rows.length) { card.appendChild(h('p', 'np-empty', t('cp.olNone'))); return card; }
  const list = h('div', 'cp-olList');
  for (const { o, d, gone } of rows) {
    const row = h('div', { class: 'cp-olRow' + olLevelCls(o.top) + (gone ? ' np-gone' : ''),
      title: gone ? null : `${o.parts} · ${t('cp.olExact', (o.exact * 100).toFixed(2) + '%')}` });
    const name = h('span', 'cp-olName', `[${optionFullLabel(o.name, ctx.lang)}]`);
    if (o.count > 1) name.appendChild(h('span', 'cp-olCount', ' ×' + o.count));
    const val = h('span', 'cp-olVal', olPct(o));
    if (Math.abs(d) >= 1e-9) val.prepend(h('small', 'np-delta ' + (d > 0 ? 'up' : 'down'), fmtDelta(o, d)));
    row.append(name, val);
    list.appendChild(row);
  }
  card.appendChild(list);
  return card;
}

/* ── 렌더: 리모컨 ────────────────────────────────────────────
   탐색 모드 · 재화 우선순위 · 재화 소모량. 화면 위쪽에 놓인 카드. */
const prefItems = () => ['mod', 'balanced', 'key'].map(v => [v, t('np.pref_' + v), t('np.prefHint_' + v)]);
function renderRemote() {
  const min = ui.remoteMin;
  const box = h('aside', { class: 'np-remote' + (min ? ' min' : ''), 'aria-label': t('np.remote') });
  const toggle = btn('np-rtoggle', t(min ? 'np.remoteMax' : 'np.remoteMin'), () => repaint(() => {
    ui.remoteMin = !min;
    writeText(REMOTE_STORE, ui.remoteMin ? '1' : '0');
  }), { 'aria-expanded': String(!min) });
  const field = (label, ...kids) => h('div', 'np-rfield', h('span', 'np-flbl', label), ...kids);
  /* 소모량 초기화는 계산 입력이 아니다 - commit 으로 계산을 멈추지 않는다 */
  const spent = field(t('np.spent'),
    h('div', 'np-rrow',
      h('span', 'np-rpair', icMod(), h('b', 'np-m', String(S.spent.mod))),
      h('span', 'np-rpair', icKey(), h('b', 'np-k', String(S.spent.key))),
      h('span', 'np-rpair np-rtries', t('np.tries', tries()))));
  const modes = [['real', t('np.srcReal'), t('np.srcRealHint')], ['sim', t('np.srcSim'), t('np.srcSimHint')]];
  const prefs = prefItems();
  if (min) {
    box.appendChild(field(t('np.source'), h('b', 'np-rmode', modes.find(x => x[0] === S.source)[1])));
  } else {
    box.appendChild(field(t('np.source'), seg(modes, S.source, v => { if (!S.pending && v !== S.source) switchRec(v, S.nikke.rid); }, 'np-seg-s')));
    box.appendChild(field(t('np.pref'), seg(prefs, S.pref, v => commit(() => { S.pref = v; }, { run: true }), 'np-seg-s')));
  }
  if (!min) {
    const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, 'aria-label': t('np.import') });
    file.onchange = () => { const f = file.files[0]; file.value = ''; if (f) importRecs(f); };
    box.appendChild(field(t('np.recFile'), h('div', 'np-rrow np-rfile',
      chip(t('np.export'), exportRecs, { title: t('np.exportHint'), disabled: !countRecs() }),
      chip(t('np.import'), () => file.click(), { title: t('np.importHint'), disabled: !!S.pending }), file)));
  }
  box.append(spent, h('span', 'np-rend', chip(t('np.wipe'), () => repaint(() => { ui.wipe = !ui.wipe; }),
    { class: 'np-rreset np-wipe', 'aria-expanded': String(!!ui.wipe) }), toggle));
  if (ui.wipe) box.appendChild(wipeBox());
  if (ui.impErr) box.appendChild(h('p', { class: 'np-warn np-imperr', role: 'alert' }, ui.impErr));
  if (!min) box.appendChild(h('p', 'np-note np-rhints', say(hintOf(modes, S.source), t('np.srcSplit'), hintOf(prefs, S.pref))));
  return box;
}

/* 여러 부위나 모든 니케에 걸친 지우기 - 지우는 범위를 옆에 적는다. 부위와 목표 하나를 되돌리는 단추는 그 카드에 있다 */
function wipeBox() {
  const item = (name, hint, fn, off) => h('div', 'np-wipeitem',
    chip(t(name), () => { ui.wipe = false; fn(); mounted.querySelector('.np-wipe')?.focus({ preventScroll: true }); }, { disabled: off }),
    h('small', null, t(hint)));
  return h('div', { class: 'np-wipebox', role: 'group', 'aria-label': t('np.wipe') },
    item('np.wipeRun', 'np.wipeRunHint', resetRun, !!S.pending || !(S.spent.mod || S.spent.key || tries())),
    item('np.wipeGear', 'np.wipeGearHint', () => resetGear(null), !!S.pending || !S.gear.some(g => g.overloaded)),
    item('np.wipeAll', 'np.wipeAllHint', resetAll, !countRecs()));
}

/* ── 렌더: 목표 ───────────────────────────────────────────── */
function renderGoals(prog) {
  const card = h('section', 'np-card np-goals');
  const gmodes = [['opt', t('np.modeOpt'), t('np.modeOptHint')], ['lv', t('np.modeLv'), t('np.modeLvHint')], ['tier', t('np.modeTier'), t('np.modeTierHint')]];
  card.appendChild(h('div', 'np-cardhead', h('h3', null, t('np.goals')),
    seg(gmodes, S.goals.mode, v => commit(() => { S.goals.mode = v; }, { goal: true }), 'np-seg-s'),
    chip(t('np.clearGoals'), () => withUndo(t('np.undone_goals', Object.keys(S.goals.items).length), () => commit(() => { S.goals.items = {}; }, { goal: true })),
      { title: t('np.clearGoalsHint'), disabled: !!S.pending || !Object.keys(S.goals.items).length })));
  card.appendChild(h('p', 'np-note', say(hintOf(gmodes, S.goals.mode), t('np.goalsHint'))));
  const pc = profCard();
  if (pc) card.appendChild(pc);

  const order = goalOrder();
  const chips = h('div', 'np-chips');
  for (const id of order) {
    const on = !!S.goals.items[id];
    const warn = id === '차속' && CHARGE_RULES[S.nikke.rid]?.cls === 'none';
    chips.appendChild(btn('np-chip' + (on ? ' on' : '') + (warn ? ' warn' : ''),
      [h('span', 'np-chipk', on ? '✓' : '+'), h('span', 'np-chipn', short(id))],
      () => commit(() => {
        if (on) delete S.goals.items[id];
        else S.goals.items[id] = { count: 1, minLv: 12, lvs: [12], eff: null };
      }, { goal: true }),
      { title: warn ? t('np.chargeNone') : null, 'aria-pressed': String(on) }));
  }
  card.appendChild(chips);

  const ids = order.filter(id => S.goals.items[id]);
  if (!ids.length) { card.appendChild(h('p', 'np-empty', t('np.noGoal'))); return card; }

  const list = h('div', 'np-glist');
  for (const id of ids) {
    const g = S.goals.items[id];
    const pr = prog.find(p => p.opt === id);
    const row = h('div', 'np-grow');
    /* 머리 줄 - 이름 · 줄 수 · (목표 단계면) 단계 배지 · 빼기 */
    const head = h('div', 'np-ghead', h('span', 'np-gname', short(id)), pr?.ok ? h('span', 'np-gmark ok', icon('check'), t('np.goalMet')) : null);
    if (!g.eff) {
      const st = stepper(g.count, v => commit(() => { g.count = v; g.lvs = fitLvs(g.lvs, v, g.minLv); }, { goal: true }), { min: 1, max: 4, label: t('np.lines') });
      st.title = t('np.lines');
      head.appendChild(st);
      if (S.goals.mode === 'tier') head.appendChild(lvBadges(id, g));
    }
    head.append(h('span', 'np-gsp'),
      btn('np-gx', '✕', () => commit(() => { delete S.goals.items[id]; }, { goal: true }), { 'aria-label': t('np.remove'), title: t('np.remove') }));
    row.appendChild(head);

    const ctl = h('div', 'np-gctl');
    if (EFF_OPTS[id]) {
      ctl.appendChild(seg([['n', t('np.byLines')], ['eff', t('np.byEff')]], g.eff ? 'eff' : 'n',
        v => commit(() => { g.eff = v === 'eff' ? { min: defaultEff(id), model: 'pct' } : null; }, { goal: true }), 'np-seg-s'));
    }
    if (!g.eff) {
      if (S.goals.mode === 'lv') {
        ctl.appendChild(h('span', 'np-gfield', t('np.minLv'),
          stepper(g.minLv, v => commit(() => { g.minLv = v; }, { goal: true }), { min: 1, max: MAX_LV, label: t('np.minLv') }),
          h('span', 'np-gval' + olLevelCls(g.minLv), `(${pctOf(id, g.minLv)})`)));
      }
    } else {
      const cfg = effCfg(id, g, { baseAmmo: S.nikke.baseAmmo || 0, chargeTime: S.nikke.chargeTime || 1 });
      if (EFF_OPTS[id] === 'charge') {
        ctl.appendChild(seg([['pct', t('np.effPct')], ['time', t('np.effTime')]], g.eff.model,
          v => commit(() => { g.eff.model = v; g.eff.min = v === 'time' ? 6 : 10; }, { goal: true }), 'np-seg-s'));
      }
      const unit = EFF_OPTS[id] === 'ammo' ? t('np.unitShots') : g.eff.model === 'time' ? t('np.unitCs') : '%';
      ctl.appendChild(h('span', 'np-gfield', t('np.effMin'),
        stepper(g.eff.min, v => commit(() => { g.eff.min = v; }, { goal: true }), { min: 1, max: 999, label: t('np.effMin') }),
        h('small', 'np-unit', unit)));
      const need = EFF_OPTS[id] === 'ammo' ? !S.nikke.baseAmmo : g.eff.model === 'time' && !S.nikke.chargeTime;
      if (need) ctl.appendChild(h('p', 'np-warn', t(EFF_OPTS[id] === 'ammo' ? 'np.needAmmo' : 'np.needCharge')));
      if (pr?.eff) {
        ctl.appendChild(h('p', 'np-explain',
          pr.res.groups.length ? explainEff(cfg, pr.res) + ` = ${fmtEff(cfg, pr.have)}` : t('np.effNone'),
          h('small', null, ' · ' + t('np.effShown', (pr.res.shown / 100).toFixed(2) + '%'))));
      }
    }
    if (ctl.childNodes.length) row.appendChild(ctl);
    list.appendChild(row);
  }
  card.appendChild(list);

  /* 보존 조건 */
  if (ids.some(id => S.goals.items[id].eff)) {
    const cb = h('input', { type: 'checkbox', checked: !S.keep.allowDrop });
    cb.onchange = () => commit(() => { S.keep.allowDrop = !cb.checked; });
    card.appendChild(h('label', 'np-keep', cb, h('span', null, t('np.keepFloor'))));
  }
  return card;
}

/* 목표 단계 - 줄마다 단계 배지. 누르면 1~15 고르는 칸이 바로 아래에 뜬다 (순서는 상관없다 - 어느 줄이 어느 단계를 채워도 된다) */
function lvBadges(id, g) {
  const lvs = fitLvs(g.lvs, g.count, g.minLv);
  const wrap = h('span', 'np-lvbadges');
  lvs.forEach((lv, k) => {
    const open = ui.lvPick && ui.lvPick.id === id && ui.lvPick.k === k;
    wrap.appendChild(btn('np-lvbadge' + olLevelCls(lv) + (open ? ' open' : ''), String(lv),
      () => repaint(() => { ui.lvPick = open ? null : { id, k }; }),
      { title: `${t('np.tierN', k + 1)} · Lv.${lv} (${pctOf(id, lv)})`, 'aria-label': t('np.pickLv', k + 1), 'aria-expanded': String(open) }));
  });
  const k = ui.lvPick && ui.lvPick.id === id ? ui.lvPick.k : -1;
  if (k >= 0 && k < lvs.length) {
    const pick = h('div', { class: 'np-lvpick', role: 'group', 'aria-label': t('np.pickLv', k + 1) });
    for (let v = 1; v <= MAX_LV; v++) {
      pick.appendChild(btn('np-lvopt' + olLevelCls(v) + (v === lvs[k] ? ' on' : ''), String(v),
        () => {
          ui.lvPick = null;
          commit(() => { const next = fitLvs(g.lvs, g.count, g.minLv); next[k] = v; g.lvs = next; }, { goal: true });
        }, { title: `Lv.${v} (${pctOf(id, v)})`, 'aria-pressed': String(v === lvs[k]) }));
    }
    wrap.appendChild(pick);
  }
  return wrap;
}

const defaultEff = id => (EFF_OPTS[id] === 'ammo' ? Math.max(1, Math.round((S.nikke.baseAmmo || 6) * 1.5)) : 10);

/* ── 다음에 볼 곳 ─────────────────────────────────────────── */
/* 흐름상 지금 확인하거나 눌러야 하는 곳 하나 - 그 상자에 np-next 테두리와 '다음' 표시를 붙인다 */
function nextStep() {
  const pd = S.pending;
  if (pd) {
    if (!pd.result) return 'form';
    return pd.kind === 'first' || (ui.cmp && ui.cmp.tryId === pd.tryId && !ui.cmp.busy) ? 'choose' : null;
  }
  if (ui.askProf || ui.askScope) return null;
  if (!Object.keys(S.goals.items).length) return 'goals';
  if (!S.armed) return 'calc';
  const v = recView();
  if (!v || ui.rec.status !== 'go') return null;
  if (S.focus == null) return 'tiles';
  const pr = v.pieces[S.focus];
  if (!pr.ok || !(pr.v > 0)) return 'tiles';
  return S.plan?.kind ? 'go' : 'kinds';
}

const markNext = node => { node.classList.add('np-next'); node.prepend(h('span', 'np-nexttag', t('np.nextTag'))); return node; };

/* ── 렌더: 실행 문구·재화 ─────────────────────────────────── */
function actionText(a) {
  const piece = t('np.piece_' + a.piece);
  if (a.kind === 'first') return t('np.doFirst', piece);
  const prot = a.protect.map(p => t('np.protOne', p.line + 1, t(p.mat === 'key' ? 'np.matKey' : p.fresh ? 'np.matPermNew' : 'np.matPerm')));
  return t(a.kind === 'reset' ? 'np.doReset' : 'np.doChange', piece, prot.length ? prot.join(', ') : t('np.noProtect'));
}
const kindLabel = kind => t(kind === 'first' ? 'np.kindFirst' : kind === 'reset' ? 'np.kindReset' : 'np.kindChange');
const lockText = protect => (protect.length
  ? protect.map(p => t('np.protOne', p.line + 1, t(p.mat === 'key' ? 'np.lockS_key' : 'np.lockS_new'))).join(', ') : t('np.lockS_none'));
/* 모듈·락키 수 - 재화 이름 대신 아이콘 */
const icMod = () => itemIcon(ITEM.module, t('np.mod'));
const icKey = () => itemIcon(ITEM.lockKey, t('np.key'));
const costNode = c => h('span', 'np-cost', icMod(), String(c.mod), c.key ? [' + ', icKey(), String(c.key)] : null);
const meanNode = (m, k) => h('span', 'np-cost', icMod(), num(m), ' · ', icKey(), num(k));
const pct = x => (x >= 0.99995 ? '100%' : x < 0.00005 ? '0%' : (x * 100).toFixed(x < 0.1 ? 2 : 1) + '%');
const goalChip = x => h('span', { class: 'np-pchip' + (x.o ? ' opt' : ''), title: x.o ? t('np.pgOptional') : null }, short(x.opt) + (x.m > 1 ? ` ${x.m}+` : ''));

function banner(kind, title, desc) {
  return h('div', 'np-banner np-b-' + kind, h('b', null, title), desc ? h('span', null, desc) : null);
}

/* 읽지 못한 저장값을 보관하고 있을 때 - 내려받거나 지운다 */
function backupNote() {
  const raw = readText(BAK_STORE);
  if (raw == null) return null;
  const box = banner('check', t('np.bak'), t('np.bakDesc'));
  box.appendChild(h('div', 'np-bakbtns',
    btn('btn-reset', t('np.bakSave'), () => {
      const url = URL.createObjectURL(new Blob([raw], { type: 'text/plain' }));
      h('a', { href: url, download: 'mechashifty-records-backup.txt' }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }),
    btn('btn-reset', t('np.bakDrop'), () => {
      dropText(BAK_STORE);
      notify(t('np.bakDropped'), () => { writeText(BAK_STORE, raw); paint(); });
    })));
  return box;
}

/* ── 렌더: 네 부위 ───────────────────────────────────────── */
function renderGear(step) {
  const card = h('section', 'np-card np-gearcard');
  const init = initialGear();
  /* 계정 자료를 새로 불러와 지금 장비와도, 처음 상태와도 다를 때만 계정 장비로 맞추는 단추를 둔다 */
  const acctRaw = S.source === 'real' ? rosterGearFor(nikkeOf(S.nikke.rid)) : null, acct = acctRaw && piecesFrom(acctRaw);
  const newer = acct && gearSig(acct) !== gearSig(S.gear) && !(init && gearSig(acct) === gearSig(init));
  const scopes = [['all', t('np.scopeAll'), t('np.scopeAllHint')], ['piece', t('np.scopePiece'), t('np.scopePieceHint')]];
  card.appendChild(h('div', 'np-cardhead', h('h3', null, t('np.gear')),
    seg(scopes, S.scope, v => { if (!S.pending && v !== S.scope) commit(() => { S.scope = v; S.scopeAsked = true; }, { run: true }); }, 'np-seg-s'),
    h('span', 'np-headchips',
      newer ? chip(t('np.fromAcct'), () => gearFromAccount(acct), { title: t('np.fromAcctHint'), disabled: !!S.pending }) : null,
      chip(t('np.restoreAll'), () => resetGear(init), { title: t('np.restoreHint'), disabled: !!S.pending || !init || sameGear(init, S.gear) && !tries() }))));
  card.appendChild(h('p', 'np-note', hintOf(scopes, S.scope)));
  const v = recView();
  const live = v && ui.rec.status === 'go';
  const grid = h('div', 'np-pieces');
  S.gear.forEach((g, p) => grid.appendChild(pieceTile(g, p, v, live)));
  const gridBox = h('div', 'np-piecebox', grid);
  card.appendChild(step === 'tiles' ? markNext(gridBox) : gridBox);

  if (!Object.keys(S.goals.items).length) { card.appendChild(h('p', 'np-empty', t('np.gearNoGoal'))); return card; }
  /* 계산 상태와 할 일은 실행 줄(renderDock)에만 적는다 */
  if (live && S.scope === 'all') card.appendChild(h('p', 'np-note np-total', t('np.totalMean'), ' ', meanNode(v.m, v.k), ' · ', t('np.triesAvg', num(v.t))));
  return card;
}

/* 목표에 든 줄의 표시. need: 이 줄에 필요한 최소 단계 */
const goalMark = (ok, need) => h('span', { class: 'np-gmark' + (ok ? ' ok' : ''), role: 'img', title: ok ? t('np.goalMet') : t('np.goalShort', need),
  'aria-label': ok ? t('np.goalMet') : t('np.goalShort', need) }, icon(ok ? 'check' : 'up'));

/* 줄의 잠금 상태 - 선택 부위는 이번 실행의 잠금 설정, 그 밖의 부위는 이미 걸린 모듈 잠금 */
function lockStateOf(g, p, i) {
  const mat = S.focus === p && S.plan?.piece === p ? S.plan.prot?.[i] || null : g.perm[i] === true ? 'perm' : null;
  return !mat ? 'none' : mat === 'key' ? 'key' : g.perm[i] === true ? 'held' : 'new';
}
const lockChip = (g, p, i) => {
  const st = lockStateOf(g, p, i);
  return h('span', { class: 'np-tlock np-tlock-' + st, title: t('np.lockS_' + st), role: 'img', 'aria-label': t('np.lockS_' + st) }, lockIcon(st));
};

/* 부위 타일 - 누르면 그 부위를 고른다. 남은 기대 비용은 네 부위 모두에 보이고, 가장 싼 부위는 표시만 한다. */
function pieceTile(g, p, v, live) {
  const pr = v?.pieces[p];
  const on = S.focus === p;
  const done = !!pr && pr.ok && !(pr.v > 0);
  const tg = targetsOf(p);
  const head = h('span', 'np-phead', h('span', 'np-pname', t('np.piece_' + p)),
    on ? h('span', 'np-tbadge sel', t('np.picked')) : null,
    live && v.cheapest === p ? h('span', 'np-tbadge cheap', t('np.badgeCheapest')) : null,
    done ? h('span', 'np-tbadge ok', t('np.pieceOk')) : null);
  const lines = g.overloaded
    ? g.lines.map((l, i) => {
      const goal = l.opt && tg?.find(x => x.opt === l.opt);
      return h('span', 'np-tline ' + (l.opt ? lvCls(l.lv) : 'empty'),
        l.opt ? [h('span', 'np-lopt', short(l.opt)), goal ? goalMark(l.lv >= goal.m, goal.m) : null, h('span', 'np-lvb' + olLevelCls(l.lv), String(l.lv)), lockChip(g, p, i)] : t('np.empty'));
    })
    : [h('span', 'np-tline empty', t('np.notOlS'))];
  const foot = h('span', 'np-tfoot');
  if (tg && tg.length) foot.appendChild(h('span', 'np-tgoals', tg.map(goalChip)));
  if (pr && pr.ok && pr.v > 0) foot.appendChild(h('span', 'np-tcost', meanNode(pr.m, pr.k), ' · ', t('np.triesAvg', num(pr.t))));
  else if (pr && !pr.ok) foot.appendChild(h('span', 'np-tcost', t('np.st_impossible')));
  return btn('np-piece' + (on ? ' on' : '') + (g.overloaded ? '' : ' off') + (done ? ' done' : ''), [head, ...lines, foot],
    () => selectPiece(p), { 'aria-pressed': String(on), disabled: !!S.pending });
}

/* ── 렌더: 선택 부위 (개조 장비 효과) ─────────────────────── */
const lockIcon = st => icon(st === 'none' ? 'open' : st === 'key' ? 'key' : 'lock');

/* 자물쇠 - 이번 실행의 잠금: 없음 → 모듈 잠금 → 락키 잠금 → 없음. 새로 거는 잠금은 이번 비용에 들어간다. */
function toggleLock(i) {
  const g = S.gear[S.focus];
  if (S.pending || !S.plan || !g.lines[i].opt) return;
  repaint(() => {
    const cur = S.plan.prot[i];
    const next = !cur ? 'perm' : cur === 'perm' ? 'key' : null;
    if (next && !cur && Object.keys(S.plan.prot).length >= 2) return;    // 보호는 2줄까지
    if (next) S.plan.prot[i] = next; else delete S.plan.prot[i];
    S.plan.auto = false;
    save();
  });
}

function renderPanel(step) {
  const p = S.focus;
  const card = h('section', 'np-card np-panel');
  if (p == null) {
    card.appendChild(h('div', 'np-cardhead', h('h3', null, t('np.panel'))));
    card.appendChild(h('p', 'np-empty', t('np.panelNone')));
    return card;
  }
  const g = S.gear[p], pr = pieceRec(p), rec = pr?.act || null, init = initialGear();
  const mine = S.log.filter(x => x.piece === p);
  const last = mine.at(-1);
  const olcb = h('input', { type: 'checkbox', checked: g.overloaded, disabled: !!S.pending });
  olcb.onchange = () => {
    const had = g.lines.some(l => l.opt), on = olcb.checked;
    const put = () => commit(() => {
      g.overloaded = on;
      if (!on) { g.lines = [E(), E(), E()]; g.perm = [false, false, false]; }
      S.plan = null;
    });
    if (!on && had) withUndo(t('np.undone_lines', t('np.piece_' + p)), put); else put();
  };
  card.appendChild(h('div', 'np-cardhead',
    h('h3', null, `${t('np.piece_' + p)} · ${t('np.panel')}`),
    mine.length ? h('span', 'np-meta', t('np.roundInfo', triesOn(p), last.choice ? t('np.choice_' + last.choice) : t('np.pendingS'))) : null,
    h('label', 'np-olt', olcb, h('span', null, t('np.overloaded'))),
    chip(t('np.restoreOf', t('np.piece_' + p)), () => resetPiece(p, init[p]), { title: t('np.restorePieceHint'),
      disabled: !!S.pending || !init || sameGear([init[p]], [g]) && !mine.length })));
  card.appendChild(targetRow(p, pr));

  const box = h('div', 'np-fx');
  if (!g.overloaded) box.appendChild(h('p', 'np-poff', t('np.notOverloaded')));
  else g.lines.forEach((l, i) => box.appendChild(lineRow(g, p, i, rec)));
  card.appendChild(box);

  const done = !!pr && !(pr.v > 0);
  if (done) { card.appendChild(banner('done', t('np.pieceDone'), t('np.pieceDoneDesc'))); return card; }

  /* 입력 점검 - 잠근 줄이 목표가 아니거나 목표 단계에 못 미친다 */
  const tgs = targetsOf(p) || [];
  for (const i of Object.keys(S.plan?.prot || {}).map(Number)) {
    const l = g.lines[i], goal = l.opt && tgs.find(x => x.opt === l.opt);
    if (!l.opt) continue;
    if (!goal) card.appendChild(h('p', 'np-warn np-check', t('np.chkJunkLock', i + 1)));
    else if (l.lv < goal.m) card.appendChild(h('p', 'np-warn np-check', t('np.chkShortLock', i + 1, l.lv, goal.m)));
  }

  /* 효과 변경 / 수치 재설정 */
  const kindBtn = kind => {
    const a = actionFor(kind);
    const probs = a ? actionProblems(a) : [];
    return btn(`np-kind np-kind-${kind}` + (S.plan.kind === kind ? ' on' : ''), [
      h('span', 'np-kindttl', kindLabel(kind)),
      a ? h('span', 'np-kindcost', costNode(a.cost)) : null,
      rec && rec.kind === kind ? h('span', 'np-recb', t('np.recommended')) : null,
      probs.length ? h('span', 'np-prob', t('np.prob_' + probs[0])) : null,
    ], () => repaint(() => { S.plan.kind = kind; ui.recMoved = false; save(); }),
    { disabled: !!S.pending || !S.armed || !pr || probs.length > 0, 'aria-pressed': String(S.plan.kind === kind) });
  };
  const kinds = h('div', 'np-kindbox', h('div', 'np-kinds', g.overloaded ? [kindBtn('change'), kindBtn('reset')] : kindBtn('first')));
  card.appendChild(step === 'kinds' ? markNext(kinds) : kinds);
  if (!S.armed) card.appendChild(h('p', 'np-prob', t('np.prob_calc')));

  if (pr) card.append(basisTable(g, pr, rec), simBlock());
  return card;
}

/* ── 렌더: 실행 줄 ────────────────────────────────────────────
   지금 할 일 한 줄과 그 단추. 화면 아래에 붙어 있어 어디를 보고 있든 누를 수 있다. */
function renderDock(step) {
  const dock = h('section', { class: 'np-dock', tabindex: '-1', 'aria-label': t('np.dock') });
  const say = (...kids) => { dock.appendChild(h('div', 'np-docktxt', ...kids)); };
  const act = (...kids) => { dock.appendChild(h('div', 'np-goRow', ...kids)); };
  const title = (...kids) => h('div', 'np-dockttl', ...kids);
  if (step === 'goals') { say(title(t('np.dockGoals'))); return dock; }
  if (!S.armed) {
    say(title(t(ui.rec ? 'np.st_stale' : 'np.st_ready')), h('small', null, t('np.calcHint')));
    act(btn('np-go', t('np.calc'), calc));
    return dock;
  }
  const r = ui.rec && ui.rec.stateNo === S.stateNo ? ui.rec : null;
  if (ui.err && !ui.busy) { say(title(t('np.st_err')), h('small', null, ui.err)); act(btn('np-go', t('np.retry'), requestRec)); return dock; }
  if (!r) { say(title(h('span', 'np-spin'), t('np.computing')), h('small', null, t('np.computingLong'))); return dock; }
  if (r.status === 'done') { say(title(t('np.st_done')), h('small', null, t('np.st_doneDesc'))); return dock; }
  if (r.status === 'impossible') { say(title(t('np.st_impossible')), h('small', null, t('np.st_impossibleDesc'))); return dock; }
  if (step === 'tiles') { say(title(t('np.tileHint')), h('small', null, t(S.focus == null ? 'np.dockTiles' : 'np.pieceDone')));
    const best = recView()?.cheapest;
    act(btn('np-follow np-dockSee', t('np.dockSee'), () => mounted.querySelector('.np-piecebox').scrollIntoView({ block: 'center' })),
      best != null && best !== S.focus ? btn('np-go np-go-sub', t('np.dockBest', t('np.piece_' + best)), () => selectPiece(best)) : null);
    return dock;
  }

  const rec = pieceRec(S.focus)?.act || null, a = currentAction();
  if (!a) {
    if (!rec) { say(title(t('np.dockKinds'))); return dock; }
    say(title(h('span', 'np-recb', t('np.recommended')), actionText({ ...rec, piece: S.focus }), costNode(rec.cost)), h('small', ui.recMoved ? 'np-moved' : null, t(ui.recMoved ? 'np.recMoved' : 'np.dockKinds')));
    act(btn('np-go np-go-sub', t('np.dockPick', kindLabel(rec.kind)), followRec));
    return dock;
  }
  const lockPart = tryCost(a.protect.map(x => ({ ...x, fresh: false })));
  const fresh = { mod: a.cost.mod - lockPart.mod, key: a.cost.key };
  const probs = actionProblems(a);
  say(title(matchesRec(a, rec) ? h('span', 'np-recb', t('np.recommended')) : null, actionText(a), costNode(a.cost)),
    fresh.mod || fresh.key ? h('small', null, t('np.costSplit', lockPart.mod, fresh.mod, fresh.key)) : null,
    a.cost.estimated ? h('small', 'np-est', t('np.estimated')) : null,
    a.unlock.length ? h('small', 'np-est', t('np.unlockLines', a.unlock.map(i => i + 1).join(', '))) : null,
    probs.map(x => h('small', 'np-prob', t('np.prob_' + x))));
  act(rec && !matchesRec(a, rec) ? btn('np-follow', t('np.followRec'), followRec) : null,
    btn('np-go', S.source === 'sim' ? t('np.goSim') : t('np.goReal'), execute, { disabled: probs.length > 0 }));
  return dock;
}

/* 이 부위의 목표 - 선택한 부위만 최적화에서는 직접 고친다 */
function targetRow(p, pr) {
  const tg = targetsOf(p);
  const custom = S.scope === 'piece' && !!S.pieceGoals[p];
  const row = h('div', 'np-tgrow', h('span', 'np-flbl', t('np.pieceGoal')),
    h('span', 'np-tgchips', tg ? (tg.length ? tg.map(goalChip) : t('np.nothingHere')) : '-',
      custom && S.pieceNeed[p] > 0 ? h('span', 'np-meta', t('np.pgNeedS', S.pieceNeed[p])) : null),
    h('span', 'np-meta', t(custom ? 'np.pieceGoalCustom' : 'np.pieceGoalAuto')));
  if (!custom) return row;
  row.appendChild(btn('np-pgb' + (ui.pgEdit ? ' on' : ''), t(ui.pgEdit ? 'np.pgDone' : 'np.pgEdit'),
    () => repaint(() => { ui.pgEdit = !ui.pgEdit; }), { disabled: !!S.pending, 'aria-expanded': String(!!ui.pgEdit) }));
  if (!ui.pgEdit) return row;
  const list = S.pieceGoals[p];
  /* 고칠 때마다 정리한다. 미리 푼 범위 밖의 선택 목표 표는 푸는 데 오래 걸려 계산은 [계산] 을 다시 누를 때 한다. */
  const change = fn => commit(() => {
    fn(S.pieceGoals[p]);
    const c = cleanPieceGoals(S.pieceGoals[p], S.pieceNeed[p], id => !!opt(id));
    S.pieceGoals[p] = c.list; S.pieceNeed[p] = c.need;
  });
  const nReq = list.filter(y => !y.o).length, nOpt = list.length - nReq;
  const ed = h('div', 'np-pged');
  list.forEach((x, n) => {
    const sel = h('select', { class: 'np-sel', 'aria-label': t('np.option') },
      D.opts.map(o => h('option', { value: o.id, disabled: list.some((y, j) => j !== n && y.opt === o.id), selected: x.opt === o.id }, short(o.id))));
    sel.onchange = () => change(l => { l[n].opt = sel.value; });
    ed.appendChild(h('div', 'np-erow', sel,
      h('span', 'np-gfield', t('np.minLv'), stepper(x.m, v => change(l => { l[n].m = v; }), { min: 1, max: MAX_LV, label: t('np.minLv') }),
        h('span', 'np-gval' + olLevelCls(x.m), `(${pctOf(x.opt, x.m)})`)),
      seg([['req', t('np.pgRequired')], ['opt', t('np.pgOptional')]], x.o ? 'opt' : 'req',
        v => { if ((v === 'opt') !== !!x.o && (v === 'opt' || nReq < 3)) change(l => { l[n].o = v === 'opt'; }); }, 'np-seg-s'),
      btn('np-gx', '✕', () => change(l => { l.splice(n, 1); }), { 'aria-label': t('np.remove'), title: t('np.remove') })));
  });
  const free = goalOrder().find(id => !list.some(y => y.opt === id));
  if (nOpt) {
    ed.appendChild(h('div', 'np-erow', h('span', 'np-gfield', t('np.pgNeed'),
      stepper(S.pieceNeed[p] || 1, v => commit(() => { S.pieceNeed[p] = v; }), { min: 1, max: Math.max(1, Math.min(nOpt, 3 - nReq)), label: t('np.pgNeed') })),
      goalsPrecomputed(list, S.pieceNeed[p] || 1) ? null : h('span', 'np-note np-pgslow', t('np.pgSlow'))));
  }
  /* 필수는 3개까지 - 넷째부터는 선택 목표로 넣는다. 필수가 3개면 선택 목표를 둘 줄이 없다. */
  ed.appendChild(h('div', 'np-ebtns',
    btn('np-cancel', t('np.pgAdd'), () => change(l => { l.push({ opt: free, m: 12, o: nReq >= 2 && l.length >= 2 }); }),
      { disabled: list.length >= MAX_PIECE_GOALS || nReq >= 3 || !free }),
    btn('np-cancel', t('np.pgReset'), () => commit(() => { delete S.pieceGoals[p]; delete S.pieceNeed[p]; }, { run: true }))));
  row.appendChild(ed);
  return row;
}

function lineRow(g, p, i, rec) {
  const l = g.lines[i];
  const goal = l.opt && targetsOf(p)?.find(x => x.opt === l.opt);
  const mat = S.plan?.prot?.[i] || null;
  const st = lockStateOf(g, p, i);
  const recMat = rec && rec.kind !== 'first' ? (rec.protect.find(x => x.line === i)?.mat || null) : undefined;
  const editing = ui.edit && ui.edit.p === p && ui.edit.i === i;
  const cls = ['np-line', l.opt ? lvCls(l.lv) : 'empty', l.opt && !goal ? 'junk' : '',
    mat ? 'prot-' + mat : '', editing ? 'editing' : ''].join(' ');
  const row = h('div', 'np-lrow');
  row.appendChild(h('div', cls,
    h('span', 'np-lno', String(i + 1)),
    l.opt ? h('span', 'np-lopt', short(l.opt)) : h('span', 'np-lempty', t('np.empty')),
    goal ? goalMark(l.lv >= goal.m, goal.m) : null,
    l.opt ? h('span', 'np-lvb' + olLevelCls(l.lv), String(l.lv)) : null,
    l.opt ? h('span', 'np-lval', `(${pctOf(l.opt, l.lv)})`) : h('span', 'np-lsp', Math.round(SLOT_P[i] * 100) + '%'),
    l.opt && recMat !== undefined && recMat !== mat
      ? h('span', 'np-ptag np-ptag-rec', t(recMat === 'key' ? 'np.recKey' : recMat ? 'np.recLock' : 'np.recOpen')) : null));
  if (l.opt) {
    const title = t('np.lockRun_' + st);
    row.appendChild(btn('np-lockb np-lockb-' + st, [lockIcon(st), h('small', null, t('np.lockS_' + st))],
      () => toggleLock(i), { title, 'aria-label': title, disabled: !!S.pending }));
  }
  row.appendChild(btn('np-editb' + (editing ? ' on' : ''), icon('edit'), () => repaint(() => { ui.edit = editing ? null : { p, i }; }),
    { title: t('np.editLine'), 'aria-label': t('np.editLine'), 'aria-expanded': String(!!editing), disabled: !!S.pending }));
  if (editing) row.appendChild(lineEditor(g, p, i));
  return row;
}

function lineEditor(g, p, i) {
  const l = g.lines[i];
  const box = h('div', 'np-editor');
  const others = new Set(g.lines.filter((x, j) => j !== i && x.opt).map(x => x.opt));
  const sel = h('select', { class: 'np-sel', 'aria-label': t('np.option') },
    h('option', { value: '' }, i === 0 ? t('np.pickOpt') : t('np.emptyOpt')),
    D.opts.map(o => h('option', { value: o.id, disabled: others.has(o.id), selected: l.opt === o.id }, short(o.id))));
  let lv = l.opt ? l.lv : FIRST_LV;
  const pctText = (id, v) => (id ? `(${pctOf(id, v)})` : '');
  const val = h('span', 'np-gval', pctText(l.opt, lv));
  const lvBox = h('span');
  const paintLv = () => {
    lvBox.textContent = '';
    lvBox.appendChild(stepper(lv, v => { lv = v; val.textContent = pctText(sel.value, lv); paintLv(); }, { label: t('np.level') }));
  };
  paintLv();
  sel.onchange = () => { val.textContent = pctText(sel.value, lv); };
  const held = h('input', { type: 'checkbox', checked: g.perm[i] === true });
  const save1 = () => commit(() => {
    const id = sel.value;
    g.lines[i] = id ? { opt: id, lv } : E();
    g.perm[i] = !!id && held.checked;
    S.plan = null;                    // 잠금 설정은 새 장비 값에서 다시 잡는다
    ui.edit = null;
  });
  box.append(
    h('div', 'np-erow', h('span', 'np-elbl', t('np.option')), sel),
    h('div', 'np-erow', h('span', 'np-elbl', t('np.level')), lvBox, val),
    h('label', 'np-erow np-held', held, h('span', null, t('np.heldAlready'))),
    h('div', 'np-ebtns',
      btn('np-ok', t('np.set'), () => { document.activeElement?.blur?.(); save1(); }),
      btn('np-cancel', t('np.cancel'), () => repaint(() => { ui.edit = null; }))));
  return box;
}

/* 판단 근거 - 지금 잠금에서의 효과 변경·수치 재설정과 추천 행동을 같은 기준으로 나란히 */
function basisTable(g, pr, rec) {
  const wrap = h('div', 'np-basis');
  wrap.appendChild(h('div', 'np-basisttl', t('np.basis')));
  const best = pr.options.find(o => o.best) || null;
  const rows = [];
  if (!g.overloaded) rows.push({ label: kindLabel('first'), cost: { mod: 1, key: 0 }, o: { m: pr.m, k: pr.k, t: pr.t }, rec: true, sel: S.plan?.kind === 'first' });
  else {
    for (const kind of ['change', 'reset']) {
      const a = actionFor(kind);
      if (!a) continue;
      const skip = actionProblems(a).includes('nothing');
      /* 엔진은 목표 줄만 잠그고, 수치 재설정은 풀린 목표 줄 가운데 미달인 줄이 있을 때만 평가한다 */
      const onGoal = a.protect.every(x => pr.S.some(y => y.opt === g.lines[x.line].opt));
      rows.push({ label: kindLabel(kind), sub: lockText(a.protect), cost: a.cost, o: skip ? null : a.opt,
        na: skip ? 'np.prob_nothing' : kind === 'reset' && onGoal ? 'np.naReset' : 'np.notEvaluated',
        rec: matchesRec(a, rec), sel: S.plan?.kind === kind });
    }
    if (rec && best && !rows.some(x => x.rec)) rows.push({ label: kindLabel(rec.kind), sub: lockText(rec.protect), cost: rec.cost, o: best, rec: true, sel: false });
  }
  const tb = h('table', 'np-btable');
  tb.appendChild(h('thead', null, h('tr', null,
    ['np.colAct', 'np.colCost', 'np.colGoal', 'np.colBetter', 'np.colRemain', 'np.colTries'].map(k => h('th', null, t(k))))));
  const body = h('tbody');
  for (const x of rows) {
    const o = x.o;
    const tr = h('tr', (x.rec ? 'rec' : '') + (x.sel ? ' sel' : ''));
    tr.appendChild(h('th', null, h('b', null, x.label), x.rec ? h('span', 'np-recb', t('np.recommended')) : null,
      x.sub ? h('small', null, x.sub) : null));
    tr.appendChild(h('td', null, costNode(x.cost)));
    if (!o) tr.appendChild(h('td', { class: 'na', colspan: '4' }, t(x.na)));
    else {
      const dm = best && o.v != null ? o.m - best.m : 0, dk = best && o.v != null ? o.k - best.k : 0;
      const worse = best && o.v != null && o.v > best.v + 1e-6;
      const sign = d => (d > 0 ? '+' : '') + num(d);
      tr.append(
        h('td', null, o.pGoal == null ? '-' : pct(o.pGoal)),
        h('td', null, o.pBetter == null ? '-' : pct(o.pBetter)),
        h('td', null, meanNode(o.m, o.k),
          worse ? h('small', 'np-worse', '(', icMod(), sign(dm), Math.abs(dk) >= 0.05 ? [' · ', icKey(), sign(dk)] : null, ')') : null),
        h('td', null, t('np.timesN', num(o.t))));
    }
    body.appendChild(tr);
  }
  tb.appendChild(body);
  wrap.appendChild(h('div', 'np-btwrap', tb));
  wrap.appendChild(h('p', 'np-note np-basisfoot', say(t('np.basisNote'), t('np.prefHint_' + S.pref))));
  return wrap;
}

/* 모듈 분포와 주요 상황별 행동 - 정책대로 3,000번 굴린 결과 */
function simBlock() {
  const wrap = h('div', 'np-basis np-sim');
  const cur = ui.sim && ui.sim.key === simKey() ? ui.sim : null;
  wrap.appendChild(h('div', 'np-basisttl', t('np.sim'),
    cur?.out ? null : btn('np-follow np-simb', cur?.busy ? [h('span', 'np-spin'), t('np.computing')] : t('np.simRun'), requestSim,
      { disabled: !!cur?.busy || !!S.pending })));
  if (!cur) { wrap.appendChild(h('p', 'np-note', t('np.simHint'))); return wrap; }
  if (cur.err) { wrap.appendChild(h('p', 'np-warn', cur.err)); return wrap; }
  const s = cur.out;
  if (!s) return wrap;
  const stat = (k, v) => h('div', 'np-simstat', h('small', null, k), h('b', null, v));
  wrap.appendChild(h('div', 'np-simstats',
    stat(t('np.simMean'), [icMod(), num(s.mean)]), stat(t('np.simMedian'), [icMod(), num(s.median)]), stat(t('np.simP90'), [icMod(), num(s.p90)]),
    stat(t('np.simKeys'), [icKey(), num(s.keys)]), stat(t('np.colTries'), t('np.timesN', num(s.tries)))));
  const lineText = x => (x.kind === 'empty' ? t('np.empty') : x.kind === 'junk' ? t('np.simJunk')
    : h('span', x.sat ? 'np-simok' : null, short(x.opt), x.any ? '' : ` ${x.lo === x.hi ? x.lo : `${x.lo}~${x.hi}`}`, x.perm ? [' ', lockIcon('held')] : null));
  const tb = h('table', 'np-btable np-simtable');
  tb.appendChild(h('thead', null, h('tr', null,
    [t('np.lineN', 1), t('np.lineN', 2), t('np.lineN', 3), t('np.colAct'), t('np.colRemain'), t('np.simVisits')].map(k => h('th', null, k)))));
  tb.appendChild(h('tbody', null, s.states.map(x => h('tr', null,
    x.lines.map(l => h('td', 'l', lineText(l))),
    h('td', 'l', h('b', null, kindLabel(x.kind)), h('small', null, lockText(x.protect))),
    h('td', null, meanNode(x.m, x.k)),
    h('td', null, t('np.timesN', x.visits.toFixed(2)))))));
  wrap.appendChild(h('div', 'np-btwrap', tb));
  wrap.appendChild(h('p', 'np-note', t('np.simNote', s.runs.toLocaleString())));
  return wrap;
}

/* ── 렌더: 결과 창 ────────────────────────────────────────── */
/* 게임 화면처럼 위에 현재 효과, 아래에 변경 효과를 두고 효과 유지 / 효과 변경을 고른다 */
function renderModal(prog, step) {
  const pd = S.pending;
  const bg = h('div', 'np-modalbg');
  const box = h('div', { class: 'np-modal np-result', tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('np.resultTitle') });
  box.appendChild(h('div', 'np-modalhead',
    h('span', null, `${t('np.piece_' + pd.piece)} · ${kindLabel(pd.kind)}`),
    h('span', 'np-meta', costNode(pd.cost), ' ', t('np.paid'))));

  const frame = (title, lines, cls, isNew) => h('div', 'np-frame ' + cls, h('div', 'np-framettl', title),
    lines.map((l, i) => {
      const prot = pd.protect.some(x => x.line === i);
      const old = pd.before[i], moved = isNew && (l.opt !== old.opt || l.lv !== old.lv);
      const d = moved && l.opt && l.opt === old.opt ? opt(l.opt).vals[l.lv - 1] - opt(l.opt).vals[old.lv - 1] : 0;
      return h('div', 'np-ovslot ' + (l.opt ? lvCls(l.lv) : 'empty') + (moved ? ' moved' : ''),
        h('span', 'np-lno', String(i + 1)),
        h('span', null, l.opt ? short(l.opt) : t('np.none')),
        l.opt ? h('span', 'np-ovval', d ? h('small', 'np-delta', `${d > 0 ? '▲ +' : '▼ −'}${Math.abs(d * 100).toFixed(2)}%p`) : null, `${l.lv} (${pctOf(l.opt, l.lv)})`) : null,
        prot ? h('span', { class: 'np-lock', role: 'img', 'aria-label': t('np.lockS_new') }, lockIcon('held')) : null);
    }));
  const body = h('div', 'np-rbody');
  if (pd.kind !== 'first') body.append(frame(t('np.cur'), pd.before, 'cur', false), h('div', 'np-rarrow', '▼'));
  if (pd.result) body.appendChild(frame(t('np.new'), pd.result, 'new', pd.kind !== 'first'));
  else {
    const form = resultForm(pd);
    body.appendChild(step === 'form' ? markNext(form) : form);
  }
  box.appendChild(body);

  const c = pd.result && ui.cmp && ui.cmp.tryId === pd.tryId ? ui.cmp : null;
  const ready = c && !c.busy && !c.err, v = ready ? verdict(c, pd) : null;
  if (pd.result) {
    const cmp = h('div', 'np-cmp');
    if (pd.kind === 'first') cmp.appendChild(h('p', 'np-note', t('np.firstNoKeep')));
    else if (!c || c.busy) cmp.appendChild(h('p', 'np-note', h('span', 'np-spin'), t('np.comparing')));
    else if (c.err) cmp.appendChild(h('p', 'np-warn', c.err));
    else {
      if (c.breaks.length) cmp.appendChild(h('p', 'np-warn', t('np.breaks', c.breaks.map(short).join(', '))));
      const d = c.prog1.filter((x, i) => JSON.stringify(x.have) !== JSON.stringify(c.prog0[i].have));
      if (d.length) cmp.appendChild(h('p', 'np-note', t('np.delta') + ' ' + d.map(x => {
        const y = c.prog0.find(z => z.opt === x.opt);
        return `${short(x.opt)} ${x.eff ? fmtEff(x.cfg, y.have) : y.have} → ${x.eff ? fmtEff(x.cfg, x.have) : x.have}`;
      }).join(', ')));
    }
    if (ready) cmp.prepend(...[h('p', 'np-reason', reasonText(c, v)), prosNode(v)].filter(Boolean));
    if (cmp.childNodes.length) box.appendChild(cmp);
  }

  const best = v?.best || null;
  const pick = (cls, label, side, choice) => btn(`np-mb ${cls}` + (best === choice ? ' rec' : ''), [
    h('span', null, label),
    ready ? h('small', 'np-mbcost', t('np.remainAfter'), ' ', meanNode(side.m, side.k)) : null,
    best === choice ? h('small', 'np-recb', t('np.recommended')) : null], () => choose(choice));
  const btns = h('div', 'np-modalbtns');
  btns.appendChild(btn('np-mb np-mb-cancel', [t('np.cancelTry'), h('small', null, 'Esc')], cancelPending, { title: t('np.cancelTryHint') }));
  const picks = h('div', 'np-picks');
  if (pd.result && pd.kind === 'first') picks.appendChild(btn('np-mb np-mb-apply', '✓ ' + t('np.firstOk'), () => choose('accept')));
  else if (pd.result) picks.append(pick('np-mb-keep', t('np.keep'), c?.keep, 'keep'), pick('np-mb-apply', t('np.apply'), c?.acc, 'accept'));
  btns.appendChild(step === 'choose' ? markNext(h('div', 'np-pickbox', picks)) : picks);
  box.appendChild(btns);
  box.appendChild(h('p', 'np-note np-modalfoot', t('np.paidNote'), ' ', t('np.cancelTryHint')));
  bg.appendChild(box);
  return bg;
}

/* 두 선택의 장점. best: 추천할 쪽, null 이면 추천하지 않는다 - 비용 차이가 모듈 CLOSE 개 미만인데 추천할 쪽에서 낮아지는 옵션이 있을 때 */
const CLOSE = 1;
const lineSums = lines => {
  const m = new Map();
  for (const l of lines) if (l.opt) m.set(l.opt, (m.get(l.opt) || 0) + opt(l.opt).vals[l.lv - 1]);
  return m;
};
function verdict(c, pd) {
  const was = lineSums(pd.before), now = lineSums(pd.result);
  const above = (a, b) => goalOrder().map(id => ({ id, d: (a.get(id) || 0) - (b.get(id) || 0) })).filter(x => x.d > 1e-9);
  const keep = above(was, now), accept = above(now, was), gap = c.keep.v - c.acc.v;
  /* 비용이 같고 한쪽에만 이득이 있으면 그쪽을 추천한다 */
  if (Math.abs(gap) < 0.005 && !c.breaks.length && !keep.length !== !accept.length) return { keep, accept, gap, best: keep.length ? 'keep' : 'accept' };
  const lost = c.choice === 'accept' ? keep : accept;
  const close = Math.abs(gap) < CLOSE && lost.length > 0 && !(c.breaks.length && c.choice === 'keep');
  return { keep, accept, gap, best: close ? null : c.choice };
}
function prosNode(v) {
  if (!v.keep.length && !v.accept.length) return null;
  const cell = (title, ups, saves) => h('div', 'np-cmpcell', h('b', null, title),
    ups.map(x => h('span', null, `${short(x.id)} +${(x.d * 100).toFixed(2)}%p`)),
    saves >= 0.005 ? h('span', null, t('np.prosCost', gapText(saves))) : null,
    !ups.length && !(saves >= 0.005) ? h('span', 'np-prosnone', t('np.prosNone')) : null);
  return h('div', 'np-cmprow', cell(t('np.prosKeep'), v.keep, -v.gap), cell(t('np.prosApply'), v.accept, v.gap));
}
const gapText = d => (Math.abs(d) < 0.05 ? '<0.1' : num(Math.abs(d)));

/* 추천한 이유 한 줄 - 남은 평균을 재화 우선순위로 환산한 값(v)을 비교한다 */
function reasonText(c, v) {
  if (c.breaks.length && c.choice === 'keep') return t('np.whyBreaks');
  const d = v.gap;
  if (!v.best) return Math.abs(d) < 0.005 ? t('np.whyTie') : t('np.whyClose', gapText(d));
  if (!Number.isFinite(d) || Math.abs(d) < 0.005) return t(v.best === 'keep' ? 'np.whySameKeep' : 'np.whySameApply');
  return t(d < 0 ? 'np.whyKeep' : 'np.whyApply', gapText(d));
}

/* 처음 계산할 때 한 번 - 전체 부위를 함께 볼지, 고른 부위만 볼지 */
function renderAskScope() {
  const close = () => { ui.askScope = false; paint(); };
  const bg = h('div', 'np-modalbg');
  bg.onclick = e => { if (e.target === bg) close(); };
  const box = h('div', { class: 'np-modal np-ask', tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('np.askScopeTitle') });
  box.appendChild(h('div', 'np-modalhead', h('span', null, t('np.askScopeTitle'))));
  const body = h('div', 'np-askbody');
  body.appendChild(h('p', 'np-note', t('np.askScopeDesc')));
  for (const v of ['all', 'piece']) {
    body.appendChild(btn('np-askopt np-askscope', [h('b', null, t(v === 'all' ? 'np.scopeAll' : 'np.scopePiece')),
      h('span', null, t(v === 'all' ? 'np.scopeAllHint' : 'np.scopePieceHint'))], () => {
      ui.askScope = false;
      S.scope = v; S.scopeAsked = true; S.stateNo++;
      calc();
    }));
  }
  box.appendChild(body);
  box.appendChild(h('div', 'np-modalbtns', btn('np-mb np-mb-cancel', [t('np.cancel'), h('small', null, 'Esc')], close)));
  bg.appendChild(box);
  return bg;
}

/* 실전 기록 - 게임에서 나온 세 줄을 입력한다 */
function resultForm(pd) {
  const wrap = h('div', 'np-side new np-form');
  wrap.appendChild(h('div', 'np-sidettl', t('np.enterResult')));
  const prot = pd.protect.map(x => x.line);
  if (!ui.draft) ui.draft = draftFrom(pd);
  ui.draft.forEach((l, i) => {
    const locked = prot.includes(i);
    const typeFixed = pd.kind === 'reset';
    const row = h('div', 'np-frow');
    row.appendChild(h('span', 'np-lno', String(i + 1)));
    const sel = h('select', { class: 'np-sel', disabled: locked || typeFixed, 'aria-label': t('np.lineN', i + 1) },
      h('option', { value: '' }, t('np.none')),
      D.opts.map(o => h('option', { value: o.id, selected: l.opt === o.id }, short(o.id))));
    sel.onchange = () => repaint(() => { ui.draft[i] = sel.value ? { opt: sel.value, lv: ui.draft[i].lv || (pd.kind === 'first' ? FIRST_LV : 1) } : E(); });
    row.appendChild(sel);
    if (l.opt && pd.kind !== 'first') {
      row.appendChild(locked ? h('span', 'np-gval', String(l.lv)) :
        stepper(l.lv || 1, v => repaint(() => { ui.draft[i] = { ...ui.draft[i], lv: v }; }), { label: t('np.level') }));
    } else if (l.opt) row.appendChild(h('span', 'np-gval', String(FIRST_LV)));
    if (locked) row.appendChild(h('span', { class: 'np-lock', role: 'img', 'aria-label': t('np.lockS_new') }, lockIcon('held')));
    wrap.appendChild(row);
  });
  const errs = validateResult({ lines: pd.before }, pd.kind, prot, ui.draft);
  if (errs.length) wrap.appendChild(h('p', 'np-warn', errs.map(e => t('np.err_' + e)).join(' · ')));
  const ask = ui.sameAsk && !errs.length && sameAsBefore(pd);
  if (ask) wrap.appendChild(h('p', { class: 'np-warn', role: 'alert' }, t('np.sameAsk')));
  wrap.appendChild(btn('np-ok', t(ask ? 'np.confirmSame' : 'np.confirmResult'), submitDraft, { disabled: errs.length > 0 }));
  return wrap;
}

/* ── 렌더: 기록 ───────────────────────────────────────────── */
function renderLog() {
  const det = h('details', { class: 'np-card np-log', open: ui.logOpen || null });
  det.ontoggle = () => { ui.logOpen = det.open; };
  det.appendChild(h('summary', null, h('h3', null, [t('np.log'), nikkeName(nikkeOf(S.nikke.rid)), t(S.source === 'sim' ? 'np.srcSim' : 'np.srcReal')].filter(Boolean).join(' · ')),
    h('span', 'np-meta', t('np.tries', tries()))));
  if (!S.log.length) { det.appendChild(h('p', 'np-note', t('np.logEmpty'))); }
  else {
    const ol = h('ol', { class: 'np-loglist', reversed: true });
    for (const x of S.log.slice(-40).reverse()) {
      ol.appendChild(h('li', null,
        h('span', 'np-logk', actionText(x)),
        h('span', 'np-logc', costNode(x.cost)),
        h('span', 'np-logr', x.choice ? t('np.choice_' + x.choice) + (x.advice && x.advice !== x.choice && x.kind !== 'first' ? ' · ' + t('np.againstAdvice') : '') : t('np.pendingS')),
        x.followed === false ? h('span', 'np-logm', t('np.manualS')) : null,
        x.src && x.src !== S.source ? h('span', 'np-logm', t(x.src === 'sim' ? 'np.srcSim' : 'np.srcReal')) : null));
    }
    det.appendChild(ol);
    det.appendChild(h('div', 'np-logbtns',
      btn('btn-reset', t('np.undo'), undoLast),
      h('span', 'np-note', t('np.undoNote'))));
  }
  return det;
}

/* ── 포커스 ───────────────────────────────────────────────────
   그릴 때마다 요소를 새로 만들므로 그리기 전 자리를 적어 두었다가 돌려준다 (ui.js focusSig). */
const REGIONS = ['.np-modal', '.np-dock', '.np-panel', '.np-gearcard', '.np-goals', '.np-log', '.np-remote'];
let lostFocus = null, backFocus = null;     // 아직 돌려주지 못한 포커스, 창을 닫으면 돌아갈 자리
let waitGo = false;                         // 실행 단추가 다시 생기면 포커스를 옮긴다
const visible = () => !!mounted?.isConnected && !mounted.closest('.panel')?.hidden;
function sigOf(root) {
  const sig = focusSig(root), a = document.activeElement;
  return sig && { ...sig, region: REGIONS.find(x => a.closest(x)) || null };
}
/* 같은 요소가 없어졌으면 같은 구역의 첫 단추로, 단추가 없으면 구역 자체로 보낸다 */
function backTo(root, sig) {
  if (giveFocus(root, sig)) return true;
  if (!sig?.region) return false;
  /* 실행 줄 - 계산하는 동안은 단추가 없다. 되돌리기로 보내지 않고 줄 자체에 두었다가 단추가 생기면 옮긴다 */
  if (sig.region === '.np-dock') {
    root.querySelector('.np-dock').focus({ preventScroll: true });
    waitGo = sig.sel === 'button.np-go';
    return true;
  }
  return [...root.querySelectorAll(`${sig.region} button:not(:disabled), ${sig.region} select:not(:disabled)`)]
    .concat([...root.querySelectorAll(sig.region + '[tabindex]')])
    .some(n => { n.focus({ preventScroll: true }); return document.activeElement === n; });
}
function placeFocus(root, modal, wasOpen, want) {
  if (modal) {
    if (!wasOpen) backFocus = want;
    lostFocus = null;
    if (wasOpen && want && want.region === '.np-modal' && want.sel !== 'div.np-modal' && giveFocus(root, want) && modal.contains(document.activeElement)) return;
    /* 처음 열렸거나 누른 단추가 없어졌을 때 - 보류 권고가 있으면 '그대로 두기', 아니면 입력할 칸, 고를 단추 순서로 찾고 없으면 창 자체에 둔다. 비교가 끝나면 '효과 유지' 부터 */
    const ready = S.pending?.kind === 'first' || (ui.cmp && !ui.cmp.busy);
    const first = modal.querySelector('.np-first') || modal.querySelector('select:not(:disabled), .np-form .np-stepi, .np-askopt' + (ready ? ', .np-picks .np-mb' : ''));
    (first || modal).focus({ preventScroll: true });
    return;
  }
  const sig = wasOpen ? backFocus || want : want;
  if (wasOpen) backFocus = null;
  const go = waitGo && sig?.sel === 'section.np-dock' && root.querySelector('.np-dock .np-go:not(:disabled)');
  if (go) { waitGo = false; go.focus({ preventScroll: true }); return; }
  if (sig?.sel !== 'section.np-dock') waitGo = false;
  lostFocus = sig && !backTo(root, sig) ? sig : null;
}

/* ── 페인트 ───────────────────────────────────────────────── */
function paint() {
  const root = mounted;
  if (!root) return;
  const want = sigOf(root) || (document.activeElement === document.body ? lostFocus : null);
  const wasOpen = !!root.querySelector('.np-modal');
  /* 다시 그리는 동안 문서가 잠깐 짧아져 스크롤이 위로 밀린다 - 그리기 전 위치로 되돌린다 */
  const scrollAt = window.scrollY;
  root.textContent = '';
  adoptRec();
  const step = nextStep();
  const prog = progress(D, engineGear(S.gear), S.goals, { baseAmmo: S.nikke.baseAmmo || 0, chargeTime: S.nikke.chargeTime || 1 });

  root.append(...[backupNote(), searchRow(), renderRemote()].filter(Boolean));
  const main = h('div', 'np-main');
  const goals = renderGoals(prog);
  if (step === 'goals') markNext(goals);
  main.appendChild(goals);
  /* 메인 프레임 - 네 부위(부위 선택·계산) → 선택 부위(잠금·실행·판단 근거) → 기록 */
  const right = h('div', 'np-col');
  right.appendChild(renderGear(step));
  right.appendChild(renderPanel(step));
  right.appendChild(renderLog());
  main.appendChild(right);
  /* 참고 자료 - 데이터, 오버로드 옵션 종합 (기준과 달라지면 변화량을 함께). 넓으면 목표 아래, 좁으면 맨 뒤 */
  const base = baseline();
  main.appendChild(h('div', 'np-stats',
    renderData(),
    olCard(t('np.olNow'), S.gear, { ref: new Map(olOf(base.gear).map(o => [o.name, o])),
      src: base.src ? t('np.olVs', t(base.src === 'acct' ? 'np.olFromAcct' : 'np.olFromStart')) : null })));
  root.appendChild(main);
  const dock = renderDock(step);
  if (ui.note) dock.insertBefore(noteRow(), dock.querySelector('.np-goRow'));
  root.appendChild(dock);
  if (S.pending) root.appendChild(renderModal(prog, step));
  else if (ui.imp) root.appendChild(renderAskImport());
  else if (ui.askScope) root.appendChild(renderAskScope());
  else if (ui.askProf && PROF) {
    const p = ui.askProf === S.nikke.rid ? profOf(ui.askProf) : null;
    if (applicable(p).length) {
      root.appendChild(renderAskProf(p));
    } else ui.askProf = null;        // 미확정·효과작 보류 - 자동 목표 없음 (문서 「목표를 경로 계산에 넘길 때」)
  }
  /* 창이 열려 있는 동안 뒤쪽은 누르거나 포커스할 수 없다 */
  const modal = root.querySelector('.np-modal');
  if (modal) {
    for (const n of root.children) if (!n.contains(modal)) n.inert = true;
    modal.onkeydown = e => trapTab(modal, e);
  }
  measureDock();
  if (visible()) {
    placeFocus(root, modal, wasOpen, want);
    /* 지금 할 일과 비교 결과를 읽어 준다 */
    const said = [...root.querySelectorAll(modal ? '.np-cmp p, .np-cmpcell' : '.np-dockttl, .np-docktxt > small')];
    announce([!modal && ui.note?.fresh ? ui.note.text : '', ...said.map(n => n.textContent)].filter(Boolean).join(' '));
    if (!modal && ui.note) ui.note.fresh = false;
  }
  if (window.scrollY !== scrollAt) window.scrollTo(0, scrollAt);
}

/* 알림 줄의 위치와 스크롤 여백이 쓰는 실행 줄 높이 (style.css --dock-h) */
function measureDock() {
  const dock = visible() && mounted.querySelector('.np-dock');
  if (dock) document.documentElement.style.setProperty('--dock-h', `${dock.offsetHeight}px`);
}

/* 바깥을 누르면 줄 편집을 닫는다. */
let wired = false;
function wireOutside() {
  if (wired) return;
  wired = true;
  onExternal(STORE, syncIn);
  addEventListener('resize', measureDock);
  /* 알림을 받기 전에 누른 동작이 옛 기록에 적용되지 않게 누르기 직전에도 확인한다 */
  for (const type of ['pointerdown', 'keydown']) mounted.addEventListener(type, syncIn, true);
  document.addEventListener('click', e => {
    if (!visible()) return;
    /* 클릭 처리 중에 자기 칸을 다시 그리면(단계 스테퍼 등) e.target 이 문서에서 떨어져 closest() 로는 바깥으로 보인다.
       경로는 디스패치 때 정해지므로 composedPath() 로 판단한다. */
    const path = e.composedPath();
    const inside = sel => path.some(n => n instanceof Element && n.matches(sel));
    if (search && !search.list.hidden && !inside('.np-search')) search.close();
    let dirty = false;
    if (ui.edit && !inside('.np-lrow')) { ui.edit = null; dirty = true; }
    if (ui.lvPick && !inside('.np-lvbadges')) { ui.lvPick = null; dirty = true; }
    if (ui.wipe && !inside('.np-remote')) { ui.wipe = false; dirty = true; }
    if (dirty) paint();
  });
  /* Esc - 결과 창이 떠 있으면 이번 시도 취소, 아니면 열려 있는 창·편집 칸을 닫는다 */
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !visible() || document.querySelector('#sheet:not([hidden])')) return;
    if (S.pending) { e.preventDefault(); cancelPending(); return; }
    if (ui.imp) { ui.imp = null; paint(); return; }
    if (ui.askProf) { ui.askProf = null; paint(); return; }
    if (ui.lvPick) { ui.lvPick = null; paint(); return; }
    if (ui.wipe) { ui.wipe = false; paint(); return; }
    if (ui.askScope) { ui.askScope = false; paint(); return; }
    if (ui.edit) { ui.edit = null; paint(); return; }
    if (ui.pgEdit) { ui.pgEdit = false; paint(); }
  });
}

export async function renderNipago(root, context) {
  ctx = context;
  mounted = root;
  search = null;                     // 언어가 바뀌었을 수 있다 - 검색 줄은 새로 만든다
  if (!D) {
    root.textContent = '';
    root.appendChild(h('p', { class: 'notice', role: 'status' }, t('np.loading')));
    try { await loadAll(); }
    catch (err) {
      root.replaceChildren(loadError(t, err, () => renderNipago(root, ctx)));
      return;
    }
  }
  if (!S) { S = load(); save(); }
  if (pendingSeed) { const seed = pendingSeed; pendingSeed = null; applySeed(seed); }
  wireOutside();
  paint();
  loadProfiles();
  loadNikkeStats();
  if (S.pending && S.pending.result && !ui.cmp) requestCompare();
  if (S.armed && (!ui.rec || ui.rec.stateNo !== S.stateNo)) requestRec();
}
