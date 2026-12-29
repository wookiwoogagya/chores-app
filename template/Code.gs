/**
 * 우리집 살림 로그 - Apps Script
 * 구글 시트 > 확장 프로그램 > Apps Script 에 전부 붙여넣고 저장한 뒤,
 * 위쪽 함수 목록에서 setup 을 골라 한 번 실행하세요. (한국 시간 기준)
 */
var APP_URL = 'https://wookiwoogagya.github.io/chores-app/template/';   // 캘린더 일정에 넣을 앱 주소
var WEEKDAY_TIME = '20:00';   // 평일 알림 시간
var WEEKEND_TIME = '10:00';   // 주말 알림 시간
var CAL_NAME = '집안일';
var TZ = 'Asia/Seoul';

// 처음 시작할 때 들어가는 집안일. 나중에 앱에서 추가, 수정, 삭제할 수 있어요.
// [id, 이름, 공간, 며칠마다, 아이콘, 주말에만?, 숨김?]
var STARTER = [
  ['oven', '전자레인지/오븐 청소', 'kitchen', 14, '🍞', false, false],
  ['stove', '가스레인지/인덕션 청소', 'kitchen', 14, '🔥', false, false],
  ['fridge', '냉장고 청소', 'kitchen', 90, '🧊', true, false],
  ['hood', '레인지후드 필터', 'kitchen', 60, '💨', true, false],
  ['bath', '화장실 청소', 'bathroom', 7, '🚽', true, false],
  ['towel', '수건 빨래', 'bathroom', 7, '🧻', false, false],
  ['vacuum', '청소기 돌리기', 'living', 4, '🧹', false, false],
  ['mop', '물걸레질', 'living', 14, '🪣', true, false],
  ['entrance', '현관 바닥 청소', 'living', 14, '🚪', false, false],
  ['window', '창문/방충망 청소', 'living', 90, '🪟', true, false],
  ['bedding', '이불/베개 커버 세탁', 'bedroom', 14, '🧺', true, false],
  ['closet', '옷장 정리', 'bedroom', 90, '👕', true, false],
  ['washer', '세탁기 통세척', 'laundry', 30, '🌀', true, false],
  ['dryer', '건조기 필터/콘덴서', 'laundry', 14, '🌬️', false, true],
  ['aircon', '에어컨 필터 청소', 'laundry', 30, '❄️', true, true],
  ['petgroom', '반려동물 미용', 'pet', 30, '✂️', true, true],
  ['petbowl', '반려동물 그릇 세척', 'daily', 1, '🥣', false, true]
];

// ---- 공통 규칙 (앱과 서버가 똑같이 사용) ----
var CAP_WEEKDAY = 2, CAP_WEEKEND = 3;
var HIDE_IDS = ['dishes', 'trash', 'recycle', 'clothes'];
var WEEKEND_IDS = ['bath-a', 'bath-b', 'window', 'balcony', 'shoe-cab', 'closet', 'mattress', 'bedding',
  'curtain', 'washer-tub', 'fridge', 'range-hood', 'dog-groom', 'dog-full-groom'];

function addDays(d, n) {
  var t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + Number(n));
  return t.toISOString().slice(0, 10);
}
function diffDays(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }
function weekday(d) { return new Date(d + 'T00:00:00Z').getUTCDay(); }
function isWeekend(d) { var w = weekday(d); return w === 0 || w === 6; }
function findTask(s, id) { return s.tasks.filter(function (t) { return t.id === id; })[0]; }
function lastFromLog(s, id) {
  return s.log.reduce(function (m, l) { return l.id === id && (!m || l.d > m) ? l.d : m; }, null);
}
// 예전 형식(마지막 완료일만 있음)을 새 형식으로 변환
function migrate(old) {
  var s = { v: 2, tasks: [], log: [] };
  (old.tasks || []).forEach(function (t) {
    var n = { id: String(t.id), name: String(t.name), category: t.category, days: Number(t.days) || 7,
      icon: t.icon || '🧽', lastDone: t.lastDone || null,
      weekend: WEEKEND_IDS.indexOf(t.id) >= 0, hidden: HIDE_IDS.indexOf(t.id) >= 0 };
    s.tasks.push(n);
    // 예전 앱에 남아 있던 직전 완료일도 기록으로 살림
    [t.prevLastDone, t.lastDone].forEach(function (d, k) {
      if (d && !(k === 0 && d >= (t.lastDone || ''))) s.log.push({ d: d, id: n.id, n: n.name, i: n.icon });
    });
  });
  return s;
}
// 오늘 추천할 집안일. extra = "더 하기"로 추가한 개수
function picks(s, today, extra) {
  var cap = isWeekend(today) ? CAP_WEEKEND : CAP_WEEKDAY;
  var used = 0;
  s.tasks.forEach(function (t) {
    if (t.category === 'daily') return;
    if (t.lastDone === today || (t.snoozedOn === today && t.snooze > today)) used++;
  });
  var due = s.tasks.filter(function (t) {
    if (t.hidden || t.category === 'daily' || (t.snooze && t.snooze > today)) return false;
    if (t.weekend && !isWeekend(today)) return false;
    return !t.lastDone || addDays(t.lastDone, t.days) <= today;
  });
  function score(t) { return t.lastDone ? Math.min(2, diffDays(t.lastDone, today) / t.days) : 1.5; }
  due.sort(function (a, b) { return score(b) - score(a) || a.days - b.days || (a.id < b.id ? -1 : 1); });
  return due.slice(0, Math.max(0, cap - used) + (extra || 0));
}
// 모든 변경은 이 함수 하나로 처리. 같은 요청이 두 번 와도 결과가 같음
function applyOp(s, op) {
  var t = findTask(s, op.id);
  if (op.type === 'done') {
    if (!t || !/^\d{4}-\d\d-\d\d$/.test(op.date)) return s;
    if (!s.log.some(function (l) { return l.id === op.id && l.d === op.date; }))
      s.log.push({ d: op.date, id: t.id, n: t.name, i: t.icon });
    t.lastDone = lastFromLog(s, t.id); t.snooze = null; t.snoozedOn = null;
  } else if (op.type === 'undo') {
    s.log = s.log.filter(function (l) { return !(l.id === op.id && l.d === op.date); });
    if (t) t.lastDone = lastFromLog(s, t.id);
  } else if (op.type === 'snooze') {
    if (t) { t.snooze = op.until; t.snoozedOn = op.on; }
  } else if (op.type === 'save') {
    var f = op.task;
    if (!t) { t = { id: String(op.id), lastDone: null }; s.tasks.push(t); }
    t.name = String(f.name).slice(0, 60); t.category = String(f.category); t.icon = String(f.icon).slice(0, 12);
    t.days = Math.max(1, Math.min(3650, parseInt(f.days, 10) || 7));
    t.weekend = !!f.weekend; t.hidden = !!f.hidden;
  } else if (op.type === 'delete') {
    s.tasks = s.tasks.filter(function (x) { return x.id !== op.id; });
  }
  return s;
}


function setup() {
  var p = PropertiesService.getScriptProperties();
  var id = p.getProperty('CAL_ID');
  if (!id || !CalendarApp.getCalendarById(id)) {
    id = CalendarApp.createCalendar(CAL_NAME, { timeZone: TZ }).getId();
    p.setProperty('CAL_ID', id);
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'morningJob') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('morningJob').timeBased().everyDays(1).atHour(5).inTimezone(TZ).create();
  morningJob();
  Logger.log('완료! 구글 캘린더에서 "' + CAL_NAME + '" 캘린더를 확인하세요.');
}

// 매일 새벽: 지난 날은 한 일만 남기고, 오늘 할 일 알림 일정을 만듦
function morningJob() {
  withLock(function () {
    var s = load(), t = today();
    for (var i = 3; i >= 1; i--) refreshDay(s, addDays(t, -i));
    refreshDay(s, t);
  });
}

function doGet() { return out(view(withLock(load))); }

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    return out(view(withLock(function () {
      var s = load(), ops = [];
      if (body.op) ops = [body.op];
      else if (body.tasks) {
        // 예전 앱이 아직 열려 있는 경우: 새로 완료한 것만 반영
        body.tasks.forEach(function (o) {
          var c = findTask(s, o.id);
          if (c && o.lastDone && (!c.lastDone || o.lastDone > c.lastDone)) ops.push({ type: 'done', id: o.id, date: o.lastDone });
        });
      }
      var days = {}; days[today()] = 1;
      ops.forEach(function (op) { s = applyOp(s, op); if (op.date) days[op.date] = 1; });
      if (ops.length) {
        save(s);
        Object.keys(days).forEach(function (d) {
          try { refreshDay(s, d); } catch (err) { console.error('캘린더 갱신 실패', err); }
        });
      }
      return s;
    })));
  } catch (err) {
    return out({ error: String(err) });
  }
}

function view(s) {
  var from = addDays(today(), -400);
  return { v: 2, tasks: s.tasks, log: s.log.filter(function (l) { return l.d >= from; }),
    cal: !!PropertiesService.getScriptProperties().getProperty('CAL_ID') };
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function today() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}

// ---- 저장: data 시트 A1 = 항목, "기록" 시트 = 완료 기록 ----
function sheet(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}
function load() {
  var raw = sheet('data').getRange('A1').getValue();
  var data = raw ? JSON.parse(raw) : { v: 2, tasks: STARTER.map(function (r) {
    return { id: r[0], name: r[1], category: r[2], days: r[3], icon: r[4], weekend: r[5], hidden: r[6], lastDone: null };
  }) };
  if (data.v !== 2) {
    if (raw) sheet('백업_v1').getRange('A1').setValue(raw);
    var s = migrate(data);
    save(s);
    return s;
  }
  var sh = sheet('기록'), n = sh.getLastRow() - 1;
  var rows = n > 0 ? sh.getRange(2, 1, n, 4).getValues() : [];
  data.log = rows.filter(function (r) { return r[0]; }).map(function (r) {
    var d = r[0] instanceof Date ? Utilities.formatDate(r[0], SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd') : String(r[0]);
    return { d: d, i: String(r[1]), n: String(r[2]), id: String(r[3]) };
  });
  return data;
}
function save(s) {
  var sh = sheet('기록'), old = sh.getLastRow();
  var rows = [['날짜', '아이콘', '집안일', 'id']].concat(s.log.map(function (l) { return [l.d, l.i, l.n, l.id]; }));
  sh.getRange(1, 1, rows.length, 4).setNumberFormat('@').setValues(rows);
  if (old > rows.length) sh.getRange(rows.length + 1, 1, old - rows.length, 4).clearContent();
  sheet('data').getRange('A1').setValue(JSON.stringify({ v: 2, tasks: s.tasks }));
}

// ---- 캘린더: 이 스크립트가 만든 일정(태그 있음)만 건드림 ----
function refreshDay(s, d) {
  var id = PropertiesService.getScriptProperties().getProperty('CAL_ID');
  var cal = id && CalendarApp.getCalendarById(id);
  if (!cal) return;
  var daily = {};
  s.tasks.forEach(function (t) { if (t.category === 'daily') daily[t.id] = 1; });
  var done = s.log.filter(function (l) { return l.d === d && !daily[l.id]; }).map(function (l) { return l.n; });
  var left = d === today() ? picks(s, d).map(function (t) { return t.name; }) : [];
  var title = done.length ? '✓ ' + done.join(', ') + (left.length ? ' / 남은 일: ' + left.join(', ') : '')
    : left.length ? '오늘: ' + left.join(', ') : '';
  var allDay = !left.length;

  var start = new Date(d + 'T00:00:00+09:00'), end = new Date(addDays(d, 1) + 'T00:00:00+09:00');
  var mine = cal.getEvents(start, end).filter(function (ev) { return ev.getTag('chores') === d; });
  var keep = null;
  mine.forEach(function (ev) {
    if (!keep && title && ev.isAllDayEvent() === allDay) keep = ev; else ev.deleteEvent();
  });
  if (!title) return;
  if (keep) { if (keep.getTitle() !== title) keep.setTitle(title); return; }
  var opt = { description: '완료 누르기: ' + APP_URL }, ev;
  if (allDay) {
    ev = cal.createAllDayEvent(title, Utilities.parseDate(d + ' 12:00', Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'), opt);
    ev.removeAllReminders();
  } else {
    var at = new Date(d + 'T' + (isWeekend(d) ? WEEKEND_TIME : WEEKDAY_TIME) + ':00+09:00');
    ev = cal.createEvent(title, at, new Date(at.getTime() + 30 * 60000), opt);
    ev.removeAllReminders();
    ev.addPopupReminder(5);
  }
  ev.setTag('chores', d);
}
