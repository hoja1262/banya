/**
 * 지혜의 창 — 서버 (Google Apps Script)
 *
 * 이 파일은 구글 시트의 [확장 프로그램 → Apps Script] 편집기에 붙여넣는 코드입니다.
 * GitHub에는 보관용으로만 올라갑니다 (여기서 실행되지 않음).
 *
 * ── 설치 ──
 * 1. Apps Script 편집기 → 왼쪽 톱니바퀴(프로젝트 설정) → 스크립트 속성
 *    → 속성 추가:  이름 API_KEY , 값 = 직접 정한 암호
 *    (암호는 이 파일에 절대 적지 않습니다)
 * 2. 이 코드 전체를 Code.gs에 붙여넣고 저장
 * 3. 배포 → 배포 관리 → 연필(수정) → 버전 "새 버전" → 배포
 *    (이렇게 하면 주소가 바뀌지 않습니다)
 *
 * ── 시트 구조 ──
 * 시트1 : A url | B title | C tags | D date | E memo | F id
 * 메모  : A title | B body | C category | D tags | E date | F id
 * F열(id)은 처음 불러올 때 비어 있는 줄에 자동으로 채워집니다.
 */

const LINK_SHEET = '시트1';
const NOTE_SHEET = '메모';
const ID_COL = 6; // F열
const LINK_FIELDS = ['url', 'title', 'tags', 'date', 'memo', 'id'];
const NOTE_FIELDS = ['title', 'body', 'category', 'tags', 'date', 'id'];

// 주소만 열어서는 아무것도 내주지 않는다
function doGet() {
  return ContentService.createTextOutput('ok');
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return out_({ ok: false, error: 'bad_request' });
  }

  // 열쇠 검사: 서버에 열쇠가 없으면 전부 거절 (실수로 열린 채 배포되는 것 방지)
  const serverKey = PropertiesService.getScriptProperties().getProperty('API_KEY');
  if (!serverKey) return out_({ ok: false, error: 'server_key_not_set' });
  if (!req || typeof req.key !== 'string' || req.key !== serverKey) {
    return out_({ ok: false, error: 'unauthorized' });
  }

  // 동시에 두 요청이 같은 줄을 건드리지 않게 한 번에 하나씩 처리
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return out_({ ok: false, error: 'busy' });
  }
  try {
    return out_(handle_(req));
  } catch (err) {
    return out_({ ok: false, error: 'server_error', detail: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

function handle_(req) {
  switch (req.action) {
    case 'load': {
      const links = sheet_(LINK_SHEET);
      const notes = sheet_(NOTE_SHEET);
      return {
        ok: true,
        links: links ? readAll_(links, LINK_FIELDS) : [],
        notes: notes ? readAll_(notes, NOTE_FIELDS) : []
      };
    }

    case 'addLink': {
      const it = req.item || {};
      const id = cleanId_(it.id);
      if (!id) return { ok: false, error: 'bad_request' };
      const sh = sheet_(LINK_SHEET);
      if (!sh) return { ok: false, error: 'no_sheet' };
      prepare_(sh);
      if (findRow_(sh, id) > 0) return { ok: true, id: id, duplicate: true }; // 재시도 시 중복 저장 방지
      sh.appendRow([it.url, it.title, it.tags, it.date, it.memo, id].map(cell_));
      return { ok: true, id: id };
    }

    case 'updateLink': {
      const sh = sheet_(LINK_SHEET);
      const row = sh ? findRow_(sh, cleanId_(req.id)) : -1;
      if (row < 0) return { ok: false, error: 'not_found' };
      sh.getRange(row, 1, 1, 3).setValues([[req.url, req.title, req.tags].map(cell_)]);
      sh.getRange(row, 5).setValue(cell_(req.memo));
      return { ok: true };
    }

    case 'deleteLink': {
      const sh = sheet_(LINK_SHEET);
      const row = sh ? findRow_(sh, cleanId_(req.id)) : -1;
      if (row < 0) return { ok: false, error: 'not_found' };
      sh.deleteRow(row);
      return { ok: true };
    }

    case 'addNote': {
      const id = cleanId_(req.id);
      if (!id) return { ok: false, error: 'bad_request' };
      const sh = sheet_(NOTE_SHEET);
      if (!sh) return { ok: false, error: 'no_sheet' };
      prepare_(sh);
      if (findRow_(sh, id) > 0) return { ok: true, id: id, duplicate: true };
      sh.appendRow(['', req.body, req.category, req.tags, req.date, id].map(cell_));
      return { ok: true, id: id };
    }

    case 'updateNote': {
      const sh = sheet_(NOTE_SHEET);
      const row = sh ? findRow_(sh, cleanId_(req.id)) : -1;
      if (row < 0) return { ok: false, error: 'not_found' };
      sh.getRange(row, 2, 1, 3).setValues([[req.body, req.category, req.tags].map(cell_)]);
      return { ok: true };
    }

    case 'deleteNote': {
      const sh = sheet_(NOTE_SHEET);
      const row = sh ? findRow_(sh, cleanId_(req.id)) : -1;
      if (row < 0) return { ok: false, error: 'not_found' };
      sh.deleteRow(row);
      return { ok: true };
    }
  }
  return { ok: false, error: 'unknown_action' };
}

// ── 도우미 ──

function ss_() {
  // 스크립트 속성에 SHEET_ID가 있으면 그 시트를, 없으면 이 스크립트가 붙어 있는 시트를 쓴다
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name) {
  return ss_().getSheetByName(name);
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// F열이 없으면 만들고, 머리글이 비어 있으면 'id'라고 적는다
function prepare_(sheet) {
  const max = sheet.getMaxColumns();
  if (max < ID_COL) sheet.insertColumnsAfter(max, ID_COL - max);
  const head = sheet.getRange(1, ID_COL);
  if (!head.getValue()) head.setValue('id');
}

// 전체 읽기. id가 없는 줄에는 이때 id를 붙여 시트에 기록한다
function readAll_(sheet, fields) {
  prepare_(sheet);
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const tz = ss_().getSpreadsheetTimeZone();
  const rows = sheet.getRange(2, 1, last - 1, ID_COL).getValues();
  const result = [];
  let changed = false;
  rows.forEach(function (r) {
    const hasData = r.slice(0, ID_COL - 1).some(function (v) { return v !== '' && v !== null; });
    if (!hasData) return; // 빈 줄은 건너뜀
    if (!r[ID_COL - 1]) {
      r[ID_COL - 1] = Utilities.getUuid();
      changed = true;
    }
    const item = {};
    fields.forEach(function (f, i) { item[f] = text_(r[i], tz); });
    result.push(item);
  });
  if (changed) {
    sheet.getRange(2, ID_COL, last - 1, 1).setValues(rows.map(function (r) { return [r[ID_COL - 1] || '']; }));
  }
  return result;
}

// id로 줄 번호 찾기 (없으면 -1). 줄 번호를 화면에서 받지 않는 것이 핵심
function findRow_(sheet, id) {
  if (!id) return -1;
  const last = sheet.getLastRow();
  if (last < 2 || sheet.getMaxColumns() < ID_COL) return -1;
  const ids = sheet.getRange(2, ID_COL, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) return i + 2;
  }
  return -1;
}

function cleanId_(id) {
  if (id === undefined || id === null) return '';
  return String(id).trim().slice(0, 64);
}

// 시트에서 읽은 값을 항상 글자로 돌려준다 (날짜 칸은 시트 시간대 기준 YYYY-MM-DD)
function text_(v, tz) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  }
  return String(v);
}

// 시트에 쓸 값. '='나 '+'로 시작하면 수식으로 바뀌지 않게 글자로 고정한다
function cell_(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /^[=+]/.test(s) ? "'" + s : s;
}
