import { renderStats } from './charts.js';
import { trapTab, closeTip, showToast, hideToast, loadError, rove, rowKeys } from './ui.js';
import { readText, writeText, onUnsaved, onExternal } from './store.js';

/* ── 데이터 위치 ────────────────────────────────────────────────
   기본은 MechaShifty 레포의 data/ 를 raw 로 읽는다(CORS 허용, 5분 캐시). */
const REMOTE = 'https://raw.githubusercontent.com/RADM90/MechaShifty/main/data/';
const LOCAL = './data/';
const FILES = ['nikkes', 'pickups', 'taxonomy', 'meta'];

/* ── 축 정의 ───────────────────────────────────────────────────
   order 는 표시 순서. 축 자체도 [등급, 기업, 버스트, 속성, 클래스, 무기] 순으로 둔다 (칩 줄 순서가 된다). */
export const AXES = {
  rarity: { order: ['SSR', 'SR', 'R'] },
  corporation: { order: ['ELYSION', 'MISSILIS', 'TETRA', 'PILGRIM', 'ABNORMAL'] },
  burst: { order: ['Step1', 'Step2', 'Step3', 'AllStep'] },
  element: { order: ['Fire', 'Water', 'Wind', 'Electronic', 'Iron'] },
  class: { order: ['Attacker', 'Defender', 'Supporter'] },
  weapon_type: { order: ['AR', 'SMG', 'SG', 'MG', 'SR', 'RL'] },
};
const PICKUP_AXES = {
  status: { order: ['ongoing', 'upcoming', 'ended'] },
  availability: { order: ['standard', 'limited'] },
  tag: { order: ['collab', 'summer', 'christmas', 'new_year', 'anniversary', 'half_anniversary', 'maid', 'bunny', '_none'] },
};
/* 축 이름은 UI 문구라 t() 로, 축의 값(엘리시온/작열…)은 taxonomy 라 L() 로 간다 */
export const axisLabel = axis => t('ax.' + axis);
/* ── UI 문자열 ─────────────────────────────────────────────────
   [ko, en, ja] 순서. */
const LANGS = ['ko', 'en', 'ja'];
/* 오버로드 슬롯은 일본 커뮤니티에서 번호가 아니라 칸 위치로 부른다 (슬롯1=上段 … 슬롯3=下段). */
const JA_SLOT = n => ['', '上段', '中段', '下段'][n] || `${n}枠目`;
const STR = {
  'app.title': ['메카시프티 · Mecha Shifty', 'Mecha Shifty', 'メカシフティ · Mecha Shifty'],
  'app.brand': ['메카시프티', 'Mecha Shifty', 'メカシフティ'],
  'app.brandSub': ['· Mecha Shifty', '', '· Mecha Shifty'],

  'tab.nikkes': ['니케 리스트', 'Nikkes', 'ニケ一覧'],
  'tab.pickups': ['픽업일정', 'Banners', 'ピックアップ'],
  'tab.stats': ['통계', 'Stats', '統計'],
  'tab.calc': ['전투력 계산기', 'CP calculator', '戦闘力計算機'],
  'tab.arena': ['아레나', 'Arena', 'アリーナ'],
  'tab.outpost': ['전초기지', 'Outpost', '前哨基地'],
  'tab.nipago': ['오버로드 옵션작', 'Overload rolls', 'オバロ厳選'],
  'tab.intercept': ['특특요 확률', 'Intercept drops', '異常個体'],
  'tab.olcombo': ['장탄·차속 조합', 'Ammo & charge', '装弾数・チャー速'],

  /* 전투력 계산기 탭 (calc.js 에서 ctx.t 로 받아 쓴다) */
  'cp.loading': ['스탯 표를 불러오는 중…', 'Loading stat tables…', 'ステータス表を読み込み中…'],
  'cp.grade': ['돌파 / 코강', 'Break / Core', '凸・コア強化'],
  'cp.bond': ['호감도', 'Bond', '好感度'],
  'cp.cube': ['큐브', 'Cube', 'キューブ'],
  /* 값 바꿔 보기 (trial.js) */
  'cp.try': ['값 바꿔 보기', 'Try changes', '値を変えて試す'],
  'cp.trialIdle': ['값을 바꾸면 전투력 차이가 여기에 표시됩니다. 계정 자료는 바뀌지 않습니다.', 'Change a value to see the CP difference here. Your account data stays as it is.', '値を変えると戦闘力の差がここに表示されます。アカウントデータは変わりません。'],
  'cp.trialOn': [n => `바꿔 본 값 ${n}개:`, n => `Changed values (${n}):`, n => `変更した値 ${n}個:`],
  'cp.trialReset': ['실제 값으로', 'Back to actual', '実際の値に戻す'],
  'cp.trialReal': [v => `실제 ${v}`, v => `Actual ${v}`, v => `実際 ${v}`],
  'cp.trialLost': [(x, n) => `${x}에서 바꿔 본 값 ${n}개를 실제 값으로 되돌렸습니다.`, (x, n) => `Set ${n} changed value(s) on ${x} back to actual.`, (x, n) => `${x}で変更した値${n}個を実際の値に戻しました。`],
  'cp.trialChanged': ['바꾼 값 있음', 'changed', '変更あり'],
  'cp.marginTrial': ['바꿔 본 값을 기준으로 계산했습니다.', 'Calculated from the changed values.', '変更した値を基準に計算しています。'],
  'cp.olSimReal': ['바꿔 본 값이 아니라 실제 장비를 보냅니다.', 'This sends your actual gear, not the changed values.', '変更した値ではなく、実際の装備を送ります。'],
  'cp.kind': ['종류', 'type', '種類'],
  'cp.cubeOwned': ['장착 중인 큐브', 'Equipped cubes', '装備中のキューブ'],
  'cp.cubeOther': ['그 외 큐브', 'Other cubes', 'その他のキューブ'],
  'cp.skill1': ['스킬1', 'Skill 1', 'スキル1'],
  'cp.skill2': ['스킬2', 'Skill 2', 'スキル2'],
  'cp.skillB': ['버스트', 'Burst', 'バースト'],
  'cp.enhance': ['강화', 'Enhance', '強化'],
  'cp.toOl': ['오버로드 전환', 'Overload it', 'オーバーロード化'],
  'cp.stepUp': ['올리기', 'up', '上げる'],
  'cp.stepDown': ['내리기', 'down', '下げる'],
  'cp.tryGrowth': ['성장', 'Growth', '育成'],
  'cp.tryRef': ['오버로드 옵션', 'Overload options', 'オーバーロードOP'],
  'cp.tryCount': [n => `바꾼 값 ${n}개`, n => `${n} changed`, n => `変更 ${n}個`],
  'cp.trySkills': ['스킬', 'Skills', 'スキル'],
  'cp.tryGear': ['장비', 'Gear', '装備'],
  'cp.tryConsole': ['콘솔', 'Console', 'コンソール'],
  'cp.chipsS': [x => `스킬칩 ${x}`, x => `Skill chips ${x}`, x => `スキルチップ ${x}`],
  'cp.chipsB': [x => `버스트칩 ${x}`, x => `Burst chips ${x}`, x => `バーストチップ ${x}`],
  'cp.chipsSum': [x => `스킬1과 스킬2 합계: ${x}`, x => `Skill 1 and 2 total: ${x}`, x => `スキル1と2の合計: ${x}`],
  'cp.chipsFail': ['스킬칩 자료를 불러오지 못해 소모량을 표시하지 못했습니다. 새로고침하면 다시 불러옵니다.', 'Chip costs could not be loaded. Reload the page to try again.', 'チップの資料を読み込めず、消費量を表示できません。再読み込みするともう一度取得します。'],
  'cp.tryNote': [
    lv => `항목 옆의 증감은 그 항목만 바꿨을 때의 Lv.${lv} 전투력입니다. 항목끼리 영향을 주므로 더해도 위의 합계와 다를 수 있습니다. 소모량은 스킬칩만 표시합니다.`,
    lv => `The change next to each item is the Lv.${lv} CP when only that item changes. Items affect each other, so they may not add up to the total above. Only skill chip costs are shown.`,
    lv => `項目ごとの増減は、その項目だけを変えたときのLv.${lv}戦闘力です。項目同士が影響するため、足しても上の合計と一致しないことがあります。消費量はチップのみ表示します。`,
  ],
  'cp.tryShared': [
    '콘솔과 큐브 레벨을 실제로 올리면 다른 니케에도 적용됩니다. 여기서는 이 니케의 변화만 계산하며, 돌파 단계에 따른 호감도 상한은 확인하지 않습니다.',
    'Raising console or cube levels in the game also affects other Nikkes. Only this Nikke is calculated here, and the bond cap for each limit break is not checked.',
    'コンソールとキューブのレベルをゲーム内で上げると、他のニケにも反映されます。ここではこのニケの変化だけを計算し、凸段階ごとの好感度上限は確認しません。',
  ],
  'cp.collection': ['소장품', 'Collection', 'コレクション'],
  'cp.favorite': ['애장품', 'Favorite item', '宝もの'],
  /* 돌파·코강·장비 등급은 데이터 키가 한국어라('3돌'·'오버로드') 그대로 쓰면 EN/JA 화면에 한국어가 남는다. */
  'cp.break': [n => `${n}돌`, n => `Break ${n}`, n => `${n}凸`],
  'cp.core': [n => `${n}코강`, n => `Core ${n}`, n => `コア${n}`],
  'cp.tier_오버로드': ['오버로드', 'Overload', 'オーバーロード'],
  'cp.tier_9티어_기업': ['9티어 기업', 'Tier 9 (mfr.)', 'T9企業'],
  'cp.tier_9티어_일반': ['9티어 일반', 'Tier 9 (plain)', 'T9通常'],
  'cp.tierN': [n => `${n}티어`, n => `Tier ${n}`, n => `T${n}`],
  'cp.none': ['미착용', 'None', '未装着'],
  'cp.consoleOf': [
    n => `${n} 연구 레벨`,
    n => `${n} research level`,
    n => `${n} 研究レベル`,
  ],
  'cp.console_공용': ['공용', 'Shared', '共用'],
  'cp.console_클래스': ['클래스', 'Class', 'クラス'],
  'cp.console_기업': ['기업', 'Manufacturer', '企業'],
  'cp.slot_머리': ['머리', 'Head', '頭'],
  'cp.slot_몸': ['몸', 'Torso', '胴'],
  'cp.slot_팔': ['팔', 'Arm', '腕'],
  'cp.slot_다리': ['다리', 'Leg', '足'],
  'cp.atk': ['공격력', 'ATK', '攻撃力'],
  'cp.def': ['방어력', 'DEF', '防御力'],
  'cp.defOverride': [
    w => `방어력 ${w} 계열 적용`, w => `Uses ${w} DEF table`, w => `防御力は ${w} 系統`,
  ],
  'cp.breakdown': ['계산 분해', 'Breakdown', '計算の内訳'],
  'cp.stats': ['스탯', 'Stats', 'ステータス'],
  'cp.b1': ['(1) (HP + 방어력 × 100) × 0.7', '(1) (HP + DEF × 100) × 0.7', '(1) (HP + 防御力 × 100) × 0.7'],
  'cp.b2': ['(2) 공격력 × 19.35', '(2) ATK × 19.35', '(2) 攻撃力 × 19.35'],
  'cp.b4': ['(3) 스킬 + 오버로드 계수', '(3) Skill + overload coef.', '(3) スキル＋OP係数'],
  'cp.b5': ['(4) 큐브 + 소장품 계수', '(4) Cube + collection coef.', '(4) キューブ＋コレクション係数'],
  'cp.b6': ['((1)+(2)) × ((3)+(4)) / 100', '((1)+(2)) × ((3)+(4)) / 100', '((1)+(2)) × ((3)+(4)) / 100'],
  'cp.breakHint': [
    (s, u, n) => `스킬계수 ${s} · 우월코드 대미지 옵션 레벨합 ${u} · 나머지 옵션 합 ${n}`,
    (s, u, n) => `Skill coef. ${s} · Increase Elemental Damage levels ${u} · other options ${n}`,
    (s, u, n) => `スキル係数 ${s} · 有利コードダメージ ${u} · その他のOP ${n}`,
  ],
  'cp.cpTipHint': [
    '클릭하면 계산식과 HP · 공격력 · 방어력을 봅니다',
    'Click for the formula and HP / ATK / DEF',
    'クリックで計算式と HP・攻撃力・防御力を表示',
  ],
  'cp.close': ['닫기', 'Close', '閉じる'],
  'cp.toList': ['목록으로', 'Back to list', '一覧へ'],
  'cp.olTotal': ['오버로드 옵션 종합', 'Overload options - total', 'オーバーロードOP 合計'],
  'cp.olBySlot': ['장비별 오버로드 옵션', 'Overload options by slot', '装備別オーバーロードOP'],
  'cp.olExact': [
    v => `반올림 전 ${v}`,
    v => `${v} before rounding`,
    v => `四捨五入前 ${v}`,
  ],
  // 부위별 표의 빈 칸 - 오버로드인데 그 자리에 옵션이 안 붙은 경우 (인게임 표기)
  'cp.olNoEffect': ['효과 없음', 'No effect', '効果なし'],
  'cp.olNone': [
    '오버로드 장비가 없습니다.',
    'No overload gear equipped.',
    'オーバーロード装備がありません。',
  ],
  // 오버로드 옵션을 니파고(옵션작) 탭으로 넘겨 이어서 굴려 보는 버튼
  'cp.olSim': ['옵션작으로 보내기', 'Send to overload rolls', '厳選タブに送る'],
  'cp.olSimAsk': [
    n => `오버로드 ${n}부위를 옵션작 탭에 이 니케의 장비로 넣습니다. 그 탭에 저장된 이 니케의 목표와 기록은 그대로 둡니다. 영구 잠금은 계정 자료에 없으므로 옵션작 탭에서 직접 표시하세요.`,
    n => `Puts ${n} overload piece(s) into the rolls tab as this Nikke’s gear. Targets and log already saved there stay. Account data has no lock info, so mark perma-locks there yourself.`,
    n => `オーバーロード${n}部位を、このニケの装備として厳選タブに入れます。保存済みの目標と記録はそのままです。ロック情報はアカウントデータに含まれないため、厳選タブで指定してください。`,
  ],
  'cp.olSimGo': ['장비 보내기', 'Send gear', '装備を送る'],
  'cp.cancel': ['취소', 'Cancel', 'キャンセル'],
  'cp.margin': ['1단계당 전투력 증가', 'CP gain per step', '1段階あたりの戦闘力増加'],
  'cp.marginHint': [
    '돌파·코어강화는 다음 단계, 콘솔은 1레벨, 오버로드 옵션은 1단계 올렸을 때 늘어나는 전투력입니다.',
    'How much CP the next limit break / core enhance step - or one more console level, '
      + 'or one more overload option step - adds.',
    '凸・コア強化は次の段階、コンソールは1レベル、オーバーロードOPは1段階上げたときに増える戦闘力です。',
  ],
  'cp.marginWhat': ['항목', 'Item', '項目'],
  'cp.marginBreak': ['돌파 +1', 'Limit break +1', '凸 +1'],
  'cp.marginCore': ['코어강화 +1', 'Core enhance +1', 'コア強化 +1'],
  // 마지막 단계(3돌 · 7코강)라 더 올릴 수 없는 칸
  'cp.marginMax': ['최대', 'Max', '最大'],
  // 돌파 한계는 등급이 가른다 - SR 은 2돌까지, R 은 돌파가 없고, 코강은 SSR 전용
  'cp.marginNoBreak': [
    'R 등급 니케는 돌파가 없습니다.',
    'R Nikkes have no limit break.',
    'R等級のニケには凸がありません。',
  ],
  'cp.marginNoCore': [
    '코어강화는 SSR 등급만 가능합니다.',
    'Core enhance is SSR only.',
    'コア強化はSSR等級のみです。',
  ],
  'cp.marginElem': ['우코 옵션 +1', 'Elemental option +1', '有利コードOP +1'],
  'cp.marginOther': ['그 외 옵션 +1', 'Other option +1', 'その他OP +1'],
  'cp.lv': [n => `Lv.${n}`, n => `Lv.${n}`, n => `Lv.${n}`],
  'cp.lvCur': [n => `현재 Lv.${n}`, n => `Now Lv.${n}`, n => `現在 Lv.${n}`],
  'cp.cp': ['전투력', 'CP', '戦闘力'],
  'cp.noBase': [
    '이 조합의 기본 스탯 자료가 없습니다 (등급·클래스·레벨을 확인하세요).',
    'No base stats available for this combination - check rarity, class and level.',
    'この組み合わせの基本ステータス資料がありません（等級・クラス・レベルを確認してください）。',
  ],

  /* 내 계정 불러오기 (roster.js 에서 ctx.t 로 받아 쓴다) */
  'im.desc': [
    'Blablalink 에서 뽑아 온 내 니케 데이터를 넣으면 보유 니케의 전투력을 한 번에 볼 수 있습니다. '
      + '수집은 Tampermonkey 유저스크립트(또는 북마클릿)가 하고, 받은 자료는 이 브라우저 밖으로 나가지 않습니다.',
    'Drop in the roster exported from Blablalink to see the combat power of every Nikke you own. '
      + 'A Tampermonkey userscript (or a bookmarklet) does the collecting, and what you import never leaves this browser.',
    'Blablalink から書き出した自分のニケデータを読み込むと、所持ニケの戦闘力をまとめて確認できます。'
      + '収集は Tampermonkey ユーザースクリプト（またはブックマークレット）が行い、読み込んだ内容はこのブラウザの外に出ません。',
  ],
  /* 화살표는 문장을 펼쳐 놓을 때만 붙는다 (roster.js) - 접힌 '?' 의 툴팁에는 걸리적거린다 */
  'im.guide': ['수집 스크립트 설치 방법', 'How to install the collector', '収集スクリプトの導入手順'],
  'im.guideShort': ['설치 안내', 'Install guide', '導入手順'],
  'im.file': ['JSON 열기', 'Open JSON', 'JSONを開く'],
  'im.paste': ['붙여넣기', 'Paste', '貼り付け'],
  'im.pasteHint': ['복사한 JSON 을 붙여 넣으세요', 'Paste the copied JSON here', 'コピーしたJSONを貼り付け'],
  'im.pasteOk': ['불러오기', 'Import', '読み込む'],
  'im.clear': ['지우기', 'Clear', '消去'],
  'im.clearTitle': [
    '이 브라우저에 저장한 계정 자료를 지웁니다',
    'Delete the roster stored in this browser',
    'このブラウザに保存したアカウント資料を消します',
  ],
  'im.fromScript': ['수집 스크립트', 'the collector', '収集スクリプト'],
  'im.fromPaste': ['붙여넣기', 'paste', '貼り付け'],
  'im.received': [
    (n, from) => `${from}에서 니케 ${n}명을 불러왔습니다.`,
    (n, from) => `Imported ${n} Nikkes from ${from}.`,
    (n, from) => `${from}からニケ${n}体を読み込みました。`,
  ],
  'im.bad_json': ['JSON 형식이 아니어서 읽지 못했습니다. 앞뒤가 잘리지 않았는지 확인하고 전체를 다시 붙여 넣으세요.', 'This is not valid JSON. Check that nothing was cut off at either end and paste the whole text again.', 'JSON形式ではないため読み込めませんでした。前後が切れていないか確認し、全体を貼り直してください。'],
  'im.bad_schema': ['수집 스크립트가 만든 계정 자료가 아닙니다. 다른 파일이거나 이전 버전의 자료입니다. 스크립트를 업데이트한 뒤 다시 수집하세요.', 'This is not a roster from the collector. It is another file or an older format. Update the script and collect again.', '収集スクリプトが作成した資料ではありません。別のファイルか古い形式です。スクリプトを更新して収集し直してください。'],
  'im.bad_empty': ['자료에 니케가 한 명도 없습니다. Blablalink 에 로그인한 상태에서 다시 수집하세요.', 'The file contains no Nikkes. Sign in to Blablalink and collect again.', '資料にニケが含まれていません。Blablalinkにログインした状態で収集し直してください。'],
  'im.bad_size': ['자료의 니케 수가 허용 범위(600명)를 넘었습니다. 수집 스크립트가 만든 파일이 맞는지 확인하세요.', 'The file lists more than 600 Nikkes. Check that it came from the collector.', '資料のニケ数が上限(600体)を超えています。収集スクリプトのファイルか確認してください。'],
  'im.bad_big': ['5MB 가 넘는 자료는 읽지 않습니다. 수집 스크립트가 만든 파일이 맞는지 확인하세요.', 'Files over 5 MB are not read. Check that it came from the collector.', '5MBを超える資料は読み込みません。収集スクリプトのファイルか確認してください。'],
  'im.bad_read': ['파일을 읽지 못했습니다. 파일을 다시 선택하거나 내용을 붙여 넣으세요.', 'The file could not be read. Choose it again or paste its contents.', 'ファイルを読み込めませんでした。選び直すか、内容を貼り付けてください。'],
  'im.skipped': [n => `형식이 맞지 않는 니케 ${n}명은 제외했습니다.`, n => `Skipped ${n} Nikke(s) with invalid data.`, n => `形式が正しくないニケ${n}体は除外しました。`],
  'im.replaced': [(a, b) => `계정 자료를 바꿨습니다. 이전 자료 수집 ${a}, 새 자료 수집 ${b}.`, (a, b) => `Replaced your roster. Previous: collected ${a}. New: collected ${b}.`, (a, b) => `アカウント資料を置き換えました。以前の資料の収集 ${a}、新しい資料の収集 ${b}。`],
  'im.replacedOld': [(a, b) => `이전보다 오래된 계정 자료로 바꿨습니다. 이전 자료 수집 ${a}, 불러온 자료 수집 ${b}.`, (a, b) => `The imported roster is older than the one it replaced. Previous: collected ${a}. Imported: collected ${b}.`, (a, b) => `以前より古いアカウント資料に置き換えました。以前の資料の収集 ${a}、読み込んだ資料の収集 ${b}。`],
  'im.synced': ['다른 브라우저 탭에서 바꾼 계정 자료를 불러왔습니다.', 'Loaded the roster changed in another browser tab.', '別のブラウザタブで変更されたアカウント資料を読み込みました。'],
  'im.syncedGone': ['다른 브라우저 탭에서 계정 자료를 지웠습니다.', 'The roster was deleted in another browser tab.', '別のブラウザタブでアカウント資料が消去されました。'],
  'im.cleared': ['계정 자료, 콘솔 레벨, 계산기 입력을 지웠습니다. 옵션작 탭에 저장된 장비와 기록은 남아 있으며, 그 탭의 [기록 지우기]로 지울 수 있습니다.', 'Deleted the roster, console levels and calculator input. Gear and logs saved in the rolls tab remain - use [Clear records] there to delete them.', 'アカウント資料、コンソールレベル、計算機の入力を消しました。厳選タブの装備と記録は残っています。同タブの[記録を消す]で消せます。'],
  'im.stepsTitle': ['내 계정으로 시작하기', 'Start with your account', '自分のアカウントで始める'],
  'im.step1': ['브라우저에 수집 스크립트를 설치합니다. 처음 한 번만 하면 됩니다.', 'Install the collector script in your browser. You only do this once.', 'ブラウザに収集スクリプトを導入します。最初の1回だけです。'],
  'im.step2': ['Blablalink 에 로그인하고 스크립트를 실행합니다.', 'Sign in to Blablalink and run the script.', 'Blablalinkにログインしてスクリプトを実行します。'],
  'im.step3': ['수집이 끝나면 이 계산기로 보내거나, 받은 JSON 을 위의 [JSON 열기] 또는 [붙여넣기]로 넣습니다.', 'When it finishes, send the result to this calculator, or load the JSON with [Open JSON] or [Paste] above.', '収集が終わったらこの計算機に送るか、受け取ったJSONを上の[JSONを開く]または[貼り付け]で読み込みます。'],
  'im.sample': ['예시 계정으로 보기', 'Try a sample account', 'サンプルで見る'],
  'im.sampleOn': ['예시 계정입니다. 실제 계정 값이 아니며 저장하지 않습니다.', 'Sample account. These are not real account values and are not saved.', 'サンプルです。実際のアカウントの値ではなく、保存もしません。'],
  'im.sampleOff': ['예시 닫기', 'Close sample', 'サンプルを閉じる'],
  'im.local': [
    '불러온 자료는 이 브라우저에만 저장됩니다. 서버로 보내지 않습니다.',
    'Imported data is stored in this browser only - nothing is sent to a server.',
    '読み込んだデータはこのブラウザにのみ保存され、サーバーには送信されません。',
  ],
  /* 지휘관 줄은 한 줄에 싱크로 + 콘솔 넉 칸이 들어가야 한다. */
  'im.synchro': ['싱크로', 'Synchro', 'シンクロ'],
  'im.collected': ['수집 시각', 'Collected', '収集日時'],
  'im.colBasic': ['기본', 'Basics', '基本'],
  'im.colSkills': ['스킬', 'Skills', 'スキル'],
  'im.colGear': ['장비', 'Gear', '装備'],
  'im.colCube': ['큐브', 'Cube', 'キューブ'],
  // 영어 'Collection' 은 한 단어라 줄바꿈이 안 돼 배지 한 칸짜리 열을 넓힌다
  'im.colColl': ['소장품', 'Coll.', 'コレクション'],
  'im.colBond': ['호감도', 'Bond', '好感度'],
  'im.step': ['단계', ' stage', '段階'],
  'im.filter': ['니케 검색', 'Search Nikkes', 'ニケを検索'],
  'im.shown': [
    (n, owned, all) => `${n}명 표시 · 보유 ${owned} / 전체 ${all}`,
    (n, owned, all) => `${n} shown · ${owned} owned of ${all}`,
    (n, owned, all) => `${n}体表示・所持 ${owned} / 全 ${all}`,
  ],
  'im.chips': [n => `필터${n ? ` (${n})` : ''}`, n => `Filters${n ? ` (${n})` : ''}`, n => `絞り込み${n ? ` (${n})` : ''}`],
  'im.noMatchReset': ['검색과 필터 지우기', 'Clear search and filters', '検索と絞り込みを消す'],
  'im.active': [s => `적용한 조건: ${s}`, s => `Active: ${s}`, s => `適用中の条件: ${s}`],
  'im.noMatch': ['조건에 맞는 니케가 없습니다.', 'No Nikke matches.', '条件に合うニケがありません。'],
  'im.colNikke': ['이름', 'Name', '名前'],
  'im.colHelp': ['열 설명', 'About the columns', '列の説明'],
  'im.colStep': ['최대 상승', 'Best step', '最大上昇'],
  'im.colStepNote': [
    lv => `돌파, 코어강화, 오버로드 옵션을 한 단계 올렸을 때 Lv.${lv} 전투력이 가장 많이 오르는 항목과 상승량입니다. 여러 니케에 함께 적용되는 콘솔은 뺐습니다.`,
    lv => `The one step - limit break, core enhance or an overload option - that adds the most CP at Lv.${lv}, and how much. Console levels are left out because they apply to many Nikkes.`,
    lv => `凸・コア強化・オーバーロードOPを1段階上げたとき、Lv.${lv}の戦闘力が最も上がる項目と上昇量です。複数のニケに効くコンソールは除いています。`,
  ],
  'im.next_brk': ['돌파', 'Break', '凸'],
  'im.next_core': ['코강', 'Core', 'コア'],
  'im.next_elem': ['우코', 'Elem.', '有利'],
  'im.next_other': ['옵션', 'Option', 'OP'],
  'im.colLevel': ['레벨', 'Level', 'レベル'],
  'im.colGrade': ['돌파', 'Break', '凸'],
  // 코강은 3돌 다음 단계라 돌파와 한 줄로 이어 센다
  'im.colGradeNote': [
    '정렬 순서: 0돌 → 3돌 → 1코강 → 7코강',
    'Sort order: Break 0 → Break 3 → Core 1 → Core 7',
    '並び順: 0凸 → 3凸 → コア1 → コア7',
  ],
  // 오버로드 옵션 중 우코 + 공증 종합값의 합 - 실전 성능을 한 숫자로 가늠한다
  'im.colOlAtk': ['우공합', 'OL ATK', '有利+攻撃'],
  'im.colOlAtkNote': [
    '오버로드 옵션 종합 중 우월코드 대미지 + 공격력 합계',
    'Sum of the Elemental Damage and ATK overload option totals',
    'オーバーロードOP合計のうち 有利コードダメージ + 攻撃力 の合計',
  ],
  'im.unknown': [
    n => `사이트가 모르는 니케 ${n}명은 건너뛰었습니다.`,
    n => `Skipped ${n} Nikkes this site does not know yet.`,
    n => `サイトが未収録のニケ${n}体はスキップしました。`,
  ],
  'im.gearNote': [
    '장비 칸은 위가 머리·몸, 아래가 팔·다리이고 숫자는 강화 단계입니다. 분홍이 오버로드, '
      + '꽉 찬 주황이 9티어 기업, 테두리만 있는 주황이 9티어 일반입니다.',
    'In the gear cell the top row is head and body, the bottom row arm and leg; the number is the enhance step. '
      + 'Pink is overload, filled orange is tier-9 manufacturer, outlined orange is plain tier-9.',
    '装備欄は上段が頭・胴、下段が腕・足で、数字は強化段階です。ピンクがオーバーロード、'
      + '塗りつぶしのオレンジがT9企業装備、枠線だけのオレンジが通常T9です。',
  ],

  /* 아레나 탭 (arena.js 에서 ctx.t 로 받아 쓴다) */
  'ar.loading': ['아레나 자료를 불러오는 중…', 'Loading arena data…', 'アリーナデータを読み込み中…'],
  'ar.title': ['아레나 버스트 타이밍 비교', 'Arena burst timing', 'アリーナのバースト速度比較'],
  'ar.lead': [
    '내 니케 스펙으로 덱을 짜고 상대 덱과 게이지가 차는 시점을 프레임 단위로 비교합니다. 상대 스펙은 알 수 없으므로 난이도를 골라 가정합니다. 아직 베타 버전이라 수치는 참고용입니다.',
    'Build decks from your Nikkes and compare, frame by frame, when each side fills its burst gauge. Opponent specs are unknown, so pick a level to assume them. This is a beta, so treat the numbers as a guide.',
    '手持ちのニケで編成し、相手とのバーストゲージの溜まり方をフレーム単位で比べます。相手のスペックは分からないため、強さを選んで仮定します。ベータ版のため数値は目安です。',
  ],
  'ar.modeLabel': ['아레나 종류', 'Arena type', 'アリーナの種類'],
  'ar.mode.rookie': ['루키 아레나 (1덱)', 'Rookie Arena (1 deck)', 'ルーキーアリーナ (1編成)'],
  'ar.mode.special': ['스페셜 아레나 (3덱)', 'Special Arena (3 decks)', 'スペシャルアリーナ (3編成)'],
  'ar.mode.champion': ['챔피언 아레나 (5덱)', 'Champion Arena (5 decks)', 'チャンピオンアリーナ (5編成)'],
  'ar.sideLabel': ['내 진영', 'My side', '自分の陣営'],
  'ar.attack': ['공격', 'Attack', '攻撃'],
  'ar.defense': ['방어', 'Defense', '防衛'],
  'ar.unitLabel': ['시간 단위', 'Time unit', '時間の単位'],
  'ar.unitSec': ['초', 'Seconds', '秒'],
  'ar.unitFrame': ['프레임', 'Frames', 'フレーム'],
  'ar.sec': [v => `${v}초`, v => `${v}s`, v => `${v}秒`],
  'ar.frame': [v => `${v}f`, v => `${v}f`, v => `${v}f`],
  'ar.auto': ['내 덱 자동 편성', 'Auto-build my decks', '自動編成'],
  'ar.autoHint': [
    '버스트 속도만 보고 고릅니다. 대미지와 생존은 고려하지 않으며, 투자한 니케를 먼저 씁니다.',
    'Picks by burst speed only, ignoring damage and survival. Invested Nikkes come first.',
    'バースト速度だけで選びます。火力と耐久は見ず、育成済みのニケを優先します。',
  ],
  'ar.copyFoe': ['내 편성을 상대로 복사', 'Copy my lineup to opponent', '自分の編成を相手へコピー'],
  'ar.copyFoeHint': ['니케 편성만 복사합니다. 상대 스펙은 상대 난이도를 따릅니다.', 'Copies the lineup only. Opponent specs still follow the opponent level.', '編成だけをコピーします。相手のスペックは相手の強さに従います。'],
  'ar.copyDone': [p => `상대 편성을 내 편성으로 바꿨습니다. 스펙은 상대 난이도 '${p}' 기준입니다.`, p => `Opponent lineup replaced with yours. Specs follow the opponent level "${p}".`, p => `相手の編成を自分の編成に置き換えました。スペックは相手の強さ「${p}」に従います。`],
  'ar.tuneDamage': ['전체 대미지 보정', 'Damage scale', '全体ダメージ補正'],
  'ar.presetLabel': ['상대 난이도', 'Opponent level', '相手の強さ'],
  'ar.preset.basic': ['기본', 'Basic', '基本'],
  'ar.preset.mirror': ['거울상', 'Mirror', 'ミラー'],
  'ar.preset.pressure': ['실압근', 'Seasoned', '実戦級'],
  'ar.preset.heavy': ['헤비급', 'Heavyweight', 'ヘビー級'],
  'ar.preset.gorilla': ['메카고릴라', 'Mecha Gorilla', 'メカゴリラ'],
  'ar.presetSub.basic': ['스펙 없음', 'No specs', 'スペックなし'],
  'ar.presetSub.mirror': ['내 스펙과 같음', 'Same as mine', '自分と同じ'],
  'ar.presetSub.pressure': ['1군 4코강', 'Top tier core +4', '主力コア4'],
  'ar.presetSub.heavy': ['1군 7코강', 'Top tier core +7', '主力コア7'],
  'ar.presetSub.gorilla': ['전원 7코강', 'Everyone core +7', '全員コア7'],
  'ar.presetNote.basic': [
    '스펙 없이 덱 구성만으로 계산합니다 (돌파·장비·옵션·큐브·소장품 없음, 스킬 10레벨).',
    'Uses the lineup only, with no specs (no limit break, gear, options, cube or collection; skills at level 10).',
    'スペックなしで編成だけで計算します (限界突破・装備・オプション・キューブ・コレクションなし、スキルLv.10)。',
  ],
  'ar.presetNote.mirror': [
    '상대 니케를 내 계정의 같은 니케 스펙으로 계산합니다. 내가 키우지 않은 니케는 내 같은 클래스·무기 니케들의 평균 육성을 씁니다.',
    'Gives each opponent Nikke the same specs as yours. Nikkes you have not built use the average of your Nikkes with the same class and weapon.',
    '相手のニケを自分のアカウントの同じニケのスペックで計算します。育成していないニケは、同じクラス・武器のニケの平均育成を使います。',
  ],
  'ar.presetNote.pressure': [
    '1군 니케: 4코강, 스킬 10/10/10, 오버로드 5/5/5/0, 옵션 11레벨. 나머지: 3돌, 스킬 7/7/7, 오버로드 4/1/3/0, 옵션 5레벨. 공통: 호감도 30(필그림 40), 소장품 SR 15(애장품이 기본인 니케는 애장품 2단계), 재장전 큐브 15레벨.',
    'Top-tier Nikkes: core +4, skills 10/10/10, Overload gear 5/5/5/0, options at level 11. Others: limit break 3, skills 7/7/7, gear 4/1/3/0, options at level 5. All: bond 30 (Pilgrim 40), SR collection 15 (Favorite Item phase 2 for Nikkes usually run with it), Reload cube level 15.',
    '主力ニケ: コア強化4、スキル10/10/10、オーバーロード5/5/5/0、オプションLv.11。その他: 限界突破3、スキル7/7/7、4/1/3/0、オプションLv.5。共通: 好感度30 (ピルグリム40)、コレクションSR 15 (宝ものが基本のニケは宝もの2段階)、リロードキューブLv.15。',
  ],
  'ar.presetNote.heavy': [
    '1군 니케 7코강, 나머지 3코강. 전원 스킬 10/10/10, 오버로드 5/5/5/5, 옵션 11레벨, 호감도 30(필그림 40), 소장품 SR 15(애장품이 기본인 니케는 애장품 2단계). 큐브는 RL·SR 차지 속도 15레벨, 그 밖 재장전 15레벨.',
    'Top-tier Nikkes core +7, others core +3. Everyone: skills 10/10/10, Overload gear 5/5/5/5, options at level 11, bond 30 (Pilgrim 40), SR collection 15 (Favorite Item phase 2 where usual). Cube: Charge Speed level 15 for RL and SR, Reload level 15 for the rest.',
    '主力ニケはコア強化7、その他はコア強化3。全員: スキル10/10/10、オーバーロード5/5/5/5、オプションLv.11、好感度30 (ピルグリム40)、コレクションSR 15 (宝ものが基本のニケは宝もの2段階)。キューブはRL・SRがチャージ速度Lv.15、その他はリロードLv.15。',
  ],
  'ar.presetNote.gorilla': [
    '전원 7코강, 스킬 10/10/10, 오버로드 5/5/5/5, 옵션 15레벨, 호감도 30(필그림 40), 소장품 SR 15(애장품이 기본인 니케는 애장품 2단계). 큐브는 RL·SR 차지 속도 15레벨, 그 밖 재장전 15레벨.',
    'Everyone: core +7, skills 10/10/10, Overload gear 5/5/5/5, options at level 15, bond 30 (Pilgrim 40), SR collection 15 (Favorite Item phase 2 where usual). Cube: Charge Speed level 15 for RL and SR, Reload level 15 for the rest.',
    '全員: コア強化7、スキル10/10/10、オーバーロード5/5/5/5、オプションLv.15、好感度30 (ピルグリム40)、コレクションSR 15 (宝ものが基本のニケは宝もの2段階)。キューブはRL・SRがチャージ速度Lv.15、その他はリロードLv.15。',
  ],
  'ar.presetMore': ['오버로드 옵션 배치 보기', 'Show the overload option layout', 'オーバーロードOPの配分を見る'],
  'ar.presetOptions': [
    '옵션 12줄: 기본 우코 4 · 공증 4 · 장탄 4, 차지 속도가 핵심인 니케는 우코 4 · 차속 4 · 공증 2 · 장탄 2, 크리티컬이 핵심인 니케는 우코 4 · 공증 4 · 크댐 4 (또는 크댐 3에 장탄 1이나 크확 1). 칸마다 차지 속도, 스킬, 큐브, 소장품을 바꿀 수 있습니다.',
    '12 option lines: by default Elem.DMG 4 · ATK 4 · Ammo 4; Nikkes built around charge speed get Elem.DMG 4 · Chg.Speed 4 · ATK 2 · Ammo 2; Nikkes built around crits get Elem.DMG 4 · ATK 4 · Crit.DMG 4 (or Crit.DMG 3 + one Ammo or Crit.Rate). Each slot lets you change charge speed, skills, cube and collection.',
    'オプション12行: 基本は有利コード4 · 攻撃力4 · 装弾数4、チャージ速度が要のニケは有利コード4 · チャージ速度4 · 攻撃力2 · 装弾数2、クリティカルが要のニケは有利コード4 · 攻撃力4 · クリダメ4 (またはクリダメ3 + 装弾数かクリ率1)。各枠でチャージ速度・スキル・キューブ・コレクションを変更できます。',
  ],
  'ar.colSkill': ['스킬', 'Skills', 'スキル'],
  'ar.colColl': ['소장품', 'Collection', 'コレクション'],
  'ar.collNone': ['없음', 'None', 'なし'],
  'ar.cubeLv': [n => `${n}레벨`, n => `Lv.${n}`, n => `Lv.${n}`],
  'ar.ovReset': ['난이도 값으로', 'Back to level', '強さの値に戻す'],
  'ar.ovResetHint': ['이 칸에서 바꾼 값을 지우고 고른 난이도의 값으로 되돌립니다.', 'Clears this slot’s changes and goes back to the chosen level’s values.', 'この枠で変えた値を消し、選んだ強さの値に戻します。'],
  'ar.colHp': ['시점 체력', 'HP at time', '時点のHP'],
  'ar.colTeam': ['진영', 'Side', '陣営'],
  'ar.dead': ['쓰러짐', 'Down', '戦闘不能'],
  'ar.deaths': ['사망 기록', 'Knockouts', '戦闘不能の記録'],
  'ar.noDeath': ['15초 안에 쓰러지는 니케가 없습니다.', 'No Nikke goes down within 15s.', '15秒以内に戦闘不能になるニケはいません。'],
  'ar.deathOf': [n => `${n} 쓰러짐`, n => `${n} down`, n => `${n} 戦闘不能`],
  'ar.timeline': ['스킬 발동', 'Skill activations', 'スキル発動'],
  'ar.timelineLabel': ['니케별 스킬 발동 시점', 'Skill activation timing by Nikke', 'ニケ別のスキル発動タイミング'],
  'ar.timelineNote': ['일반 스킬은 원문에서 읽어 낸 발동 조건만 보입니다. 조건을 못 읽은 스킬은 빠집니다. 막대는 버프·디버프·무기 변경이 이어지는 시간입니다.',
    'Only skills whose trigger could be read from the skill text are shown. Bars show how long buffs, debuffs and weapon changes last.',
    'スキル文から発動条件を読み取れたスキルだけを表示します。バーはバフ・デバフ・武器変更の持続時間です。'],
  'ar.skill.s1': ['스킬 1', 'Skill 1', 'スキル1'],
  'ar.skill.s2': ['스킬 2', 'Skill 2', 'スキル2'],
  'ar.skill.burst': ['버스트', 'Burst', 'バースト'],
  'ar.lgDuration': ['지속', 'Duration', '持続'],
  'ar.fx.damage': ['대미지', 'Damage', 'ダメージ'],
  'ar.fx.buff': ['버프', 'Buff', 'バフ'],
  'ar.fx.debuff': ['디버프', 'Debuff', 'デバフ'],
  'ar.fx.heal': ['회복', 'Heal', '回復'],
  'ar.fx.shield': ['보호막', 'Shield', 'バリア'],
  'ar.fx.control': ['제어', 'Control', '制御'],
  'ar.fx.gauge': ['게이지 충전', 'Gauge charge', 'ゲージ充填'],
  'ar.fx.mode': ['무기 변경', 'Weapon change', '武器変更'],
  'ar.tlNear': ['발동', 'Activated', '発動'],
  'ar.tlActive': ['이어지는 효과', 'Active effects', '持続中の効果'],
  'ar.tlTimes': [n => `${n}회`, n => `×${n}`, n => `${n}回`],
  'ar.tlUntil': [s => `${s}까지`, s => `until ${s}`, s => `${s}まで`],
  'ar.tlForever': ['끝까지 지속', 'lasts to the end', '最後まで持続'],
  'ar.tlNone': ['이 시점에 발동하거나 이어지는 스킬이 없습니다.', 'No skill fires or lasts at this moment.', 'この時点で発動中・持続中のスキルはありません。'],
  'ar.link': ['링크', 'Link', 'リンク'],
  'ar.linkHint': [
    '자칼 링크 대상입니다. 아레나 최종 공격력이 높은 순으로 자동 선택하며, 챔피언 아레나는 400레벨로 계산합니다. 직접 바꿀 수도 있습니다.',
    'Jackal Link target. Picked automatically by highest Arena final ATK, using level 400 in Champion Arena. You can change it by hand.',
    'ジャッカルのリンク対象です。アリーナの最終攻撃力が高い順に自動で選び、チャンピオンアリーナはレベル400で計算します。手動でも変更できます。',
  ],
  'ar.linkAuto': ['링크 자동 계산', 'Auto-pick Link', 'リンク自動計算'],
  'ar.atk': [n => `최종 공격력 ${n}`, n => `Final ATK ${n}`, n => `最終攻撃力 ${n}`],
  'ar.cpPenalty': [n => `전투력 부족: 능력치 ${n}% 감소`, n => `CP deficit: stats -${n}%`, n => `戦闘力不足: ステータス${n}%減少`],
  'ar.cpPenaltyHint': [
    '팀 전투력이 상대의 84.6%보다 낮아 체력·공격력·방어력이 깎입니다.',
    "Team CP is below 84.6% of the other team's, so HP, ATK and DEF are reduced.",
    'チーム戦闘力が相手の84.6%を下回るため、HP・攻撃力・防御力が減少します。',
  ],
  'ar.resetDone': ['덱을 비웠습니다.', 'Decks cleared.', '編成をクリアしました。'],
  'ar.start': [
    '위 편성 칸에 니케를 넣으면 버스트 시점과 스킬 발동 시점을 비교합니다.',
    'Add Nikkes to the decks above to compare burst timing and skill timing.',
    '上の編成にニケを入れると、バーストとスキル発動のタイミングを比較します。',
  ],
  'ar.resetDecks': ['덱 비우기', 'Clear decks', '編成をクリア'],
  'ar.noRoster': [
    '불러온 계정 자료가 없어 모든 니케를 기본 스펙으로 표시합니다.',
    'No account data loaded, so every Nikke uses default specs.',
    'アカウント資料がないため、全ニケを初期スペックで表示します。',
  ],
  'ar.toCalc': ['계정 불러오기', 'Import account', 'アカウント読み込み'],
  'ar.summary': ['대전 요약', 'Match summary', '対戦の概要'],
  'ar.colDeck': ['덱', 'Deck', '編成'],
  'ar.colMyDeck': ['내 편성', 'My lineup', '自分の編成'],
  'ar.colMe': ['내 풀 버스트', 'My Full Burst', '自分のフルバースト'],
  'ar.colFoeDeck': ['상대 편성', 'Opponent lineup', '相手の編成'],
  'ar.colFoe': ['상대 풀 버스트', 'Opponent Full Burst', '相手のフルバースト'],
  'ar.colDiff': ['차이', 'Gap', '差'],
  'ar.colVerdict': ['판정', 'Result', '判定'],
  'ar.vMe': ['내가 먼저', 'I burst first', '自分が先'],
  'ar.vFoe': ['상대가 먼저', 'Opponent first', '相手が先'],
  'ar.vNear': ['비슷함', 'Too close to call', 'ほぼ同時'],
  'ar.nearNote': [
    (f, s) => `계산에 오차가 있어 차이가 ${f}프레임(${s}초) 이하이면 '비슷함'으로 표시합니다. 풀 버스트 시점만 비교한 값이며 승패 예측이 아닙니다.`,
    (f, s) => `The calculation has some error, so gaps of ${f} frames (${s}s) or less show as "Too close to call". This compares Full Burst timing only and does not predict who wins.`,
    (f, s) => `計算には誤差があるため、差が${f}フレーム（${s}秒）以下なら「ほぼ同時」と表示します。フルバーストの時点だけを比べた値で、勝敗の予測ではありません。`,
  ],
  'ar.vNone': ['둘 다 불가', 'Neither bursts', '両方不可'],
  'ar.emptyDeck': ['편성 없음', 'Empty', '未編成'],
  'ar.emptySlot': ['비어 있음', 'Empty', '空き'],
  'ar.noChain': ['체인 불가', 'No chain', 'チェーン不可'],
  'ar.notFull': ['15초 내 미달', 'Not within 15s', '15秒以内に未達'],
  'ar.me': ['내 덱', 'My deck', '自分'],
  'ar.foe': ['상대 덱', 'Opponent', '相手'],
  'ar.meShort': ['나', 'Me', '自分'],
  'ar.foeShort': ['상대', 'Opp', '相手'],
  'ar.step': [n => `${n}단계 버스트`, n => `Burst ${n}`, n => `バースト${n}`],
  'ar.stepAll': ['전 단계 버스트', 'All bursts', '全段階バースト'],
  'ar.colSlot': ['자리', 'Slot', '位置'],
  'ar.colNikke': ['니케', 'Nikke', 'ニケ'],
  'ar.colCharge': ['차지 속도', 'Charge speed', 'チャージ速度'],
  'ar.colCube': ['큐브', 'Cube', 'キューブ'],
  'ar.colGain': ['시점 충전량', 'Gauge at time', '時点の充填量'],
  'ar.colSource': ['규칙 근거', 'Rule source', '根拠'],
  'ar.noCube': ['없음', 'None', 'なし'],
  'ar.treasure': ['애장품', 'Favorite item', '宝もの'],
  'ar.srcMeasured': ['영상 실측', 'Measured', '実測'],
  'ar.srcSite': ['표 대조', 'Table fit', '表と照合'],
  'ar.srcEstimate': ['스킬 추정', 'Estimated', '推定'],
  'ar.srcBase': ['기본 공식', 'Base formula', '基本式'],
  'ar.chartLabel': ['시간에 따른 양 팀의 버스트 게이지', 'Burst gauge over time for both teams', '両チームのバーストゲージ推移'],
  'ar.legendNote': ['B1~B3은 버스트 시점, 맨 끝 표시는 풀 버스트입니다.', 'B1 to B3 mark each burst; the last mark is Full Burst.', 'B1〜B3は各バースト、最後の印がフルバーストです。'],
  'ar.burstN': [n => `${n}번째 버스트`, n => `Burst ${n}`, n => `${n}回目のバースト`],
  'ar.fullBurst': ['풀 버스트', 'Full Burst', 'フルバースト'],
  'ar.gaugeFull': ['게이지 100', 'Gauge 100', 'ゲージ100'],
  'ar.matchTitle': [n => `덱 ${n} 분석`, n => `Deck ${n} analysis`, n => `編成${n}の分析`],
  'ar.tileMe': ['내 풀 버스트', 'My Full Burst', '自分のフルバースト'],
  'ar.tileFoe': ['상대 풀 버스트', 'Opponent Full Burst', '相手のフルバースト'],
  'ar.tileDiff': ['차이', 'Gap', '差'],
  'ar.tileVerdict': ['판정', 'Result', '判定'],
  'ar.pickFrame': ['시점 선택', 'Pick a moment', '時点を選択'],
  'ar.burstOrder': ['버스트 순서', 'Burst order', 'バースト順'],
  'ar.checkpoints': ['시점별 게이지', 'Gauge by checkpoint', '時点別ゲージ'],
  'ar.colStage': ['단계', 'Stage', '段階'],
  'ar.colFrame': ['시점', 'Time', '時点'],
  'ar.colPoint': ['기준', 'Mark', '基準'],
  'ar.colGap': ['차이', 'Gap', '差'],
  'ar.notes': ['계산 기준과 한계', 'Assumptions and limits', '計算の前提と限界'],
  'ar.note1': [
    (fps, rl, first, next) => `초당 ${fps}프레임 기준이고 1RL은 ${rl}프레임입니다. 게이지가 100이 되면 ${first}프레임 뒤 1번째 버스트, 이후 ${next}프레임마다 다음 버스트로 계산합니다. 컷신을 끈 챔피언 아레나 영상에서 잰 값입니다.`,
    (fps, rl, first, next) => `Runs at ${fps} frames per second, with 1RL at ${rl} frames. The first burst comes ${first} frames after gauge 100, then one every ${next} frames. These were measured from Champion Arena videos with cutscenes turned off.`,
    (fps, rl, first, next) => `1秒${fps}フレーム基準で1RLは${rl}フレームです。ゲージ100の${first}フレーム後に1回目のバースト、以降${next}フレームごとに次のバーストとして計算します。カットシーンをオフにしたチャンピオンアリーナの動画から測った値です。`,
  ],
  'ar.note2': [
    '내 니케는 불러온 계정의 오버로드 차지 속도·최대 장탄 수 옵션, 아레나 큐브, 스킬 레벨을 반영합니다. 상대는 칸마다 직접 입력합니다.',
    'My Nikkes use the overload Charge Speed and Max Ammo options, Arena cube, and skill levels from your account. Enter opponent specs per slot.',
    '自分のニケはアカウントのオーバーロードのチャージ速度・装弾数、アリーナキューブ、スキルレベルを反映します。相手は枠ごとに入力します。',
  ],
  'ar.note3': [
    '자칼 반격은 본인과 링크 대상이 맞은 10회마다, 홍련 반격은 확률 기댓값으로 충전합니다. 링크 대상은 전투 시작 시점의 최종 공격력 순이고, 오버로드 옵션과 자기 공격력 버프를 포함합니다. 내 니케는 계정 스펙으로 현재 레벨(챔피언 아레나는 400레벨), 상대는 같은 레벨의 맨몸 값입니다. 아니스 : 스타와 차임의 편성 조건 버프는 뺐습니다. 맞는 자리는 SR이 P5, RL이 P1부터, SG를 포함한 나머지가 P1입니다. 레드 후드의 관통 추가 충전은 첫 2발에만 넣습니다.',
    'Jackal charges every 10 hits taken by her or her linked allies, and Scarlet by the expected value of her counter chance. Link targets go by final ATK at battle start, including overload options and self ATK buffs: my Nikkes use account specs at current level (level 400 in Champion Arena), opponents use bare stats at the same level. Lineup-dependent buffs from Anis: Star and Chime are left out. SRs hit P5, RLs hit from P1, and everything else including SGs hits P1. Red Hood gets her extra piercing charge on the first 2 shots only.',
    'ジャッカルは本人とリンク対象の被弾10回ごと、紅蓮は反撃確率の期待値で充填します。リンク対象は戦闘開始時の最終攻撃力順で、オーバーロードのオプションと自己バフを含みます。自分のニケはアカウントのスペックで現在レベル（チャンピオンアリーナはレベル400）、相手は同じレベルの素の値です。アニス：スターとチャイムの編成条件バフは含みません。狙う位置はSRがP5、RLがP1から、SGを含むその他がP1です。レッドフードの貫通による追加充填は最初の2発のみ計算します。',
  ],
  'ar.note4': [
    '사이트 표와 대조하면 니케 227건 중 186건이 5% 이내로 맞습니다. 머신건은 사이트 값 대신 사격장 영상으로 확인한 연사 공식을 쓰고, iDoll 썬과 아이기스는 CDN 값을 씁니다. 탄창이 작은 AR도 재장전을 넣어 차이가 납니다.',
    'Checked against the community table, 186 of 227 entries land within 5%. Machine guns use a fire-rate formula confirmed on shooting range videos instead of the table, iDoll Sun and Aigis use game data, and small-magazine ARs differ because reloads are included.',
    'コミュニティの表と照合すると227件中186件が5%以内です。MGは表ではなく射撃場の動画で確認した連射式を使い、iDoll サンとアイギスはゲームデータを使います。弾数の少ないARはリロードを含むため差が出ます。',
  ],
  'ar.note7': [
    '루키·스페셜 아레나에서는 팀 전투력이 상대의 84.6%보다 낮으면 체력·공격력·방어력이 20%부터 최대 90%까지 깎입니다. 챔피언 아레나와 상대 난이도 기본, 빈칸이 있는 덱에는 적용하지 않습니다.',
    "In Rookie and Special Arena, a team below 84.6% of the other team's CP loses 20% to 90% of its HP, ATK and DEF. This is not applied in Champion Arena, at the Basic opponent level, or when a deck has empty slots.",
    'ルーキー・スペシャルアリーナでは、チーム戦闘力が相手の84.6%を下回るとHP・攻撃力・防御力が20%から最大90%まで減少します。チャンピオンアリーナ、相手の強さ「基本」、空き枠のある編成には適用しません。',
  ],
  'ar.note6': [
    '대미지 계산은 베타 버전입니다. 버스트와 일반 스킬의 대미지·버프, 무기 변경, 지속 대미지, 회복, 보호막, 엄폐물을 넣었습니다. 영상 3개의 니케별 대미지와 비교하면 절반쯤이 실제의 2배 이내이고, 사망 시점은 평균 2초 넘게 어긋납니다. 상대 스펙을 모르면 승패 예측으로 쓰기 어렵습니다. 조건이 복잡한 스킬과 애장품으로 바뀐 스킬의 대미지는 일부 빠져 있습니다. 빗나간 사망 예측이 버스트 순서를 끊지 않도록 자기 팀 풀 버스트 전에는 체력이 0이 되어도 쓰러지지 않게 계산합니다. 로산나의 충전처럼 전투불능에 걸린 효과는 체력이 0이 되는 순간 발동합니다.',
    'Damage calculation is in beta. It covers burst and regular skill damage and buffs, weapon changes, damage over time, healing, shields and cover. Against per-Nikke damage from 3 videos, about half land within 2x of the real value, and knockout times miss by over 2 seconds on average. Without the opponent\'s stats it is not a reliable win predictor. Skills with complex conditions and skills changed by treasures are partly missing. To keep a wrong knockout prediction from breaking the burst order, a Nikke is not knocked out before her team\'s Full Burst even at 0 HP. Effects triggered by a knockout, such as Rosanna\'s gauge charge, still fire the moment HP reaches 0.',
    'ダメージ計算はベータ版です。バーストと通常スキルのダメージ・バフ、武器変更、持続ダメージ、回復、シールド、遮蔽物を反映しています。動画3本のニケ別ダメージと比べると約半数が実際の2倍以内で、戦闘不能の時点は平均2秒以上ずれます。相手の育成状況が不明なら勝敗予測には向きません。条件が複雑なスキルや、愛用品で変わるスキルのダメージは一部未対応です。外れた戦闘不能の予測がバーストの順番を崩さないよう、自チームのフルバースト前はHPが0になっても戦闘不能にしません。ロザンナのチャージのように戦闘不能で発動する効果は、HPが0になった瞬間に発動します。',
  ],
  'ar.note5': [
    '첫 풀 버스트 사이클까지만 계산합니다(최대 15초). 쿨타임과 그 뒤의 전투, 승패 판정은 다루지 않습니다.',
    'The simulation covers the first Full Burst cycle only, up to 15 seconds. Cooldowns, later cycles, and match results are not covered.',
    '最初のフルバーストのサイクルまで(最大15秒)を計算します。クールタイム、その後の戦闘、勝敗判定は扱いません。',
  ],

  /* 전초기지 탭 (outpost.js 에서 ctx.t 로 받아 쓴다) */
  'op.loading': ['전초기지 자료를 불러오는 중…', 'Loading outpost data…', '前哨基地データを読み込み中…'],
  'op.progress': ['캠페인 진행도', 'Campaign progress', 'キャンペーン進行度'],
  'op.progressHint': [
    '프로필에 표시되는 최종 클리어 스테이지를 고르세요.',
    'Pick the last stage you cleared, as shown on your profile.',
    'プロフィールに表示される最終クリアステージを選んでください。',
  ],
  'op.normal': ['노멀', 'Normal', 'ノーマル'],
  'op.hard': ['하드', 'Hard', 'ハード'],
  'op.region': ['지역', 'Area', '地域'],
  'op.stage': ['스테이지', 'Stage', 'ステージ'],
  'op.notCleared': ['미클리어', 'Not cleared', '未クリア'],
  'op.reset': ['입력 초기화', 'Reset', '入力リセット'],
  'op.rules': ['계산 기준', 'How this is calculated', '計算の前提'],
  'op.formula': [
    (skip, step) => `전초기지 레벨 = (노멀 클리어 − 앞 ${skip}개 지역) + 하드 클리어 + 1 을 `
      + `${step}으로 나눈 몫 + 1. 노멀 지역0~2는 레벨에 반영되지 않고, 지역3이 열릴 때 `
      + `1스테이지분이 먼저 붙습니다.`,
    (skip, step) => `Outpost level = ⌊((normal clears − first ${skip} areas) + hard clears + 1) / ${step}⌋ + 1. `
      + `Normal areas 0-2 do not count, and one stage is credited up front when area 3 opens.`,
    (skip, step) => `基地防御レベル =（ノーマルクリア − 最初の${skip}地域）+ ハードクリア + 1 を`
      + `${step}で割った商 + 1。ノーマルの地域0〜2は加算されず、地域3の開放時に1ステージ分が先に加算されます。`,
  ],
  'op.academyNote': [
    l => `전술 아카데미는 항상 최대 레슨(${l}) 기준으로 계산합니다. 지휘관 경험치에는 부스트가 붙지 않습니다.`,
    l => `The Tactics Academy is always assumed maxed (${l}). Commander EXP gets no boost.`,
    l => `タクティクアカデミーは常に最大レッスン(${l})前提です。指揮官EXPにはブーストが付きません。`,
  ],
  'op.shifty': [
    '전투력 계산기 탭에서 계정 자료를 불러오면 이 진행도가 자동으로 채워집니다. 직접 고른 값은 다음 수집까지 그대로 둡니다.',
    'Import your account in the CP calculator tab and this progress fills in automatically. Stages you pick by hand stay until the next import.',
    '戦闘力計算機タブでアカウント資料を読み込むと、この進行度が自動で入ります。手動で選んだ値は次の収集まで保たれます。',
  ],
  /* 기업 타워 카드 - 계정 생성일 기준 '막힘 없이 올랐다면' 도달 가능한 최대 층 */
  'op.tower': ['기업 타워', 'Manufacturer Towers', '企業別タワー'],
  'op.created': ['계정 생성', 'Account created', 'アカウント作成'],
  'op.sinceDays': [n => `· ${n.toLocaleString()}일째`, n => `· day ${n.toLocaleString()}`, n => `· ${n.toLocaleString()}日目`],
  'op.towerHint': [
    n => `한 번도 막히지 않고 열릴 때마다 ${n}층씩 올랐다고 볼 때 도달 가능한 층입니다.`,
    n => `Ceiling if you cleared ${n} floors every time the tower opened, never blocked.`,
    n => `一度も詰まらず、開くたびに${n}階ずつ登った場合の到達可能な階です。`,
  ],
  'op.towerHintReal': [
    '층수는 게임이 알려준 클리어 층입니다. 옆의 회색 숫자는 한 번도 막히지 않고 열릴 때마다 끝까지 올랐다면 도달했을 층이고, 몰드는 클리어 층으로 셉니다.',
    'Floors are what the game reports as cleared. The grey number beside each is where you would be if you had climbed every opening without getting stuck; molds are counted from the cleared floor.',
    '階数はゲームが返したクリア階です。横の灰色の数字は、一度も詰まらず開くたびに登り切った場合の到達階で、モールドはクリア階で数えます。',
  ],
  'op.towerFloorReal': ['클리어 층 / 최대', 'Cleared / max', 'クリア階 / 最大'],
  'op.towerGap': [n => `최대보다 ${n}층 아래`, n => `${n} below the ceiling`, n => `最大より${n}階下`],
  'op.towerHaveReal': [
    (m, p) => `몰드 ${m.toLocaleString()}개 · 퍼펙트 ${p.toLocaleString()}개`,
    (m, p) => `${m.toLocaleString()} molds · ${p.toLocaleString()} perfect`,
    (m, p) => `モールド${m.toLocaleString()}個・パーフェクト${p.toLocaleString()}個`,
  ],
  'op.towerNeedReimport': [
    '실제 클리어 층이 없는 계정 자료입니다. 유저스크립트를 1.5.0 이상으로 업데이트한 뒤 다시 불러오면 타워별 클리어 층이 표시됩니다.',
    'This account data has no cleared floors. Update the userscript to 1.5.0 or later and import again to see each tower\'s cleared floor.',
    'クリア階が入っていないアカウント資料です。ユーザースクリプトを1.5.0以上に更新して読み込み直すと、タワーごとのクリア階が表示されます。',
  ],
  'op.tribeTower': ['트라이브 타워', 'Tribe Tower', 'トライブタワー'],
  'op.towerNeedAcct': [
    '전투력 계산기 탭에서 계정 자료를 불러오면 계정 생성일 기준으로 계산합니다.',
    'Import your account in the CP calculator tab to compute this from your account age.',
    '戦闘力計算機タブでアカウント資料を読み込むと、作成日を基準に計算します。',
  ],
  'op.towerPilgrim': ['필그림 / 오버스펙', 'Pilgrim / Overspec', 'ピルグリム / オーバースペック'],
  'op.towerCol': ['타워', 'Tower', 'タワー'],
  'op.towerFloor': ['최대 층', 'Max floor', '最大階'],
  'op.towerMold': ['몰드 50', 'Mold 50', 'モールド50'],
  'op.towerPerfect': ['퍼펙트 50', 'Perfect 50', 'パーフェクト50'],
  /* 타워 표 = 타워별로 다른 값(층수·쌓인 몰드), 몰드 표 = 무리별로 같은 값(회차·주) */
  'op.towerHaveCol': ['쌓인 몰드', 'Molds so far', '累計モールド'],
  'op.towerOpens': [o => `지금까지 ${o}회 열림`, o => `${o} openings so far`, o => `これまで${o}回開放`],
  'op.towerMoldTbl': ['모집 한 번(50개)까지', 'To one recruit (50)', '募集1回（50個）まで'],
  'op.towerGroupCol': ['타워 무리', 'Towers', 'タワー'],
  'op.towerGroupN': [n => `기업 ${n}사`, n => `${n} manufacturers`, n => `企業${n}社`],
  'op.floorN': [n => `${n.toLocaleString()}층`, n => `F${n.toLocaleString()}`, n => `${n.toLocaleString()}階`],
  'op.runN': [n => `${n}회`, n => `${n} runs`, n => `${n}回`],
  'op.weekN': [n => `${n}주`, n => `${n} wk`, n => `${n}週`],
  'op.towerDays': [d => `열리는 요일 ${d}`, d => `opens ${d}`, d => `開放 ${d}`],
  'op.wd0': ['일', 'Sun', '日'], 'op.wd1': ['월', 'Mon', '月'], 'op.wd2': ['화', 'Tue', '火'],
  'op.wd3': ['수', 'Wed', '水'], 'op.wd4': ['목', 'Thu', '木'], 'op.wd5': ['금', 'Fri', '金'],
  'op.wd6': ['토', 'Sat', '土'],
  'op.towerHave': [
    (o, m, p) => `지금까지 ${o}회 열림 · 몰드 ${m.toLocaleString()}개 · 퍼펙트 ${p.toLocaleString()}개`,
    (o, m, p) => `${o} openings so far · ${m.toLocaleString()} molds · ${p.toLocaleString()} perfect`,
    (o, m, p) => `これまで${o}回開放・モールド${m.toLocaleString()}個・パーフェクト${p.toLocaleString()}個`,
  ],
  'op.towerNeed': [
    (u, f) => `${u}개까지 ${f}층`,
    (u, f) => `${f} floors for ${u}`,
    (u, f) => `${u}個まで${f}階`,
  ],
  'op.towerMoldNote': [
    (s, b, p, u) => `기업 몰드는 한 층에 1개, ${s}의 배수 층에서는 ${b}개. 퍼펙트 몰드는 20층(필그림/오버스펙은 30층)마다 ${p}개입니다(2025-09-24 추가). 모집 한 번에 ${u}개가 들어가고, 아래 표의 두 칸은 그만큼 모으는 데 필요한 등반 횟수와 주 수입니다 - 값을 가르는 건 타워 이름이 아니라 주 개방 횟수와 퍼펙트 간격뿐이라 3사는 한 줄로 묶었습니다.`,
    (s, b, p, u) => `Manufacturer molds: 1 per floor, ${b} on every ${s}th. Perfect molds: ${p} every 20 floors (30 for Pilgrim/Overspec), added 2025-09-24. One recruit costs ${u} - the second table gives the runs and weeks to get there. Only the weekly openings and the perfect interval change the numbers, so the big three share one row.`,
    (s, b, p, u) => `企業モールドは1階につき1個、${s}の倍数階では${b}個。パーフェクトは20階（ピルグリム/オーバースペックは30階）ごとに${p}個（2025-09-24 追加）。1回の募集に${u}個 - 下の表は そこまでの登攀回数と週数です。値を分けるのは週の開放回数とパーフェクト間隔だけなので、3社は1行にまとめています。`,
  ],
  'op.fromAccount': [
    '불러온 계정 자료에서 채웠습니다.',
    'Filled in from your imported account data.',
    '読み込んだアカウント資料から入力しました。',
  ],
  'op.level': ['전초기지 레벨', 'Outpost level', '基地防御レベル'],
  'op.toNext': [
    (left, into, step) => `다음 레벨까지 ${left}스테이지 (${into}/${step})`,
    (left, into, step) => `${left} stages to next level (${into}/${step})`,
    (left, into, step) => `次のレベルまで${left}ステージ (${into}/${step})`,
  ],
  'op.atCap': [n => `레벨 상한 ${n} 도달`, n => `Level cap ${n} reached`, n => `レベル上限${n}に到達`],
  'op.stagesTotal': [
    n => `총 ${n.toLocaleString()}스테이지`,
    n => `${n.toLocaleString()} stages total`,
    n => `合計${n.toLocaleString()}ステージ`,
  ],
  'op.stagesSplit': [
    (a, b) => `노멀 ${a.toLocaleString()} + 하드 ${b.toLocaleString()}`,
    (a, b) => `Normal ${a.toLocaleString()} + Hard ${b.toLocaleString()}`,
    (a, b) => `ノーマル ${a.toLocaleString()} + ハード ${b.toLocaleString()}`,
  ],
  'op.academyTag': [l => `전술 아카데미 ${l}`, l => `Academy ${l}`, l => `タクティク ${l}`],
  'op.mismatch': [
    (a, b) => `프로필이 알려준 레벨(${a})과 계산값(${b})이 다릅니다. 스테이지 선택을 확인하세요.`,
    (a, b) => `The level reported by your profile (${a}) differs from the computed one (${b}).`,
    (a, b) => `プロフィールのレベル(${a})と計算値(${b})が一致しません。`,
  ],
  'op.income': ['재화 수급량', 'Resource income', '資源の収入'],
  'op.dust': ['코어 더스트', 'Core dust', 'コアダスト'],
  'op.credit': ['크레딧', 'Credits', 'クレジット'],
  'op.battle': ['배틀 데이터', 'Battle data', 'バトルデータ'],
  'op.exp': ['지휘관 경험치', 'Commander EXP', '指揮官EXP'],
  'op.res': ['재화', 'Resource', '資源'],
  'op.boost': ['부스트', 'Boost', 'ブースト'],
  'op.baseHr': ['기본/시', 'Base/hr', '基本/時'],
  'op.appliedHr': ['적용/시', 'With boost/hr', '適用/時'],
  'op.perMinCol': ['/분', 'per min', '/分'],
  'op.perDay': ['/24시간', 'per 24 h', '/24時間'],
  'op.next': ['다음 코어더스트 구간', 'Next core dust step', '次のコアダスト区間'],
  'op.nextHint': [
    v => `현재 시간당 ${v}. 다음 정수 구간에 닿으려면:`,
    v => `Currently ${v} per hour. To reach the next whole number:`,
    v => `現在 毎時 ${v}。次の整数区間に届くには:`,
  ],
  'op.noNext': [
    '이미 자료에 있는 마지막 구간입니다.',
    'Already at the last step in the data.',
    'すでに資料上の最終区間です。',
  ],
  'op.target': ['코어더스트/시', 'Core dust/hr', 'コアダスト/時'],
  'op.needLevel': ['필요 레벨', 'Level needed', '必要レベル'],
  'op.needStages': ['추가 스테이지', 'Stages to go', '追加ステージ'],
  'op.viaNormal': ['노멀로 밀 경우', 'If pushed in Normal', 'ノーマルで進める場合'],
  'op.viaHard': ['하드로 밀 경우', 'If pushed in Hard', 'ハードで進める場合'],
  'op.viaHint': [
    '노멀·하드 어느 쪽으로 밀어도 스테이지 수는 같습니다. 각 칸은 그 난이도만으로 채웠을 때 도달하는 스테이지입니다.',
    'Either difficulty counts the same; each column shows where you would land if you pushed only that one.',
    'どちらの難易度でもステージ数は同じです。各列はその難易度だけで進めた場合の到達地点です。',
  ],
  'op.outOfRange': [
    '남은 스테이지 부족',
    'Not enough stages left',
    '残りステージ不足',
  ],
  'op.table': ['코어더스트 구간표', 'Core dust steps', 'コアダスト区間表'],
  'op.half': ['0.5 단위까지', 'Half steps too', '0.5刻みまで'],
  'op.minLevel': ['최소 레벨', 'Min level', '最小レベル'],
  'op.cumStages': ['누적 스테이지', 'Stages total', '累計ステージ'],
  'op.deltaStages': ['현재 대비', 'From here', '現在比'],
  'op.tableHint': [
    '전술 아카데미 최대 레벨 기준. 굵은 줄이 지금 노리는 구간입니다.',
    'Assumes a maxed Tactics Academy. The highlighted row is the step you are working toward.',
    'タクティクアカデミー最大前提。強調行が現在狙っている区間です。',
  ],

  /* 니파고 탭 - 오버로드 옵션작 경로 추천 (nipago.js 에서 ctx.t 로 받아 쓴다)
     칩·카운터는 커뮤니티 약어(カスモ), 설명문은 정식 명칭(カスタムモジュール). 줄 번호는 上段/中段/下段. */
  'np.loading': ['옵션 표를 불러오는 중…', 'Loading option tables…', 'OP表を読み込み中…'],

  'np.nikke': ['니케', 'Nikke', 'ニケ'],
  'np.searchNone': ['찾는 니케가 없습니다', 'No matching Nikke', '該当するニケがいません'],
  'np.searchMore': [n => `외 ${n}명 - 검색어를 더 입력하세요`, n => `${n} more - keep typing`, n => `他${n}人 - さらに入力してください`],
  /* 데이터 카드 - 기본은 니케 자료(data/weapons.json), 옵션은 지금 장비의 실효값 */
  'np.data': ['데이터', 'Data', 'データ'],
  'np.dataBase': ['기본', 'Base', '基本'],
  'np.dataOpt': ['옵션', 'With OL', 'OP込み'],
  'np.dAmmo': ['장탄 수', 'Ammo', '装弾数'],
  'np.dCharge': ['차지 시간', 'Charge time', 'チャージ時間'],
  'np.dChargeCls': ['차속 중요도', 'Charge speed value', 'チャージ速度の重要度'],
  'np.dElem': ['우월코드', 'Elem.DMG', '有利コード'],
  'np.dAtk': ['공격력', 'ATK', '攻撃力'],
  'np.clsS_core': ['핵심', 'Core', '主力'],
  'np.clsS_threshold': ['임계치', 'Threshold', '閾値'],
  'np.clsS_conditional': ['조건부', 'Conditional', '条件付き'],
  'np.clsS_support': ['보조', 'Secondary', '補助'],
  'np.clsS_unk': ['미확인', 'Unverified', '未確認'],
  'np.olNow': ['오버로드 옵션 종합', 'Overload options - total', 'オーバーロードOP 合計'],
  'np.olVs': [x => `${x} 대비`, x => `vs ${x}`, x => `${x}との差`],
  'np.olFromAcct': ['계정 자료', 'account data', 'アカウントデータ'],
  'np.olFromStart': ['첫 실행 전', 'before the first roll', '初回実行前'],
  'np.clsSrc': [s => `2026-11-06 확인 · 출처 ${s}`, s => `Checked 2026-11-06 · source ${s}`, s => `2026-11-06確認・出典 ${s}`],
  'np.clsUnkHint': [
    '차속 예외표에 없는 니케입니다. 차속이 실제로 적용되는지 직접 확인하세요.',
    'Not in the charge-speed exception list. Check whether charge speed actually applies.',
    'チャージ速度の例外表にないニケです。実際に効くか確認してください。',
  ],
  'np.chargeNone': ['이 니케는 OL 차속이 적용되지 않습니다', 'OL charge speed does not apply to this Nikke', 'このニケにはOLチャージ速度が効きません'],

  'np.source': ['탐색 모드', 'Mode', '探索モード'],
  'np.srcSim': ['시뮬레이션', 'Simulate', 'シミュレーション'],
  'np.srcSimHint': ['이 화면에서 무작위로 굴립니다.', 'Rolls at random on this page.', 'この画面でランダムに抽選します。'],
  'np.srcReal': ['실전 기록', 'Log real rolls', '実戦記録'],
  'np.srcRealHint': ['게임에서 나온 결과를 입력합니다.', 'You enter what the game gave you.', 'ゲームで出た結果を入力します。'],
  'np.srcSplit': ['장비, 목표, 기록은 모드마다 니케별로 따로 저장합니다.', 'Gear, targets and the log are stored per mode and per Nikke.', '装備・目標・記録はモードごと、ニケごとに分けて保存します。'],
  'np.synced': ['다른 브라우저 탭에서 바꾼 기록을 불러왔습니다.', 'Loaded the changes made in another browser tab.', '別のブラウザタブで変更された記録を読み込みました。'],
  'np.bak': ['저장된 기록을 읽지 못해 새로 시작했습니다', 'Saved records could not be read, so this tab started fresh', '保存された記録を読み込めず、新しく始めました'],
  'np.bakDesc': ['원본은 지우지 않고 이 브라우저에 보관했습니다. 파일로 내려받아 둘 수 있습니다.', 'The original is kept in this browser and has not been deleted. You can download it as a file.', '元のデータは消さずにこのブラウザに保管しています。ファイルとして保存できます。'],
  'np.bakSave': ['원본 내려받기', 'Download original', '元データを保存'],
  'np.bakDrop': ['보관한 원본 지우기', 'Delete kept original', '保管データを消す'],
  'np.bakDropped': ['보관한 원본을 지웠습니다.', 'Deleted the kept original.', '保管していた元データを消しました。'],
  'np.undoDo': ['되돌리기', 'Undo', '元に戻す'],
  'np.undone_run': [n => `소모량과 기록 ${n}건을 지웠습니다.`, n => `Cleared spending and ${n} log entries.`, n => `消費量と記録${n}件を消しました。`],
  'np.undone_gear': [n => `네 부위를 초기화하고 기록 ${n}건을 지웠습니다.`, n => `Reset all four pieces and cleared ${n} log entries.`, n => `4部位をリセットし、記録${n}件を消しました。`],
  'np.undone_piece': [(p, n) => `${p} 부위를 초기화하고 기록 ${n}건을 지웠습니다.`, (p, n) => `Reset ${p} and cleared ${n} log entries.`, (p, n) => `${p}をリセットし、記録${n}件を消しました。`],
  'np.undone_lines': [p => `${p} 부위의 옵션을 비웠습니다.`, p => `Emptied the options on ${p}.`, p => `${p}のOPを空にしました。`],
  'np.undone_goals': [n => `목표 ${n}개를 지웠습니다.`, n => `Removed ${n} target(s).`, n => `目標${n}個を消しました。`],
  'np.undone_all': [n => `두 모드에 저장된 니케별 기록 ${n}개를 모두 지웠습니다.`, n => `Deleted all ${n} saved Nikke record(s) in both modes.`, n => `両モードに保存したニケ別の記録${n}個を全て消しました。`],
  'np.undone_seed': [x => `${x}의 네 부위를 계정 장비로 바꿨습니다. 목표와 기록은 그대로입니다.`, x => `Replaced all four pieces of ${x} with your account gear. Targets and log are unchanged.`, x => `${x}の4部位をアカウントの装備に置き換えました。目標と記録はそのままです。`],
  'np.undone_keep': [p => `${p}: 기존 효과를 유지했습니다.`, p => `${p}: kept the current effects.`, p => `${p}: 現在の効果を維持しました。`],
  'np.undone_accept': [p => `${p}: 변경 효과를 적용했습니다.`, p => `${p}: applied the new effects.`, p => `${p}: 変更後の効果を適用しました。`],
  'np.undone_first': [p => `${p}: 최초 개조 결과를 기록했습니다.`, p => `${p}: logged the first overload.`, p => `${p}: 初回オーバーロードの結果を記録しました。`],
  'np.undone_try': ['이번 시도와 비용을 기록에서 지웠습니다.', 'Removed this roll and its cost from the log.', '今回の試行と費用を記録から消しました。'],
  'np.undone_last': ['마지막 기록을 지우고 그 전 장비와 소모량으로 되돌렸습니다.', 'Removed the last entry and restored the gear and spending from before it.', '最後の記録を消し、その前の装備と消費量に戻しました。'],
  'np.seedPending': ['결과를 입력하지 않은 시도가 있어 장비를 바꾸지 않았습니다. 먼저 결과를 정하거나 취소하세요.', 'A roll is still waiting for its result, so the gear was not replaced. Settle or cancel it first.', '結果が未入力の試行があるため装備を置き換えていません。先に結果を決めるか取り消してください。'],
  'np.fromAcct': ['계정 장비로', 'Use account gear', 'アカウント装備に'],
  'np.fromAcctHint': ['불러온 계정 자료의 장비로 네 부위를 맞춥니다. 목표와 기록은 그대로 둡니다', 'Matches all four pieces to the imported account gear. Targets and log stay', '読み込んだアカウントの装備に4部位を合わせます。目標と記録はそのままです'],
  'np.dock': ['다음 행동', 'Next action', '次の行動'],
  'np.nextTag': ['다음', 'Next', '次'],
  'np.dockGoals': ['노릴 옵션을 목표에서 고르세요.', 'Pick the options you are after under Target.', '目標で狙うOPを選んでください。'],
  'np.dockTiles': ['부위마다 완료까지 드는 평균 비용이 적혀 있습니다.', 'Each piece shows its average cost to finish.', '部位ごとに完了までの平均費用を表示しています。'],
  'np.dockKinds': ['실행할 행동을 선택하세요.', 'Choose the action to roll.', '実行する行動を選択してください。'],
  'np.dockBest': [x => `${x} 선택 · 최저 비용`, x => `Pick ${x} · cheapest`, x => `${x}を選択 · 最小コスト`],
  'np.dockSee': ['부위 보기', 'See pieces', '部位を見る'],
  'np.dockPick': [x => `${x} 선택`, x => `Choose: ${x}`, x => `${x}を選択`],
  'np.retry': ['다시 계산', 'Try again', '再計算'],
  'np.pref': ['재화 우선순위', 'Prioritize', '節約優先'],
  'np.pref_mod': ['모듈 절약', 'Save modules', 'カスモ節約'],
  'np.pref_balanced': ['균형', 'Balanced', 'バランス'],
  'np.pref_key': ['락키 미사용', 'No lock keys', 'ロックキー不使用'],
  'np.prefHint_mod': ['락키 100개를 모듈 1개로 계산합니다 (λ 0.01).', 'Counts 100 keys as 1 module (λ 0.01).', 'ロックキー100個をカスモ1個として計算します（λ 0.01）。'],
  'np.prefHint_balanced': ['락키 10개를 모듈 1개로 계산합니다 (λ 0.1).', 'Counts 10 keys as 1 module (λ 0.1).', 'ロックキー10個をカスモ1個として計算します（λ 0.1）。'],
  'np.prefHint_key': ['락키를 쓰지 않는 경로만 계산합니다.', 'Only considers paths that use no lock keys.', 'ロックキーを使わない経路だけを計算します。'],
  'np.spent': ['재화 소모량', 'Spent', '消費量'],
  'np.mod': ['모듈', 'Modules', 'カスモ'],
  'np.key': ['락키', 'Lock keys', 'ロックキー'],
  'np.resetOf': [x => `${x} 소모량을 0으로`, x => `Reset ${x} spent to 0`, x => `${x}の消費を0に`],
  'np.remote': ['옵션작 설정', 'Roll settings', 'OP厳選設定'],
  'np.remoteMin': ['접기', 'Collapse', 'たたむ'],
  'np.remoteMax': ['펼치기', 'Expand', '開く'],
  'np.tries': [n => `${n}회 시도`, n => `${n} tries`, n => `${n}回`],

  'np.goals': ['목표', 'Target', '目標'],
  'np.goalsHint': [
    '네 부위를 합친 줄 수로 정합니다. 어느 부위·줄에 붙을지는 정하지 않아도 됩니다.',
    'Count lines across all four pieces. You don’t need to decide which piece or line gets what.',
    '4部位合計の本数で決めます。どの部位・段に付くかは決めなくて構いません。',
  ],
  'np.modeOpt': ['종류만', 'Type only', '種類のみ'],
  'np.modeLv': ['최소 단계', 'Min tier', '最低段階'],
  'np.modeTier': ['목표 단계', 'Exact tiers', '目標段階'],
  'np.modeOptHint': ['단계와 상관없이 옵션 종류만 봅니다.', 'Any tier counts. Only the option type matters.', '段階を問わず、OPの種類だけを見ます。'],
  'np.modeLvHint': ['모든 줄이 같은 최소 단계 이상이어야 합니다.', 'Every line must reach the same minimum tier.', '全ての段が同じ最低段階以上である必要があります。'],
  'np.modeTierHint': ['줄마다 단계를 따로 정합니다.', 'Set a tier for each line.', '段ごとに段階を指定します。'],
  'np.tierN': [n => `${n}번째`, n => `#${n}`, n => `${n}本目`],
  'np.noGoal': ['옵션을 고르면 줄 수와 단계를 정할 수 있습니다.', 'Pick an option to set its line count and tier.', 'OPを選ぶと、本数と段階を設定できます。'],
  'np.gearNoGoal': ['목표를 정하면 부위별 추천과 평균 비용이 표시됩니다.', 'Set a target to see a suggestion and average cost for each piece.', '目標を決めると、部位ごとのおすすめと平均費用が表示されます。'],
  'np.remove': ['목표에서 빼기', 'Remove', '目標から外す'],
  'np.prof': ['추천 옵션', 'Recommended lines', 'おすすめOP'],
  'np.profSrc': [d => `${d} 기준`, d => `as of ${d}`, d => `${d}時点`],
  'np.prof_rec': ['권장', 'Budget', '妥協'],
  'np.prof_end': ['종결', 'Endgame', '理想'],
  'np.profNone': ['이 니케의 추천 옵션 자료가 없습니다.', 'No suggestion for this Nikke yet.', 'このニケのおすすめOPはまだありません。'],
  'np.profFail': ['추천 옵션 자료를 불러오지 못했습니다.', 'Could not load the recommendations.', 'おすすめOPを読み込めませんでした。'],
  'np.profTbd': ['개별 검토 전 - 자동 목표 없음', 'Not reviewed yet - no auto target', '個別検討前 - 自動目標なし'],
  'np.profEmpty': ['-', '-', '-'],
  'np.profApply': ['목표로', 'Use', '目標に'],
  'np.profHelp': ['추천 옵션 표시 설명', 'How to read the recommendations', 'おすすめOPの見方'],
  'np.profApplyHint': [
    '[목표로]를 누르면 지금 목표를 그 안의 줄 수로 바꿉니다. 고르는 칸(점선)은 직접 정하세요.',
    '[Use] replaces the current target with these line counts. Pick the dashed ones yourself.',
    '[目標に]を押すと今の目標をこの案の本数に置き換えます。点線の枠は自分で選んでください。',
  ],
  'np.profHold': ['효과작 보류', 'No rerolls', '厳選不要'],
  'np.profHoldHint': [
    '유료 옵션 재설정을 시작하지 않는 중단선입니다. 개조·강화만 합니다.',
    'Stop line - convert and enhance only, no paid rerolls.',
    '有料のOP再設定はしない区切りです。オバロ化・強化のみ。',
  ],
  'np.profShots': [(o, n) => `${o} ${n}발`, (o, n) => `${o} ${n} shots`, (o, n) => `${o} ${n}発`],
  'np.profShotsHint': [
    '최종 장탄 수(실효값)입니다. 목표로 두면 기본 장탄수와의 차이를 실효값 목표로 넣습니다.',
    'Final magazine size (effective). Applied as an effective-ammo target over the base magazine.',
    '最終装弾数（実効値）です。目標にすると基本装弾数との差を実効値目標にします。',
  ],
  'np.profPickHint': [
    '여러 옵션 중에서 고르는 칸이라 목표에 자동으로 넣지 않습니다.',
    'A choice between options - not added to the target automatically.',
    '複数のOPから選ぶ枠なので目標には自動で入れません。',
  ],
  'np.profCapHint': [
    '이 옵션은 0줄이 목표입니다 (막탄 운용). 붙으면 지우는 쪽으로 판단하세요.',
    'Keep this at zero lines (last-bullet play).',
    'このOPは0本が目標です（ラスト弾運用）。',
  ],
  'np.profRest': [o => `잔여 ${o}`, o => `Flex: ${o}`, o => `余り枠 ${o}`],
  'np.profFree': ['자유', 'free', '自由'],
  'np.profAux': ['보조', 'Aux', '補助'],
  'np.profLink': ['근거 가이드', 'Source', '参考'],
  'np.role_dps': ['딜러 운용', 'As DPS', 'アタッカー運用'],
  'np.role_support': ['지원 운용', 'As support', 'サポート運用'],
  'np.role_gauge': ['수급이 밀릴 때', 'If burst gen is short', 'バースト回転が足りない時'],
  'np.role_cond': ['조건부', 'Conditional', '条件付き'],
  'np.profAsk': ['추천 옵션 적용', 'Use recommended lines', 'おすすめOPを適用'],
  'np.profAskTitle': [n => `${n} - 추천 옵션을 목표로 둘까요?`, n => `${n} - use the recommended lines as the target?`, n => `${n} - おすすめOPを目標にしますか？`],
  'np.profAskDesc': [
    '고른 안의 줄 수를 목표로 넣습니다. 점선 칸(크리·합 N·잔여)은 고르는 칸이라 직접 정하세요.',
    'The chosen set’s line counts become the target. Dashed items (Crit, pick-N, Flex) are choices - set them yourself.',
    '選んだ案の本数を目標にします。点線の枠（クリ・合計N・余り枠）は自分で選んでください。',
  ],
  'np.profKeep': ['그대로 두기', 'Keep as is', 'そのまま'],

  'np.lines': ['줄 수', 'Lines', '本数'],
  'np.minLv': ['최소', 'Min', '最低'],
  'np.byLines': ['줄 수', 'Lines', '本数'],
  'np.byEff': ['실효값', 'Effective', '実効値'],
  'np.effPct': ['정수 %', 'Whole %', '整数%'],
  'np.effTime': ['차지 시간', 'Charge time', 'チャージ時間'],
  'np.effMin': ['목표', 'At least', '目標'],
  'np.unitShots': ['발 증가', 'extra shots', '発増加'],
  // 실효값 뒤에 붙는 장탄 단위 (+9발)
  'np.shot': ['발', ' shots', '発'],
  'np.unitCs': ['× 0.01초 단축', '× 0.01 s cut', '× 0.01秒短縮'],
  'np.needAmmo': [
    '기본 장탄 자료가 없어 실효값을 계산할 수 없습니다. 니케를 먼저 고르세요.',
    'No base ammo data, so the effective value can’t be worked out. Pick a Nikke first.',
    '基本装弾数のデータがないため実効値を計算できません。先にニケを選んでください。',
  ],
  'np.needCharge': [
    '차지 시간 자료가 없어 실효값을 계산할 수 없습니다. 니케를 먼저 고르세요.',
    'No charge time data, so the effective value can’t be worked out. Pick a Nikke first.',
    'チャージ時間のデータがないため実効値を計算できません。先にニケを選んでください。',
  ],
  'np.pickLv': [n => `${n}번째 줄 목표 단계`, n => `Target tier for line #${n}`, n => `${n}本目の目標段階`],
  'np.effNone': ['아직 해당 옵션이 없습니다', 'None of this option yet', 'まだこのOPがありません'],
  'np.effShown': [x => `표시 합계 ${x}`, x => `displayed sum ${x}`, x => `表示合計 ${x}`],
  'np.keepFloor': [
    '이미 넘은 실효값을 깨는 결과는 적용하지 않음',
    'Never apply a result that drops a met effective-value target',
    '達成済みの実効値を割る結果は適用しない',
  ],

  'np.calc': ['계산', 'Calculate', '計算'],
  'np.calcHint': [
    '목표·장비·잠금을 다 정한 뒤 누르세요. 누르기 전에는 계산하지 않습니다.',
    'Press once targets, gear and locks are set. Nothing is calculated until then.',
    '目標・装備・ロックを決めてから押してください。押すまで計算しません。',
  ],
  'np.st_ready': ['계산 전', 'Not calculated yet', '未計算'],
  'np.st_stale': ['입력이 바뀜', 'Inputs changed', '入力が変更されました'],
  'np.tableStats': [
    (a, b) => `부위 표 ${a}개는 미리 계산한 정책을 받아 썼고, ${b}개는 직접 계산했습니다.`,
    (a, b) => `${a} piece tables came precomputed; ${b} were solved here.`,
    (a, b) => `部位表${a}個は事前計算を使用、${b}個はここで計算しました。`,
  ],
  'np.next': ['계산하기', 'Calculate', '計算する'],
  'np.computing': ['계산 중…', 'Computing…', '計算中…'],
  'np.computingLong': ['경로를 계산하는 중입니다. 목표가 많으면 몇 초 걸립니다.', 'Working out the path. A few seconds with many targets.', '経路を計算中です。目標が多いと数秒かかります。'],
  'np.st_err': ['계산 오류', 'Calculation error', '計算エラー'],
  'np.st_done': ['목표 완료', 'Target met', '目標達成'],
  'np.st_doneDesc': ['더 돌리지 않아도 됩니다. 보관용 잠금도 필요 없습니다.', 'No more rolls needed - and no need to lock anything for safekeeping.', 'これ以上回す必要はありません。保管用のロックも不要です。'],
  'np.st_impossible': ['도달할 수 없는 목표', 'Target can’t be reached', '到達できない目標'],
  'np.st_impossibleDesc': ['한 부위에 같은 옵션은 하나뿐이라 줄 수는 4까지입니다. 목표나 입력을 확인하세요.', 'A piece holds each option at most once, so 4 lines is the cap. Check the target or the inputs.', '1部位に同じOPは1つまでなので本数は最大4です。目標や入力を確認してください。'],

  'np.piece_0': ['머리', 'Head', '頭'],
  'np.piece_1': ['몸', 'Torso', '胴'],
  'np.piece_2': ['팔', 'Arm', '腕'],
  'np.piece_3': ['다리', 'Leg', '足'],
  'np.doFirst': [p => `${p} - 최초 개조`, p => `${p} - first overload`, p => `${p} - 初回オーバーロード`],
  'np.doChange': [(p, s) => `${p} - ${s} · 효과 변경`, (p, s) => `${p} - ${s} · change options`, (p, s) => `${p} - ${s}・効果変更`],
  'np.doReset': [(p, s) => `${p} - ${s} · 수치 재설정`, (p, s) => `${p} - ${s} · reroll values`, (p, s) => `${p} - ${s}・数値再設定`],
  'np.noProtect': ['잠금 없이', 'no locks', 'ロックなし'],
  'np.protOne': [(n, m) => `${n}번 줄 ${m}`, (n, m) => `line ${n} ${m}`, (n, m) => `${JA_SLOT(n)}を${m}`],
  'np.matKey': ['락키 보호', 'key-locked', 'キーロック'],
  'np.matPerm': ['영구 잠금 유지', 'kept locked', 'カスモロック維持'],
  'np.matPermNew': ['영구 잠금', 'perma-locked', 'カスモロック'],
  'np.unlockLines': [s => `${s}번 줄의 영구 잠금은 풉니다`, s => `Unlock line ${s}`, s => `${s}段のロックは解除`],
  'np.costSplit': [
    (r, m, k) => `매회 ${r}` + (m ? ` + 새 잠금 모듈 ${m}` : '') + (k ? ` + 락키 ${k}` : ''),
    (r, m, k) => `${r} per roll` + (m ? ` + ${m} for the new lock` : '') + (k ? ` + ${k} keys` : ''),
    (r, m, k) => `毎回${r}` + (m ? ` + 新規ロック${m}` : '') + (k ? ` + キー${k}` : ''),
  ],
  'np.estimated': ['추정 - 실행 화면 비용 확인', 'estimate - check the in-game cost', '推定 - 実行画面の費用を確認'],
  'np.why': ['이유', 'Why', '理由'],
  'np.whyText': [
    (p, s, m, n) => `${p}: ${s} 확보까지 평균 모듈 ~${m}. ` + (n > 1 ? `남은 ${n}개 부위 중 가장 적게 듭니다.` : '목표가 남은 부위는 여기뿐입니다.'),
    (p, s, m, n) => `${p} needs ~${m} modules on average for ${s}` + (n > 1 ? ` - the cheapest of the ${n} pieces left.` : ' - the only piece still short.'),
    (p, s, m, n) => `${p}で${s}を揃えるのに平均カスモ ~${m}。` + (n > 1 ? `残り${n}部位で最も安く終わります。` : '目標が残っているのはこの部位だけです。'),
  ],
  'np.guard': ['지키는 조건', 'Keeps', '維持する条件'],
  'np.outlookMean': ['완료까지 평균', 'Average to finish', '完了までの平均'],
  'np.goSim': ['실행', 'Roll', '実行'],
  'np.goReal': ['게임에서 실행 후 결과 입력', 'Roll in game, then enter the result', 'ゲームで実行して結果入力'],
  'np.prob_line1': ['1번 줄이 비어 있습니다', 'Line 1 is empty', '上段が空です'],
  'np.prob_tooMany': ['보호는 2줄까지', 'Lock at most 2 lines', 'ロックは2段まで'],
  'np.prob_nothing': ['수치를 바꿀 줄이 없습니다', 'No line left to reroll', '再設定できる段がありません'],
  'np.prob_calc': ['먼저 계산을 누르세요', 'Press Calculate first', '先に計算を押してください'],
  'np.alts': ['다른 안', 'Alternatives', '他の案'],
  'np.useThis': ['이 기준으로', 'Use this', 'これにする'],
  'np.altStop': ['중단', 'Stop', '中断'],
  'np.altStopDesc': [s => `지금 멈추면 남는 목표: ${s}`, s => `Stopping now leaves: ${s}`, s => `今止めた場合の残り: ${s}`],
  'np.scope': ['근거 범위 · 자세히', 'Scope & details', '根拠範囲・詳細'],
  'np.scopeText': [
    (pref, l) => `근사 추천 · 평균 소모 최소 · 재화 기준 ${pref} (λ ${l}). 부위 하나 안의 잠금·재설정은 정확히 풀고, 네 부위 배분·실효값 목표는 근사합니다. 니케 한 명만 계산하며, 피해량이 아니라 선택한 옵션 목표까지의 경로입니다.`,
    (pref, l) => `Approximate · lowest average cost · ${pref} (λ ${l}). Locks and rerolls within one piece are solved exactly; splitting across pieces and effective-value targets are approximated. One Nikke only, and it plans toward the options you chose - not damage.`,
    (pref, l) => `近似推奨・平均消費最小・${pref} (λ ${l})。1部位内のロック・再設定は厳密に解き、4部位の配分・実効値目標は近似です。ニケ1人のみで、ダメージではなく選んだOP目標までの経路です。`,
  ],
  'np.nothingHere': ['맡은 목표 없음', 'nothing assigned', '担当なし'],
  'np.goalMet': ['달성', 'met', '達成'],
  'np.goalShort': [n => `목표 단계 ${n}에 못 미침`, n => `below target tier ${n}`, n => `目標段階${n}に未達`],
  'np.pieceOk': ['완료', 'done', '完了'],
  'np.firstIncl': ['최초 개조 포함', 'incl. first overload', '初回OL含む'],
  'np.lineN': [n => `${n}번 줄`, n => `Line ${n}`, n => JA_SLOT(n)],

  'np.gear': ['오버로드 옵션', 'Overload options', 'オーバーロードOP'],
  'np.gearHint': [
    '줄을 누르면 옵션·단계를 고칩니다. 잠금은 모두 풀린 상태로 시작하니, 원래 영구 잠금이 걸려 있던 줄만 🔓 를 눌러 🔒 로 바꾸세요.',
    'Tap a line to edit its option and tier. Every line starts unlocked - tap 🔓 on any line that is already perma-locked in game.',
    '段をタップするとOP・段階を編集します。ロックは全て解除状態で始まるので、元からカスモロック済みの段だけ 🔓 を押して 🔒 にしてください。',
  ],
  'np.gearHintRun': [
    '자물쇠는 이번 실행의 잠금입니다. 누를 때마다 없음 → 영구 → 락키 순서로 바뀌고, 새로 거는 잠금 비용은 이번 실행 비용에 더해집니다.',
    'The lock buttons now set this roll’s locks: none → perma → key. New locks are added to this roll’s cost.',
    '錠前は今回の実行のロックです。押すたびに なし → カスモロック → キーロック と切り替わり、新しいロックの費用は今回の費用に加算されます。',
  ],
  'np.lockOwnedOn': ['원래 영구 잠금 - 누르면 해제', 'Already perma-locked - tap to clear', '元からロック済み - 押すと解除'],
  'np.lockOwnedOff': ['잠금 없음 - 원래 잠겨 있었다면 누르세요', 'Not locked - tap if it is already locked in game', 'ロックなし - 元からロック済みなら押す'],
  'np.lockRun_none': ['이번에 잠그지 않음 - 누르면 영구 잠금', 'Not locked this roll - tap for a perma-lock', '今回はロックなし - 押すとカスモロック'],
  'np.lockRun_held': ['영구 잠금 유지 (추가 비용 없음) - 누르면 락키로', 'Kept perma-lock (no extra cost) - tap for a key lock', 'カスモロック維持 (追加費用なし) - 押すとキーロック'],
  'np.lockRun_new': ['새 영구 잠금 (이번 비용에 포함) - 누르면 락키로', 'New perma-lock (added to this roll) - tap for a key lock', '新規カスモロック (今回の費用に含む) - 押すとキーロック'],
  'np.lockRun_key': ['락키 보호 (이번 비용에 포함) - 누르면 잠금 없음', 'Key lock (added to this roll) - tap to clear', 'キーロック (今回の費用に含む) - 押すと解除'],
  'np.manualOff': ['직접 설정', 'Set it myself', '手動設定'],
  'np.manualOn': ['추천으로 돌아가기', 'Back to suggestion', '推奨に戻る'],
  'np.manualHint': [
    '자물쇠를 누를 때마다 없음 → 영구 잠금 → 락키 순서로 바뀝니다. 추천과 다르게 해도 그대로 기록하고 그 상태에서 다시 계산합니다. Esc 로 추천으로 돌아갑니다.',
    'Each lock button cycles none → perma-lock → key lock. Going off-script is fine - it is logged and the plan is recomputed from there. Esc returns to the suggestion.',
    '錠前を押すたびに なし → カスモロック → キーロック と切り替わります。推奨と違っても記録し、その状態から再計算します。Escで推奨に戻ります。',
  ],
  'np.pick': ['이 부위', 'This piece', 'この部位'],
  'np.picked': ['선택됨', 'Selected', '選択中'],
  'np.kindChange': ['효과 변경', 'Change options', '効果変更'],
  'np.kindReset': ['수치 재설정', 'Reroll values', '数値再設定'],
  'np.overloaded': ['개조됨', 'Overloaded', 'OL済み'],
  'np.notOverloaded': ['아직 오버로드 개조 전입니다. 최초 개조는 모듈 1개, 붙는 옵션은 11단계 고정입니다.', 'Not overloaded yet. The first overload costs 1 module and its options land at tier 11.', 'まだオーバーロード前です。初回はカスモ1個、付くOPは11段階固定です。'],
  'np.empty': ['효과 미획득', 'No effect', '効果なし'],
  'np.matKeyS': ['락키', 'key', 'キー'],
  'np.matPermS': ['유지', 'keep', '維持'],
  'np.matPermNewS': ['영구', 'lock', 'ロック'],
  'np.unlockS': ['해제', 'unlock', '解除'],
  'np.option': ['옵션', 'Option', 'OP'],
  'np.level': ['단계', 'Tier', '段階'],
  'np.pickOpt': ['- 옵션 선택 -', '- pick option -', '- OPを選択 -'],
  'np.emptyOpt': ['- 빈칸 -', '- empty -', '- 空き -'],
  'np.set': ['저장', 'Save', '保存'],
  'np.cancel': ['취소', 'Cancel', 'キャンセル'],

  'np.resultTitle': ['결과', 'Result', '結果'],
  'np.paid': ['소모됨', 'spent', '消費済み'],
  'np.paidNote': [
    '비용은 실행할 때 이미 나갔습니다. 유지해도 돌려받지 못하고, 이번에 건 영구 잠금은 그대로 남습니다. 두 결과에서 줄을 골라 섞을 수는 없습니다.',
    'The cost was paid when you rolled. Keeping the old result doesn’t refund it, and any perma-lock you just bought stays. You can’t mix lines from the two results.',
    '費用は実行時に消費済みです。維持しても戻らず、今回かけたカスモロックは残ります。2つの結果から段を選んで混ぜることはできません。',
  ],
  'np.cur': ['현재 효과', 'Current effects', '現在の効果'],
  'np.new': ['변경 효과', 'New effects', '変更後の効果'],
  'np.none': ['효과 미획득', 'No effect', '効果なし'],
  'np.enterResult': ['게임에서 나온 결과', 'What the game gave you', 'ゲームで出た結果'],
  'np.confirmResult': ['이 결과로 비교', 'Compare with this', 'この結果で比較'],
  'np.err_dup': ['같은 부위에 같은 옵션이 둘', 'Same option twice on one piece', '同じ部位に同じOPが2つ'],
  'np.err_line1': ['1번 줄은 늘 붙습니다', 'Line 1 always rolls something', '上段は必ず付きます'],
  'np.err_locked': ['잠근 줄이 바뀌었습니다', 'A locked line changed', 'ロックした段が変わっています'],
  'np.err_resetType': ['수치 재설정은 옵션 종류·빈칸을 바꾸지 않습니다', 'A value reroll can’t change option types or fill gaps', '数値再設定はOP種類・空きを変えません'],
  'np.err_firstLv': ['최초 개조는 11단계 고정입니다', 'First overload is always tier 11', '初回OLは11段階固定です'],
  'np.comparing': ['남은 경로를 비교하는 중…', 'Comparing what’s left…', '残りの経路を比較中…'],
  'np.ifKeep': ['유지하면 남은 평균', 'Keep: still to spend', '維持した場合の残り'],
  'np.ifAccept': ['적용하면 남은 평균', 'Apply: still to spend', '適用した場合の残り'],
  'np.breaks': [s => `적용하면 이미 넘은 ${s} 목표가 깨집니다`, s => `Applying would break the ${s} target you already met`, s => `適用すると達成済みの${s}目標を割ります`],
  'np.delta': ['목표 변화', 'Target change', '目標の変化'],
  'np.keep': ['효과 유지', 'Keep', '効果維持'],
  'np.apply': ['변경 효과 적용', 'Apply new effects', '変更後を適用'],
  'np.whySameKeep': ['두 결과의 남은 비용이 같습니다. 바꿔서 얻는 이득이 없으므로 유지를 추천합니다.', 'Both leave the same cost. Nothing is gained by switching, so keeping is suggested.', '残りの費用はどちらも同じです。変更しても得がないため維持を推奨します。'],
  'np.whySameApply': ['두 결과의 남은 비용이 같고, 적용해도 낮아지는 옵션이 없습니다.', 'Both leave the same cost, and applying lowers no option.', '残りの費用はどちらも同じで、適用しても下がるOPはありません。'],
  'np.whyTie': ['완료까지의 비용이 같아 추천하지 않습니다. 아래 장점을 비교해 고르세요.', 'Both leave the same cost, so there is no suggestion. Compare the advantages below.', '完了までの費用が同じため推奨はありません。下の利点を比べて選んでください。'],
  'np.whyClose': [x => `완료까지의 비용 차이가 평균 모듈 ${x}개로 작아 추천하지 않습니다. 아래 장점을 비교해 고르세요.`, x => `The cost to finish differs by only ${x} modules on average, so there is no suggestion. Compare the advantages below.`, x => `完了までの費用の差が平均カスモ${x}個と小さいため推奨はありません。下の利点を比べて選んでください。`],
  'np.prosKeep': ['유지의 장점', 'If you keep', '維持の利点'],
  'np.prosApply': ['적용의 장점', 'If you apply', '適用の利点'],
  'np.prosCost': [x => `완료까지 평균 모듈 ${x}개 적음`, x => `${x} fewer modules on average to finish`, x => `完了まで平均カスモ${x}個少ない`],
  'np.prosNone': ['없음', 'None', 'なし'],
  'np.whyKeep': [x => `유지하는 쪽이 완료까지 평균 모듈 ${x}개만큼 적게 듭니다 (락키 환산 포함).`, x => `Keeping costs ${x} fewer modules on average to finish (keys converted).`, x => `維持のほうが完了まで平均カスモ${x}個分安く済みます (ロックキー換算込み)。`],
  'np.whyApply': [x => `적용하는 쪽이 완료까지 평균 모듈 ${x}개만큼 적게 듭니다 (락키 환산 포함).`, x => `Applying costs ${x} fewer modules on average to finish (keys converted).`, x => `適用のほうが完了まで平均カスモ${x}個分安く済みます (ロックキー換算込み)。`],
  'np.whyBreaks': ['적용하면 이미 채운 목표가 깨지므로 유지를 추천합니다.', 'Applying would break a target you already met, so keeping is suggested.', '適用すると達成済みの目標を割るため、維持を推奨します。'],
  'np.sameAsk': ['실행 전 값과 같습니다. 게임에서도 같은 결과가 나왔다면 한 번 더 누르세요.', 'This matches the values from before the roll. If the game really gave the same result, press again.', '実行前の値と同じです。ゲームでも同じ結果なら、もう一度押してください。'],
  'np.confirmSame': ['같은 결과로 기록', 'Log the same result', '同じ結果で記録'],
  'np.recommended': ['추천', 'suggested', '推奨'],
  'np.firstNoKeep': ['최초 개조는 결과를 고를 수 없습니다.', 'There is no keep option on a first overload.', '初回オーバーロードは結果を選べません。'],
  'np.firstOk': ['확인', 'OK', '確認'],
  'np.cancelTry': ['취소', 'Cancel', 'キャンセル'],
  'np.cancelTryHint': [
    '잘못 눌렀거나 잘못 입력했다면 취소하세요 - 이번 시도와 비용을 기록에서 지웁니다.',
    'Misclick or wrong input? Cancel removes this try and its cost from the log.',
    '誤操作・誤入力ならキャンセルしてください - 今回の試行と費用を記録から消します。',
  ],

  'np.log': ['시도 기록', 'Roll log', '試行記録'],
  'np.logEmpty': ['아직 기록이 없습니다.', 'Nothing logged yet.', 'まだ記録がありません。'],
  'np.choice_keep': ['유지', 'kept', '維持'],
  'np.choice_accept': ['적용', 'applied', '適用'],
  'np.pendingS': ['선택 전', 'pending', '選択前'],
  'np.againstAdvice': ['추천과 다름', 'against advice', '推奨と異なる'],
  'np.manualS': ['직접 설정', 'manual', '手動'],
  'np.undo': ['마지막 기록 정정', 'Correct last entry', '最後の記録を訂正'],
  'np.undoNote': [
    '여기 기록만 되돌립니다. 게임 안에서 쓴 재화·바뀐 장비는 돌아오지 않습니다.',
    'Only this log is rolled back - nothing comes back in the game.',
    'この記録だけを戻します。ゲーム内で使った資材や装備は戻りません。',
  ],
  'np.noNikke': ['니케 미선택', 'No Nikke selected', 'ニケ未選択'],
  'np.recFile': ['기록 파일', 'Record file', '記録ファイル'],
  'np.export': ['내보내기', 'Export', '書き出し'],
  'np.exportHint': ['두 모드에 저장된 니케별 기록을 파일로 저장합니다. 계정 자료는 넣지 않습니다', 'Saves the Nikke records of both modes to a file. Your account roster is not included', '両モードのニケ別記録をファイルに保存します。アカウントデータは含みません'],
  'np.import': ['불러오기', 'Import', '読み込み'],
  'np.importHint': ['내보낸 기록 파일을 지금 기록에 합칩니다', 'Merges an exported record file into your records', '書き出した記録ファイルを現在の記録に統合します'],
  'np.impTitle': ['기록 불러오기', 'Import records', '記録の読み込み'],
  'np.impAt': [d => `${d}에 내보낸 파일`, d => `Exported ${d}`, d => `${d}に書き出したファイル`],
  'np.impAsk': [n => `니케 ${n}명의 기록이 이미 있고 내용이 다릅니다. 어느 쪽을 남길지 고르세요.`, n => `${n} record(s) already exist with different contents. Choose which to keep.`, n => `${n}体分の記録がすでにあり、内容が異なります。どちらを残すか選んでください。`],
  'np.impRow': [(a, b) => `지금 ${a}회, 파일 ${b}회 시도`, (a, b) => `now ${a} tries, file ${b} tries`, (a, b) => `現在${a}回、ファイル${b}回`],
  'np.impMore': [n => `그 밖에 ${n}개`, n => `and ${n} more`, n => `ほか${n}件`],
  'np.impMine': ['지금 기록 유지', 'Keep current records', '現在の記録を残す'],
  'np.impMineHint': [(n, a) => `겹치는 기록 ${n}개는 그대로 두고 새 기록 ${a}개만 추가합니다.`, (n, a) => `Leaves the ${n} overlapping record(s) as they are and adds ${a} new one(s).`, (n, a) => `重なる記録${n}件はそのまま残し、新しい記録${a}件だけを追加します。`],
  'np.impFile': ['파일의 기록으로 바꾸기', 'Replace with the file', 'ファイルの記録に置き換える'],
  'np.impFileHint': [(n, a) => `겹치는 기록 ${n}개를 파일 내용으로 바꾸고 새 기록 ${a}개를 추가합니다.`, (n, a) => `Replaces the ${n} overlapping record(s) and adds ${a} new one(s).`, (n, a) => `重なる記録${n}件をファイルの内容に置き換え、新しい記録${a}件を追加します。`],
  'np.impDone': [n => `기록 ${n}개를 불러왔습니다.`, n => `Imported ${n} record(s).`, n => `記録${n}件を読み込みました。`],
  'np.impSkipped': [n => `읽을 수 없거나 빈 기록 ${n}개는 제외했습니다.`, n => `Skipped ${n} unreadable or empty record(s).`, n => `読み込めない記録や空の記録${n}件は除きました。`],
  'np.impSame': ['파일의 기록이 지금 기록과 같습니다. 바뀐 내용은 없습니다.', 'The file matches your current records. Nothing changed.', 'ファイルの記録は現在の記録と同じです。変更はありません。'],
  'np.impBad_read': ['파일을 읽지 못했습니다. 내보낸 기록 파일(.json)이 맞는지 확인하세요.', 'The file could not be read. Check that it is an exported record file (.json).', 'ファイルを読み込めませんでした。書き出した記録ファイル(.json)か確認してください。'],
  'np.impBad_kind': ['옵션작 기록 파일이 아닙니다. 계정 자료 파일은 전투력 계산기 탭에서 불러오세요.', 'This is not a record file. Load an account roster in the CP calculator tab.', 'OP厳選の記録ファイルではありません。アカウントデータは戦闘力計算機タブで読み込んでください。'],
  'np.impBad_newer': ['더 새로운 형식의 파일입니다. 페이지를 새로고침한 뒤 다시 불러오세요.', 'This file uses a newer format. Reload the page and import again.', 'より新しい形式のファイルです。ページを再読み込みしてからもう一度読み込んでください。'],
  'np.impBad_empty': ['파일에 불러올 기록이 없습니다.', 'The file has no records to import.', 'ファイルに読み込める記録がありません。'],
  'np.impBad_big': ['20MB 가 넘는 파일은 읽지 않습니다. 내보낸 기록 파일이 맞는지 확인하세요.', 'Files over 20 MB are not read. Check that it is an exported record file.', '20MBを超えるファイルは読み込みません。書き出した記録ファイルか確認してください。'],
  'np.wipe': ['기록 지우기', 'Clear records', '記録を消す'],
  'np.wipeRun': ['소모량과 시도 기록 지우기', 'Clear spending and rolls', '消費量と試行記録を消す'],
  'np.wipeRunHint': ['이 니케의 모듈, 락키 소모량과 시도 횟수를 0으로 되돌립니다. 장비와 목표는 그대로입니다.', 'Sets this Nikke’s modules, lock keys and tries to 0. Gear and targets stay.', 'このニケのカスモ・ロックキー消費量と試行回数を0に戻します。装備と目標はそのままです。'],
  'np.wipeGear': ['네 부위 비우기', 'Empty all four pieces', '4部位を空にする'],
  'np.wipeGearHint': ['이 니케의 네 부위를 개조 전으로 되돌리고 소모량과 시도 기록을 지웁니다.', 'Puts this Nikke’s four pieces back to not overloaded and clears spending and rolls.', 'このニケの4部位をOL前に戻し、消費量と試行記録を消します。'],
  'np.wipeAll': ['모든 니케 기록 지우기', 'Delete every Nikke’s records', '全ニケの記録を消す'],
  'np.wipeAllHint': ['실전 기록과 시뮬레이션에 저장된 모든 니케의 장비, 목표, 소모량, 시도 기록을 지웁니다.', 'Deletes the gear, targets, spending and rolls of every Nikke in both modes.', '実戦記録とシミュレーションに保存した全ニケの装備・目標・消費量・試行記録を消します。'],
  'np.clearGoals': ['목표 비우기', 'Clear targets', '目標を空にする'],
  'np.restoreAll': ['네 부위 처음 상태로', 'All four back to start', '4部位を最初の状態に'],
  'np.restoreOf': [p => `${p} 처음 상태로`, p => `${p} back to start`, p => `${p}を最初の状態に`],
  'np.restoreHint': ['네 부위를 첫 실행 전 상태로 되돌리고 소모량과 기록을 지웁니다', 'Puts all four pieces back to how they were before the first roll and clears spending and the log', '4部位を初回実行前の状態に戻し、消費量と記録を消します'],
  'np.restorePieceHint': ['이 부위만 첫 실행 전 상태로 되돌리고 이 부위의 소모량과 기록을 뺍니다', 'Puts this piece back to how it was before the first roll and removes its spending and log entries', 'この部位だけ初回実行前の状態に戻し、この部位の消費量と記録を除きます'],
  'np.clearGoalsHint': ['목표를 모두 지웁니다', 'Removes every target', '目標を全て消します'],

  'np.scopeAll': ['전체 부위 최적화', 'All four pieces', '全部位を最適化'],
  'np.scopePiece': ['선택한 부위만 최적화', 'Selected piece only', '選択部位のみ最適化'],
  'np.scopeAllHint': ['목표를 네 부위에 나누어 전체 기대 비용이 가장 작은 배분으로 계산합니다.', 'Splits the targets over the four pieces so the total expected cost is lowest.', '目標を4部位に分け、合計の期待コストが最小になる配分で計算します。'],
  'np.scopePieceHint': ['고른 부위의 목표를 직접 정하고 그 부위만 계산합니다. 기본값은 전체 배분 결과입니다.', 'You set the target of the piece you pick and only that piece is worked out. It starts from the overall split.', '選んだ部位の目標を自分で決め、その部位だけ計算します。初期値は全体配分の結果です。'],
  'np.askScopeTitle': ['최적화 범위 선택', 'Choose what to optimise', '最適化範囲の選択'],
  'np.askScopeDesc': ['어느 쪽이든 작업할 부위는 직접 고릅니다. 범위는 계산한 뒤에도 바꿀 수 있습니다.', 'Either way you pick the piece to work on. You can switch this after calculating.', 'どちらでも作業する部位は自分で選びます。範囲は計算後も変更できます。'],
  'np.badgeCheapest': ['최저 비용', 'Cheapest', '最小コスト'],
  'np.notOlS': ['개조 전', 'Not overloaded', 'OL前'],
  'np.triesAvg': [n => `평균 ${n}회`, n => `avg ${n} rolls`, n => `平均${n}回`],
  'np.timesN': [n => `${n}회`, n => `${n}`, n => `${n}回`],
  'np.totalMean': ['전체 완료까지 평균', 'Average to finish everything', '全体完了までの平均'],
  'np.tileHint': ['작업할 부위를 선택하세요.', 'Select the piece to work on.', '作業する部位を選択してください。'],
  'np.panel': ['개조 장비 효과', 'Overload effects', 'オーバーロード効果'],
  'np.panelNone': ['부위를 선택하면 효과, 잠금, 판단 근거가 표시됩니다.', 'Select a piece to see its effects, locks and the numbers behind the suggestion.', '部位を選択すると、効果・ロック・判断根拠が表示されます。'],
  'np.roundInfo': [(n, c) => `이 부위 ${n}회 시도 · 직전: ${c}`, (n, c) => `${n} rolls on this piece · last: ${c}`, (n, c) => `この部位 ${n}回・直前: ${c}`],
  'np.pieceGoal': ['이 부위 목표', 'Target for this piece', 'この部位の目標'],
  'np.pieceGoalAuto': ['전체 배분 결과', 'from the overall split', '全体配分の結果'],
  'np.pieceGoalCustom': ['직접 지정', 'set by you', '手動指定'],
  'np.pgEdit': ['수정', 'Edit', '編集'],
  'np.pgDone': ['닫기', 'Close', '閉じる'],
  'np.pgAdd': ['+ 목표 추가', '+ Add target', '+ 目標を追加'],
  'np.pgRequired': ['필수', 'Required', '必須'],
  'np.pgOptional': ['선택', 'Optional', '選択'],
  'np.pgNeed': ['선택 목표 최소 충족 개수', 'Optional targets needed', '選択目標の最低達成数'],
  'np.pgNeedS': [n => `선택 ${n}개 이상`, n => `${n}+ optional`, n => `選択${n}個以上`],
  'np.pgSlow': ['11단계 이상의 3필 또는 2필2선 조합이 아닌 경우 사용 기기에서 직접 계산합니다. Apple M4 기준으로 목표 3개 이하는 약 1초, 4개는 최대 약 30초, 5개는 약 70초, 6개는 약 90초가 걸리며, 사용 환경에 따라 달라집니다.', 'Unless every target is level 11 or higher and the set is 3 required or 2 required + 2 optional, it is solved on your device. On an Apple M4: about 1 s for up to 3 targets, up to about 30 s for 4, about 70 s for 5, about 90 s for 6. Times vary with your device.', '11段階以上の「必須3」または「必須2+選択2」の組み合わせ以外は、ご利用の端末で直接計算します。Apple M4 基準で目標3個以下は約1秒、4個は最大約30秒、5個は約70秒、6個は約90秒かかり、ご利用の環境によって変わります。'],
  'np.pgReset': ['배분값으로 되돌리기', 'Back to the split', '配分値に戻す'],
  'np.pieceDone': ['이 부위 목표 완료', 'This piece is done', 'この部位は完了'],
  'np.pieceDoneDesc': ['다른 부위를 선택하세요.', 'Select another piece.', '他の部位を選択してください。'],
  'np.lockS_none': ['잠금 없음', 'No lock', 'ロックなし'],
  'np.lockS_held': ['모듈 잠금 유지', 'Module lock kept', 'カスモロック維持'],
  'np.lockS_new': ['모듈 잠금', 'Module lock', 'カスモロック'],
  'np.lockS_key': ['락키 잠금', 'Key lock', 'キーロック'],
  'np.recLock': ['추천: 모듈 잠금', 'Suggested: module lock', '推奨: カスモロック'],
  'np.recKey': ['추천: 락키 잠금', 'Suggested: key lock', '推奨: キーロック'],
  'np.recOpen': ['추천: 잠금 없음', 'Suggested: no lock', '推奨: ロックなし'],
  'np.editLine': ['장비 값 수정', 'Edit this line', '装備値を編集'],
  'np.heldAlready': ['게임에서 이미 모듈로 잠근 줄 (추가 비용 없음)', 'Already module-locked in game (no extra cost)', 'ゲーム内で既にカスモロック済み (追加費用なし)'],
  'np.kindFirst': ['최초 개조', 'First overload', '初回オーバーロード'],
  'np.followRec': ['추천대로 맞추기', 'Match the suggestion', '推奨に合わせる'],
  'np.recMoved': ['추천 행동이 바뀌었습니다. 확인하고 다시 선택하세요.', 'The suggestion changed. Check it and choose again.', '推奨が変わりました。確認して選び直してください。'],
  'np.basis': ['판단 근거', 'The numbers', '判断根拠'],
  'np.colAct': ['행동', 'Action', '行動'],
  'np.colCost': ['이번 비용', 'This roll', '今回の費用'],
  'np.colGoal': ['이번에 목표 완성', 'Done this roll', '今回で完成'],
  'np.colBetter': ['적용이 유리한 결과', 'Worth applying', '適用が有利'],
  'np.colRemain': ['완료까지 평균', 'Average to finish', '完了までの平均'],
  'np.colTries': ['평균 시행', 'Average rolls', '平均試行'],
  'np.notEvaluated': ['기대값 계산 대상 아님 (목표가 아닌 줄을 잠금)', 'Not evaluated (a non-target line is locked)', '期待値の計算対象外 (目標外の段をロック)'],
  'np.chkJunkLock': [n => `${n}번 줄은 이 부위의 목표가 아닌데 잠겨 있습니다.`, n => `Line ${n} is locked but is not a target of this piece.`, n => `${JA_SLOT(n)}は目標外ですがロックされています。`],
  'np.chkShortLock': [(n, a, b) => `${n}번 줄은 ${a}단계로 목표(${b} 이상)에 못 미치는데 잠겨 있습니다. 잠근 채로는 단계가 바뀌지 않습니다.`, (n, a, b) => `Line ${n} is locked at tier ${a}, below its target (${b}+). It will not change while locked.`, (n, a, b) => `${JA_SLOT(n)}は${a}段階で目標(${b}以上)に届いていませんがロックされています。ロック中は変わりません。`],
  'np.sim': ['모듈 분포와 주요 상황', 'Module spread and common situations', 'カスモ分布と主な状況'],
  'np.simRun': ['3,000회 시뮬레이션', 'Simulate 3,000 runs', '3,000回シミュレーション'],
  'np.simHint': ['추천대로 끝까지 진행했을 때의 평균, 중앙값, 누적 90% 모듈과 자주 만나는 상황별 행동을 계산합니다.', 'Works out the average, median and 90th-percentile modules when following the suggestion to the end, plus the action for the situations you meet most.', '推奨どおり最後まで進めた場合の平均・中央値・累積90%のカスモと、よく出る状況ごとの行動を計算します。'],
  'np.simMean': ['평균 모듈', 'Average', '平均'],
  'np.simMedian': ['중앙값 모듈', 'Median', '中央値'],
  'np.simP90': ['누적 90% 모듈', '90% finish within', '累積90%'],
  'np.simKeys': ['평균 락키', 'Avg lock keys', '平均ロックキー'],
  'np.simJunk': ['목표 외', 'non-target', '目標外'],
  'np.simVisits': ['평균 방문', 'Avg visits', '平均訪問'],
  'np.simNote': [n => `지금 상태에서 추천 행동만 따라 ${n}회 진행한 결과입니다. 옵션 옆 숫자는 단계 범위이고, 초록색은 목표를 채운 줄입니다.`, n => `${n} runs from the current state, always following the suggestion. Numbers after an option are its tier range; green lines meet the target.`, n => `現在の状態から推奨のみに従って${n}回進めた結果です。OPの横の数字は段階の範囲、緑は目標を満たした段です。`],
  'np.naReset': ['목표 단계에 못 미친 줄이 없어 계산하지 않음', 'Not evaluated (no target line is below its tier)', '目標段階に届いていない段がないため計算対象外'],
  'np.basisNote': ['추천은 이 부위 완료까지 기대 비용이 가장 작은 행동입니다. 재화 우선순위:', 'The suggestion is the action with the lowest expected cost to finish this piece. Save which:', '推奨はこの部位の完了までの期待コストが最小の行動です。節約優先:'],
  'np.remainAfter': ['남은 평균', 'left', '残り平均'],

  /* 특특요 탭 (intercept.js 에서 ctx.t 로 받아 쓴다) */
  'ic.loading': ['수급량 표를 불러오는 중…', 'Loading drop-rate tables…', '排出率表を読み込み中…'],

  'ic.conditions': ['조건', 'Conditions', '条件'],
  'ic.mode': ['진입 모드', 'Boss', '進入モード'],
  'ic.modeModule': ['모듈 (크라켄)', 'Modules (Kraken)', 'カスモ (クラーケン)'],
  'ic.modeModuleFull': [
    '크라켄에서는 모듈 랜덤박스가 나옵니다',
    'Kraken drops the module random box',
    'クラーケンではカスタムモジュールのランダムボックスが出ます',
  ],
  'ic.modeEquip': ['기업장비 (그 외)', 'Gear (other bosses)', '企業装備 (その他)'],
  'ic.modeEquipFull': [
    '크라켄을 뺀 나머지 보스에서는 기업장비 랜덤박스가 나옵니다',
    'Every boss except Kraken drops the manufacturer-gear box',
    'クラーケン以外のボスでは企業装備ランダムボックスが出ます',
  ],
  'ic.burst': ['풀버스트 이벤트', 'Full Burst event', 'フルバーストデイ'],
  'ic.burstOff': ['평상시', 'Normal day', '通常日'],
  'ic.burstOn': ['적용일', 'Event day', '適用日'],
  'ic.sync': ['싱크로 부스트', 'Synchro Boost', 'シンクロブースト'],
  'ic.syncBelow': [lv => `${lv} 미만`, lv => `Below ${lv}`, lv => `${lv}未満`],
  'ic.syncAt': [lv => `${lv} 이상`, lv => `${lv}+`, lv => `${lv}以上`],
  'ic.syncAtFull': [
    (lv, n) => `싱크로 디바이스 ${lv}레벨 - 요격전 부스트 ${n}단계, 요격 횟수 +${n}`,
    (lv, n) => `Synchro Device Lv. ${lv} - Interception Boost ${n}, +${n} interception entries`,
    (lv, n) => `シンクロデバイス Lv.${lv} - 迎撃戦ブースト${n}段階、迎撃回数 +${n}`,
  ],
  'ic.step': ['단계', 'Step', '段階'],
  'ic.gamesNote': [
    (e, g) => `하루 진입 ${e}회 · 게임 ${g}회. 진입 횟수는 기본 3회이고, 싱크로 부스트(싱크로 디바이스 400·600레벨)마다 1회씩 늘어납니다. 풀버스트 이벤트는 정해진 날에만 적용되며, 그날은 진입 1회가 2게임이 됩니다.`,
    (e, g) => `${e} entries a day → ${g} games. The base 3 entries go up by one at each Synchro Boost (Synchro Device Lv. 400 and 600). Full Burst is not something you switch on - it applies on event days, and those days give 2 games per entry.`,
    (e, g) => `1日${e}回進入・${g}ゲーム。進入回数は基本3回に、シンクロブースト（シンクロデバイス Lv.400・600）ごとに1回ずつ増えます。フルバーストデイは決まった日にだけ適用され、その日は進入1回が2ゲームになります。`,
  ],

  'ic.view': ['보기', 'View', '表示'],
  'ic.axis': ['확률 종류', 'Probability', '確率の種類'],
  'ic.axisPmf': ['정확히 k개', 'Exactly k', 'ちょうどk個'],
  'ic.axisCum': ['k개 이상', 'k or more', 'k個以上'],
  'ic.withPieces': ['모듈피스 확정분 포함', 'Include guaranteed pieces', 'ピース確定分を含む'],
  'ic.withPiecesHint': [
    '모듈피스는 매 게임 확정으로 들어옵니다. 켜면 피스 100개마다 완성되는 모듈 수만큼 분포가 오른쪽으로 옮겨져, 하루에 실제로 늘어나는 모듈 총 개수를 보여 줍니다. 남는 피스가 다음날로 이월되는 것은 반영하지 않습니다.',
    'Module pieces are guaranteed, not rolled. Turning this on shifts the whole distribution right by the modules those pieces complete, giving the total modules gained in a day. Leftover pieces carrying into the next day are not modelled.',
    'カスタムモジュールピースは毎ゲーム確定で入ります。オンにするとピース100個ごとに完成する分だけ分布が右にずれ、1日に実際に増える総数を示します。余ったピースの翌日繰り越しは考慮しません。',
  ],

  'ic.about': ['이 표에 대해', 'About', 'この表について'],
  'ic.aboutModel': [
    '모듈 모드는 게임 1회 분포를 게임 수만큼 합성곱한 값이고, 장비 모드는 이항분포 B(게임 수, 장비박스 출현율)입니다. 둘 다 근사가 아니라 정확한 값입니다.',
    'Module mode is the exact distribution - one game convolved with itself once per game. Gear mode is the binomial B(games, gear-box rate). Neither is an approximation.',
    'カスモモードは1ゲーム分布をゲーム数だけ畳み込んだ値、装備モードは二項分布 B(ゲーム数, 装備箱出現率) です。どちらも近似ではなく厳密値です。',
  ],
  'ic.aboutSource': [
    '3.5주년 이전과 이후의 수급량 표에서 바로 계산합니다.',
    'Computed on the fly from the two drop-rate tables (pre / post 3.5th anniversary).',
    '3.5周年以前と以降の排出率表から直接計算します。',
  ],

  'ic.pre': ['3.5주년 이전', 'Pre-3.5th', '3.5周年以前'],
  'ic.post': ['3.5주년 이후', 'Post-3.5th', '3.5周年以降'],
  'ic.delta': ['변화', 'Change', '変化'],
  'ic.deltaPp': ['차이 (%p)', 'Diff (pp)', '差 (%p)'],
  'ic.ratio': ['배율', 'Ratio', '倍率'],
  'ic.item': ['항목', 'Item', '項目'],
  'ic.shape': ['분포', 'Shape', '分布'],

  'ic.syncFrom': [
    lv => `불러온 계정의 싱크로 레벨 ${lv}에 맞췄습니다.`,
    lv => `Set from your account's Synchro level (${lv}).`,
    lv => `読み込んだアカウントのシンクロレベル ${lv} に合わせました。`,
  ],
  'ic.todayModule': ['하루 예상 모듈', 'Expected modules a day', '1日の予想カスモ'],
  'ic.todayModuleSub': [
    (s, g, box, pc) => `${s}단계 · 하루 ${g}게임. 랜덤박스 ${box}개 + 모듈피스로 만드는 ${pc}개`,
    (s, g, box, pc) => `Step ${s}, ${g} games a day. ${box} from random boxes + ${pc} from module pieces`,
    (s, g, box, pc) => `${s}段階・1日${g}ゲーム。ランダムボックス ${box}個 + ピースで作る ${pc}個`,
  ],
  'ic.todayEquip': ['하루 예상 기업장비 박스', 'Expected gear boxes a day', '1日の予想企業装備箱'],
  'ic.todayEquipSub': [
    (s, g, mon) => `${s}단계 · 하루 ${g}게임. 30일이면 ${mon}개`,
    (s, g, mon) => `Step ${s}, ${g} games a day. ${mon} over 30 days`,
    (s, g, mon) => `${s}段階・1日${g}ゲーム。30日で${mon}個`,
  ],

  'ic.summary': ['3.5주년 전후 비교', 'Before vs after the 3.5th', '3.5周年の前後比較'],
  'ic.summaryModule': [
    (s, g) => `${s}단계 · 하루 ${g}게임 기준으로 크라켄에서 하루에 나오는 모듈입니다.`,
    (s, g) => `Step ${s}, ${g} games a day - modules from Kraken in one day.`,
    (s, g) => `${s}段階・1日${g}ゲーム。クラーケンから1日に出るカスタムモジュールです。`,
  ],
  'ic.summaryEquip': [
    (s, g) => `${s}단계 · 하루 ${g}게임 기준으로 크라켄을 뺀 보스에서 하루에 나오는 기업장비 박스입니다.`,
    (s, g) => `Step ${s}, ${g} games a day - gear boxes from the non-Kraken bosses in one day.`,
    (s, g) => `${s}段階・1日${g}ゲーム。クラーケン以外のボスから1日に出る企業装備箱です。`,
  ],
  'ic.mean': ['하루 기대값 E[X]', 'Daily mean E[X]', '1日期待値 E[X]'],
  'ic.sd': ['표준편차 σ', 'Std. dev. σ', '標準偏差 σ'],
  'ic.piecesTotal': ['하루 모듈피스', 'Pieces a day', '1日のピース'],
  'ic.totalModules': ['하루 총 완성 모듈', 'Total modules a day', '1日の完成カスモ'],
  'ic.eachKind': ['노리는 1종 기대값', 'One specific piece', '狙った1種の期待値'],
  'ic.perMonth': ['30일 누적 기대값', 'Over 30 days', '30日累計'],
  'ic.piecesNote': [
    (ad, al, bd, bl, per) => `모듈피스 ${per}개로 모듈 1개를 만듭니다. 이전 ${ad}개(+${al}피스 남음), 이후 ${bd}개(+${bl}피스 남음)입니다. 확정으로 들어오는 몫이라 아래 분포에는 넣지 않습니다.`,
    (ad, al, bd, bl, per) => `Every ${per} pieces complete one module - pre ${ad} (+${al} left over), post ${bd} (+${bl} left over). That part is guaranteed, so it is not part of the distribution below.`,
    (ad, al, bd, bl, per) => `ピース${per}個でモジュール1個になります。以前 ${ad}個(+${al}余り)、以降 ${bd}個(+${bl}余り)です。確定分なので下の分布には含みません。`,
  ],
  'ic.eachNote': [
    n => `장비 랜덤박스에서 나오는 종류는 ${n}가지(4부위 × 5기업)이고 확률은 모두 같습니다.`,
    n => `The gear box rolls one of ${n} kinds (4 slots × 5 manufacturers), all equally likely.`,
    n => `装備箱から出る種類は${n}通り（4部位×5企業）で、確率はすべて同じです。`,
  ],

  'ic.params': [s => `${s}단계 수급량`, s => `Step ${s} drop rates`, s => `${s}段階の排出率`],
  'ic.paramsHint': [
    '아래 분포는 모두 이 값으로 계산합니다.',
    'Everything below is derived from these values.',
    '以下の分布はすべてこの値から計算します。',
  ],
  'ic.paramsFoot': [
    '흐린 줄은 지금 보고 있는 모드에서 쓰지 않는 값입니다.',
    'Dimmed rows are not used by the mode you are viewing.',
    '薄い行は今のモードでは使わない値です。',
  ],
  'ic.pPieces': ['모듈피스 / 게임', 'Module pieces / game', 'ピース / ゲーム'],
  'ic.pBox': ['모듈박스 출현율 (%)', 'Module box rate (%)', 'カスモ箱 出現率 (%)'],
  'ic.pP1': ['박스에서 1개 (%)', '1 module from box (%)', '箱から1個 (%)'],
  'ic.pP2': ['박스에서 2개 (%)', '2 modules from box (%)', '箱から2個 (%)'],
  'ic.pP3': ['박스에서 3개 (%)', '3 modules from box (%)', '箱から3個 (%)'],
  'ic.pEquip': ['장비박스 출현율 (%)', 'Gear box rate (%)', '装備箱 出現率 (%)'],

  'ic.distPmf': ['일일 획득 확률 분포', 'Daily distribution', '1日の獲得確率分布'],
  'ic.distCum': ['일일 누적 확률 분포', 'Daily cumulative distribution', '1日の累積確率分布'],
  'ic.distPmfHint': [
    u => `하루에 ${u} 정확히 k개 얻을 확률(%)입니다.`,
    u => `Chance (%) of getting exactly k ${u} in a day.`,
    u => `1日にちょうどk個の${u}を得る確率(%)です。`,
  ],
  'ic.distCumHint': [
    u => `하루에 ${u} k개 이상 얻을 확률(%)입니다. 최소 몇 개가 나오는지 볼 때 씁니다.`,
    u => `Chance (%) of getting at least k ${u} in a day - use this to read "at least N".`,
    u => `1日にk個以上の${u}を得る確率(%)です。最低何個出るかを見るときに使います。`,
  ],
  /* 한국어는 목적격 조사까지 붙여 둔다 (모듈'을' / 장비 박스'를') */
  'ic.unitModule': ['모듈을', 'modules', 'カスモ'],
  'ic.unitEquip': ['장비 박스를', 'gear boxes', '装備箱'],
  'ic.k': ['획득 수 k', 'Count k', '獲得数 k'],
  'ic.kAtLeast': ['k개 이상', 'k or more', 'k個以上'],

  'ic.bySteps': ['단계별 기대값', 'Mean by step', '段階別の期待値'],
  'ic.byStepsHint': [
    '지금 조건에서 단계만 바꿨을 때의 하루 기대값입니다. 단계 숫자를 누르면 그 단계로 바뀝니다.',
    'Daily mean at every step under the current settings. Click a step number to switch to it.',
    '今の条件のまま段階だけ変えた1日期待値です。段階の数字を押すとその段階に切り替わります。',
  ],

  /* 싱크로 레벨 상한 (synccap.js 에서 ctx.t 로 받아 쓴다) */
  'sc.title': ['일자별 싱크로 레벨 상한치', 'Synchro level cap by date', '日付別シンクロレベル上限'],
  'sc.date': ['기준일', 'Date', '基準日'],
  'sc.count': ['니케 수', 'Nikkes', 'ニケ数'],
  'sc.break': ['돌파', 'Break', '凸'],
  'sc.mult': ['배수', 'Mult.', '倍率'],
  'sc.add': ['증가량', 'Added', '増加量'],
  'sc.addFull': [
    '싱크로 최대렙 증가량', 'Synchro max level added', 'シンクロ最大レベル増加量',
  ],
  'sc.subtotal': ['소계', 'Subtotal', '小計'],
  'sc.addTotal': ['증가량계', 'Total added', '増加量計'],
  'sc.base': [
    '니케가 도달 가능한 최대 레벨', 'Max level a Nikke can reach', 'ニケが到達可能な最大レベル',
  ],
  'sc.total': ['합계', 'Total', '合計'],
  'sc.show': ['계산 내역', 'Breakdown', '計算の内訳'],
  /* 카드가 좁아 설명은 제목 hover 로 뺀다 */
  'sc.how': [
    (b, s) => `기준일까지 출시된 니케를 등급별로 세어 «니케 수 × (1 + 돌파 × ${s})» 를 더하고, 여기에 니케 최대 레벨 ${b}을 더한 값입니다. 돌파와 배수는 게임에서 고정된 값입니다.`,
    (b, s) => `Counts Nikkes released on or before the date, adds «count × (1 + limit break × ${s})» per rarity, plus the Nikke level cap of ${b}. Limit break and multiplier are fixed game constants.`,
    (b, s) => `基準日までに実装されたニケを等級別に数え、«ニケ数 × (1 + 凸 × ${s})» を足し、ニケ最大レベル ${b} を加えた値です。限界突破と倍率はゲーム内で固定された値です。`,
  ],
  'sc.unknown': [
    n => `출시일이 없는 ${n}명은 세지 않았습니다.`,
    n => `${n} Nikke(s) without a release date are not counted.`,
    n => `実装日が不明な${n}体は数えていません。`,
  ],

  'ui.loading': ['데이터를 불러오는 중…', 'Loading data…', 'データを読み込み中…'],
  'ui.reset': ['필터 초기화', 'Reset filters', '絞り込みクリア'],
  /* 메카미(딜 시뮬레이터)로 가는 링크. */
  'ui.mekami': ['메카미 - 스쿼드 DPS 시뮬레이터', 'Mekami - squad DPS simulator',
                'メカミ - スクワッドDPSシミュレータ'],
  'ui.theme': ['테마 전환', 'Toggle theme', 'テーマ切替'],
  'ui.unsaved_full': [
    '브라우저 저장 공간이 부족해 최근 변경을 저장하지 못했습니다. 이 탭을 닫거나 새로고침하면 사라집니다. 옵션작 탭에서 쓰지 않는 기록을 초기화하면 다시 저장합니다.',
    'Browser storage is full, so recent changes were not saved. Closing or reloading this tab loses them. Reset records you no longer need in the rolls tab and saving resumes.',
    'ブラウザの保存容量が不足し、最近の変更を保存できませんでした。このタブを閉じるか再読み込みすると失われます。厳選タブで不要な記録をリセットすると、もう一度保存します。',
  ],
  'ui.unsaved_blocked': [
    '브라우저가 이 사이트의 저장을 막고 있어 변경한 내용을 저장하지 못했습니다. 이 탭을 닫거나 새로고침하면 사라집니다. 저장하려면 브라우저 설정에서 이 사이트의 데이터(쿠키) 저장을 허용하세요.',
    'Your browser blocks storage for this site, so your changes were not saved. Closing or reloading this tab loses them. To keep changes, allow this site to store data (cookies) in your browser settings.',
    'ブラウザがこのサイトの保存を禁止しているため、変更を保存できませんでした。このタブを閉じるか再読み込みすると失われます。保存するには、ブラウザの設定でこのサイトのデータ(Cookie)の保存を許可してください。',
  ],
  'ui.close': ['닫기', 'Close', '閉じる'],
  'ui.toLight': ['라이트 모드로 전환', 'Switch to light mode', 'ライトモードに切替'],
  'ui.toDark': ['다크 모드로 전환', 'Switch to dark mode', 'ダークモードに切替'],
  'ui.skip': ['본문으로 건너뛰기', 'Skip to content', '本文へスキップ'],
  'ui.filters': ['필터', 'Filters', '絞り込み'],
  'ui.filterOpen': ['필터 열기', 'Show filters', '絞り込みを開く'],
  'ui.filterClose': ['필터 접기', 'Hide filters', '絞り込みを閉じる'],
  'ui.tabs': ['도구', 'Tools', 'ツール'],
  'f.effects': ['스킬 효과 필터', 'Skill effect filters', 'スキル効果の絞り込み'],
  'ui.langGroup': ['표시 언어', 'Display language', '表示言語'],
  'ui.search': [
    '이름 · 별명 · 초성 검색 (예: ㄹㅍ, 스화, 흑염룡)',
    'Search by name, squad or Korean nickname (e.g. Rapi, Counters)',
    '名前・部隊・あだ名で検索（例: ラピ、カウンターズ）',
  ],
  'ui.meta': [
    m => `데이터 기준일 ${m.updated_at} · 니케 ${m.counts.nikkes}명 · 배너 ${m.counts.pickups}개`,
    m => `Data as of ${m.updated_at} · ${m.counts.nikkes} Nikkes · ${m.counts.pickups} banners`,
    m => `データ基準日 ${m.updated_at} · ニケ ${m.counts.nikkes}体 · ピックアップ ${m.counts.pickups}件`,
  ],

  'f.squad': ['스쿼드', 'Squad', '部隊'],
  'f.release': ['출시일', 'Released', '実装日'],
  'f.releaseFrom': ['출시일 시작', 'Released from', '実装日 開始'],
  'f.releaseTo': ['출시일 종료', 'Released to', '実装日 終了'],
  'f.toResults': [n => `결과 ${n}개 보기`, n => `Show ${n} results`, n => `結果${n}件を見る`],
  'f.relSwapped': ['시작일이 종료일보다 늦어 두 날짜를 바꿔서 적용했습니다.', 'The start date is after the end date, so the two were applied in reverse.', '開始日が終了日より後のため、2つの日付を入れ替えて適用しました。'],
  'f.drop': [x => `${x} 조건 빼기`, x => `Remove ${x}`, x => `${x}の条件を外す`],
  'f.dropHint': ['아래 조건을 눌러 하나씩 빼 보세요.', 'Select a condition below to remove it.', '下の条件を押すと1つずつ外せます。'],
  'f.rerun': ['복각', 'Rerun', '復刻'],
  'f.rerunOnly': ['복각만', 'Reruns only', '復刻のみ'],
  'f.firstOnly': ['최초 픽업만', 'First run only', '初回のみ'],
  'f.timeline': ['타임라인 보기', 'Timeline view', 'タイムライン表示'],
  'f.all': ['전체', 'All', 'すべて'],
  'f.keyword': ['키워드', 'Keyword', 'キーワード'],
  'f.keywordSearch': [
    '스킬 키워드 · 초성 검색 (예: 보호막, ㄴㅇ)',
    'Search skill keywords (e.g. Brand, shield)',
    'スキルキーワードで検索（例: 烙印、バリア）',
  ],
  /* 스킬 효과 줄 - 육하원칙의 무엇을·누구에게·언제·누가 */
  'f.efQuick': ['바로가기', 'Shortcuts', 'ショートカット'],
  'f.efQuickItem': [(tg, e) => `${tg} ${e}`, (tg, e) => `${e} (${tg})`, (tg, e) => `${e}（${tg}）`],
  'f.efWhat': ['무엇을', 'What', '効果'],
  'f.efPair': ['짝 효과', 'Paired', '対応効果'],
  'f.efWhom': ['누구에게', 'To whom', '対象'],
  'f.efWhen': ['언제', 'When', 'タイミング'],
  'f.efWho': ['기준', 'Based on', '基準'],
  /* 애장품 행 이름 뒤 표시 */
  'ui.favMark': [' (애)', ' (+)', ' (+)'],

  'ax.corporation': ['기업', 'Manufacturer', '企業'],
  'ax.element': ['속성', 'Element', '属性'],
  'ax.class': ['클래스', 'Class', 'クラス'],
  'ax.weapon_type': ['무기', 'Weapon', '武器'],
  'ax.burst': ['버스트', 'Burst', 'バースト'],
  'ax.rarity': ['등급', 'Rarity', '等級'],
  'ax.status': ['진행', 'Status', '状態'],
  'ax.availability': ['픽업', 'Pool', '排出'],
  'ax.tag': ['구분', 'Type', '区分'],
  'ax.attack_type': ['공격타입', 'Attack type', '攻撃タイプ'],

  'col.name': ['이름', 'Name', '名前'],
  'col.squad': ['스쿼드', 'Squad', '部隊'],
  'col.release': ['출시일', 'Released', '実装日'],
  'col.pickups': ['픽업', 'Banners', 'PU'],
  'col.no': ['연번', '#', '番号'],
  'col.period': ['기간', 'Period', '期間'],

  'msg.emptyNikke': ['조건에 맞는 니케가 없습니다.', 'No Nikkes match these filters.', '条件に合うニケがいません。'],
  'msg.emptyPickup': ['조건에 맞는 픽업이 없습니다.', 'No banners match these filters.', '条件に合うピックアップがありません。'],
  'msg.unlisted': ['(리스트 미등록)', '(not in list yet)', '（リスト未登録）'],
  'msg.noPickup': [
    '픽업 배너 이력이 없습니다 (런칭 유닛 또는 비가챠).',
    'No banner history (launch unit or non-gacha).',
    'ピックアップ履歴がありません（実装時ユニットまたは非ガチャ）。',
  ],
  'msg.rerunOf': [n => `#${n} 복각`, n => `Rerun of #${n}`, n => `#${n} 復刻`],
  'msg.dday': [n => `D-${n}`, n => `in ${n}d`, n => `あと${n}日`],
  /* 진행 중인 배너는 '진행중' 보다 언제 닫히는지가 쓸모 있다 (24시간 미만이면 D-0) */
  'msg.ddayEnd': [n => `마감 D-${n}`, n => `ends in ${n}d`, n => `終了まであと${n}日`],
  'msg.year': [y => `${y}년`, y => `${y}`, y => `${y}年`],

  'cnt.nikkes': [
    (n, t, fav) => `<b>${n}</b> / ${t}줄 · 니케 ${n - fav}명${fav ? ` + 애장품 ${fav}명` : ''}`,
    (n, t, fav) => `<b>${n}</b> / ${t} rows · ${n - fav} Nikkes${fav ? ` + ${fav} with Favorite Item` : ''}`,
    (n, t, fav) => `<b>${n}</b> / ${t}行 · ニケ ${n - fav}体${fav ? ` + 宝もの ${fav}体` : ''}`,
  ],
  'cnt.banners': [
    (n, t) => `<b>${n}</b> / ${t}개 배너`,
    (n, t) => `<b>${n}</b> / ${t} banners`,
    (n, t) => `<b>${n}</b> / ${t}件`,
  ],
  'cnt.both': [
    (a, b) => `니케 <b>${a}</b> · 배너 <b>${b}</b>`,
    (a, b) => `<b>${a}</b> Nikkes · <b>${b}</b> banners`,
    (a, b) => `ニケ <b>${a}</b> · PU <b>${b}</b>`,
  ],

  'sheet.hits': [n => `조건에 맞는 스킬 효과 (${n})`, n => `Matching skill effects (${n})`, n => `条件に合うスキル効果 (${n})`],
  'sheet.hitsNote': ['효과의 배율(%)은 이 자료에 없습니다. 게임의 스킬 설명에서 확인하세요.', 'Effect percentages are not in this data. Check the skill text in the game.', '効果の倍率(%)はこのデータにありません。ゲーム内のスキル説明で確認してください。'],
  'ef.dur': [n => `${n}초`, n => `${n}s`, n => `${n}秒`],
  'ef.durOn': ['계속 유지', 'stays active', '継続'],
  'ef.stack': [n => `최대 ${n}중첩`, n => `up to ${n} stacks`, n => `最大${n}スタック`],
  'sheet.aliases': [n => `별명 (${n})`, n => `Nicknames (${n})`, n => `あだ名 (${n})`],
  'sheet.history': [n => `픽업 이력 (${n})`, n => `Banner history (${n})`, n => `ピックアップ履歴 (${n})`],

  'err.title': ['데이터를 불러오지 못했습니다.', 'Could not load the data.', 'データを読み込めませんでした。'],
  'err.hint': [
    '네트워크 연결을 확인한 뒤 다시 시도하세요. 계속되면 잠시 후 다시 열어 주세요. 이 브라우저에 저장된 자료는 그대로 있습니다.',
    'Check your connection and try again. If it keeps failing, come back a little later. Data saved in this browser is untouched.',
    '通信状態を確認してもう一度お試しください。続く場合は、時間をおいて開き直してください。このブラウザに保存した資料はそのままです。',
  ],
  'err.retry': ['다시 시도', 'Try again', '再試行'],
  'err.cause': ['오류 내용', 'Error details', 'エラー内容'],

  /* 통계 탭 (charts.js 에서 ctx.t 로 받아 쓴다) */
  'st.head': [
    (a, b) => `현재 필터 기준 · 니케 ${a}명 · 픽업 배너 ${b}개 - 필터를 바꾸면 아래 모든 차트가 함께 좁혀집니다.`,
    (a, b) => `Current filters · ${a} Nikkes · ${b} banners - every chart below narrows with the filters.`,
    (a, b) => `現在の絞り込み · ニケ ${a}体 · ピックアップ ${b}件 - 絞り込みを変えると下のチャートも一緒に絞られます。`,
  ],
  'st.byAxis': [
    a => `${a}별 분포`, a => `By ${a}`, a => `${a}別の分布`,
  ],
  'st.basis': [n => `${n}명 기준`, n => `of ${n} Nikkes`, n => `${n}体 基準`],
  'st.basisBanner': [n => `${n}개 배너 기준`, n => `of ${n} banners`, n => `${n}件のピックアップ基準`],
  'st.squadTop': [n => `스쿼드 TOP 12`, n => `Top 12 squads`, n => `部隊 TOP 12`],
  'st.squadTotal': [n => `총 ${n}개 스쿼드`, n => `${n} squads total`, n => `全 ${n} 部隊`],
  'st.cross': [(a, b) => `${a} × ${b}`, (a, b) => `${a} × ${b}`, (a, b) => `${a} × ${b}`],
  'st.crossHint': [
    '칸의 숫자는 해당 조합의 니케 수 · 줄 끝과 열 아래는 합계',
    'Each cell is the number of Nikkes in that combination · row and column ends are totals',
    'マスの数字はその組み合わせのニケ数 · 行末と列の下は合計',
  ],
  'st.trend': ['출시 추이', 'Releases over time', '実装推移'],
  'st.trendHint': [
    (n, d, k) => `니케 ${n}명 · 서비스 시작일(${d}) 출시 ${k}명 제외 · 세로축은 출시된 니케 수`,
    (n, d, k) => `${n} Nikkes · excludes the ${k} launch-day units (${d}) · Y axis is Nikkes released`,
    (n, d, k) => `ニケ ${n}体 · サービス開始日（${d}）実装の ${k}体を除く · 縦軸は実装されたニケ数`,
  ],
  'st.per.month': ['월', 'Month', '月'],
  'st.per.quarter': ['분기', 'Quarter', '四半期'],
  'st.per.half': ['반기', 'Half', '半期'],
  'st.per.year': ['연간', 'Year', '年'],
  'st.tick.month': [m => `${m}`, m => `${m}`, m => `${m}`],
  'st.tick.quarter': [q => `Q${q}`, q => `Q${q}`, q => `Q${q}`],
  'st.tick.half': [h => h === 1 ? '상' : '하', h => `H${h}`, h => h === 1 ? '上' : '下'],
  'st.plabel.month': [(y, m) => `${y}년 ${m}월`, (y, m) => `${y}-${String(m).padStart(2, '0')}`, (y, m) => `${y}年${m}月`],
  'st.plabel.quarter': [(y, q) => `${y} Q${q}`, (y, q) => `${y} Q${q}`, (y, q) => `${y} Q${q}`],
  'st.plabel.half': [
    (y, h) => `${y} ${h === 1 ? '상반기' : '하반기'}`,
    (y, h) => `${y} H${h}`,
    (y, h) => `${y} ${h === 1 ? '上半期' : '下半期'}`,
  ],
  'st.plabel.year': [y => `${y}년`, y => `${y}`, y => `${y}年`],
  'st.avail': ['한정 / 상시 비율', 'Limited vs standard', '限定 / 常設の比率'],
  'st.tagDist': ['픽업 구분별 분포', 'Banners by type', 'ピックアップ区分別の分布'],
  'st.gap': ['복각 주기', 'Time until rerun', '復刻までの期間'],
  'st.gapHint': [
    (n, med) => `복각 ${n}건 · 직전 픽업 이후 경과 개월 (중앙값 ${med}개월)`,
    (n, med) => `${n} reruns · months since the previous banner (median ${med})`,
    (n, med) => `復刻 ${n}件 · 前回のピックアップからの経過月数（中央値 ${med}ヶ月）`,
  ],
  'st.gapNone': [
    '현재 조건에 복각 배너가 없습니다',
    'No reruns match the current filters',
    '現在の条件に復刻ピックアップがありません',
  ],
  'st.months': [
    (a, b) => b == null ? `${a}개월+` : `${a}~${b}개월`,
    (a, b) => b == null ? `${a}+ months` : `${a}-${b} months`,
    (a, b) => b == null ? `${a}ヶ月以上` : `${a}〜${b}ヶ月`,
  ],
  'st.noBanner': ['픽업 이력 없음', 'Never featured', 'ピックアップ履歴なし'],
  'st.noBannerHint': [
    '런칭 유닛이거나 가챠 배너를 받은 적 없는 니케',
    'Launch units, or Nikkes that never had a banner',
    '実装時ユニット、またはピックアップを持たないニケ',
  ],
  'st.hasBanner': ['픽업 있음', 'Featured', 'ピックアップあり'],
  'st.hasNoBanner': ['픽업 없음', 'Never featured', 'ピックアップなし'],
  'st.empty': ['해당 조건의 니케가 없습니다.', 'No Nikkes match.', '条件に合うニケがいません。'],
  'st.few': ['적음', 'Low', '少'],
  'st.many': ['많음', 'High', '多'],
  'st.tipCount': [
    (label, v, pct) => `${label} - <b>${v}</b> (${pct}%)`,
    (label, v, pct) => `${label} - <b>${v}</b> (${pct}%)`,
    (label, v, pct) => `${label} - <b>${v}</b> (${pct}%)`,
  ],
  'st.tipCell': [
    (r, c, v) => `${r} × ${c} - <b>${v}</b>명`,
    (r, c, v) => `${r} × ${c} - <b>${v}</b>`,
    (r, c, v) => `${r} × ${c} - <b>${v}</b>体`,
  ],
  'st.tipSum': [
    (k, v) => `${k} 합계 - <b>${v}</b>명`,
    (k, v) => `${k} total - <b>${v}</b>`,
    (k, v) => `${k} 合計 - <b>${v}</b>体`,
  ],
  'st.tipTotal': [
    v => `전체 - <b>${v}</b>명`,
    v => `All - <b>${v}</b>`,
    v => `全体 - <b>${v}</b>体`,
  ],
  'st.tipPeriod': [
    (label, v) => `${label} - <b>${v}</b>명`,
    (label, v) => `${label} - <b>${v}</b>`,
    (label, v) => `${label} - <b>${v}</b>体`,
  ],

  /* 장탄·차속 조합 탭 (olcombo.js 에서 ctx.t 로 받아 쓴다) */
  'oc.loading': ['옵션 수치를 불러오는 중…', 'Loading option values…', 'オプション数値を読み込み中…'],
  'oc.leadAmmo': [
    '기본 장탄 수를 고르면 오버로드 "최대 장탄 수 증가" 옵션 1-4줄로 도달할 수 있는 장탄 수가 나옵니다. 목표 장탄 수를 고르면 그 값을 만드는 단계 조합이 모두 나옵니다.',
    'Pick a base magazine to see every magazine size reachable with 1-4 overload "Increase Ammo" lines. Pick a target to list every tier combination that reaches it.',
    '基本装弾数を選ぶと、オーバーロードの「最大装弾数増加」1-4本で届く装弾数が出ます。目標装弾数を選ぶと、その値になる段階の組み合わせをすべて表示します。',
  ],
  'oc.leadCharge': [
    '오버로드 "차지 속도 증가" 옵션 1-4줄로 줄일 수 있는 차지 시간입니다. 기본 차지 시간마다 결과가 다릅니다. 목표 감소량을 고르면 그 값을 만드는 단계 조합과, 줄어든 차지 시간과 초당 횟수가 나옵니다.',
    'Charge time cut reachable with 1-4 overload "Increase Charge Speed" lines. The result depends on the base charge time. Pick a target to list every tier combination that reaches it, with the resulting charge time and charges per second.',
    'オーバーロードの「チャージ速度増加」1-4本で短縮できるチャージ時間です。基本チャージ時間ごとに結果が変わります。目標の短縮量を選ぶと、その値になる段階の組み合わせと、短縮後のチャージ時間・毎秒回数を表示します。',
  ],
  'oc.option': ['옵션', 'Option', 'オプション'],
  'oc.extra': ['추가 효과', 'Other sources', 'その他の効果'],
  'oc.cube': ['큐브', 'Cube', 'キューブ'],
  'oc.cubeAmmo': ['장탄 큐브', 'Ammo cube', '装弾数キューブ'],
  'oc.cubeCharge': ['차속 큐브', 'Charge speed cube', 'チャー速キューブ'],
  'oc.coll': ['소장품', 'Collection', 'コレクション'],
  'oc.collPhase': [(r, n) => `${r} ${n}단계`, (r, n) => `${r} phase ${n}`, (r, n) => `${r} ${n}段階`],
  'oc.collMG': ['MG에만 적용', 'MG only', 'MGのみ'],
  'oc.noCollCharge': ['소장품에는 차지 속도 효과가 없습니다.', 'Collection items have no charge speed effect.', 'コレクションにチャージ速度の効果はありません。'],
  'oc.baseAmmo': ['기본 장탄 수', 'Base magazine', '基本装弾数'],
  'oc.baseCharge': ['기본 차지 시간', 'Base charge time', '基本チャージ時間'],
  'oc.tier': ['단계', 'Tier', '段階'],
  'oc.optPct': ['옵션 %', 'Option %', 'オプション%'],
  'oc.oneLineAmmo': ['1줄 증가', '1 line', '1本'],
  'oc.oneLineCharge': ['1줄 감소', '1 line', '1本の短縮'],
  'oc.targetAmmo': ['목표 장탄 수', 'Target magazine', '目標装弾数'],
  'oc.targetCharge': ['목표 차지 시간 감소', 'Target charge time cut', '目標チャージ時間短縮'],
  'oc.minLines': ['필요한 최소 줄 수', 'Fewest lines needed', '必要な最少本数'],
  'oc.toResult': ['조합 보기', 'See combinations', '組み合わせを見る'],
  'oc.lowest': ['최저 수치', 'Lowest tiers', '最低段階'],
  'oc.lowestK': [k => `${k}줄 최저`, k => `Lowest with ${k}`, k => `${k}本の最低`],
  'oc.always': ['모든 조합에 포함', 'In every combination', '全組み合わせに含む'],
  'oc.shots': [n => `${n}발`, n => `${n} rounds`, n => `${n}発`],
  'oc.plusShots': [n => `+${n}발`, n => `+${n}`, n => `+${n}発`],
  'oc.sec': [x => `${x}초`, x => `${x}s`, x => `${x}秒`],
  'oc.people': [n => `${n}명`, n => `${n}`, n => `${n}体`],
  'oc.count': [n => `${n}개`, n => `${n}`, n => `${n}件`],
  'oc.lines': [k => `${k}줄`, k => `${k} line${k > 1 ? 's' : ''}`, k => `${k}本`],
  'oc.combos': [n => `조합 ${n}개`, n => `${n} combinations`, n => `組み合わせ${n}件`],
  'oc.headAmmo': [
    (b, o, a) => `기본 ${b}발 + 옵션 ${o}발${a ? ` + 큐브·소장품 ${a}발` : ''}`,
    (b, o, a) => `Base ${b} + options ${o}${a ? ` + cube/collection ${a}` : ''}`,
    (b, o, a) => `基本${b}発 + オプション${o}発${a ? ` + キューブ・コレクション${a}発` : ''}`,
  ],
  'oc.headCharge': [
    (c, tm, f, f0) => `기본 ${c}초 → 차지 ${tm}초 · 초당 ${f}회 (기본 ${f0}회)`,
    (c, tm, f, f0) => `Base ${c}s → charge ${tm}s · ${f}/s (base ${f0}/s)`,
    (c, tm, f, f0) => `基本${c}秒 → チャージ${tm}秒 · 毎秒${f}回 (基本${f0}回)`,
  ],
  'oc.noteLines': [
    '같은 옵션은 장비 1개에 1줄만 붙으므로 최대 4줄입니다. 조합은 "옵션 % 합계 - 단계 / 단계 / ..." 로 표시합니다.',
    'An option appears at most once per gear piece, so 4 lines at most. Combinations read "option % total - tier / tier / ...".',
    '同じオプションは装備1つに1本までなので最大4本です。組み合わせは「オプション%合計 - 段階 / 段階 / ...」で表示します。',
  ],
  'oc.noteAmmo': [
    '같은 단계 줄끼리 % 를 더하고, 단계 묶음마다 기본 장탄 x % 를 발 단위로 반올림(.5 올림)한 뒤 합산합니다. 큐브와 소장품도 각각 하나의 묶음으로 반올림합니다. 그래서 같은 단계 2줄은 "1줄 증가" 값의 2배와 1발 다를 수 있습니다.',
    'Lines of the same tier are added first, then each tier group rounds base magazine x % to whole rounds (.5 rounds up) before summing. Cube and collection are rounded as their own groups, so two lines of one tier can differ by 1 from twice the "1 line" value.',
    '同じ段階の行は%を先に足し、段階ごとに基本装弾数 x %を発単位で四捨五入してから合計します。キューブとコレクションもそれぞれ1つのまとまりとして丸めます。そのため同じ段階2本は「1本」の値の2倍と1発ずれることがあります。',
  ],
  'oc.noteAmmoColl': [
    '소장품의 장탄 효과는 MG 무기군에만 있습니다. 애장품은 SR 4단계와 같습니다. 스킬의 장탄 증가는 포함하지 않았습니다.',
    'Only MG collection items raise ammo. A favorite item equals SR phase 4. Skill ammo bonuses are not included.',
    '装弾数が上がるコレクションはMGのみです。宝ものはSR 4段階と同じです。スキルによる装弾数増加は含みません。',
  ],
  'oc.noteCharge': [
    '같은 단계 줄끼리 % 를 더하고, 단계 묶음마다 기본 차지 시간 x % 를 0.01초 단위로 반올림(.5 올림)한 뒤 합산합니다. 큐브도 하나의 묶음으로 반올림합니다. 사격장 실측(2026-12-11)과 일치하는 방식이며, 퍼센트를 정수로 반올림하는 방식과는 기본 차지 시간이 1초가 아닐 때 결과가 다릅니다.',
    'Lines of the same tier are added first, then each tier group rounds base charge time x % to 0.01s (.5 rounds up) before summing. The cube is rounded as its own group. This matches range measurements (2026-12-11) and differs from rounding to a whole % when the base charge time is not 1s.',
    '同じ段階の行は%を先に足し、段階ごとに基本チャージ時間 x %を0.01秒単位で四捨五入してから合計します。キューブも1つのまとまりとして丸めます。射撃場での実測（2026-12-11）と一致する方式で、基本チャージ時間が1秒でないときは%を整数に丸める方式と結果が変わります。',
  ],
  'oc.noteChargeTime': [
    '차지 시간 = 기본 차지 시간 - 감소 시간. 초당 횟수 = 1 / 차지 시간이며, 발사 후 딜레이와 재장전, 스킬의 차지 속도 증가는 포함하지 않았습니다. 게임은 30FPS에서 33ms, 60FPS에서 17ms 단위로 차지 게이지를 올립니다.',
    'Charge time = base charge time - cut. Per second = 1 / charge time; post-shot delay, reload and skill charge speed are not included. The game advances the charge gauge in 33ms steps at 30FPS and 17ms steps at 60FPS.',
    'チャージ時間 = 基本チャージ時間 - 短縮時間。毎秒回数 = 1 / チャージ時間で、発射後のディレイ・リロード・スキルのチャージ速度増加は含みません。ゲームは30FPSで33ms、60FPSで17ms単位でチャージゲージを進めます。',
  ],
};

export function t(key, ...args) {
  const row = STR[key];
  if (!row) return key;
  const v = row[LANGS.indexOf(state.lang)] ?? row[0];
  return typeof v === 'function' ? v(...args) : v;
}

const STATUS_LABEL = {
  ongoing: { ko: '진행중', en: 'Ongoing', ja: '開催中' },
  upcoming: { ko: '예정', en: 'Upcoming', ja: '予定' },
  ended: { ko: '종료', en: 'Ended', ja: '終了' },
  _none: { ko: '일반', en: 'Regular', ja: '通常' },
};
export const ELEMENT_COLOR = {
  Fire: 'var(--el-fire)', Water: 'var(--el-water)', Wind: 'var(--el-wind)',
  Electronic: 'var(--el-electronic)', Iron: 'var(--el-iron)',
};

/* ── 아이콘 ────────────────────────────────────────────────────
   assets/icons/ 아래 게임 아이콘. */
const ICON_DIR = {
  element: 'element', class: 'class', weapon_type: 'weapon',
  burst: 'burst', rarity: 'rarity',
  // 하모니 큐브만 파일명이 코드가 아니라 게임 tid 다 (assets/icons/cube/1000303.webp)
  cube: 'cube',
};

/* 원본 크기의 비율 - 그림이 오기 전에 폭을 잡아 표와 칩이 움직이지 않게 한다. 없는 축은 정사각형 */
const ICON_SIZE = { element: [147, 169], class: { attacker: [93, 102], defender: [78, 102] } };

/* 테두리를 뺀 판(_wob)과 단순화한 판(_simple)이 작은 크기에서 훨씬 잘 읽힌다. */
const ICON_VARIANT = { burst: '_simple', weapon_type: '_simple' };

export function iconSrc(axis, code) {
  if (!code) return null;
  /* 오버스펙(corporation_sub_type)은 기업 아이콘에 섞지 않고 별도 도장으로 찍는다 (overspecMark). */
  if (axis === 'corporation') return `assets/icons/company/${String(code).toLowerCase()}_wob.webp`;
  if (axis === 'corporation_sub_type') return `assets/icons/company/${String(code).toLowerCase()}_simple.webp`;
  const dir = ICON_DIR[axis];
  if (!dir) return null;
  const variant = ICON_VARIANT[axis] || '';
  const file = variant && axis === 'weapon_type'
    ? String(code).toUpperCase() : String(code).toLowerCase();
  return `assets/icons/${dir}/${file}${variant}.webp`;
}

/* 아이콘은 항상 텍스트 라벨 옆에 붙는 장식이라 alt 는 비운다. */
export function iconEl(axis, code, opts = {}) {
  const src = iconSrc(axis, code);
  if (!src) return null;
  const img = document.createElement('img');
  img.className = 'ic' + (opts.cls ? ' ' + opts.cls : '');
  const size = ICON_SIZE[axis];
  [img.width, img.height] = Array.isArray(size) ? size : size?.[String(code).toLowerCase()] || [128, 128];
  img.dataset.axis = axis;   // 테마별 실루엣 보정을 CSS 에서 걸기 위한 훅
  img.src = src;
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.onerror = () => img.remove();
  return img;
}

/* 오버스펙 도장 - 소속을 대체하지 않고 그 위에 얹는 표시라 이름 옆에 붙인다. */
export function overspecMark(sub) {
  if (!sub) return null;
  const ic = iconEl('corporation_sub_type', sub, { cls: 'ic-ovr' });
  if (ic) ic.title = L('corporation_sub_type', sub);
  return ic;
}

/* 아이콘 + 텍스트 한 덩어리 */
function labelWith(axis, code, text, opts) {
  const s = el('span', 'iconlbl');
  const ic = iconEl(axis, code, opts);
  if (ic) s.appendChild(ic);
  s.appendChild(el('span', null, text));
  return s;
}

/* nikkes 에만 있는 축 - 픽업 행에 걸 때는 rid 로 니케를 찾아 판정한다 */
const NIKKE_ONLY = ['weapon_type', 'rarity'];

const D = { nikkes: [], pickups: [], taxonomy: {}, meta: {} };
const byRid = new Map();
const pickupsByRid = new Map();

const state = {
  tab: 'calc',
  lang: ['ko', 'en', 'ja'].find(x => x === readText('lang')) || 'ko',
  q: '',
  squad: '', overspec: false, relFrom: '', relTo: '',
  rerun: 'all', timeline: false,
  /* 스킬 효과 - 무엇을(효과 한국어 이름, 바로가기는 '효과@대상'), 누구에게·언제·누가(시전자 기준 여부, 한국어 이름), 펼친 분류 번호.
     키워드는 글자 검색만 */
  ef: new Set(), tg: new Set(), wh: new Set(), wo: new Set(), efOpen: null, kwq: '',
  sort: { key: 'release_date', dir: -1 },
  sel: Object.fromEntries([...Object.keys(AXES), ...Object.keys(PICKUP_AXES)].map(k => [k, new Set()])),
  /* 칩 필터를 펼쳐 둘지 - 탭마다 따로 기억한다. */
  filtersOpen: { nikkes: !matchMedia('(max-width: 700px)').matches, pickups: false, stats: false },
  /* 스킬 효과 줄은 표를 한 화면 넘게 밀어내므로 접어 둔다 */
  effectsOpen: false,
};

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/* ── 라벨 ─────────────────────────────────────────────────────
   taxonomy -> 현재 언어 -> en -> 원본 코드 순으로 폴백한다. */
export function L(axis, code) {
  if (code == null || code === '') return '-';
  const e = D.taxonomy[axis]?.[code];
  if (!e) return code;
  return e[state.lang] || e.en || code;
}
const nameOf = n => n?.name?.[state.lang] || n?.name?.en || '';
const lang = () => state.lang;

/* ── 로드 ─────────────────────────────────────────────────── */
async function loadFrom(base) {
  const res = await Promise.all(FILES.map(f => fetch(base + f + '.json', { cache: 'no-cache' })));
  const bad = res.find(r => !r.ok);
  if (bad) throw new Error(`${bad.status} ${bad.statusText} - ${bad.url}`);
  const [nikkes, pickups, taxonomy, meta] = await Promise.all(res.map(r => r.json()));
  return { nikkes, pickups, taxonomy, meta };
}

let dataBase = LOCAL, indexJob = null, indexed = false;
/* 키워드·효과 색인 - 니케 리스트를 처음 열 때 받는다. 없어도 나머지는 돌고, 해당 줄만 감춘다 */
function loadIndex() {
  const optional = f => fetch(dataBase + f, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  return indexJob ||= Promise.all([optional('keywords.json'), optional('effects.json')]).then(([keywords, effects]) => {
    Object.assign(D, { keywords, effects });
    indexKeywords();
    indexEffects();
    buildEffects();
    indexed = true;
  });
}

async function load() {
  let data;
  try {
    // 로컬 사본이 있으면 그쪽을 먼저 쓴다(개발 중 / 같은 레포 배치 대응)
    data = await loadFrom(LOCAL);
  } catch {
    dataBase = REMOTE;
    data = await loadFrom(REMOTE);
  }
  Object.assign(D, data);
  D.rows = D.nikkes;
  D.nikkes.forEach(n => byRid.set(n.rid, n));
  D.pickups.forEach(p => {
    if (!p.rid) return;
    if (!pickupsByRid.has(p.rid)) pickupsByRid.set(p.rid, []);
    pickupsByRid.get(p.rid).push(p);
  });
  /* 픽업 원본에는 버스트가 없다 - 원본에 값이 없으면 니케 목록에서 rid 로, rid 가 없으면 한국어 이름으로 찾아 채운다 */
  const byNameKo = new Map(D.nikkes.map(n => [n.name?.ko, n]));
  D.pickups.forEach(p => {
    p._start = new Date(p.start);
    p._end = new Date(p.end);
    if (!p.burst) p.burst = (byRid.get(p.rid) || byNameKo.get(p.name_ko))?.burst ?? null;
  });
}

/* ── 픽업 상태 ─────────────────────────────────────────────── */
function statusOf(p, now = Date.now()) {
  if (p._end.getTime() < now) return 'ended';
  if (p._start.getTime() > now) return 'upcoming';
  return 'ongoing';
}

/* ── 검색 (초성 지원) ──────────────────────────────────────────
   한글 음절은 U+AC00 부터 초성 하나당 588자(중성 21 × 종성 28)씩 연속으로 배치돼 있다. */
const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ',
  'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const HANGUL_BASE = 0xAC00, PER_CHO = 588;

/* 자음만 이어 치면 IME 가 ㄹ+ㅌ 을 ㄾ 으로 묶는다 - 'ㅂㄾ' 도 'ㅂㄹㅌ'(벨로타) 처럼 찾게 풀어 둔다. */
const SPLIT_JAMO = {
  'ㄳ': 'ㄱㅅ', 'ㄵ': 'ㄴㅈ', 'ㄶ': 'ㄴㅎ', 'ㄺ': 'ㄹㄱ', 'ㄻ': 'ㄹㅁ', 'ㄼ': 'ㄹㅂ',
  'ㄽ': 'ㄹㅅ', 'ㄾ': 'ㄹㅌ', 'ㄿ': 'ㄹㅍ', 'ㅀ': 'ㄹㅎ', 'ㅄ': 'ㅂㅅ',
};

/* '라피 : 레드 후드' 처럼 구분자가 낀 이름은 '라피레드후드' 로 붙여서 비교한다. */
const compact = s => s.replace(/[\s:·・]/g, '');
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const u = n => '\\u' + n.toString(16).padStart(4, '0');

/* 매처 두 벌을 만든다. */
function buildMatcher(raw) {
  const q = compact(raw.trim()).replace(/[ㄳㄵㄶㄺ-ㅀㅄ]/g, c => SPLIT_JAMO[c]);
  if (!q) return null;

  const lower = q.toLowerCase();
  const plain = s => compact(s).toLowerCase().includes(lower);

  const chars = [...q];
  if (!chars.some(c => CHO.includes(c))) return { name: plain, plain };

  const pattern = chars.map(ch => {
    const i = CHO.indexOf(ch);
    if (i < 0) return escapeRe(ch);
    const start = HANGUL_BASE + i * PER_CHO;
    // 자모 그 자체 + 그 초성으로 시작하는 완성형 음절 전체
    return `[${ch}${u(start)}-${u(start + PER_CHO - 1)}]`;
  }).join('');

  let re;
  try { re = new RegExp(pattern, 'i'); } catch { return { name: plain, plain }; }
  return { name: s => re.test(compact(s)), plain };
}

/* state.q 가 바뀔 때만 다시 만든다 (행마다 정규식을 새로 짜지 않게) */
function matcher() {
  if (state._q !== state.q) {
    state._q = state.q;
    state._match = buildMatcher(state.q);
  }
  return state._match;
}

/* 스쿼드는 내부 코드가 아니라 화면에 보이는 표시명으로 찾는다. */
const squadText = code => {
  if (!code) return [];
  const e = D.taxonomy.squad?.[code];
  return e ? [e.ko, e.en, e.ja].filter(Boolean) : [code];
};

/* 니케 하나가 현재 검색어에 걸리는지 - 이름만 초성까지, 스쿼드/별명은 부분 일치 */
function hitsNikke(m, n) {
  return [n.name.ko, n.name.en, n.name.ja].some(v => v && m.name(v))
    || squadText(n.squad).some(m.plain)
    || (n.aliases || []).some(m.plain);
}

/* 계산기 목록(roster.js)도 같은 규칙으로 찾는다 - 탭마다 다르면 'ㄹㅍ' 이 한쪽에서만 걸린다. */
export function nikkeMatcher(q) {
  const m = buildMatcher(q);
  return m ? n => hitsNikke(m, n) : null;
}

/* ── 스킬 키워드 ───────────────────────────────────────────────
   data/keywords.json - NIKKE_KEYWORDS.md 의 키워드와 니케별 키워드 ID. 분류 줄은 없고 키워드 칸 글자 검색으로만 쓴다.
   한 ID 가 두 키워드에 걸리기도 하고(균등/차등 분배) 그 반대도 있다. */
const KW = { all: [], byRid: new Map() };

function indexKeywords() {
  const doc = D.keywords;
  if (!doc) return;
  KW.all = [...doc.sections.flatMap(s => s.groups).flatMap(g => g.keywords), ...doc.others];
  for (const [rid, ids] of Object.entries(doc.nikkes)) {
    const have = new Set(ids);
    KW.byRid.set(rid, new Set(KW.all.filter(k => k.ids.some(i => have.has(i))).map(k => k.name.ko)));
  }
}

/* 키워드 칸 글자에 걸린 키워드 - 이름 검색과 같은 매처라 초성도 된다. state.kwq 가 바뀔 때만 다시 고른다 */
function kwHits() {
  if (state._kwq !== state.kwq) {
    state._kwq = state.kwq;
    const m = buildMatcher(state.kwq);
    state._kwHits = m
      ? new Set(KW.all.filter(k => Object.values(k.name).some(m.name)).map(k => k.name.ko))
      : null;
  }
  return state._kwHits;
}

/* 글자에 걸린 키워드 중 하나만 있으면 된다 */
function kwMatch(n) {
  if (!D.keywords) return true;
  const hits = kwHits();
  const have = KW.byRid.get(n.rid);
  return !hits || [...hits].some(k => have?.has(k));
}

/* ── 스킬 효과 ─────────────────────────────────────────────────
   data/effects.json - NIKKE_EFFECTS.md 의 분류와 니케별 효과 항목 [효과, 대상, [시점], 슬롯, 누가, 어떻게, 왜].
   애장품이 있는 니케는 교체 스킬 기준의 행을 하나 더 둔다 (D.rows, 니케 리스트 탭 전용). */
const EF = { rows: new Map(), effect: new Map(), target: new Map(), when: new Map() };
const rowKey = n => (n.fav ? n.rid + '+' : n.rid);
// 칩에는 줄임말이 있으면 줄임말만 쓴다
const efName = x => (x.short || x.name)[state.lang] || x.name[state.lang] || x.name.ko;
/* 이름 뒤 애장품 표시 - 국문 (애), 그 밖은 (+) */
const rowName = n => nameOf(n) + (n.fav ? t('ui.favMark') : '');

function indexEffects() {
  D.rows = D.nikkes.slice();
  const doc = D.effects;
  if (!doc) return;
  doc.effects.forEach((x, i) => EF.effect.set(x.name.ko, i));
  doc.targets.forEach((x, i) => EF.target.set(x.name.ko, i));
  doc.whens.forEach((x, i) => EF.when.set(x.name.ko, i));
  const conv = rows => rows.map(([e, tg, w, s, b, how]) => ({ e, t: tg, w, s, b, how: how || {} }));
  for (const [rid, rows] of Object.entries(doc.nikkes)) EF.rows.set(rid, conv(rows));
  for (const [rid, rows] of Object.entries(doc.fav)) {
    EF.rows.set(rid + '+', conv(rows));
    const n = byRid.get(rid);
    if (n) D.rows.push({ ...n, fav: true });
  }
}

/* 무엇을 조건 - '효과' 또는 바로가기의 '효과@대상' */
function parseCond(c) {
  const [e, tg] = c.split('@');
  return [EF.effect.get(e), tg == null ? null : EF.target.get(tg)];
}

/* 항목 하나가 누구에게·언제·누가 조건에 맞는지. 대상이 정해진 조건(바로가기)은 누구에게 줄 대신 그 대상을 본다 */
function entryOk(x, tg) {
  const d = D.effects;
  if (tg != null) { if (x.t !== tg) return false; }
  else if (state.tg.size && (x.t == null || !state.tg.has(d.targets[x.t].name.ko))) return false;
  if (state.wh.size && !x.w.some(w => state.wh.has(d.whens[w].name.ko))) return false;
  if (state.wo.size && (x.b == null || !state.wo.has(d.whos[x.b].name.ko))) return false;
  return true;
}

/* 무엇을 조건은 전부 있어야 하고(AND), 조건마다 누구에게·언제·누가를 함께 만족하는 항목이 있어야 한다.
   무엇을 없이 다른 줄만 걸렸으면 그 줄들을 만족하는 항목이 하나라도 있으면 된다. extra 는 칩 숫자 계산용 조건 하나 */
function effectMatch(n, extra) {
  if (!D.effects) return true;
  const conds = extra ? [...state.ef, extra] : [...state.ef];
  if (!conds.length && !state.tg.size && !state.wh.size && !state.wo.size) return true;
  const rows = EF.rows.get(rowKey(n)) || [];
  if (!conds.length) return rows.some(x => entryOk(x, null));
  return conds.every(c => {
    const [e, tg] = parseCond(c);
    return e != null && rows.some(x => x.e === e && entryOk(x, tg));
  });
}

/* 걸린 조건에 맞은 효과 항목. 글이 같은 항목은 하나만 남긴다. 조건이 없으면 빈 배열 */
function effectHits(n) {
  if (!D.effects || state.tab !== 'nikkes') return [];
  const conds = [...state.ef].map(parseCond), d = D.effects;
  if (!conds.length && !state.tg.size && !state.wh.size && !state.wo.size) return [];
  const out = new Map();
  for (const x of EF.rows.get(rowKey(n)) || []) {
    if (!(conds.length ? conds.some(([e, tg]) => x.e === e && entryOk(x, tg)) : entryOk(x, null))) continue;
    const slot = t({ s1: 'cp.skill1', s2: 'cp.skill2', burst: 'cp.skillB' }[x.s] || 'cp.skill1'), name = efName(d.effects[x.e]);
    const more = [x.t != null && efName(d.targets[x.t]), x.w.map(w => efName(d.whens[w])).join(', '), x.how.dur && (typeof x.how.dur === 'number' ? t('ef.dur', x.how.dur) : t('ef.durOn')), x.how.stack && t('ef.stack', x.how.stack)].filter(Boolean).join(' · ');
    out.set([slot, name, more].join('|'), { slot, name, more });
  }
  return [...out.values()];
}
function hitList(hits) {
  const ul = el('ul', 'ef-hits');
  for (const x of hits) {
    const li = el('li');
    li.append(el('b', null, x.slot), el('span', null, x.name), el('small', null, x.more));
    ul.appendChild(li);
  }
  return ul;
}

/* ── 필터 ─────────────────────────────────────────────────────
   except 로 지정한 축은 건너뛴다 - 칩에 붙는 패싯 카운트 계산용. */
/* 시작일과 종료일이 뒤바뀌었으면 바꿔서 적용한다 */
const relSwapped = () => !!state.relFrom && !!state.relTo && state.relFrom > state.relTo;
function inRange(n) {
  if (!state.relFrom && !state.relTo) return true;
  const [lo, hi] = relSwapped() ? [state.relTo, state.relFrom] : [state.relFrom, state.relTo];
  return !!n?.release_date && !(lo && n.release_date < lo) && !(hi && n.release_date > hi);
}
function matchNikke(n, except) {
  for (const axis of Object.keys(AXES)) {
    if (axis === except) continue;
    const sel = state.sel[axis];
    if (sel.size && !sel.has(n[axis])) return false;
  }
  if (state.squad && n.squad !== state.squad) return false;
  if (except !== '_overspec' && state.overspec && n.corporation_sub_type !== 'OVERSPEC') return false;
  if (!inRange(n)) return false;
  const m = matcher();
  if (m && !hitsNikke(m, n)) return false;
  // 키워드·효과 줄은 니케 리스트 탭에만 있다 - 통계 탭에 보이지 않는 조건이 걸리면 안 된다
  if (state.tab === 'nikkes' && (!kwMatch(n) || !effectMatch(n))) return false;
  return true;
}

function matchPickup(p, except) {
  const n = p.rid ? byRid.get(p.rid) : null;

  for (const axis of ['corporation', 'burst', 'element', 'class']) {
    if (axis === except) continue;
    const sel = state.sel[axis];
    if (sel.size && !sel.has(p[axis])) return false;
  }
  // 니케 리스트에만 있는 축: rid 가 없는 예정 배너는 필연적으로 제외된다
  for (const axis of NIKKE_ONLY) {
    if (axis === except) continue;
    // 픽업은 전부 SSR 이라 픽업 탭에는 등급 칩이 없다 - 니케 탭에서 고른 등급이 보이지 않게 걸리면 안 된다
    if (axis === 'rarity' && state.tab === 'pickups') continue;
    const sel = state.sel[axis];
    if (sel.size && (!n || !sel.has(n[axis]))) return false;
  }
  if (state.squad && (!n || n.squad !== state.squad)) return false;
  if (except !== '_overspec' && state.overspec && p.corporation_sub_type !== 'OVERSPEC') return false;
  if (!inRange(n)) return false;

  if (except !== 'status' && state.sel.status.size && !state.sel.status.has(statusOf(p))) return false;
  if (except !== 'availability' && state.sel.availability.size && !state.sel.availability.has(p.availability)) return false;
  if (except !== 'tag' && state.sel.tag.size && !state.sel.tag.has(p.tag ?? '_none')) return false;
  if (state.rerun === 'first' && p.rerun_of != null) return false;
  if (state.rerun === 'rerun' && p.rerun_of == null) return false;

  // rid 가 없는 예정 배너는 니케 레코드가 없으므로 배너의 한국어 이름으로만 판정한다
  const m = matcher();
  if (m && !(m.name(p.name_ko) || (n && hitsNikke(m, n)))) return false;
  return true;
}

/* 애장품 행(D.rows)은 니케 리스트 탭에만 - 통계는 니케 수를 센다 */
const filteredNikkes = (except) => (state.tab === 'nikkes' ? D.rows : D.nikkes).filter(n => matchNikke(n, except));
const filteredPickups = (except) => D.pickups.filter(p => matchPickup(p, except));

/* ── URL 해시 동기화 ───────────────────────────────────────── */
/* 필터는 주소만 바꾸고, 탭을 옮길 때는 뒤로 가기로 돌아올 수 있게 방문 기록을 남긴다 (push) */
function writeHash(push = false) {
  const p = new URLSearchParams();
  if (state.tab !== 'calc') p.set('tab', state.tab);
  for (const [k, v] of Object.entries(state.sel)) if (v.size) p.set(k, [...v].join(','));
  if (state.q) p.set('q', state.q);
  if (state.squad) p.set('squad', state.squad);
  if (state.overspec) p.set('overspec', '1');
  if (state.relFrom) p.set('from', state.relFrom);
  if (state.relTo) p.set('to', state.relTo);
  if (state.rerun !== 'all') p.set('rerun', state.rerun);
  for (const k of ['ef', 'tg', 'wh', 'wo']) if (state[k].size) p.set(k, [...state[k]].join(','));
  if (state.kwq) p.set('kwq', state.kwq);
  if (state.timeline) p.set('view', 'timeline');
  const s = p.toString();
  history[push ? 'pushState' : 'replaceState'](push ? null : history.state, '', s ? '#' + s : location.pathname + location.search);
}

/* 없어진 탭(#tab=raw 같은 옛 북마크)으로 들어오면 패널이 없어 렌더가 깨진다 */
const TABS = ['calc', 'nipago', 'olcombo', 'arena', 'outpost', 'nikkes', 'pickups', 'stats', 'intercept'];

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const tab = p.get('tab');
  if (TABS.includes(tab)) state.tab = tab;
  /* 기본 탭이 니케 리스트였던 시절의 링크는 tab 없이 필터만 붙어 있다 (#element=Fire) */
  else if (!tab && [...p.keys()].length) state.tab = 'nikkes';
  else state.tab = 'calc';
  for (const k of Object.keys(state.sel)) {
    const v = p.get(k);
    state.sel[k] = new Set(v ? v.split(',') : []);
  }
  state.q = p.get('q') || '';
  state.squad = p.get('squad') || '';
  state.overspec = p.get('overspec') === '1';
  state.relFrom = p.get('from') || '';
  state.relTo = p.get('to') || '';
  state.rerun = p.get('rerun') || 'all';
  for (const k of ['ef', 'tg', 'wh', 'wo']) state[k] = new Set(p.get(k) ? p.get(k).split(',') : []);
  state.kwq = p.get('kwq') || '';
  state.timeline = p.get('view') === 'timeline';
  if (effectFilters()) state.effectsOpen = true;
  // 필터가 걸린 링크로 들어왔으면 접힌 칸에 숨기지 않고 펼쳐서 보여준다
  if (activeFilters()) state.filtersOpen[state.tab] = true;
}

/* ── 칩 필터 ───────────────────────────────────────────────── */
/* 니케 리스트 탭의 아이콘 칩 두 줄 - 표 열 순서와 달리 이 순서로 고정한다 */
const CHIP_LINES = [['corporation', 'burst', 'element'], ['rarity', 'weapon_type', 'class']];
/* 픽업일정 탭도 같은 아이콘 칩을 쓰되, 픽업은 전부 SSR 이라 등급 칩은 빼고 한 줄로 잇는다 (좁으면 .chipline 이 알아서 접힌다) */
const PICKUP_CHIP_LINES = [CHIP_LINES.flat().filter(axis => axis !== 'rarity')];

function buildChips() {
  const wrap = $('#chipfilters');
  const extra = $('#pickupchips');
  wrap.textContent = '';
  extra.textContent = '';
  /* 니케 리스트·픽업일정 탭은 축마다 아이콘이 다 있어서 라벨·개수를 빼고 아이콘만 남긴다.
     축 이름 칸도 빼고 한 줄에 이어 붙여 두 줄로 접는다. 라벨과 개수는 title 로 옮긴다 (updateChipCounts).
     통계 탭은 라벨 붙은 줄을 그대로 쓴다. */
  const chipLines = state.tab === 'nikkes' ? CHIP_LINES
    : state.tab === 'pickups' ? PICKUP_CHIP_LINES : null;
  const iconOnly = !!chipLines;
  wrap.classList.toggle('compact', iconOnly);
  /* 아이콘 칩은 두 줄에 다 들어가므로 줄을 정해 둔다 - 넓어도 한 줄로 몰리지 않고 좁아도 축이 섞이지 않는다 */
  const lines = iconOnly
    ? chipLines.map(axesInLine => {
      const line = el('div', 'chipline');
      wrap.appendChild(line);
      return [axesInLine, line];
    })
    : [];
  const home = axis => lines.find(([axesInLine]) => axesInLine.includes(axis))?.[1] || wrap;

  const chip = (cls, axis, code, icAxis, label, pressed, icOnly) => {
    const b = el('button', cls + (icOnly ? ' chip-ic' : ''));
    b.type = 'button';
    b.dataset.axis = axis;
    b.dataset.code = code;
    b.dataset.label = label;
    b.setAttribute('aria-pressed', pressed);
    const ic = iconEl(icAxis, code);
    if (ic) b.appendChild(ic);
    if (icOnly) {
      b.setAttribute('aria-label', label);
      if (!ic) b.appendChild(el('span', null, label));
    } else {
      b.appendChild(el('span', null, label));
      b.appendChild(el('span', 'n'));
    }
    return b;
  };

  const addRow = (axis, def, icOnly, parent) => {
    const row = el('div', 'chiprow');
    if (icOnly) {
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', axisLabel(axis));
    } else {
      row.appendChild(el('span', 'lbl', axisLabel(axis)));
    }
    for (const code of def.order)
      row.appendChild(chip('chip', axis, code, axis, chipLabel(axis, code), state.sel[axis].has(code), icOnly));
    // 오버스펙은 기업을 대체하지 않는 부가 속성이라 기업 행에 붙인다
    if (axis === 'corporation')
      row.appendChild(chip('chip chip-ovr', '_overspec', 'OVERSPEC', 'corporation_sub_type',
        L('corporation_sub_type', 'OVERSPEC'), state.overspec, icOnly));
    parent.appendChild(row);
  };

  /* 아이콘 칩은 줄 안의 순서도 줄 목록을 따른다 (AXES 순서와 다르다) */
  for (const axis of iconOnly ? chipLines.flat() : Object.keys(AXES))
    addRow(axis, AXES[axis], iconOnly, home(axis));
  /* 픽업에만 있는 축(진행·픽업·구분)은 아이콘이 없어 라벨 붙은 줄로, 펼친 칸 안에만 둔다 */
  if (state.tab === 'pickups')
    for (const [axis, def] of Object.entries(PICKUP_AXES)) addRow(axis, def, false, extra);

  wrap.onclick = extra.onclick = e => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const { axis, code } = b.dataset;
    if (axis === '_overspec') state.overspec = !state.overspec;
    else state.sel[axis].has(code) ? state.sel[axis].delete(code) : state.sel[axis].add(code);
    render();
  };
}

const statusLabel = code => STATUS_LABEL[code]?.[lang()] ?? code;

function chipLabel(axis, code) {
  if (axis === 'status' || code === '_none') return statusLabel(code);
  return L(axis, code);
}

/* 아이콘만 남긴 칩은 .n 이 없어서 개수를 title 에 싣는다 */
function setChipCount(b, n) {
  const span = b.querySelector('.n');
  if (span) span.textContent = n;
  else b.title = `${b.dataset.label} (${n})`;
}

const roveChips = () => $$('#chipfilters .chiprow, #pickupchips .chiprow').forEach(row => rove(row, '.chip'));
function updateChipCounts() {
  for (const b of $$('#chipfilters .chip, #pickupchips .chip')) {
    const { axis, code } = b.dataset;
    let n;
    if (axis === '_overspec') {
      n = state.tab === 'pickups'
        ? filteredPickups('_overspec').filter(p => p.corporation_sub_type).length
        : filteredNikkes('_overspec').filter(x => x.corporation_sub_type).length;
      setChipCount(b, n);
      b.setAttribute('aria-pressed', state.overspec);
      b.disabled = n === 0 && !state.overspec;
      b.style.opacity = b.disabled ? .4 : '';
      continue;
    }
    if (state.tab === 'pickups') {
      const pool = filteredPickups(axis);
      n = axis in PICKUP_AXES
        ? pool.filter(p => (axis === 'status' ? statusOf(p) : (p[axis] ?? '_none')) === code).length
        : (NIKKE_ONLY.includes(axis)
          ? pool.filter(p => byRid.get(p.rid)?.[axis] === code).length
          : pool.filter(p => p[axis] === code).length);
    } else {
      n = filteredNikkes(axis).filter(x => x[axis] === code).length;
    }
    setChipCount(b, n);
    b.setAttribute('aria-pressed', state.sel[axis].has(code));
    b.disabled = n === 0 && !state.sel[axis].has(code);
    b.style.opacity = b.disabled ? .4 : '';
  }
}

/* ── 효과 줄 ───────────────────────────────────────────────────
   바로가기 / 무엇을(분류 머리 단추 + 펼친 분류의 체크박스) / 짝 효과 / 누구에게 / 언제 / 누가 순으로 줄을 둔다.
   분류는 한 번에 하나만 펼친다. 칩 숫자는 지금 조건에 그 칩을 더했을 때 남는 행 수다. */
function efLine(label, body) {
  const line = el('div', 'kwline');
  line.append(el('span', 'kwlbl', label), body);
  return line;
}

function efChip(kind, value, label) {
  const b = el('button', 'efchip');
  b.type = 'button';
  b.dataset.kind = kind;
  b.dataset.value = value;
  b.append(el('span', null, label));
  if (kind !== 'pair') b.appendChild(el('span', 'n'));
  return b;
}

function buildEffects() {
  const box = $('#efgroups');
  box.textContent = '';
  const d = D.effects;
  if (!d) return;

  if (d.quick.length) {
    const chips = el('div', 'efchips');
    for (const [e, tg] of d.quick) {
      chips.appendChild(efChip('ef', `${d.effects[e].name.ko}@${d.targets[tg].name.ko}`,
        t('f.efQuickItem', efName(d.targets[tg]), efName(d.effects[e]))));
    }
    box.appendChild(efLine(t('f.efQuick'), chips));
  }

  const heads = el('div', 'kwheads');
  d.groups.forEach((g, i) => {
    const b = el('button', 'kwhead');
    b.type = 'button';
    b.dataset.group = i;
    b.setAttribute('aria-expanded', state.efOpen === i);
    b.setAttribute('aria-controls', 'kwpanel');
    b.append(el('span', null, efName(g)), el('span', 'n'));
    heads.appendChild(b);
  });
  box.appendChild(efLine(t('f.efWhat'), heads));
  if (state.efOpen != null && d.groups[state.efOpen]) box.appendChild(efPanel(state.efOpen));

  const pairs = el('div', 'efchips');
  pairs.id = 'efpairs';
  const pairLine = efLine(t('f.efPair'), pairs);
  pairLine.id = 'efpairline';
  box.appendChild(pairLine);

  const axisLine = (kind, items, label) => {
    const chips = el('div', 'efchips');
    for (const [value, text] of items) chips.appendChild(efChip(kind, value, text));
    box.appendChild(efLine(label, chips));
  };
  axisLine('tg', d.targets.map(x => [x.name.ko, efName(x)]), t('f.efWhom'));
  axisLine('wh', d.whens.map(x => [x.name.ko, efName(x)]), t('f.efWhen'));
  axisLine('wo', d.whos.map(x => [x.name.ko, efName(x)]), t('f.efWho'));

  box.onclick = e => {
    const head = e.target.closest('.kwhead');
    if (head) {
      const i = Number(head.dataset.group);
      state.efOpen = state.efOpen === i ? null : i;
      buildEffects();
      updateEffectCounts();
      // 다시 그리면 단추가 새로 생기므로 포커스를 돌려 놓는다
      $(`#efgroups .kwhead[data-group="${i}"]`)?.focus();
      return;
    }
    const chip = e.target.closest('.efchip');
    if (!chip) return;
    const { kind, value, from } = chip.dataset;
    if (kind === 'pair') {
      // 짝 효과로 바꾼다 - 대상이 붙은 조건이었어도 짝은 효과만 건다
      state.ef.delete(from);
      state.ef.add(value);
    } else {
      state[kind].has(value) ? state[kind].delete(value) : state[kind].add(value);
    }
    render();
  };
  box.onchange = e => {
    const cb = e.target.closest('.kwitem input');
    if (!cb) return;
    cb.checked ? state.ef.add(cb.value) : state.ef.delete(cb.value);
    render();
  };
}

function efPanel(group) {
  const p = el('div', 'kwpanel');
  p.id = 'kwpanel';
  D.effects.effects.forEach(x => {
    if (x.group !== group) return;
    const lab = el('label', 'check kwitem');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.value = x.name.ko;
    lab.append(cb, el('span', null, efName(x)), el('span', 'n'));
    p.appendChild(lab);
  });
  return p;
}

/* 칩 하나를 켰을 때 남는 행 수 - 누구에게·언제·누가는 같은 줄의 다른 값을 빼고 그 값만 건 것으로 센다 */
function countWith(kind, value) {
  if (kind === 'ef') return filteredNikkes().filter(n => effectMatch(n, value)).length;
  const keep = state[kind];
  state[kind] = new Set([value]);
  const n = filteredNikkes().length;
  state[kind] = keep;
  return n;
}

function updateEffectCounts() {
  const d = D.effects;
  if (!d) return;
  for (const b of $$('#efgroups .efchip')) {
    const { kind, value } = b.dataset;
    if (kind === 'pair') continue;
    const n = countWith(kind, value);
    const on = state[kind].has(value);
    b.querySelector('.n').textContent = n;
    b.setAttribute('aria-pressed', on);
    b.disabled = n === 0 && !on;
  }
  for (const b of $$('#efgroups .kwhead')) {
    const g = Number(b.dataset.group);
    const on = d.effects.filter(x => x.group === g && state.ef.has(x.name.ko)).length;
    b.querySelector('.n').textContent = on ? `(${on})` : '';
    b.classList.toggle('on', on > 0);
  }
  for (const lab of $$('#kwpanel .kwitem')) {
    const cb = lab.querySelector('input');
    const n = countWith('ef', cb.value);
    lab.querySelector('.n').textContent = n;
    cb.checked = state.ef.has(cb.value);
    cb.disabled = n === 0 && !cb.checked;
  }
  // 짝 효과 - 고른 조건의 효과에 짝이 있으면 그 짝으로 바꾸는 칩을 둔다
  const pairs = $('#efpairs');
  pairs.textContent = '';
  for (const c of state.ef) {
    const [e] = parseCond(c);
    const pair = e != null ? d.effects[e].pair : null;
    if (pair == null) continue;
    const chip = efChip('pair', d.effects[pair].name.ko, `${efName(d.effects[e])} → ${efName(d.effects[pair])}`);
    chip.dataset.from = c;
    pairs.appendChild(chip);
  }
  $('#efpairline').hidden = !pairs.children.length;
  for (const row of $$('#efgroups .efchips')) rove(row, '.efchip');
  rove($('#efgroups .kwheads'), '.kwhead');
}

/* ── 니케 표 ───────────────────────────────────────────────── */
/* 니케를 나열하는 표는 모두 [등급, 이름, 기업, 버스트, 속성, 클래스, 무기] 순으로 열을 둔다 (없는 열은 건너뛴다) */
/* 등급·버스트는 아이콘이 곧 글자(SSR, Ⅰ~Ⅲ)라 라벨을 빼고 좁게 둔다 (cls: 'ic-only') */
const NIKKE_COLS = [
  { key: 'rarity', axis: 'rarity', cls: 'ic-only' },
  { key: 'name', str: 'col.name', cls: 'name' },
  { key: 'corporation', axis: 'corporation' },
  { key: 'burst', axis: 'burst', cls: 'ic-only' },
  { key: 'element', axis: 'element' },
  { key: 'class', axis: 'class' },
  { key: 'weapon_type', axis: 'weapon_type' },
  { key: 'squad', str: 'col.squad' },
  { key: 'release_date', str: 'col.release', cls: 'num' },
  { key: 'pickups', str: 'col.pickups', cls: 'num' },
];
const colLabel = c => c.axis ? axisLabel(c.axis) : t(c.str);

function sortValue(n, key) {
  if (key === 'name') return rowName(n);
  if (key === 'pickups') return pickupsByRid.get(n.rid)?.length || 0;
  if (key === 'rarity') return ['R', 'SR', 'SSR'].indexOf(n.rarity);
  const order = AXES[key]?.order;
  if (order) return order.indexOf(n[key]);
  return n[key] ?? '';
}

/* 낭독 영역이라 내용이 바뀔 때만 다시 쓴다 */
function setCount(html) { const c = $('#count'); if (c._html !== html) c.innerHTML = c._html = html; }

function renderNikkes() {
  const rows = filteredNikkes().sort((a, b) => {
    const x = sortValue(a, state.sort.key), y = sortValue(b, state.sort.key);
    const c = typeof x === 'number' && typeof y === 'number'
      ? x - y : String(x).localeCompare(String(y), 'ko');
    return c * state.sort.dir || String(rowName(a)).localeCompare(String(rowName(b)), 'ko');
  });

  const head = $('#nikkeHead');
  const headAt = [...head.children].findIndex(x => x.contains(document.activeElement));
  head.textContent = '';
  for (const c of NIKKE_COLS) {
    const on = state.sort.key === c.key;
    const th = el('th', c.cls || null);
    th.scope = 'col';
    th.setAttribute('aria-sort', on ? (state.sort.dir > 0 ? 'ascending' : 'descending') : 'none');
    const b = el('button', 'thbtn', colLabel(c));
    b.type = 'button';
    if (on) b.appendChild(el('span', 'arrow', state.sort.dir > 0 ? ' ▲' : ' ▼'));
    th.appendChild(b);
    th.onclick = () => {
      state.sort = state.sort.key === c.key
        ? { key: c.key, dir: -state.sort.dir } : { key: c.key, dir: 1 };
      render();
    };
    head.appendChild(th);
  }
  if (headAt >= 0) head.children[headAt].firstChild.focus({ preventScroll: true });

  const body = $('#nikkeBody');
  body.textContent = '';
  const frag = document.createDocumentFragment();
  for (const n of rows) {
    const tr = el('tr', 'is-click');
    tr.onclick = () => openSheet(n);

    tr.appendChild(iconOnlyCell('rarity', n.rarity));
    const tdName = el('td', 'name');
    tdName.appendChild(nameBtn(rowName(n)));
    const mark = overspecMark(n.corporation_sub_type);
    if (mark) tdName.appendChild(mark);
    tr.appendChild(tdName);

    tr.appendChild(iconCell('corporation', n.corporation));
    tr.appendChild(iconOnlyCell('burst', n.burst));
    tr.appendChild(iconCell('element', n.element));
    tr.appendChild(iconCell('class', n.class));
    tr.appendChild(iconCell('weapon_type', n.weapon_type));
    tr.appendChild(el('td', null, L('squad', n.squad)));
    tr.appendChild(el('td', 'num', n.release_date || '-'));
    tr.appendChild(el('td', 'num', String(pickupsByRid.get(n.rid)?.length || 0)));
    frag.appendChild(tr);
    /* 스킬 효과 조건이 걸려 있으면 어떤 스킬이 맞았는지 아래 줄에 적는다 */
    const hits = effectHits(n);
    if (hits.length) {
      tr.classList.add('has-hits');
      const sub = el('tr', 'is-click ef-row'), td = el('td');
      sub.onclick = tr.onclick;
      td.colSpan = NIKKE_COLS.length;
      td.appendChild(hitList(hits));
      sub.appendChild(td);
      frag.appendChild(sub);
    }
  }
  body.appendChild(frag);

  paintEmpty($('#nikkeEmpty'), 'msg.emptyNikke', rows.length > 0);
  setCount(t('cnt.nikkes', rows.length, D.rows.length, rows.filter(n => n.fav).length));
}

/* 줄 전체가 눌리는 표에서 키보드가 멈추는 자리 - 누르면 클릭이 줄로 올라간다 */
function nameBtn(text) {
  const b = el('button', 'rowbtn', text);
  b.type = 'button';
  b.setAttribute('aria-haspopup', 'dialog');
  return b;
}

function iconCell(axis, code, opts) {
  const td = el('td');
  if (!code) { td.textContent = '-'; return td; }
  td.appendChild(labelWith(axis, code, L(axis, code), opts));
  return td;
}

/* 라벨 없이 아이콘만 - 라벨은 툴팁과 alt 로 옮기고, 아이콘을 못 읽으면 글자로 되돌린다 */
function iconOnlyCell(axis, code) {
  const td = el('td', 'ic-only');
  const label = code ? L(axis, code) : '-';
  const ic = code && iconEl(axis, code);
  if (!ic) { td.textContent = label; return td; }
  ic.alt = ic.title = label;
  ic.onerror = () => ic.replaceWith(label);
  td.appendChild(ic);
  return td;
}

/* ── 픽업 표 / 타임라인 ────────────────────────────────────── */
/* start/end 는 이미 KST 오프셋이 붙은 ISO 문자열이다. */
const fmtDate = iso => iso.slice(0, 10);
const fmtRange = p => `${fmtDate(p.start)} ~ ${fmtDate(p.end)}`;
const dday = p => Math.ceil((p._start.getTime() - Date.now()) / 86400000);
/* 남은 날은 내림이다 - 23시간 남았으면 D-0. */
const ddayEnd = p => Math.max(0, Math.floor((p._end.getTime() - Date.now()) / 86400000));

function statusTag(p) {
  const s = statusOf(p);
  /* 진행 중이면 '진행중' 대신 마감까지 남은 날. */
  const text = s === 'upcoming' ? `${statusLabel('upcoming')} ${t('msg.dday', dday(p))}`
    : s === 'ongoing' ? t('msg.ddayEnd', ddayEnd(p))
      : statusLabel(s);
  const tag = el('span', 'tag ' + (s === 'ongoing' ? 'on' : s === 'upcoming' ? 'soon' : 'off'), text);
  if (s === 'ongoing') tag.title = `${statusLabel('ongoing')} · ~ ${fmtDate(p.end)}`;
  return tag;
}

/* 폰에서는 이름을 첫 열로 옮겨 고정한다 (style.css #pickupTable) */
const phone = matchMedia('(max-width: 700px)');
const pickupOrder = ([no, period, status, name, ...rest]) => (phone.matches ? [name, status, period, no, ...rest] : [no, period, status, name, ...rest]);
const PICKUP_COLS = [
  { str: 'col.no', cls: 'num' }, { str: 'col.period', cls: 'when' }, { axis: 'status' },
  { str: 'col.name', cls: 'name' }, { axis: 'corporation' }, { axis: 'burst', cls: 'ic-only' },
  { axis: 'element' }, { axis: 'class' },
  { axis: 'availability' }, { axis: 'tag' }, { str: 'f.rerun' },
];

function renderPickups() {
  const rows = filteredPickups().sort((a, b) => b._start - a._start || b.no - a.no);

  const head = $('#pickupHead');
  head.textContent = '';
  pickupOrder(PICKUP_COLS).forEach(c => head.appendChild(el('th', c.cls || null, colLabel(c))));

  const body = $('#pickupBody');
  body.textContent = '';
  const frag = document.createDocumentFragment();
  for (const p of rows) {
    const n = p.rid ? byRid.get(p.rid) : null;
    const tr = el('tr', n ? 'is-click' : null);
    if (n) tr.onclick = () => openSheet(n);

    tr.appendChild(el('td', 'num', String(p.no)));
    const tdW = el('td', 'when');
    tdW.append(el('span', null, fmtDate(p.start) + ' ~'), ' ', el('span', null, fmtDate(p.end)));
    tr.appendChild(tdW);
    const tdS = el('td'); tdS.appendChild(statusTag(p)); tr.appendChild(tdS);

    const tdName = el('td', 'name');
    tdName.appendChild(n ? nameBtn(nameOf(n)) : el('span', null, p.name_ko));
    if (!n) tdName.appendChild(el('span', 'sub', ' ' + t('msg.unlisted')));
    const pMark = overspecMark(p.corporation_sub_type);
    if (pMark) tdName.appendChild(pMark);
    tr.appendChild(tdName);

    tr.appendChild(iconCell('corporation', p.corporation));
    tr.appendChild(iconOnlyCell('burst', p.burst));
    tr.appendChild(iconCell('element', p.element));
    tr.appendChild(iconCell('class', p.class));

    const tdA = el('td');
    if (p.availability) {
      tdA.appendChild(el('span', 'tag' + (p.availability === 'limited' ? ' lim' : ''),
        L('availability', p.availability)));
    } else tdA.textContent = '-';
    tr.appendChild(tdA);

    tr.appendChild(el('td', null, p.tag ? L('tag', p.tag) : '-'));
    tr.appendChild(el('td', null, p.rerun_of != null ? t('msg.rerunOf', p.rerun_of) : '-'));
    tr.replaceChildren(...pickupOrder([...tr.children]));
    frag.appendChild(tr);
  }
  body.appendChild(frag);

  renderTimeline(rows);
  $('#pickupTableWrap').hidden = state.timeline;
  $('#timeline').hidden = !state.timeline;
  paintEmpty($('#pickupEmpty'), 'msg.emptyPickup', rows.length > 0);
  setCount(t('cnt.banners', rows.length, D.pickups.length));
}

function renderTimeline(rows) {
  const tl = $('#timeline');
  tl.textContent = '';
  let year = null;
  for (const p of rows) {
    const y = p._start.getFullYear();
    if (y !== year) { year = y; tl.appendChild(el('div', 'tl-year', t('msg.year', y))); }

    const n = p.rid ? byRid.get(p.rid) : null;
    const row = el('div', 'tl-row' + (statusOf(p) === 'ongoing' ? ' is-on' : '') + (n ? ' is-click' : ''));
    if (n) row.onclick = () => openSheet(n);

    row.appendChild(el('div', 'when', `${p.start.slice(5, 10)} ~ ${p.end.slice(5, 10)}`));
    const who = el('div', 'who');
    for (const [axis, code] of [['corporation', p.corporation], ['burst', p.burst], ['element', p.element], ['class', p.class]]) {
      const ic = iconEl(axis, code);
      if (ic) who.appendChild(ic);
    }
    who.appendChild(n ? nameBtn(nameOf(n)) : el('span', null, p.name_ko));
    const tlMark = overspecMark(p.corporation_sub_type);
    if (tlMark) who.appendChild(tlMark);
    if (p.availability === 'limited') who.appendChild(el('span', 'tag lim', L('availability', 'limited')));
    if (p.tag) who.appendChild(el('span', 'tag', L('tag', p.tag)));
    if (p.rerun_of != null) who.appendChild(el('span', 'tag', t('msg.rerunOf', p.rerun_of)));
    who.appendChild(statusTag(p));
    row.appendChild(who);
    tl.appendChild(row);
  }
}

/* ── 상세 시트 ─────────────────────────────────────────────── */
let sheetFrom = null;       // 닫으면 포커스가 돌아갈 자리
function openSheet(n) {
  const c = $('#sheetContent');
  c.textContent = '';
  const h2 = el('h2', null, rowName(n));
  h2.id = 'sheetTitle';
  const mark = overspecMark(n.corporation_sub_type);
  if (mark) { mark.classList.add('ic-lg'); h2.appendChild(mark); }
  c.appendChild(h2);
  c.appendChild(el('p', 'aka', [n.name.ko, n.name.en, n.name.ja].filter(x => x && x !== nameOf(n)).join(' · ')));

  const hits = effectHits(n);
  if (hits.length) c.append(el('h3', null, t('sheet.hits', hits.length)), hitList(hits), el('p', 'sub', t('sheet.hitsNote')));

  const dl = el('dl', 'kv');
  const put = (k, v) => {
    dl.appendChild(el('dt', null, k));
    const dd = el('dd');
    dd.append(typeof v === 'string' ? v : v);
    dl.appendChild(dd);
  };
  const putIcon = (k, axis, code) => {
    dl.appendChild(el('dt', null, k));
    const dd = el('dd');
    if (!code) dd.textContent = '-';
    else dd.appendChild(labelWith(axis, code, L(axis, code), { cls: 'ic-lg' }));
    dl.appendChild(dd);
  };
  putIcon(axisLabel('rarity'), 'rarity', n.rarity);
  /* 기업 줄에 '(오버스펙)' 을 덧붙이지 않는다 - 이름 옆 도장이 그 자리다 */
  putIcon(axisLabel('corporation'), 'corporation', n.corporation);
  putIcon(axisLabel('burst'), 'burst', n.burst);
  putIcon(axisLabel('element'), 'element', n.element);
  putIcon(axisLabel('class'), 'class', n.class);
  putIcon(axisLabel('weapon_type'), 'weapon_type', n.weapon_type);
  put(t('col.squad'), L('squad', n.squad));
  put(t('col.release'), n.release_date || '-');
  c.appendChild(dl);

  if (n.aliases?.length) {
    c.appendChild(el('h3', null, t('sheet.aliases', n.aliases.length)));
    const box = el('div', 'aliases');
    for (const a of n.aliases) box.appendChild(el('span', 'alias', a));
    c.appendChild(box);
  }

  const hist = (pickupsByRid.get(n.rid) || []).slice().sort((a, b) => a._start - b._start || a.no - b.no);
  c.appendChild(el('h3', null, t('sheet.history', hist.length)));
  if (!hist.length) {
    c.appendChild(el('p', 'sub', t('msg.noPickup')));
  } else {
    const box = el('div', 'hist');
    for (const p of hist) {
      const it = el('div', 'hist-item');
      const left = el('div');
      left.appendChild(el('span', 'when', fmtRange(p)));
      const right = el('div');
      if (p.rerun_of != null) right.appendChild(el('span', 'tag', t('msg.rerunOf', p.rerun_of)));
      if (p.tag) right.appendChild(el('span', 'tag', L('tag', p.tag)));
      right.appendChild(statusTag(p));
      it.append(left, right);
      box.appendChild(it);
    }
    c.appendChild(box);
  }

  /* 뒤로 가기가 탭을 옮기지 않고 시트를 닫도록 방문 기록을 하나 남긴다 */
  if ($('#sheet').hidden) { sheetFrom = document.activeElement; history.pushState({ sheet: true }, ''); }
  $('#sheet').hidden = false;
  $('.sheet-body').scrollTop = 0;
  $('.sheet-x').focus({ preventScroll: true });
}
let sheetBack = false;      // 시트를 닫으면서 스스로 뒤로 간다
function closeSheet(back = true) {
  if ($('#sheet').hidden) return;
  $('#sheet').hidden = true;
  if (back && history.state?.sheet) { sheetBack = true; history.back(); }
  if (sheetFrom?.isConnected) sheetFrom.focus({ preventScroll: true });
  sheetFrom = null;
}

/* 필터 아래 줄(싱크로 상한). */
function syncCap(on) {
  const side = $('#synccap');
  side.hidden = !on;
  if (!on) return;
  import('./synccap.js').then(m => m.renderSyncCap(side, { t, lang: lang(), nikkes: D.nikkes }));
}

const effectFilters = () => state.ef.size + state.tg.size + state.wh.size + state.wo.size + (state.kwq ? 1 : 0);

/* 접힌 채로도 무엇이 걸려 있는지는 알아야 하므로 단추에 개수를 붙인다. */
const activeFilters = () => conditions().length;
/* 이 탭에 걸린 조건마다 { label(), off() }. 자료를 받기 전에도 개수를 셀 수 있게 이름은 부를 때 만든다 */
function conditions() {
  const out = [], add = (label, off) => out.push({ label, off });
  for (const [axis, set] of Object.entries(state.sel)) {
    if (axis in PICKUP_AXES ? state.tab !== 'pickups' : axis === 'rarity' && state.tab === 'pickups') continue;
    for (const code of set) add(() => chipLabel(axis, code), () => set.delete(code));
  }
  if (state.overspec) add(() => L('corporation_sub_type', 'OVERSPEC'), () => { state.overspec = false; });
  if (state.squad) add(() => L('squad', state.squad), () => { state.squad = ''; });
  if (state.relFrom) add(() => `${t('f.releaseFrom')} ${state.relFrom}`, () => { state.relFrom = ''; });
  if (state.relTo) add(() => `${t('f.releaseTo')} ${state.relTo}`, () => { state.relTo = ''; });
  if (state.rerun !== 'all' && state.tab === 'pickups') add(() => t(state.rerun === 'first' ? 'f.firstOnly' : 'f.rerunOnly'), () => { state.rerun = 'all'; });
  if (state.tab === 'nikkes') {
    const d = () => D.effects, named = (list, ko) => { const x = list.find(y => y.name.ko === ko); return x ? efName(x) : ko; };
    for (const c of state.ef) {
      add(() => { const [e, tg] = parseCond(c); return e == null ? c : tg == null ? efName(d().effects[e]) : t('f.efQuickItem', efName(d().targets[tg]), efName(d().effects[e])); },
        () => state.ef.delete(c));
    }
    for (const [k, list] of [['tg', 'targets'], ['wh', 'whens'], ['wo', 'whos']]) {
      for (const v of state[k]) add(() => named(d()?.[list] || [], v), () => state[k].delete(v));
    }
    if (state.kwq) add(() => `${t('f.keyword')} "${state.kwq}"`, () => { state.kwq = ''; });
  }
  return out;
}
/* 입력칸을 지금 조건에 맞춘다 */
function syncInputs() {
  for (const [id, k] of [['q', 'q'], ['kwq', 'kwq'], ['squad', 'squad'], ['relFrom', 'relFrom'], ['relTo', 'relTo'], ['rerun', 'rerun']]) $('#' + id).value = state[k];
}
/* 결과가 없을 때 - 걸린 조건을 하나씩 또는 한꺼번에 풀 수 있게 한다 */
function paintEmpty(box, msg, hidden) {
  box.hidden = hidden;
  box.textContent = '';
  if (hidden) return;
  const list = conditions();
  if (state.q) list.unshift({ label: () => `"${state.q}"`, off: () => { state.q = ''; } });
  const redo = fn => () => { fn(); syncInputs(); render(); ($('#' + box.id + ' button') || $(`#panel-${state.tab} .rowbtn`))?.focus({ preventScroll: true }); };
  const chips = el('div', 'empty-conds');
  for (const c of list) {
    const b = el('button', 'btn-reset', c.label());
    b.type = 'button';
    b.setAttribute('aria-label', t('f.drop', c.label()));
    b.appendChild(el('span', null, '×'));
    b.onclick = redo(c.off);
    chips.appendChild(b);
  }
  const all = el('button', 'btn-reset', t('ui.reset'));
  all.type = 'button';
  all.onclick = redo(() => $('#reset').click());
  box.append(el('p', null, t(msg) + (list.length ? ' ' + t('f.dropHint') : '')), chips, all);
}

function paintFold() {
  $('#relNote').textContent = relSwapped() ? t('f.relSwapped') : '';
  $('#toResults').textContent = t('f.toResults', state.tab === 'pickups' ? filteredPickups().length : filteredNikkes().length);
  const open = state.filtersOpen[state.tab] !== false;
  const n = activeFilters();
  $('#filterBody').hidden = !open;
  /* 픽업일정 탭은 아이콘 칩을 접힌 채로도 보여준다 - 펼치면 그 아래에 픽업 전용 줄만 더 나온다 */
  const chipsUp = state.tab === 'pickups';
  $('#chipfilters').hidden = !open && !chipsUp;
  $('#pickupchips').hidden = !chipsUp;
  $('.filters-main').classList.toggle('is-folded', !open && !chipsUp);
  const efs = effectFilters(), efBtn = $('#effectToggle');
  const hasEf = state.tab === 'nikkes' && !!(D.keywords || D.effects);
  efBtn.hidden = !hasEf;
  $('#kwfilters').hidden = !hasEf || !state.effectsOpen;
  efBtn.setAttribute('aria-expanded', String(state.effectsOpen));
  efBtn.textContent = t('f.effects') + (efs ? ` (${efs})` : '');
  const btn = $('#filterToggle');
  btn.setAttribute('aria-expanded', String(open));
  btn.textContent = open ? t('ui.filterClose')
    : n ? `${t('ui.filterOpen')} (${n})` : t('ui.filterOpen');
}

/* ── 렌더 ─────────────────────────────────────────────────── */
/* 도구 탭의 스크립트를 받지 못하면 그 자리에 원인과 다시 시도 단추를 둔다. 실패한 모듈은 새로고침해야 다시 받는다 */
function openTool(id, job) {
  job.catch(err => {
    console.error(err);
    $('#' + id).replaceChildren(loadError(t, err, () => location.reload()));
  });
}

const paintTitle = () => { document.title = `${t('tab.' + state.tab)} - ${t('app.title')}`; };
function paintTabs() {
  paintTitle();
  $$('.tabs button').forEach(b => {
    if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}
function render() {
  paintTabs();
  $('#panel-nikkes').hidden = state.tab !== 'nikkes';
  $('#panel-pickups').hidden = state.tab !== 'pickups';
  $('#panel-stats').hidden = state.tab !== 'stats';
  $('#panel-calc').hidden = state.tab !== 'calc';
  $('#panel-arena').hidden = state.tab !== 'arena';
  $('#panel-outpost').hidden = state.tab !== 'outpost';
  $('#panel-nipago').hidden = state.tab !== 'nipago';
  $('#panel-intercept').hidden = state.tab !== 'intercept';
  $('#panel-olcombo').hidden = state.tab !== 'olcombo';
  $('#pickupfilters').hidden = state.tab !== 'pickups';
  $('#tlwrap').hidden = state.tab !== 'pickups';
  /* 도구 탭들은 니케/픽업과 별개라서 위쪽 필터가 걸리지 않는다 */
  $('.filters').hidden = ['calc', 'arena', 'outpost', 'nipago', 'olcombo', 'intercept'].includes(state.tab);
  paintFold();
  /* 싱크로 상한 계산기는 니케 리스트 탭에서만. */
  syncCap(state.tab === 'nikkes');

  if (state.tab === 'nipago') {
    writeHash();
    openTool('nipago', import('./nipago.js').then(m => m.renderNipago($('#nipago'),
      { t, L, lang: lang(), nikkes: D.nikkes, nikkeMatcher, iconEl, AXES })));
    return;
  }
  if (state.tab === 'olcombo') {
    writeHash();
    openTool('olcombo', import('./olcombo.js').then(m => m.renderOlCombo($('#olcombo'), { t, L, lang: lang(), nikkes: D.nikkes, nameOf })));
    return;
  }
  if (state.tab === 'intercept') {
    writeHash();
    openTool('intercept', import('./intercept.js').then(m => m.renderIntercept($('#intercept'), { t, L, lang: lang() })));
    return;
  }
  if (state.tab === 'arena') {
    writeHash();
    openTool('arena', import('./arena.js').then(m => m.renderArena($('#arena'),
      { t, L, lang: lang(), nikkes: D.nikkes, byRid, nameOf, iconEl, goTab })));
    return;
  }
  if (state.tab === 'outpost') {
    writeHash();
    openTool('outpost', import('./outpost.js').then(m => m.renderOutpost($('#outpost'), { t, L, lang: lang(), iconEl })));
    return;
  }
  if (state.tab === 'calc') {
    writeHash();
    openTool('calc', import('./calc.js').then(m => m.renderCalc($('#calc'),
      { t, L, lang: lang(), nikkes: D.nikkes, byRid, nameOf, iconEl, overspecMark, nikkeMatcher,
        // 계산기에서 오버로드 옵션을 니파고 탭으로 넘길 때 탭을 갈아 준다
        goTab })));
    return;
  }

  updateChipCounts();
  roveChips();
  if (state.tab === 'nikkes') updateEffectCounts();

  if (state.tab === 'nikkes') renderNikkes();
  else if (state.tab === 'pickups') renderPickups();
  else {
    const ns = filteredNikkes(), ps = filteredPickups();
    setCount(t('cnt.both', ns.length, ps.length));
    renderStats($('#stats'), ns, ps,
      { L, t, axisLabel, statusLabel, lang: lang(), statusOf, AXES, ELEMENT_COLOR, byRid, pickupsByRid, iconEl, onReset: () => { $('#reset').click(); $('#reset').focus(); } });
  }
  writeHash();
}

/* 탭 갈아 끼우기 - 탭 단추와, 탭끼리 자료를 넘기는 쪽(계산기 -> 니파고)이 같이 쓴다. */
function goTab(tab) {
  if (!TABS.includes(tab)) return;
  if (tab !== state.tab) { state.tab = tab; writeHash(true); }
  showTab();
}
function showTab() {
  closeTip();
  hideToast('roster');
  hideToast('trial');
  const wait = state.tab === 'nikkes' && !indexed;
  $('#loading').hidden = !wait;
  $('#app').hidden = wait;
  if (wait) {
    paintTabs();
    loadIndex().then(() => { if (state.tab === 'nikkes') showTab(); });
    return;
  }
  buildChips();
  render();
  /* 탭 줄이 가로로 스크롤되는 폭에서 지금 탭이 가려지지 않게 한다 */
  const bar = $('.tabs'), b = $('.tabs [aria-current]');
  bar.scrollLeft = b.offsetLeft - (bar.clientWidth - b.offsetWidth) / 2;
  measure();
}
/* 탭 줄의 가려진 쪽을 흐리게 하고, 붙어 다니는 칸이 쓰는 상단바 높이를 알린다 */
function measure() {
  const bar = $('.tabs');
  bar.classList.toggle('more-l', bar.scrollLeft > 4);
  bar.classList.toggle('more-r', bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 4);
  document.documentElement.style.setProperty('--top-h', `${$('.topbar').offsetHeight}px`);
}

/* ── 초기화 ───────────────────────────────────────────────── */
function wire() {
  $$('.tabs button').forEach(b => b.onclick = () => goTab(b.dataset.tab));
  $('.tabs').addEventListener('scroll', measure, { passive: true });
  for (const id of ['#nikkeBody', '#pickupBody', '#timeline']) rowKeys($(id));
  /* 목록 탭은 첫 줄로, 도구 탭은 제목으로 보낸다 */
  $('#skip').onclick = () => {
    const row = ['nikkes', 'pickups'].includes(state.tab) && $(`#panel-${state.tab} .rowbtn`), h = $(`#h-${state.tab}`);
    h.tabIndex = -1;
    (row || h).focus({ preventScroll: true });
    $(`#panel-${state.tab}`).scrollIntoView({ block: 'start' });
  };
  addEventListener('resize', measure);

  /* 저장하지 못한 내용이 있는 동안 위쪽에 알린다 */
  let unsaved = null;
  const paintUnsaved = () => { $('#unsaved').textContent = unsaved ? t('ui.unsaved_' + unsaved) : ''; };
  onUnsaved(cause => {
    if (cause === unsaved) return;
    unsaved = cause;
    paintUnsaved();
    if (!cause) hideToast('unsaved');
    /* 아래로 스크롤해 위쪽 안내가 보이지 않으면 알림 줄에도 띄운다 */
    else if ($('#unsaved').getBoundingClientRect().bottom < $('.topbar').getBoundingClientRect().bottom) {
      showToast(t('ui.unsaved_' + cause), { key: 'unsaved', close: t('ui.close') });
    }
  });
  /* 다른 탭에서 계정 자료를 바꾸면 그 자료를 쓰는 탭을 다시 그린다. 계산기 탭은 roster.js 가 스스로 맞춘다 */
  let account = readText('cp.roster');
  onExternal('cp.roster', () => {
    const now = readText('cp.roster');
    if (now === account) return;
    account = now;
    if (['nipago', 'arena', 'outpost', 'intercept'].includes(state.tab)) render();
  });

  let fillSquads;   // 스쿼드 옵션 재생성 (아래에서 채워짐)

  /* index.html 의 data-i18n* 속성을 현재 언어로 채운다. */
  const paintStatic = () => {
    $$('[data-i18n]').forEach(n => { n.textContent = t(n.dataset.i18n); });
    $$('[data-i18n-placeholder]').forEach(n => { n.placeholder = t(n.dataset.i18nPlaceholder); });
    $$('[data-i18n-title]').forEach(n => { n.title = t(n.dataset.i18nTitle); });
    $$('[data-i18n-aria]').forEach(n => { n.setAttribute('aria-label', t(n.dataset.i18nAria)); });
  };

  const paintLang = () => {
    $$('.langswitch button').forEach(x => x.classList.toggle('on', x.dataset.lang === state.lang));
    document.documentElement.lang = state.lang;
    paintTitle();
    paintStatic();
    $('#metaline').textContent = t('ui.meta', D.meta);
    paintTheme();
    paintUnsaved();
    fillSquads?.();
  };
  $$('.langswitch button').forEach(b => b.onclick = () => {
    state.lang = b.dataset.lang;
    writeText('lang', state.lang);
    paintLang();
    buildChips();
    buildEffects();
    render();
  });
  paintLang();

  /* 테마 - 기본 라이트. */
  function paintTheme() {
    const dark = document.documentElement.dataset.theme === 'dark';
    $('#themeIcon').textContent = dark ? '☀' : '☾';
    $('#theme').setAttribute('aria-pressed', dark);
    $('#theme').setAttribute('aria-label', t(dark ? 'ui.toLight' : 'ui.toDark'));
  }
  $('#theme').onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    writeText('theme', next);
    paintTheme();
    // 차트는 토큰을 JS 로 읽어 그리므로 테마가 바뀌면 다시 그려야 한다
    if (state.tab === 'stats') render();
  };
  paintTheme();

  let qTimer;
  $('#q').oninput = e => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { state.q = e.target.value.trim(); render(); }, 150);
  };
  $('#q').value = state.q;

  let kwTimer;
  $('#kwq').oninput = e => {
    clearTimeout(kwTimer);
    kwTimer = setTimeout(() => { state.kwq = e.target.value.trim(); render(); }, 150);
  };
  $('#kwq').value = state.kwq;

  const sq = $('#squad');
  const squadCodes = [...new Set(D.nikkes.map(n => n.squad).filter(Boolean))];
  fillSquads = () => {
    [...sq.querySelectorAll('option[value]:not([value=""])')].forEach(o => o.remove());
    squadCodes
      .slice()
      .sort((a, b) => L('squad', a).localeCompare(L('squad', b), state.lang))
      .forEach(code => {
        const o = el('option', null, L('squad', code));
        o.value = code;
        sq.appendChild(o);
      });
    sq.value = state.squad;
  };
  fillSquads();
  sq.onchange = () => { state.squad = sq.value; render(); };

  $('#relFrom').value = state.relFrom;
  $('#relFrom').onchange = e => { state.relFrom = e.target.value; render(); };
  $('#relTo').value = state.relTo;
  $('#relTo').onchange = e => { state.relTo = e.target.value; render(); };
  $('#rerun').value = state.rerun;
  $('#tlview').checked = state.timeline;
  $('#rerun').onchange = e => { state.rerun = e.target.value; render(); };
  phone.addEventListener('change', () => { if (state.tab === 'pickups') render(); });
  $('#tlview').onchange = e => { state.timeline = e.target.checked; render(); };

  /* 뒤로·앞으로 - 주소에 적힌 탭과 필터로 되돌린다 */
  addEventListener('popstate', () => {
    if (sheetBack) { sheetBack = false; return; }
    if (!$('#sheet').hidden) { closeSheet(false); return; }
    readHash();
    syncInputs();
    $('#tlview').checked = state.timeline;
    buildEffects();
    showTab();
  });

  $('#effectToggle').onclick = () => { state.effectsOpen = !state.effectsOpen; paintFold(); };
  $('#filterToggle').onclick = () => {
    state.filtersOpen[state.tab] = state.filtersOpen[state.tab] === false;
    paintFold();
  };

  $('#toResults').onclick = () => {
    state.filtersOpen[state.tab] = false;
    paintFold();
    const h = $(`#h-${state.tab}`);
    h.tabIndex = -1;
    h.focus({ preventScroll: true });
    $(`#panel-${state.tab}`).scrollIntoView({ block: 'start' });
  };

  $('#reset').onclick = () => {
    Object.keys(state.sel).forEach(k => state.sel[k].clear());
    ['ef', 'tg', 'wh', 'wo'].forEach(k => state[k].clear());
    Object.assign(state, { q: '', squad: '', overspec: false, relFrom: '', relTo: '', rerun: 'all', kwq: '' });
    syncInputs();
    render();
  };

  $$('[data-close]').forEach(n => { n.onclick = () => closeSheet(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  $('.sheet-body').addEventListener('keydown', e => trapTab(e.currentTarget, e));
}

(async function main() {
  try {
    readHash();
    await load();
  } catch (err) {
    $('#loading').hidden = true;
    const box = $('#error');
    /* 이때는 아직 언어를 화면에 적용하기 전이다 */
    document.documentElement.lang = state.lang;
    box.replaceWith(loadError(t, err, () => location.reload()));
    return;
  }
  wire();
  showTab();
})();
