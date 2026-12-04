/* Data store: everything is saved in this browser's localStorage.
   On iPad, the Home Screen app keeps its own separate storage from Safari,
   so always open the app from the same place.
   Weights are stored in grams internally and converted for display. */
(function () {
  'use strict';

  var KEY = 'kittenTracker.v1';
  var GRAMS_PER_LB = 453.59237;
  var GRAMS_PER_OZ = GRAMS_PER_LB / 16;

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function defaults() {
    var home = uid(), spay = uid(), shelter = uid();
    return {
      version: 1,
      stages: [
        { id: home, name: 'At home', track: true },
        { id: spay, name: 'Ready for spay/neuter', track: true },
        { id: shelter, name: 'At shelter', track: false }
      ],
      kittens: [],
      weights: [],   // { id, kittenId, date: 'YYYY-MM-DD', grams }
      events: [],    // manual events { id, title, date, time, type, kittenId, notes }
      documents: [], // { id, kittenId, name, category, date, mime, size, notes, thumb, added } — file data is in DocsDB
      settings: {
        unit: 'lb',              // lb | lboz | oz | g | kg
        dewormIntervalDays: 14,
        dewormDoses: 6,          // total doses shown in the schedule
        fvrcpMinDays: 14,        // next distemper shot window opens this many days after the last one
        fvrcpMaxDays: 21,        // ...and closes this many days after
        fvrcpDoses: 3,
        dueSoonDays: 3,
        chartStageId: home,
        weekStart: 0,            // 0 = Sunday, 1 = Monday
        theme: 'light',
        textSize: 'm',
        backupReminderDays: 7,
        cNumberYear: String(new Date().getFullYear()).slice(-2),
        docCategories: ['Vet record', 'Vaccine record', 'Intake form', 'Spay/neuter', 'Test results', 'Photo', 'Other'],
        apptTypes: [
          { id: 'spay', name: 'Spay/neuter', color: '#d03b3b' },
          { id: 'deworm', name: 'Dewormer', color: '#1baf7a' },
          { id: 'fvrcp', name: 'Distemper (FVRCP)', color: '#6250d6' },
          { id: 'vet', name: 'Vet visit', color: '#2a78d6' },
          { id: 'other', name: 'Other', color: '#7a7974' }
        ]
      },
      meta: { lastBackup: null, created: new Date().toISOString() }
    };
  }

  var state;
  var listeners = [];

  function load() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (raw) {
        state = migrate(JSON.parse(raw));
        return;
      }
    } catch (e) {
      console.warn('Could not load saved data', e);
    }
    state = defaults();
  }

  // Fill in any settings added in later versions.
  function migrate(s) {
    var d = defaults();
    if (!s.stages || !s.stages.length) s.stages = d.stages;
    s.kittens = s.kittens || [];
    s.weights = s.weights || [];
    s.events = s.events || [];
    s.documents = s.documents || [];
    s.meta = s.meta || d.meta;
    s.settings = s.settings || {};
    for (var k in d.settings) {
      if (s.settings[k] === undefined) s.settings[k] = d.settings[k];
    }
    if (!findStage(s, s.settings.chartStageId)) s.settings.chartStageId = s.stages[0].id;
    delete s.settings.fvrcpIntervalDays;
    (s.settings.apptTypes || []).forEach(function (t) {
      if (t.id === 'fvrcp' && t.name === 'FVRCP vaccine') t.name = 'Distemper (FVRCP)';
    });
    s.kittens.forEach(function (k) { migrateKitten(k, s.settings); });
    return s;
  }

  // v10: doses are now recorded by the date they were actually given.
  function migrateKitten(k, cfg) {
    if (!k.dewormGiven) {
      // The old schedule treated every past dose as given; keep that.
      var given = [];
      if (k.firstDewormer || k.dewormerNext) {
        var interval = +cfg.dewormIntervalDays || 14, total = Math.max(1, +cfg.dewormDoses || 6), t = today();
        var d = k.dewormerNext || addDays(k.firstDewormer, interval);
        if (k.firstDewormer) given.push(k.firstDewormer);
        while (given.length < total && d < t) {
          if (!k.firstDewormer || d > k.firstDewormer) given.push(d);
          d = addDays(d, interval);
        }
      }
      k.dewormGiven = given;
    }
    if (!k.fvrcpGiven) {
      k.fvrcpGiven = (k.fvrcp || []).filter(function (v) { return v.given && v.date; })
        .map(function (v) { return v.date; }).sort();
    }
    delete k.firstDewormer; delete k.dewormerNext; delete k.fvrcp;
  }

  function findStage(s, id) {
    for (var i = 0; i < s.stages.length; i++) if (s.stages[i].id === id) return s.stages[i];
    return null;
  }

  function save() {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      alert('Could not save! Storage may be full. Try removing some photos or exporting a backup.\n\n' + e.message);
      return false;
    }
    for (var i = 0; i < listeners.length; i++) listeners[i]();
    return true;
  }

  /* ---------- dates (always local 'YYYY-MM-DD' strings) ---------- */
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function toISO(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseISO(s) {
    if (!s) return null;
    var p = s.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  function today() { return toISO(new Date()); }
  function addDays(iso, n) {
    var d = parseISO(iso);
    d.setDate(d.getDate() + n);
    return toISO(d);
  }
  function daysBetween(a, b) { // b - a, in whole days
    return Math.round((parseISO(b) - parseISO(a)) / 86400000);
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function fmtDate(iso, withDow) {
    if (!iso) return '';
    var d = parseISO(iso);
    return (withDow ? DOW[d.getDay()] + ', ' : '') + MONTHS[d.getMonth()] + ' ' + d.getDate();
  }
  function fmtTime(t) {
    if (!t) return '';
    var p = t.split(':'), h = +p[0];
    return (h % 12 || 12) + ':' + p[1] + (h < 12 ? ' AM' : ' PM');
  }

  /* ---------- weight units ---------- */
  var UNITS = {
    lb: 'Pounds (lb)',
    lboz: 'Pounds + ounces (lb oz)',
    oz: 'Ounces (oz)',
    g: 'Grams (g)',
    kg: 'Kilograms (kg)'
  };
  function fmtWeight(grams, unit) {
    if (grams == null || isNaN(grams)) return '';
    unit = unit || state.settings.unit;
    if (unit === 'lb') return (grams / GRAMS_PER_LB).toFixed(2) + ' lb';
    if (unit === 'oz') return (grams / GRAMS_PER_OZ).toFixed(1) + ' oz';
    if (unit === 'g') return Math.round(grams) + ' g';
    if (unit === 'kg') return (grams / 1000).toFixed(3) + ' kg';
    var lo = splitLbOz(grams);
    return lo.lb + ' lb ' + lo.oz + ' oz';
  }
  function splitLbOz(grams) {
    var totalOz = Math.round((grams / GRAMS_PER_OZ) * 10) / 10;
    var lb = Math.floor(totalOz / 16);
    var oz = Math.round((totalOz - lb * 16) * 10) / 10;
    return { lb: lb, oz: oz };
  }
  // Number in the current unit (lboz -> decimal lb) for charts/inputs.
  function toUnit(grams, unit) {
    unit = unit || state.settings.unit;
    if (unit === 'lb' || unit === 'lboz') return grams / GRAMS_PER_LB;
    if (unit === 'oz') return grams / GRAMS_PER_OZ;
    if (unit === 'kg') return grams / 1000;
    return grams;
  }
  function fromUnit(value, unit) {
    unit = unit || state.settings.unit;
    var v = parseFloat(value);
    if (isNaN(v)) return null;
    if (unit === 'lb' || unit === 'lboz') return v * GRAMS_PER_LB;
    if (unit === 'oz') return v * GRAMS_PER_OZ;
    if (unit === 'kg') return v * 1000;
    return v;
  }
  function fromLbOz(lb, oz) {
    var l = parseFloat(lb) || 0, o = parseFloat(oz) || 0;
    if (!lb && !oz && lb !== 0 && oz !== 0) return null;
    return l * GRAMS_PER_LB + o * GRAMS_PER_OZ;
  }
  function unitShort(unit) {
    unit = unit || state.settings.unit;
    return unit === 'lboz' ? 'lb' : unit;
  }

  /* ---------- kittens ---------- */
  function newKitten(stageId) {
    return {
      id: uid(),
      stageId: stageId || state.stages[0].id,
      order: Date.now(),
      name: '', cNumber: '', gender: '', breed: '', color: '',
      photo: '', intakeDate: today(),
      dewormGiven: [],      // dates each dewormer dose was actually given, in order
      spayDate: '', spayTime: '', spayNotes: '',
      fvrcpGiven: [],       // dates each distemper (FVRCP) shot was actually given, in order
      felv: '', fiv: '', testDate: '',
      notes: '',
      colorSlot: pickColorSlot(),
      collarColor: '',
      archived: false
    };
  }
  function pickColorSlot() {
    var used = [0, 0, 0, 0, 0, 0, 0, 0];
    state.kittens.forEach(function (k) { if (!k.archived) used[k.colorSlot || 0]++; });
    var best = 0;
    for (var i = 1; i < 8; i++) if (used[i] < used[best]) best = i;
    return best;
  }
  // Collar color (set on the card) wins; otherwise an automatic chart color.
  function kittenColor(k) {
    if (k.collarColor) return k.collarColor;
    return 'var(--s' + (((k.colorSlot || 0) % 8) + 1) + ')';
  }
  var COLLAR_COLORS = [
    { name: 'Red', hex: '#e53935' }, { name: 'Orange', hex: '#fb8c00' }, { name: 'Yellow', hex: '#fdd835' },
    { name: 'Lime', hex: '#9ccc65' }, { name: 'Green', hex: '#2e7d32' }, { name: 'Teal', hex: '#00897b' },
    { name: 'Light blue', hex: '#4fc3f7' }, { name: 'Blue', hex: '#1e88e5' }, { name: 'Navy', hex: '#283593' },
    { name: 'Purple', hex: '#8e24aa' }, { name: 'Pink', hex: '#f48fb1' }, { name: 'Hot pink', hex: '#d81b60' },
    { name: 'Brown', hex: '#795548' }, { name: 'Gray', hex: '#9e9e9e' }, { name: 'Black', hex: '#212121' },
    { name: 'White', hex: '#ffffff' }
  ];
  function collarName(hex) {
    if (!hex) return '';
    for (var i = 0; i < COLLAR_COLORS.length; i++) if (COLLAR_COLORS[i].hex === hex.toLowerCase()) return COLLAR_COLORS[i].name;
    return 'Custom';
  }
  // Relative luminance 0..1 of a #rrggbb color (used to outline very light/dark colors).
  function luminance(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return 0.5;
    var n = parseInt(m[1], 16);
    return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  }
  function getKitten(id) {
    for (var i = 0; i < state.kittens.length; i++) if (state.kittens[i].id === id) return state.kittens[i];
    return null;
  }
  function kittenLabel(k) {
    if (!k) return '';
    return (k.name || 'Unnamed') + (k.cNumber ? ' (' + k.cNumber + ')' : '');
  }
  function upsertKitten(k) {
    var existing = getKitten(k.id);
    if (existing) {
      for (var p in k) existing[p] = k[p];
    } else {
      state.kittens.push(k);
    }
    return save();
  }
  function deleteKitten(id) {
    state.kittens = state.kittens.filter(function (k) { return k.id !== id; });
    state.weights = state.weights.filter(function (w) { return w.kittenId !== id; });
    state.events.forEach(function (e) { if (e.kittenId === id) e.kittenId = ''; });
    var gone = state.documents.filter(function (d) { return d.kittenId === id; });
    state.documents = state.documents.filter(function (d) { return d.kittenId !== id; });
    gone.forEach(function (d) { if (window.DocsDB) DocsDB.remove(d.id); });
    save();
  }

  /* ---------- documents (details only; files are in DocsDB) ---------- */
  function documentsFor(kittenId) {
    return state.documents.filter(function (d) { return kittenId == null || d.kittenId === kittenId; })
      .sort(function (a, b) { return (b.date || '') < (a.date || '') ? -1 : (b.date || '') > (a.date || '') ? 1 : (b.added < a.added ? -1 : 1); });
  }
  function getDocument(id) {
    for (var i = 0; i < state.documents.length; i++) if (state.documents[i].id === id) return state.documents[i];
    return null;
  }
  function docsTotalKB() {
    return Math.round(state.documents.reduce(function (n, d) { return n + (d.size || 0); }, 0) / 1024);
  }
  function kittensInStage(stageId) {
    return state.kittens
      .filter(function (k) { return k.stageId === stageId && !k.archived; })
      .sort(function (a, b) { return a.order - b.order; });
  }
  function isTracked(k) {
    if (k.archived) return false;
    var st = findStage(state, k.stageId);
    return !!(st && st.track);
  }

  // C number like c123-26. Accepts upper or lower case.
  var CNUM_RE = /^c\d{1,4}-\d{2}$/i;
  function normalizeCNumber(v) {
    v = (v || '').trim().toLowerCase().replace(/\s+/g, '');
    if (/^\d{1,4}$/.test(v)) v = 'c' + v + '-' + state.settings.cNumberYear;
    else if (/^\d{1,4}-\d{2}$/.test(v)) v = 'c' + v;
    else if (/^c\d{1,4}$/.test(v)) v = v + '-' + state.settings.cNumberYear;
    return v;
  }

  /* ---------- dewormer schedule ----------
     Each dose is due N days after the date the previous dose was ACTUALLY given.
     Doses further out are estimates that move as real dates are entered.
     Returns [{ n, given: 'YYYY-MM-DD' | '', due }]. Empty until dose #1 is given. */
  function dewormSchedule(k) {
    var s = state.settings, g = (k.dewormGiven || []).filter(Boolean), out = [];
    if (!g.length) return out;
    var interval = +s.dewormIntervalDays || 14, total = Math.max(+s.dewormDoses || 6, g.length);
    for (var i = 0; i < total; i++) {
      var due = i === 0 ? g[0] : addDays(g[i - 1] || out[i - 1].due, interval);
      out.push({ n: i + 1, given: g[i] || '', due: due });
    }
    return out;
  }
  // Due date of the next dose not yet given ('' if none).
  function nextDewormer(k) {
    var sch = dewormSchedule(k);
    for (var i = 0; i < sch.length; i++) if (!sch[i].given) return sch[i].due;
    return '';
  }

  /* ---------- distemper (FVRCP) schedule ----------
     Shot #1 on the date given; each later shot is due in a window from
     min to max days after the previous shot was actually given.
     Returns [{ n, given, start, end }]. */
  function fvrcpSchedule(k) {
    var s = state.settings, g = (k.fvrcpGiven || []).filter(Boolean), out = [];
    if (!g.length) return out;
    var lo = +s.fvrcpMinDays || 14, hi = Math.max(lo, +s.fvrcpMaxDays || 21);
    var total = Math.max(+s.fvrcpDoses || 3, g.length);
    for (var i = 0; i < total; i++) {
      var start, end;
      if (i === 0) { start = end = g[0]; }
      else if (g[i - 1]) { start = addDays(g[i - 1], lo); end = addDays(g[i - 1], hi); }
      else { start = addDays(out[i - 1].start, lo); end = addDays(out[i - 1].end, hi); }
      out.push({ n: i + 1, given: g[i] || '', start: start, end: end });
    }
    return out;
  }
  // { n, start, end } of the next shot not yet given, or null.
  function nextFvrcp(k) {
    var sch = fvrcpSchedule(k);
    for (var i = 0; i < sch.length; i++) if (!sch[i].given) return sch[i];
    return null;
  }
  // Status for a date window: overdue after it closes, 'soon' once it's near or open.
  function rangeStatus(start, end) {
    if (!start) return '';
    var t = today();
    if (t > end) return 'over';
    if (daysBetween(t, start) <= (+state.settings.dueSoonDays || 0)) return 'soon';
    return 'ok';
  }

  // 'over' | 'soon' | 'ok' | ''
  function dueStatus(iso) {
    if (!iso) return '';
    var diff = daysBetween(today(), iso);
    if (diff < 0) return 'over';
    if (diff <= (+state.settings.dueSoonDays || 0)) return 'soon';
    return 'ok';
  }

  /* ---------- weights ---------- */
  function weightsFor(kittenId) {
    return state.weights.filter(function (w) { return w.kittenId === kittenId; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }
  function getWeight(kittenId, date) {
    for (var i = 0; i < state.weights.length; i++) {
      var w = state.weights[i];
      if (w.kittenId === kittenId && w.date === date) return w;
    }
    return null;
  }
  function setWeight(kittenId, date, grams) {
    var w = getWeight(kittenId, date);
    if (grams == null || isNaN(grams) || grams <= 0) {
      if (w) state.weights.splice(state.weights.indexOf(w), 1);
    } else if (w) {
      w.grams = grams;
    } else {
      state.weights.push({ id: uid(), kittenId: kittenId, date: date, grams: grams });
    }
    return save();
  }
  function latestWeights(kittenId) {
    var list = weightsFor(kittenId);
    return { last: list[list.length - 1] || null, prev: list[list.length - 2] || null };
  }

  /* ---------- calendar events ---------- */
  function apptType(id) {
    var types = state.settings.apptTypes;
    for (var i = 0; i < types.length; i++) if (types[i].id === id) return types[i];
    return types[types.length - 1];
  }
  // All events (from kitten cards + manual) between two dates inclusive.
  function eventsBetween(from, to) {
    var out = [];
    function add(e) { if (e.date >= from && e.date <= to) out.push(e); }
    state.kittens.forEach(function (k) {
      if (k.archived) return;
      var label = kittenLabel(k);
      if (k.spayDate) add({ source: 'spay', type: 'spay', date: k.spayDate, time: k.spayTime,
        title: 'Spay/neuter: ' + label, kittenId: k.id, notes: k.spayNotes });
      var tracked = isTracked(k);
      // Given doses always show; upcoming ones only for stages with reminders on.
      dewormSchedule(k).forEach(function (d) {
        if (d.given) add({ source: 'deworm', type: 'deworm', date: d.given, time: '', kittenId: k.id, given: true,
          title: 'Dewormer #' + d.n + ' given: ' + label });
        else if (tracked) add({ source: 'deworm', type: 'deworm', date: d.due, time: '', kittenId: k.id,
          title: 'Dewormer #' + d.n + ' due: ' + label });
      });
      fvrcpSchedule(k).forEach(function (v) {
        if (v.given) add({ source: 'fvrcp', type: 'fvrcp', date: v.given, time: '', kittenId: k.id, given: true,
          title: 'Distemper #' + v.n + ' given: ' + label });
        else if (tracked) add({ source: 'fvrcp', type: 'fvrcp', date: v.start, time: '', kittenId: k.id,
          notes: 'Window: ' + fmtDate(v.start) + ' – ' + fmtDate(v.end),
          title: 'Distemper #' + v.n + ' due (' + fmtDate(v.start) + '–' + fmtDate(v.end) + '): ' + label });
      });
    });
    state.events.forEach(function (e) {
      var copy = {};
      for (var p in e) copy[p] = e[p];
      copy.source = 'manual';
      var k = e.kittenId ? getKitten(e.kittenId) : null;
      if (k && e.title.indexOf(k.name) === -1) copy.title = e.title + ' — ' + kittenLabel(k);
      add(copy);
    });
    out.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (a.time || '99') < (b.time || '99') ? -1 : 1;
    });
    return out;
  }

  /* ---------- backup ---------- */
  function exportJSON() {
    return JSON.stringify(state, null, 1);
  }
  function importJSON(text) {
    var data = JSON.parse(text);
    if (!data || !data.stages || !data.kittens) throw new Error('This does not look like a Kitten Tracker backup.');
    var files = data.documentFiles || null;
    delete data.documentFiles;
    state = migrate(data);
    save();
    // Backups may include document files; restore them if present.
    if (!window.DocsDB) return Promise.resolve();
    if (!files) return Promise.resolve();
    return DocsDB.clear().then(function () {
      return Promise.all(Object.keys(files).map(function (id) { return DocsDB.put(id, files[id]); }));
    });
  }
  // Full backup including document files (can be large).
  function exportWithFiles() {
    if (!window.DocsDB || !state.documents.length) return Promise.resolve(exportJSON());
    var files = {};
    return Promise.all(state.documents.map(function (d) {
      return DocsDB.get(d.id).then(function (data) { if (data) files[d.id] = data; });
    })).then(function () {
      var copy = JSON.parse(JSON.stringify(state));
      copy.documentFiles = files;
      return JSON.stringify(copy);
    });
  }
  function markBackedUp() {
    state.meta.lastBackup = new Date().toISOString();
    save();
  }
  function resetAll() {
    state = defaults();
    if (window.DocsDB) DocsDB.clear();
    save();
  }
  function storageUsedKB() {
    try { return Math.round((window.localStorage.getItem(KEY) || '').length * 2 / 1024); } catch (e) { return 0; }
  }

  load();

  window.Store = {
    get state() { return state; },
    uid: uid, save: save,
    onChange: function (fn) { listeners.push(fn); },
    // dates
    today: today, toISO: toISO, parseISO: parseISO, addDays: addDays, daysBetween: daysBetween,
    fmtDate: fmtDate, fmtTime: fmtTime, MONTHS_LONG: MONTHS_LONG, DOW: DOW,
    // units
    UNITS: UNITS, fmtWeight: fmtWeight, toUnit: toUnit, fromUnit: fromUnit,
    fromLbOz: fromLbOz, splitLbOz: splitLbOz, unitShort: unitShort,
    // stages
    getStage: function (id) { return findStage(state, id); },
    // kittens
    newKitten: newKitten, getKitten: getKitten, upsertKitten: upsertKitten, deleteKitten: deleteKitten,
    kittensInStage: kittensInStage, kittenLabel: kittenLabel, kittenColor: kittenColor, COLLAR_COLORS: COLLAR_COLORS, collarName: collarName, luminance: luminance, isTracked: isTracked,
    CNUM_RE: CNUM_RE, normalizeCNumber: normalizeCNumber,
    dewormSchedule: dewormSchedule, nextDewormer: nextDewormer, fvrcpSchedule: fvrcpSchedule, nextFvrcp: nextFvrcp,
    dueStatus: dueStatus, rangeStatus: rangeStatus,
    // weights
    weightsFor: weightsFor, getWeight: getWeight, setWeight: setWeight, latestWeights: latestWeights,
    // documents
    documentsFor: documentsFor, getDocument: getDocument, docsTotalKB: docsTotalKB,
    // events
    apptType: apptType, eventsBetween: eventsBetween,
    // backup
    exportJSON: exportJSON, exportWithFiles: exportWithFiles, importJSON: importJSON, markBackedUp: markBackedUp,
    resetAll: resetAll, storageUsedKB: storageUsedKB
  };
})();
