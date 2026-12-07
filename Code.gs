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
 * 시트1 : A url | B title | C tags | D date | E memo | F id | G used | H comment
 * 메모  : A title | B body | C category | D tags | E date | F id
 * F열(id)은 처음 불러올 때 비어 있는 줄에 자동으로 채워집니다.
 * G열(used)은 "써먹음" 표시(써먹은 날짜), H열(comment)은 추가 코멘트입니다.
 * 메모 카테고리 목록은 스크립트 속성 NOTE_CATEGORIES에 저장됩니다.
 */

const LINK_SHEET = '시트1';
const NOTE_SHEET = '메모';
const ID_COL = 6; // F열
const USED_COL = 7; // G열
const COMMENT_COL = 8; // H열
const CATS_PROP = 'NOTE_CATEGORIES';
const LINK_FIELDS = ['url', 'title', 'tags', 'date', 'memo', 'id', 'used', 'comment'];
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
        notes: notes ? readAll_(notes, NOTE_FIELDS) : [],
        categories: getCats_()
      };
    }

    case 'addLink': {
      const it = req.item || {};
      const id = cleanId_(it.id);
      if (!id) return { ok: false, error: 'bad_request' };
      const sh = sheet_(LINK_SHEET);
      if (!sh) return { ok: false, error: 'no_sheet' };
      prepare_(sh, LINK_FIELDS);
      if (findRow_(sh, id) > 0) return { ok: true, id: id, duplicate: true }; // 재시도 시 중복 저장 방지
      sh.appendRow([it.url, it.title, it.tags, it.date, it.memo, id, it.used, it.comment].map(cell_));
      return { ok: true, id: id };
    }

    case 'updateLink': {
      const sh = sheet_(LINK_SHEET);
      const row = sh ? findRow_(sh, cleanId_(req.id)) : -1;
      if (row < 0) return { ok: false, error: 'not_found' };
      sh.getRange(row, 1, 1, 3).setValues([[req.url, req.title, req.tags].map(cell_)]);
      sh.getRange(row, 5).setValue(cell_(req.memo));
      // 써먹음·코멘트는 보내 온 경우에만 고친다 (예전 화면이 보낸 요청으로 지워지지 않게)
      patchLink_(sh, row, req);
      return { ok: true };
    }

    // 써먹음 표시나 코멘트만 고칠 때
    case 'patchLink': {
      const sh = sheet_(LINK_SHEET);
      const row = sh ? findRow_(sh, cleanId_(req.id)) : -1;
      if (row < 0) return { ok: false, error: 'not_found' };
      if (req.used === undefined && req.comment === undefined) return { ok: false, error: 'bad_request' };
      patchLink_(sh, row, req);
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
      prepare_(sh, NOTE_FIELDS);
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

    // 메모 카테고리 목록 저장. renames가 오면 그 카테고리를 쓰던 메모도 함께 고친다
    case 'saveCategories': {
      const list = cleanCats_(req.list);
      if (!list.length) return { ok: false, error: 'bad_request' };
      const map = {};
      let hasRename = false;
      (Array.isArray(req.renames) ? req.renames : []).forEach(function (r) {
        const from = String((r && r.from) || '').trim();
        const to = String((r && r.to) || '').trim();
        if (from && to && from !== to) { map[from] = to; hasRename = true; }
      });
      let changed = 0;
      const sh = hasRename ? sheet_(NOTE_SHEET) : null;
      const last = sh ? sh.getLastRow() : 0;
      if (sh && last >= 2) {
        const range = sh.getRange(2, 3, last - 1, 1);
        const vals = range.getValues().map(function (r) {
          const v = String(r[0]);
          if (Object.prototype.hasOwnProperty.call(map, v)) { changed++; return [cell_(map[v])]; }
          return [cell_(r[0])];
        });
        if (changed) range.setValues(vals);
      }
      PropertiesService.getScriptProperties().setProperty(CATS_PROP, JSON.stringify(list));
      return { ok: true, categories: list, changed: changed };
    }
  }
  return { ok: false, error: 'unknown_action' };
}

function patchLink_(sheet, row, req) {
  prepare_(sheet, LINK_FIELDS);
  if (req.used !== undefined) sheet.getRange(row, USED_COL).setValue(cell_(req.used));
  if (req.comment !== undefined) sheet.getRange(row, COMMENT_COL).setValue(cell_(req.comment));
}

// 저장해 둔 카테고리 목록 (아직 없으면 null → 화면이 기본 목록을 쓴다)
function getCats_() {
  const raw = PropertiesService.getScriptProperties().getProperty(CATS_PROP);
  if (!raw) return null;
  try {
    const list = cleanCats_(JSON.parse(raw));
    return list.length ? list : null;
  } catch (err) {
    return null;
  }
}

// 카테고리 이름 정리: 빈 것·겹치는 것·너무 긴 것(20자 초과)을 빼고, 목록은 40개까지
function cleanCats_(list) {
  const result = [];
  (Array.isArray(list) ? list : []).forEach(function (c) {
    const name = String(c === null || c === undefined ? '' : c).trim();
    if (name && name.length <= 20 && result.indexOf(name) < 0 && result.length < 40) result.push(name);
  });
  return result;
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

// F열부터 필요한 칸이 없으면 만들고, 머리글이 비어 있으면 이름(id, used, comment)을 적는다
function prepare_(sheet, fields) {
  const need = fields.length;
  const max = sheet.getMaxColumns();
  if (max < need) sheet.insertColumnsAfter(max, need - max);
  const range = sheet.getRange(1, ID_COL, 1, need - ID_COL + 1);
  const heads = range.getValues()[0];
  let changed = false;
  for (let i = 0; i < heads.length; i++) {
    if (!heads[i]) { heads[i] = fields[ID_COL - 1 + i]; changed = true; }
  }
  if (changed) range.setValues([heads]);
}

// 전체 읽기. id가 없는 줄에는 이때 id를 붙여 시트에 기록한다
function readAll_(sheet, fields) {
  prepare_(sheet, fields);
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const tz = ss_().getSpreadsheetTimeZone();
  const rows = sheet.getRange(2, 1, last - 1, fields.length).getValues();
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
