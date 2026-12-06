/**
 * ============================================================================
 * ACADIX PRO - GOOGLE APPS SCRIPT + GOOGLE SHEETS DATABASE ADAPTER
 * ============================================================================
 * Cara Deploy:
 * 1. Buka Google Sheets baru -> Extensions -> Apps Script.
 * 2. Hapus kode default, tempel seluruh isi file ini, lalu Save.
 * 3. Klik Deploy -> New deployment -> Type: Web app.
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Salin URL Web App yang muncul dan tempel ke .env / Koyeb:
 *    APPS_SCRIPT_URL=https://script.google.com/macros/s/xxxxx/exec
 * ============================================================================
 */

const MAX_QUIZ_HISTORY_PER_USER = 35;

const COLLECTIONS = {
  'users.json': {
    sheetName: 'Users',
    isObject: false,
    headers: ['id', 'email', 'passwordHash', 'name', 'role', 'createdAt']
  },
  'events.json': {
    sheetName: 'Events',
    isObject: false,
    headers: ['id', 'title', 'type', 'category', 'start', 'end', 'allDay', 'room', 'lecturer', 'notes', 'color', 'userId', 'remindersSent']
  },
  'tasks.json': {
    sheetName: 'Tasks',
    isObject: false,
    headers: ['id', 'title', 'course', 'deadline', 'priority', 'completed', 'notes', 'userId', 'completedAt']
  },
  'notes.json': {
    sheetName: 'Notes',
    isObject: false,
    headers: ['id', 'title', 'course', 'date', 'content', 'tags', 'userId']
  },
  'files.json': {
    sheetName: 'Files',
    isObject: false,
    headers: ['id', 'name', 'storedName', 'course', 'type', 'size', 'date', 'url', 'userId']
  },
  'quiz_history.json': {
    sheetName: 'QuizHistory',
    isObject: false,
    headers: ['id', 'userId', 'fileId', 'fileName', 'course', 'score', 'totalQuestions', 'correctCount', 'wrongCount', 'topicStats', 'answers', 'chatHistory', 'timestamp']
  },
  'grades.json': {
    sheetName: 'Grades',
    isObject: true,
    headers: ['key', 'payload']
  },
  'notif_settings.json': {
    sheetName: 'NotifSettings',
    isObject: true,
    headers: ['key', 'payload']
  }
};

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function ensureSheet_(collection) {
  const cfg = COLLECTIONS[collection];
  if (!cfg) {
    throw new Error('Koleksi tidak dikenal: ' + collection);
  }
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(cfg.sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(cfg.sheetName);
    sheet.getRange(1, 1, 1, cfg.headers.length).setValues([cfg.headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, cfg.headers.length).setFontWeight('bold');
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, cfg.headers.length).setValues([cfg.headers]);
    sheet.setFrozenRows(1);
  }
  return { sheet, cfg };
}

function serializeCell_(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'object') return JSON.stringify(val);
  return val;
}

function parseCell_(val, header) {
  if (val === '' || val === null || val === undefined) {
    if (header === 'tags' || header === 'remindersSent' || header === 'answers' || header === 'chatHistory') return [];
    if (header === 'topicStats') return {};
    return undefined;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.parse(trimmed);
      } catch (_) {}
    }
  }
  if (header === 'allDay' || header === 'completed') {
    if (typeof val === 'boolean') return val;
    return String(val).toLowerCase() === 'true';
  }
  if (['score', 'totalQuestions', 'correctCount', 'wrongCount'].indexOf(header) !== -1) {
    return Number(val) || 0;
  }
  return val;
}

function readCollection_(collection) {
  const { sheet, cfg } = ensureSheet_(collection);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return cfg.isObject ? null : [];
  }

  const values = sheet.getRange(2, 1, lastRow - 1, cfg.headers.length).getValues();

  if (cfg.isObject) {
    const firstPayload = values[0][1];
    if (!firstPayload) return null;
    try {
      return typeof firstPayload === 'string' ? JSON.parse(firstPayload) : firstPayload;
    } catch (_) {
      return null;
    }
  }

  return values
    .filter(row => row.some(cell => cell !== '' && cell !== null && cell !== undefined))
    .map(row => {
      const item = {};
      cfg.headers.forEach((h, idx) => {
        const parsed = parseCell_(row[idx], h);
        if (parsed !== undefined) {
          item[h] = parsed;
        }
      });
      return item;
    });
}

function enforceQuizHistoryLimit_(items) {
  if (!Array.isArray(items)) return [];
  const grouped = {};
  items.forEach(item => {
    const uid = item.userId || '__anon__';
    if (!grouped[uid]) grouped[uid] = [];
    grouped[uid].push(item);
  });

  let result = [];
  Object.keys(grouped).forEach(uid => {
    const userItems = grouped[uid].sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
    result = result.concat(userItems.slice(0, MAX_QUIZ_HISTORY_PER_USER));
  });

  // Urutkan keseluruhan terbaru di atas
  result.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
  return result;
}

function writeCollection_(collection, data) {
  const { sheet, cfg } = ensureSheet_(collection);
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, cfg.headers.length).clearContent();
  }

  if (cfg.isObject) {
    const payload = JSON.stringify(data || {});
    sheet.getRange(2, 1, 1, 2).setValues([['default', payload]]);
    return data;
  }

  let items = Array.isArray(data) ? data : [];
  if (collection === 'quiz_history.json') {
    items = enforceQuizHistoryLimit_(items);
  }

  if (items.length === 0) return [];

  const rows = items.map(item => cfg.headers.map(h => serializeCell_(item[h])));
  sheet.getRange(2, 1, rows.length, cfg.headers.length).setValues(rows);
  return items;
}

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = params.action || 'read';
    const collection = params.collection || 'events.json';

    if (action === 'ping') {
      return jsonResponse_({ success: true, message: 'Acadix PRO Apps Script DB Ready!' });
    }

    if (action === 'read') {
      const data = readCollection_(collection);
      return jsonResponse_({ success: true, collection, data });
    }

    return jsonResponse_({ success: false, message: 'Action GET tidak didukung: ' + action });
  } catch (err) {
    return jsonResponse_({ success: false, error: err.message });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const body = e && e.postData && e.postData.contents ? JSON.parse(e.postData.contents) : {};
    const action = body.action || 'write';
    const collection = body.collection;

    if (!collection || !COLLECTIONS[collection]) {
      return jsonResponse_({ success: false, message: 'Collection wajib diisi dan valid.' });
    }

    if (action === 'write') {
      const saved = writeCollection_(collection, body.data);
      return jsonResponse_({ success: true, action, collection, data: saved });
    }

    if (action === 'create') {
      const current = readCollection_(collection) || [];
      if (!Array.isArray(current)) {
        return jsonResponse_({ success: false, message: 'Create hanya untuk koleksi array.' });
      }
      current.push(body.data);
      const saved = writeCollection_(collection, current);
      return jsonResponse_({ success: true, action, collection, data: body.data, count: saved.length });
    }

    if (action === 'update') {
      const current = readCollection_(collection) || [];
      const id = body.id;
      const idx = current.findIndex(item => item.id === id);
      if (idx === -1) {
        return jsonResponse_({ success: false, message: 'Item tidak ditemukan: ' + id });
      }
      current[idx] = Object.assign({}, current[idx], body.data);
      writeCollection_(collection, current);
      return jsonResponse_({ success: true, action, collection, data: current[idx] });
    }

    if (action === 'delete') {
      let current = readCollection_(collection) || [];
      const id = body.id;
      const before = current.length;
      current = current.filter(item => item.id !== id);
      if (current.length === before) {
        return jsonResponse_({ success: false, message: 'Item tidak ditemukan: ' + id });
      }
      writeCollection_(collection, current);
      return jsonResponse_({ success: true, action, collection, deletedId: id });
    }

    if (action === 'deleteAllQuizHistory') {
      let current = readCollection_('quiz_history.json') || [];
      const userId = body.userId;
      if (userId && userId !== '*') {
        current = current.filter(item => item.userId && item.userId !== userId);
      } else {
        current = [];
      }
      writeCollection_('quiz_history.json', current);
      return jsonResponse_({ success: true, action, remaining: current.length });
    }

    return jsonResponse_({ success: false, message: 'Action POST tidak dikenal: ' + action });
  } catch (err) {
    return jsonResponse_({ success: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}
