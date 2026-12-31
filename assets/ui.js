/* 여러 탭이 함께 쓰는 화면 부품 - 알림 줄, 설명 상자, 창 안의 Tab 이동, 잠금 아이콘. */

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/* ── 낭독 ─────────────────────────────────────────────────────
   다시 그리는 화면의 변화를 화면 낭독기에 알린다. 같은 글은 다시 읽지 않는다. */
const voice = el('p', 'sr-only');
voice.setAttribute('role', 'status');
document.body.appendChild(voice);
export function announce(text) { if (voice.textContent !== text) voice.textContent = text; }

/* ── 접는 칸 ──────────────────────────────────────────────────
   다시 그려도 사용자가 여닫은 상태를 지킨다. open 은 처음 상태, note 는 제목 옆에 적는 글. */
const folds = new Map();
export function fold(key, title, open, kids, note) {
  const box = el('details', 'fold'), head = el('summary');
  box.open = folds.get(key) ?? open;
  head.append(typeof title === 'string' ? el('span', 'fold-t', title) : title);
  if (note) head.appendChild(el('span', 'fold-n', note));
  head.onclick = () => folds.set(key, !box.open);
  box.append(head, ...kids.filter(Boolean));
  return box;
}

/* ── 화살표 이동 ──────────────────────────────────────────────
   단추 묶음은 Tab 자리를 하나만 두고 그 안에서 좌우 화살표로 옮긴다. 단추가 바뀌거나 꺼지면 다시 부른다. */
export function rove(box, sel) {
  const items = () => [...box.querySelectorAll(sel)].filter(n => !n.disabled);
  const list = items(), at = list.find(n => n === document.activeElement) || list.find(n => n.tabIndex === 0 && box._rove) || list[0];
  for (const n of box.querySelectorAll(sel)) n.tabIndex = n === at ? 0 : -1;
  if (box._rove) return;
  box._rove = true;
  box.addEventListener('keydown', e => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], all = items(), i = all.indexOf(e.target);
    if (i < 0 || !(step || e.key === 'Home' || e.key === 'End')) return;
    e.preventDefault();
    const to = e.key === 'Home' ? all[0] : e.key === 'End' ? all.at(-1) : all[(i + step + all.length) % all.length];
    for (const n of all) n.tabIndex = n === to ? 0 : -1;
    to.focus();
  });
  box.addEventListener('focusin', e => { if (e.target.matches(sel)) for (const n of items()) n.tabIndex = n === e.target ? 0 : -1; });
}
/* 줄마다 여는 단추(.rowbtn)가 있는 목록에서 위아래 화살표로 줄을 옮긴다 */
export function rowKeys(box) {
  box.addEventListener('keydown', e => {
    if (!e.target.matches?.('.rowbtn') || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const all = [...box.querySelectorAll('.rowbtn')], i = all.indexOf(e.target);
    e.preventDefault();
    const to = { ArrowDown: all[i + 1], ArrowUp: all[i - 1], Home: all[0], End: all.at(-1) }[e.key];
    if (to) { to.focus({ preventScroll: true }); to.closest('tr, .tl-row').scrollIntoView({ block: 'nearest' }); }
  });
}

/* ── 알림 줄 ──────────────────────────────────────────────────
   화면 아래 한 줄. 낭독 영역은 미리 만들어 둔다. 사용자가 닫거나 hideToast 를 부를 때까지 남는다. */
const live = el('div', 'toastbox');
live.setAttribute('role', 'status');
document.body.appendChild(live);
let toastKey = null, backTo = null;      // backTo: 알림 줄로 오기 전에 포커스가 있던 자리
const noteBack = n => {
  if (!n || n === document.body || live.contains(n)) return;
  const root = n.closest('.panel') || document.body;
  backTo = { node: n, root, sig: focusSig(root, n) };
};
live.addEventListener('focusin', e => noteBack(e.relatedTarget));
/* 알림 줄의 단추가 없어질 때 - 원래 자리, 다시 그려진 같은 단추, 화면 제목 순서로 돌려준다 */
function returnFocus() {
  const { node, root, sig } = backTo || {};
  if (node?.isConnected) node.focus({ preventScroll: true });
  if (document.activeElement !== document.body || sig && giveFocus(root, sig)) return;
  const title = document.querySelector('.panel:not([hidden]) [id^="h-"]');
  if (!title) return;
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

export function showToast(text, { key = 'msg', action, onAction, close = '×' } = {}) {
  hideToast();
  backTo = null;
  noteBack(document.activeElement);
  toastKey = key;
  const box = el('div', 'toast');
  box.appendChild(el('span', 'toast-txt', text));
  if (action) {
    const b = el('button', 'toast-act', action);
    b.type = 'button';
    b.onclick = () => { hideToast(); onAction(); if (document.activeElement === document.body) returnFocus(); };
    box.appendChild(b);
  }
  const x = el('button', 'toast-x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', close);
  x.onclick = () => hideToast();
  box.appendChild(x);
  live.appendChild(box);
  /* 포커스를 받은 칸이 알림 줄에 가리지 않게 높이를 알린다 (style.css scroll-padding) */
  document.documentElement.style.setProperty('--toast-h', `${box.offsetHeight + 20}px`);
}
/* key 를 주면 그 알림이 떠 있을 때만 지운다 */
export function hideToast(key) {
  if (key && key !== toastKey) return;
  const held = live.contains(document.activeElement);
  live.textContent = '';
  toastKey = null;
  document.documentElement.style.removeProperty('--toast-h');
  if (held) returnFocus();
}

/* ── 자료를 불러오지 못했을 때 ────────────────────────────────
   원인과 할 일을 적고 다시 시도하는 단추를 둔다. */
export function loadError(t, err, onRetry) {
  const box = el('div', 'notice notice-error');
  box.setAttribute('role', 'alert');
  const retry = el('button', 'btn-reset', t('err.retry'));
  retry.type = 'button';
  retry.onclick = onRetry;
  const more = el('details');
  more.append(el('summary', null, t('err.cause')), el('code', null, String(err?.message || err)));
  box.append(el('strong', null, t('err.title')), el('p', null, t('err.hint')), retry, more);
  return box;
}

/* ── 창 안의 Tab 이동 ─────────────────────────────────────── */
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
export const focusables = box => [...box.querySelectorAll(FOCUSABLE)].filter(n => n.tabIndex >= 0 && n.getClientRects().length);
/* 창 밖으로 나가는 Tab 을 창의 처음 또는 끝으로 돌린다 */
export function trapTab(box, e) {
  if (e.key !== 'Tab') return;
  const list = focusables(box);
  if (!list.length) { e.preventDefault(); box.focus(); return; }
  const at = document.activeElement, first = list[0], last = list.at(-1);
  const out = !box.contains(at) || at === box;
  if (e.shiftKey && (out || at === first)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (out || at === last)) { e.preventDefault(); first.focus(); }
}

/* ── 다시 그린 뒤의 포커스 ─────────────────────────────────────
   화면을 통째로 다시 그리는 탭에서, 그리기 전 포커스를 '종류 + 이름 + 순서'로 적어 두고 같은 요소에 돌려준다. */
const labelOf = n => n && (n.getAttribute('aria-label') || n.textContent);
export function focusSig(root, a = document.activeElement) {
  if (!a || a === document.body || !root.contains(a)) return null;
  if (a.id) return { id: a.id };
  const sel = a.tagName.toLowerCase() + (a.classList[0] ? '.' + a.classList[0] : '');
  return { sel, label: labelOf(a), idx: [...root.querySelectorAll(sel)].indexOf(a) };
}
export function giveFocus(root, sig) {
  if (!sig) return false;
  const list = sig.id ? [document.getElementById(sig.id)] : [...root.querySelectorAll(sig.sel)];
  const at = list[sig.id ? 0 : sig.idx], same = list.filter(n => labelOf(n) === sig.label);
  const n = sig.id || labelOf(at) === sig.label ? at : same.length === 1 ? same[0] : at || list.at(-1);
  if (!n || n.disabled) return false;
  n.focus({ preventScroll: true });
  return document.activeElement === n;
}
/* root 를 다시 그리는 fn 앞뒤로 포커스를 지킨다 */
export function keepFocus(root, fn) {
  const sig = focusSig(root);
  fn();
  if (sig) giveFocus(root, sig);
}

/* ── 눌러서 여는 설명 상자 ────────────────────────────────── */
let tip = null;
export function closeTip() {
  if (!tip) return;
  /* 상자 안에 있던 포커스는 연 단추로 돌려준다 */
  if (tip.node.contains(document.activeElement)) tip.anchor.focus({ preventScroll: true });
  tip.node.remove();
  tip.anchor.setAttribute('aria-expanded', 'false');
  removeEventListener('keydown', tip.onKey, true);
  removeEventListener('pointerdown', tip.onOut, true);
  removeEventListener('resize', tip.onSize);
  removeEventListener('scroll', tip.place, true);
  tip = null;
}
export function openTip(anchor, title, body, closeLabel) {
  const same = tip && tip.anchor === anchor;
  closeTip();
  if (same) return;                       // 같은 단추를 다시 누르면 닫힌다

  const node = el('div', 'cp-tip');
  node.setAttribute('role', 'dialog');
  node.setAttribute('aria-label', title);
  const head = el('div', 'cp-tipHead');
  head.appendChild(el('span', 'cp-tipTitle', title));
  const x = el('button', 'cp-tipX', '×');
  x.type = 'button';
  x.setAttribute('aria-label', closeLabel);
  x.onclick = () => { closeTip(); anchor.focus({ preventScroll: true }); };
  head.appendChild(x);
  node.append(head, body);
  document.body.appendChild(node);

  /* 누른 단추 바로 아래에 왼쪽을 맞춰 놓고, 화면 밖으로 나가면 안쪽으로 당긴다. 스크롤하거나 창 크기가 바뀌면 따라가고, 단추가 화면을 벗어나거나 숨겨지면 닫는다. */
  const place = e => {
    if (e?.type === 'scroll' && node.contains(e.target)) return;      // 상자 안쪽 스크롤
    const a = anchor.getBoundingClientRect();
    if (e && (!anchor.getClientRects().length || a.bottom < 0 || a.top > innerHeight)) { closeTip(); return; }
    const b = node.getBoundingClientRect();
    const x0 = Math.max(8, Math.min(a.left, innerWidth - b.width - 8));
    const below = a.bottom + 8;
    const y0 = below + b.height > innerHeight - 8 && a.top - b.height - 8 > 8
      ? a.top - b.height - 8 : Math.min(below, Math.max(8, innerHeight - b.height - 8));
    node.style.left = x0 + 'px';
    node.style.top = y0 + 'px';
  };
  place();

  anchor.setAttribute('aria-expanded', 'true');
  const onKey = e => {
    if (e.key === 'Escape') { e.stopPropagation(); closeTip(); anchor.focus({ preventScroll: true }); }
  };
  const onOut = e => { if (!node.contains(e.target) && !anchor.contains(e.target)) closeTip(); };
  /* 폭에 따라 화면을 다시 그리는 탭이 있어 그 뒤에 자리를 잡는다 */
  const onSize = e => requestAnimationFrame(() => { if (node.isConnected) place(e); });
  tip = { node, anchor, onKey, onOut, onSize, place };
  addEventListener('keydown', onKey, true);
  addEventListener('pointerdown', onOut, true);
  addEventListener('resize', onSize);
  addEventListener('scroll', place, true);
}
/* 물음표 단추 - 마우스를 올려야 보이던 설명을 누르거나 키보드로도 읽게 한다. lines: 문장 또는 [이름, 설명] */
export function tipButton(title, lines, closeLabel) {
  const b = el('button', 'tipb', '?');
  b.type = 'button';
  b.setAttribute('aria-label', title);
  b.setAttribute('aria-expanded', 'false');
  b.onclick = e => {
    e.stopPropagation();
    const body = el('div', 'cp-tipBody tip-lines');
    for (const x of lines.filter(Boolean)) {
      const p = el('p');
      if (Array.isArray(x)) p.append(el('b', null, x[0]), ' ', x[1]); else p.textContent = x;
      body.appendChild(p);
    }
    openTip(b, title, body, closeLabel);
  };
  return b;
}

/* ── 아이콘 ───────────────────────────────────────────────────
   글자색을 따라가는 단색 선 그림. 이름은 부르는 쪽이 글자나 aria-label 로 붙인다. */
const PATHS = {
  open: '<rect x="3.5" y="7.5" width="9" height="6" rx="1.5"/><path d="M5.5 7.5V5a2.5 2.5 0 0 1 4.8-1"/>',
  lock: '<rect x="3.5" y="7.5" width="9" height="6" rx="1.5" fill="currentColor"/><path d="M5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5"/>',
  key: '<circle cx="5.25" cy="8" r="2.75"/><path d="M8 8h5.5M11.25 8v2.5M13.5 8v2"/>',
  check: '<path d="M3.5 8.5l3 3 6-6.5"/>',
  up: '<path d="M8 13V3.5M4 7.5l4-4 4 4"/>',
  edit: '<path d="M3 13l.7-2.9 7-7 2.2 2.2-7 7L3 13z"/>',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('class', 'ui-ic');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = PATHS[name];
  return s;
}
