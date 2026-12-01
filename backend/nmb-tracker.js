// NMB P2P Item Tracker: reads the Excel workbook and turns it into the data
// object that public/nmbtracker.html renders (the same shape as its embedded
// `EMBED` constant).
//
// The workbook is formula-heavy and files saved by some tools do not carry
// cached formula results, so every derived value (status, % complete, days
// overdue, ETC, rollups) is recomputed here from the input cells, using the
// same rules as the formulas on the "Item Tracker" sheet.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// Budget pools are not stored in the workbook (they come from the SOW), so
// they are configurable here / via env.
// Read lazily: server.js loads its .env files after imports are evaluated.
const budget = () => ({
  delivery: Number(process.env.NMB_TRACKER_DELIVERY_BUDGET_HRS || 1440),
  kt: Number(process.env.NMB_TRACKER_KT_BUDGET_HRS || 200),
  additional: Number(process.env.NMB_TRACKER_ADDITIONAL_BUDGET_HRS || 0),
});

const SHEET_ITEMS = 'Item Tracker';
const SHEET_ADDITIONAL = 'Additional Efforts';
const SHEET_KT = 'KT_Tracker';

// Item Tracker columns (row 3 headers).
const COL = {
  id: 1, // A  ID
  type: 2, // B  Item Type
  name: 3, // C  Item / Stage
  rowType: 4, // D  Row Type: Category | Item | Stage
  dom: 5, // E  Domain
  owner: 6, // F  ASPL SME
  sme: 7, // G  NMB SME
  start: 8, // H  Start
  target: 9, // I  Target
  register: 10, // J  Register Status
  pct: 11, // K  % Complete
  blocker: 14, // N  Blocker description
  wait: 15, // O  Waiting on
  next: 16, // P  Next action
  est: 17, // Q  Est. Hrs
  appr: 18, // R  Approved Hrs
  act: 19, // S  Actual Hrs
  prio: 25, // Y  Priority
};

const FIRST_DATA_ROW = 5;

// ---------- cell helpers ----------

function raw(cell) {
  let v = cell?.value;
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('result' in v || 'formula' in v || 'sharedFormula' in v) {
      v = v.result;
      if (v && typeof v === 'object' && 'error' in v) return null;
      return v ?? null;
    }
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.text != null) return v.text; // hyperlink
    if ('error' in v) return null;
  }
  return v;
}

function isFormula(cell) {
  const v = cell?.value;
  return Boolean(v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v));
}

function str(cell) {
  const v = raw(cell);
  if (v == null) return '';
  if (v instanceof Date) return isoDate(v);
  return String(v).trim();
}

function numOrNull(cell) {
  const v = raw(cell);
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

const num = (cell) => numOrNull(cell) ?? 0;

function isoDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function dateOf(cell) {
  const v = raw(cell);
  if (v == null || v === '') return null;
  if (v instanceof Date) return isoDate(v);
  if (typeof v === 'number') {
    // Excel serial date
    return isoDate(new Date(Math.round((v - 25569) * 864e5)));
  }
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : isoDate(d);
}

const r2 = (x) => Math.round(x * 100) / 100;
const r4 = (x) => Math.round(x * 10000) / 10000;
const sumBy = (arr, fn) => arr.reduce((t, x) => t + fn(x), 0);

// Excel NETWORKDAYS(start, end): weekdays between the two dates, inclusive.
function networkDays(startIso, endIso) {
  let a = Date.parse(startIso + 'T00:00:00Z');
  let b = Date.parse(endIso + 'T00:00:00Z');
  const sign = a <= b ? 1 : -1;
  if (sign < 0) [a, b] = [b, a];
  let n = 0;
  for (let t = a; t <= b; t += 864e5) {
    const d = new Date(t).getUTCDay();
    if (d !== 0 && d !== 6) n++;
  }
  return n * sign;
}

// ---------- sheet readers ----------

function readItems(ws, statusDate) {
  const cats = [];
  const items = [];
  let cur = null;

  const late = (target) => Boolean(target && target < statusDate);
  const overdue = (target) => (late(target) ? networkDays(target, statusDate) - 1 : 0);

  for (let r = FIRST_DATA_ROW; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const c = (k) => row.getCell(COL[k]);
    const rowType = str(c('rowType'));

    if (rowType === 'Category') {
      cats.push({ type: str(c('type')), name: str(c('name')) });
      cur = null;
      continue;
    }

    if (rowType === 'Item') {
      cur = {
        id: str(c('id')),
        cat: str(c('type')),
        dom: str(c('dom')),
        name: str(c('name')),
        owner: str(c('owner')),
        sme: str(c('sme')),
        prio: str(c('prio')),
        start: dateOf(c('start')),
        target: dateOf(c('target')),
        register: str(c('register')),
        blocker: str(c('blocker')),
        wait: str(c('wait')),
        next: str(c('next')),
        // Item-row estimate is usually =SUM(stage estimates); use a typed value if present.
        estTyped: isFormula(c('est')) ? null : numOrNull(c('est')),
        estCached: numOrNull(c('est')),
        stagesRaw: [],
      };
      items.push(cur);
      continue;
    }

    if (rowType === 'Stage' && cur) {
      const pct = numOrNull(c('pct'));
      const target = dateOf(c('target'));
      const est = numOrNull(c('est'));
      const appr = numOrNull(c('appr'));
      const act = numOrNull(c('act'));
      const p = pct ?? 0;
      const status = p >= 1 ? 'Completed' : late(target) ? 'Delayed' : p > 0 ? 'In Progress' : 'Not Started';
      cur.stagesRaw.push({
        name: str(c('name')),
        pct,
        status,
        target,
        est,
        appr: appr ?? 0,
        act: act ?? 0,
        // ETC per stage: blank estimate -> blank, complete -> 0, else max(est - actual, 0)
        etc: est == null ? 0 : p >= 1 ? 0 : Math.max(est - (act ?? 0), 0),
        over: target && p < 1 ? overdue(target) : 0,
      });
    }
  }

  const out = [];
  for (const it of items) {
    if (it.register === 'Not Required') continue;
    const st = it.stagesRaw;
    const pcts = st.map((s) => s.pct).filter((x) => x != null);
    const pct = pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : 0;

    let status;
    if (it.register === 'On Hold') status = 'On Hold';
    else if (pct >= 1) status = 'Completed';
    else if (it.blocker) status = 'Blocked';
    else if (st.some((s) => s.status === 'Delayed') || late(it.target)) status = 'Delayed';
    else if (pct > 0 || it.register === 'In Progress') status = 'In Progress';
    else status = 'Not Started';

    const over =
      it.register === 'On Hold' || pct >= 1
        ? 0
        : Math.max(overdue(it.target), ...st.map((s) => s.over), 0);

    const appr = sumBy(st, (s) => s.appr);
    const act = sumBy(st, (s) => s.act);
    const etc = sumBy(st, (s) => s.etc);
    const stageEst = sumBy(st, (s) => s.est ?? 0);
    const orig = it.estTyped ?? (st.length ? stageEst : it.estCached ?? 0);
    const a = (k) => st[k]?.act ?? 0;

    out.push({
      start: it.start,
      orig: r2(orig),
      act: r2(act),
      etc: r2(etc),
      id: it.id,
      cat: it.cat,
      dom: it.dom || '(Not assigned)',
      name: it.name,
      owner: it.owner,
      sme: it.sme,
      prio: it.prio,
      target: it.target,
      pct: r4(pct),
      status,
      over,
      blocker: it.blocker,
      wait: it.wait,
      next: it.next,
      nowner: '',
      appr: r2(appr),
      stages: st.map((s) => [s.name, s.pct ?? 0, s.status, r2(s.appr), r2(s.act)]),
      rev: r2(act + etc),
      // Phases: Analysis (S1+S2), Dev + unit test (S3), Testing (S4+S5),
      // Deploy to UAT (S6), Deploy to Prod (S7+S8) - actual hours.
      ph: [a(0) + a(1), a(2), a(3) + a(4), a(5), a(6) + a(7)].map(r2),
    });
  }

  const catsOut = cats.map((c) => {
    const x = out.filter((i) => i.cat === c.type);
    const s = (k) => r2(sumBy(x, (i) => i[k]));
    return {
      type: c.type,
      name: c.name,
      orig: s('orig'),
      rev: s('rev'),
      ph: [0, 1, 2, 3, 4].map((k) => r2(sumBy(x, (i) => i.ph[k]))),
      appr: s('appr'),
      act: s('act'),
      bal: r2(s('appr') - s('act')),
      etc: s('etc'),
    };
  });

  return { items: out, cats: catsOut };
}

// Header-name lookup so column moves in the effort sheets don't break parsing.
function headerMap(ws, headerRow = 1) {
  const map = {};
  ws.getRow(headerRow).eachCell((cell, col) => {
    const h = str(cell).toLowerCase();
    if (h) map[h] = col;
  });
  return (...names) => {
    for (const n of names) {
      const hit = Object.keys(map).find((h) => h.startsWith(n.toLowerCase()));
      if (hit) return map[hit];
    }
    return null;
  };
}

function personHours(row, cPeople, cDur, cTotal) {
  const people = numOrNull(row.getCell(cPeople));
  const dur = numOrNull(row.getCell(cDur));
  if (people != null && dur != null) return { people, hrs: people * dur };
  return { people: people ?? 0, hrs: cTotal ? num(row.getCell(cTotal)) : 0 };
}

function readAdditional(ws) {
  if (!ws) return [];
  const h = headerMap(ws);
  const cDate = h('date'), cCat = h('category'), cTask = h('open tasks', 'task');
  const cPeople = h('aspl resources'), cDur = h('duration'), cTotal = h('total person');
  const rows = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const date = dateOf(row.getCell(cDate));
    const cat = str(row.getCell(cCat));
    const task = str(row.getCell(cTask));
    if (!date && !task) continue;
    const { people, hrs } = personHours(row, cPeople, cDur, cTotal);
    rows.push({ date, cat, task, people, hrs });
  }
  return rows;
}

function readKt(ws) {
  if (!ws) return [];
  const h = headerMap(ws);
  const cDate = h('kt date', 'date'), cTopic = h('kt topic', 'topic');
  const cPeople = h('aspl resources'), cDur = h('duration'), cTotal = h('total person');
  const cStatus = h('status');
  const rows = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const date = dateOf(row.getCell(cDate));
    const topic = str(row.getCell(cTopic));
    if (!date && !topic) continue;
    const { people, hrs } = personHours(row, cPeople, cDur, cTotal);
    rows.push([date, topic, people, r2(hrs), cStatus ? str(row.getCell(cStatus)) : '']);
  }
  return rows;
}

function pool(name, approved, consumed) {
  const remaining = r2(approved - consumed);
  const burn = approved ? r2(consumed / approved) : 0;
  const status = !approved ? 'No approval' : consumed > approved ? 'Over budget' : 'On track';
  return [name, approved, r2(consumed), remaining, burn, status];
}

// ---------- public API ----------

export async function parseNmbTrackerWorkbook(buffer) {
  // Loaded lazily so a missing dependency can only break this endpoint, never the whole server.
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const ws = wb.getWorksheet(SHEET_ITEMS);
  if (!ws) throw new Error(`Sheet "${SHEET_ITEMS}" not found in workbook.`);

  // Status date lives in J1 of the Item Tracker.
  const statusDate = dateOf(ws.getCell('J1')) || isoDate(new Date());
  const { items, cats } = readItems(ws, statusDate);
  if (!items.length) throw new Error('No items found on the Item Tracker sheet.');

  const additional = readAdditional(wb.getWorksheet(SHEET_ADDITIONAL));
  // Internal "Meeting" rows are not charged to the budget (matches the sheet's
  // "Charged to budget" total).
  const ae = additional
    .filter((a) => a.cat && a.cat !== 'Meeting')
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .map((a) => [a.date, a.cat, a.task, a.people, r2(a.hrs)]);

  const kt = readKt(wb.getWorksheet(SHEET_KT));

  const BUDGET = budget();
  const deliveryHrs = sumBy(items, (i) => i.act);
  const ktHrs = sumBy(kt, (k) => k[3]);
  const aeHrs = sumBy(ae, (a) => a[4]);
  const eff = [
    pool('Delivery', BUDGET.delivery, deliveryHrs),
    pool('KT', BUDGET.kt, ktHrs),
    pool('Additional efforts', BUDGET.additional, aeHrs),
    pool('Total', BUDGET.delivery + BUDGET.kt + BUDGET.additional, deliveryHrs + ktHrs + aeHrs),
  ];

  return { ae, kt, date: statusDate, items, cats, eff };
}

// ---------- source loading + cache ----------

const cacheMs = () => Math.max(0, Number(process.env.NMB_TRACKER_CACHE_SECONDS || 60)) * 1000;
let cache = null; // { at, version, payload }
let inflight = null;
let loggedStableId = null;

function graphShareId(url) {
  return 'u!' + Buffer.from(url, 'utf8').toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
}

// Returns { buffer, version, modified, source } or { unchanged: true } when the
// remote file has the same version as the cached one.
async function fetchWorkbook({ getGraphAccessToken, graphConfigured }, knownVersion) {
  const graphItem = (process.env.NMB_TRACKER_GRAPH_ITEM || '').trim().replace(/^\/+|\/+$/g, '');
  const shareUrl = (process.env.NMB_TRACKER_SHARE_URL || '').trim();
  const localFile = (process.env.NMB_TRACKER_FILE || '').trim();

  if ((graphItem || shareUrl) && graphConfigured()) {
    const token = await getGraphAccessToken();
    // NMB_TRACKER_GRAPH_ITEM examples:
    //   users/alok@atisunya.co/drive/root:/Documents/NMB_P2P_Item_Tracker.xlsx
    //   drives/{drive-id}/items/{item-id}
    const G = 'https://graph.microsoft.com/v1.0/';
    let metaUrl, contentUrl;
    if (graphItem) {
      const p = encodeURI(graphItem.replace(/:$/, ''));
      const pathBased = p.includes('root:');
      metaUrl = G + p;
      contentUrl = G + p + (pathBased ? ':/content' : '/content');
    } else {
      metaUrl = `${G}shares/${graphShareId(shareUrl)}/driveItem`;
      contentUrl = metaUrl + '/content';
    }
    const auth = { Authorization: `Bearer ${token}` };

    const metaRes = await fetch(`${metaUrl}?$select=id,name,eTag,cTag,lastModifiedDateTime,parentReference`, { headers: auth });
    if (!metaRes.ok) throw new Error(`Graph metadata request failed (${metaRes.status}): ${await metaRes.text()}`);
    const meta = await metaRes.json();
    const stableId = meta.parentReference?.driveId ? `drives/${meta.parentReference.driveId}/items/${meta.id}` : null;
    if (stableId && stableId !== loggedStableId) {
      loggedStableId = stableId;
      console.log(`NMB tracker file "${meta.name}" -> stable id: NMB_TRACKER_GRAPH_ITEM=${stableId}`);
    }
    const version = meta.cTag || meta.eTag || meta.lastModifiedDateTime;
    if (knownVersion && version === knownVersion) return { unchanged: true };

    const fileRes = await fetch(contentUrl, { headers: auth });
    if (!fileRes.ok) throw new Error(`Graph download failed (${fileRes.status}): ${await fileRes.text()}`);
    return {
      buffer: Buffer.from(await fileRes.arrayBuffer()),
      version,
      modified: meta.lastModifiedDateTime || null,
      source: 'graph',
    };
  }

  if (shareUrl) {
    // Anonymous ("Anyone with the link") SharePoint/OneDrive link.
    const u = new URL(shareUrl);
    u.searchParams.set('download', '1');
    const res = await fetch(u, { redirect: 'follow' });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || type.includes('text/html')) {
      throw new Error(
        `Share link did not return the Excel file (HTTP ${res.status}, ${type}). The link may have expired or may require sign-in; use an "Anyone with the link" link without expiry, or configure Microsoft Graph.`
      );
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    const version = res.headers.get('etag') || res.headers.get('last-modified') || String(buffer.length);
    return { buffer, version, modified: res.headers.get('last-modified'), source: 'share-link' };
  }

  if (localFile) {
    const buffer = await readFile(localFile);
    return { buffer, version: null, modified: null, source: 'file' };
  }

  const err = new Error(
    'NMB tracker source not configured. Set NMB_TRACKER_GRAPH_ITEM or NMB_TRACKER_SHARE_URL (with GRAPH_* credentials), or NMB_TRACKER_FILE.'
  );
  err.status = 503;
  throw err;
}

async function refresh(deps) {
  const got = await fetchWorkbook(deps, cache?.version);
  if (got.unchanged) {
    cache = { ...cache, at: Date.now() };
    return cache;
  }
  const data = await parseNmbTrackerWorkbook(got.buffer);
  const version =
    got.version ||
    createHash('sha1').update(got.buffer).digest('hex').slice(0, 16);
  cache = {
    at: Date.now(),
    version,
    payload: {
      ok: true,
      version,
      source: got.source,
      fileModified: got.modified,
      fetchedAt: new Date().toISOString(),
      data,
    },
  };
  return cache;
}

export async function getNmbTrackerPayload(deps, { force = false } = {}) {
  if (!force && cache && Date.now() - cache.at < cacheMs()) return cache.payload;
  if (!inflight) {
    inflight = refresh(deps).finally(() => {
      inflight = null;
    });
  }
  try {
    return (await inflight).payload;
  } catch (error) {
    // Serve the last good copy if the source is temporarily unavailable.
    if (cache) return { ...cache.payload, stale: true, error: error.message };
    throw error;
  }
}
