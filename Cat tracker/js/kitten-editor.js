/* Add / edit a kitten. Works on a copy; nothing is saved until "Save". */
(function () {
  'use strict';
  var esc = UI.esc, $ = UI.$, $all = UI.$all;
  var draft, isNew, root, pane = 'info', pendingWeight = null;
  var TEST_OPTS = ['', 'Negative', 'Positive', 'Pending'];

  function weightInputs(prefix) {
    var u = Store.state.settings.unit;
    if (u === 'lboz') {
      return '<div class="grid2"><input type="number" inputmode="decimal" step="1" min="0" id="' + prefix + '-lb" placeholder="lb">' +
        '<input type="number" inputmode="decimal" step="0.1" min="0" id="' + prefix + '-oz" placeholder="oz"></div>';
    }
    var step = u === 'g' ? '1' : u === 'kg' ? '0.001' : u === 'oz' ? '0.1' : '0.01';
    return '<input type="number" inputmode="decimal" step="' + step + '" min="0" id="' + prefix + '" placeholder="' + Store.unitShort(u) + '">';
  }
  function readWeight(prefix) {
    var u = Store.state.settings.unit;
    if (u === 'lboz') {
      var lb = $('#' + prefix + '-lb', root).value, oz = $('#' + prefix + '-oz', root).value;
      if (lb === '' && oz === '') return null;
      return Store.fromLbOz(lb, oz);
    }
    var v = $('#' + prefix, root).value;
    return v === '' ? null : Store.fromUnit(v);
  }
  function fillWeight(prefix, grams) {
    var u = Store.state.settings.unit;
    if (grams == null) return;
    if (u === 'lboz') {
      var lo = Store.splitLbOz(grams);
      $('#' + prefix + '-lb', root).value = lo.lb;
      $('#' + prefix + '-oz', root).value = lo.oz;
    } else {
      var n = Store.toUnit(grams);
      $('#' + prefix, root).value = u === 'g' ? Math.round(n) : u === 'kg' ? n.toFixed(3) : u === 'oz' ? n.toFixed(1) : n.toFixed(2);
    }
  }

  /* ---------- Copy From ----------
     Copies the shared litter info (stage, intake date, dewormer, distemper, FeLV/FIV)
     from another kitten in "At home". Never copies: name, C number, gender, breed,
     color, collar color, weight, spay/neuter appointment, notes, photo or documents. */
  function homeStageId() {
    var st = Store.state.stages;
    for (var i = 0; i < st.length; i++) if (st[i].name.trim().toLowerCase() === 'at home') return st[i].id;
    return Store.state.settings.chartStageId || st[0].id;
  }
  function copySources() {
    var home = homeStageId();
    // Newest first (kittens are stored in the order they were added).
    return Store.state.kittens.filter(function (k) {
      return k.stageId === home && !k.archived && k.id !== draft.id;
    }).reverse();
  }
  function copyFromHTML() {
    var src = copySources();
    if (!src.length) return '';
    var stName = Store.getStage(homeStageId()).name;
    return '<div class="copy-from"><span class="field-label">Copy From</span><div class="copy-row">' +
      '<select id="ke-copyfrom" aria-label="Kitten to copy from">' + src.map(function (k, i) {
        return '<option value="' + k.id + '">' + esc(Store.kittenLabel(k)) + (i === 0 ? ' — most recent' : '') + '</option>';
      }).join('') + '</select>' +
      '<button class="btn" data-act="copyfrom">Copy</button></div>' +
      '<div class="field-hint">Copies stage, intake date, dewormer doses, distemper shots and FeLV/FIV results from a kitten in "' + esc(stName) +
      '". Name, C number, gender, breed, color, collar, weight, spay/neuter appointment, notes and photo are left alone.</div></div>';
  }
  function copyFrom(id) {
    var src = Store.getKitten(id);
    if (!src) return;
    if (!isNew && !confirm('Replace this kitten\'s intake date, dewormer, distemper and FeLV/FIV info with ' + (src.name || 'that kitten') + '\'s?')) return;
    stash();
    draft.stageId = src.stageId;
    draft.intakeDate = src.intakeDate;
    draft.dewormGiven = (src.dewormGiven || []).slice();
    draft.fvrcpGiven = (src.fvrcpGiven || []).slice();
    draft.felv = src.felv;
    draft.fiv = src.fiv;
    draft.testDate = src.testDate;
    render();
    $('#ke-copyfrom', root).value = id;
    UI.toast('Copied from ' + (src.name || 'kitten') + '. Review, then Save.');
  }

  function collarHTML() {
    var cur = (draft.collarColor || '').toLowerCase();
    var isCustom = cur && Store.collarName(cur) === 'Custom';
    return '<div class="swatches">' +
      '<button type="button" class="swatch none' + (!cur ? ' sel' : '') + '" data-collar="" title="No collar (automatic color)" aria-label="No collar">&times;</button>' +
      Store.COLLAR_COLORS.map(function (c) {
        return '<button type="button" class="swatch' + (cur === c.hex ? ' sel' : '') + '" data-collar="' + c.hex + '" style="background:' + c.hex +
          '" title="' + esc(c.name) + '" aria-label="' + esc(c.name) + '"></button>';
      }).join('') +
      '<label class="swatch custom' + (isCustom ? ' sel' : '') + '" title="Custom color" style="' + (isCustom ? 'background:' + cur : '') + '">' +
      (isCustom ? '' : '+') + '<input type="color" id="ke-collar-custom" value="' + (cur || '#888888') + '" aria-label="Custom collar color"></label>' +
      '</div><div class="field-hint" id="ke-collar-name">' + (cur ? esc(Store.collarName(cur)) + ' — also used for this kitten\'s line on the weight chart' :
        'No collar set — an automatic color is used') + '</div>';
  }
  function setCollar(hex) {
    draft.collarColor = hex;
    $('#ke-collar', root).innerHTML = collarHTML();
    $('#ke-collar-custom', root).addEventListener('change', onCustomCollar);
  }
  function onCustomCollar() { setCollar(this.value.toLowerCase()); }

  /* ---------- dewormer & distemper doses ----------
     One row per dose given (editable date), then a row for the next dose with
     its due date and an empty "Given on" box. Later doses are shown as estimates. */
  var fd = function (d) { return esc(Store.fmtDate(d)); };
  function doseRow(kind, i, dueHTML, value) {
    var given = !!value;
    return '<div class="dose-row' + (given ? '' : ' next') + '"><b>#' + (i + 1) + '</b>' +
      '<span class="dose-due">' + dueHTML + '</span>' +
      '<label class="dose-given"><span>Given on</span><input type="date" data-' + kind + '-given="' + i + '" value="' + esc(value) + '"></label>' +
      (given ? '<button class="btn small danger" data-' + kind + '-del="' + i + '" aria-label="Remove dose ' + (i + 1) + '">&times;</button>' :
        '<button class="btn small" data-' + kind + '-today="' + i + '">Today</button>') + '</div>';
  }
  function dewormHTML() {
    var g = draft.dewormGiven, sch = Store.dewormSchedule(draft), every = Store.state.settings.dewormIntervalDays, html = '';
    if (!g.length) html = doseRow('dw', 0, '1st dose', '');
    sch.forEach(function (d, i) {
      if (i < g.length) html += doseRow('dw', i, i === 0 ? '1st dose' : 'Was due ' + fd(d.due), d.given);
      else if (i === g.length) html += doseRow('dw', i, 'Due ' + UI.dueHTML(d.due), '');
    });
    var later = sch.slice(g.length + 1);
    if (later.length) html += '<div class="schedule">Then about: ' + later.map(function (d) { return '<span>#' + d.n + ' ' + fd(d.due) + '</span>'; }).join('') + '</div>';
    else if (g.length && g.length >= sch.length) html += '<div class="field-hint">All ' + g.length + ' doses given.</div>';
    return html + '<div class="field-hint">Enter the date each dose was actually given. The next one is due ' + every + ' days after that.</div>';
  }
  function fvrcpHTML() {
    var g = draft.fvrcpGiven, sch = Store.fvrcpSchedule(draft), cfg = Store.state.settings, html = '';
    var win = function (v) { return fd(v.start) + ' – ' + fd(v.end); };
    if (!g.length) html = doseRow('fv', 0, '1st shot', '');
    sch.forEach(function (v, i) {
      if (i < g.length) html += doseRow('fv', i, i === 0 ? '1st shot' : 'Window was ' + win(v), v.given);
      else if (i === g.length) html += doseRow('fv', i, 'Due ' + UI.rangeHTML(v.start, v.end), '');
    });
    var later = sch.slice(g.length + 1);
    if (later.length) html += '<div class="schedule">Then about: ' + later.map(function (v) { return '<span>#' + v.n + ' ' + win(v) + '</span>'; }).join('') + '</div>';
    else if (g.length && g.length >= sch.length) html += '<div class="field-hint">All ' + g.length + ' shots given.</div>';
    return html + '<div class="field-hint">Enter the date each shot was actually given. The next one is due ' + cfg.fvrcpMinDays + '–' + cfg.fvrcpMaxDays + ' days after that.</div>';
  }
  function setDose(field, i, val) {
    var g = (draft[field] || []).slice();
    if (val) g[i] = val; else g.splice(i, 1);
    draft[field] = g.filter(Boolean).sort();
    $('#ke-deworm', root).innerHTML = dewormHTML();
    $('#ke-fvrcp', root).innerHTML = fvrcpHTML();
  }

  function render() {
    var s = Store.state, k = draft;
    var stageOpts = s.stages.map(function (st) { return { value: st.id, label: st.name }; });
    var lw = Store.latestWeights(k.id);
    var html =
      '<div class="modal-head sticky-head"><h2>' + (isNew ? 'Add kitten' : esc(k.name || 'Kitten')) + '</h2>' +
      '<button class="btn primary" data-act="save" style="margin-right:8px">Save</button>' +
      '<button class="btn" data-act="cancel">Close</button></div>' +

      '<div class="editor-tabs"><button data-pane="info"' + (pane === 'info' ? ' class="active"' : '') + '>Info</button>' +
      '<button data-pane="docs"' + (pane === 'docs' ? ' class="active"' : '') + (isNew ? ' disabled title="Save the kitten first"' : '') + '>Documents (' +
        (isNew ? 0 : Store.documentsFor(k.id).length) + ')</button></div>' +

      '<div id="ke-pane-docs"' + (pane === 'docs' ? '' : ' style="display:none"') + '>' +
      '<div class="view-toolbar"><span class="card-sub">Documents for ' + esc(k.name || 'this kitten') + '. They also appear on the main Documents tab.</span>' +
      '<span class="spacer"></span><button class="btn primary" data-act="adddoc">+ Add document</button></div>' +
      '<div class="doc-list" id="ke-docs">' + (isNew ? '' : Documents.listHTML(Store.documentsFor(k.id), false)) + '</div></div>' +

      '<div id="ke-pane-info"' + (pane === 'info' ? '' : ' style="display:none"') + '>' +
      copyFromHTML() +
      '<div class="photo-edit"><div class="card-photo" id="ke-photo">' + UI.photoHTML(k) + '</div><div>' +
      '<label class="btn file-btn">' + (k.photo ? 'Change photo' : 'Add photo') + '<input type="file" accept="image/*" id="ke-file"></label>' +
      (k.photo ? '<button class="btn" data-act="rotate">Rotate</button><button class="btn danger" data-act="nophoto">Remove</button>' : '') +
      '</div></div>' +

      '<div class="grid2">' +
      '<label class="field"><span>Name</span><input type="text" id="ke-name" value="' + esc(k.name) + '" autocomplete="off"></label>' +
      '<label class="field"><span>C number</span><input type="text" id="ke-cnum" value="' + esc(k.cNumber) + '" placeholder="c123-' + esc(s.settings.cNumberYear) + '" autocapitalize="off" autocorrect="off">' +
      '<div class="field-hint">Typing just 123 fills in c123-' + esc(s.settings.cNumberYear) + '</div><div class="field-error" id="ke-cnum-err"></div></label>' +
      '<label class="field"><span>Gender</span><select id="ke-gender">' + UI.options([
        { value: '', label: 'Unknown' }, 'Female', 'Male'], k.gender) + '</select></label>' +
      '<label class="field"><span>Stage</span><select id="ke-stage">' + UI.options(stageOpts, k.stageId) + '</select></label>' +
      '</div>' +
      '<div class="field"><span class="field-label">Collar Color</span><div id="ke-collar">' + collarHTML() + '</div></div>' +
      '<div class="grid2">' +
      '<label class="field"><span>Breed</span><input type="text" id="ke-breed" value="' + esc(k.breed) + '" placeholder="e.g. DSH"></label>' +
      '<label class="field"><span>Color</span><input type="text" id="ke-color" value="' + esc(k.color) + '" placeholder="e.g. Orange tabby"></label>' +
      '<label class="field"><span>Intake date</span><input type="date" id="ke-intake" value="' + esc(k.intakeDate) + '"></label>' +
      '</div>' +

      '<div class="section-title">Weight</div>' +
      '<div class="grid2"><label class="field"><span>Weight (' + esc(Store.UNITS[s.settings.unit]) + ')</span>' + weightInputs('ke-w') + '</label>' +
      '<label class="field"><span>Weigh-in date</span><input type="date" id="ke-wdate" value="' + Store.today() + '"></label></div>' +
      '<div class="field-hint">' + (lw.last ? 'Last: ' + esc(Store.fmtWeight(lw.last.grams)) + ' on ' + esc(Store.fmtDate(lw.last.date)) +
        '. Full history is on the Weights tab.' : 'No weigh-ins yet.') + '</div>' +

      '<div class="section-title">Dewormer</div>' +
      '<div id="ke-deworm">' + dewormHTML() + '</div>' +

      '<div class="section-title">Spay / neuter appointment</div>' +
      '<div class="grid3"><label class="field"><span>Date</span><input type="date" id="ke-spay" value="' + esc(k.spayDate) + '"></label>' +
      '<label class="field"><span>Time</span><input type="time" id="ke-spaytime" value="' + esc(k.spayTime) + '"></label>' +
      '<label class="field"><span>Notes</span><input type="text" id="ke-spaynotes" value="' + esc(k.spayNotes) + '" placeholder="Clinic, drop-off…"></label></div>' +

      '<div class="section-title">Distemper shots (FVRCP)</div>' +
      '<div id="ke-fvrcp">' + fvrcpHTML() + '</div>' +

      '<div class="section-title">FeLV / FIV test</div>' +
      '<div class="grid3"><label class="field"><span>FeLV</span><select id="ke-felv">' + UI.options(TEST_OPTS.map(function (o) { return { value: o, label: o || 'Not tested' }; }), k.felv) + '</select></label>' +
      '<label class="field"><span>FIV</span><select id="ke-fiv">' + UI.options(TEST_OPTS.map(function (o) { return { value: o, label: o || 'Not tested' }; }), k.fiv) + '</select></label>' +
      '<label class="field"><span>Test date</span><input type="date" id="ke-testdate" value="' + esc(k.testDate) + '"></label></div>' +

      '<div class="section-title">Notes</div>' +
      '<textarea id="ke-notes" placeholder="Feeding, meds, personality…">' + esc(k.notes) + '</textarea>' +
      '</div>' +

      '<div class="modal-foot"><button class="btn primary" data-act="save">Save</button>' +
      '<button class="btn" data-act="cancel">Cancel</button><span class="spacer"></span>' +
      (isNew ? '' : '<button class="btn" data-act="archive">' + (k.archived ? 'Restore from archive' : 'Archive') + '</button>' +
        '<button class="btn danger" data-act="delete">Delete</button>') + '</div>';

    root = UI.openModal(html);
    bind();
    if (pendingWeight) { fillWeight('ke-w', pendingWeight.grams); $('#ke-wdate', root).value = pendingWeight.date; }
  }

  function showPane(p) {
    pane = p;
    $('#ke-pane-info', root).style.display = p === 'info' ? '' : 'none';
    $('#ke-pane-docs', root).style.display = p === 'docs' ? '' : 'none';
    $all('[data-pane]', root).forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-pane') === p); });
  }

  // Leave the card for a document dialog, then come back with unsaved edits intact.
  function stash() {
    collect();
    var g = readWeight('ke-w');
    pendingWeight = g != null ? { grams: g, date: $('#ke-wdate', root).value } : null;
  }
  function comeBack() { render(); }

  // Copy form values into the draft (without saving).
  function collect() {
    draft.name = $('#ke-name', root).value.trim();
    draft.cNumber = Store.normalizeCNumber($('#ke-cnum', root).value);
    draft.gender = $('#ke-gender', root).value;
    draft.stageId = $('#ke-stage', root).value;
    draft.breed = $('#ke-breed', root).value.trim();
    draft.color = $('#ke-color', root).value.trim();
    draft.intakeDate = $('#ke-intake', root).value;
    draft.spayDate = $('#ke-spay', root).value;
    draft.spayTime = $('#ke-spaytime', root).value;
    draft.spayNotes = $('#ke-spaynotes', root).value.trim();
    draft.felv = $('#ke-felv', root).value;
    draft.fiv = $('#ke-fiv', root).value;
    draft.testDate = $('#ke-testdate', root).value;
    draft.notes = $('#ke-notes', root).value;
    // Dewormer and distemper dates are written to the draft as soon as they change.
  }

  function bind() {
    $('#ke-file', root).addEventListener('change', function () {
      var f = this.files && this.files[0];
      if (!f) return;
      collect();
      UI.resizePhoto(f, 320, function (url) { draft.photo = url; render(); });
    });
    $('#ke-cnum', root).addEventListener('blur', function () {
      var v = Store.normalizeCNumber(this.value);
      this.value = v;
      $('#ke-cnum-err', root).textContent = v && !Store.CNUM_RE.test(v) ? 'Expected a format like c123-26' : '';
    });
    root.addEventListener('change', function (e) {
      var t = e.target;
      if (t.hasAttribute('data-dw-given')) setDose('dewormGiven', +t.getAttribute('data-dw-given'), t.value);
      else if (t.hasAttribute('data-fv-given')) setDose('fvrcpGiven', +t.getAttribute('data-fv-given'), t.value);
    });
    $('#ke-collar-custom', root).addEventListener('change', onCustomCollar);
    root.addEventListener('click', onClick);
  }

  function onClick(e) {
    var sw = e.target.closest('[data-collar]');
    if (sw) { setCollar(sw.getAttribute('data-collar')); return; }
    var tabBtn = e.target.closest('[data-pane]');
    if (tabBtn) { if (!tabBtn.disabled) showPane(tabBtn.getAttribute('data-pane')); return; }
    var docRow = e.target.closest('[data-doc]');
    if (docRow) { stash(); Documents.openView(docRow.getAttribute('data-doc'), comeBack); return; }
    var dose = e.target.closest('[data-dw-del],[data-fv-del],[data-dw-today],[data-fv-today]');
    if (dose) {
      var a = ['data-dw-del', 'data-fv-del', 'data-dw-today', 'data-fv-today'].filter(function (n) { return dose.hasAttribute(n); })[0];
      var field = a.indexOf('-dw-') !== -1 ? 'dewormGiven' : 'fvrcpGiven';
      var idx = +dose.getAttribute(a);
      if (a.slice(-3) === 'del') {
        if (confirm('Remove dose #' + (idx + 1) + '?')) setDose(field, idx, '');
      } else setDose(field, idx, Store.today());
      return;
    }
    var t = e.target.closest('[data-act]');
    if (!t) return;
    if (t.getAttribute('data-act') === 'adddoc') { stash(); Documents.openAdd(draft.id, comeBack); return; }
    if (t.getAttribute('data-act') === 'copyfrom') { copyFrom($('#ke-copyfrom', root).value); return; }
    var act = t.getAttribute('data-act');
    if (act === 'rotate') {
      collect();
      UI.rotatePhoto(draft.photo, function (url) { draft.photo = url; render(); });
    } else if (act === 'nophoto') {
      collect(); draft.photo = ''; render();
    } else if (act === 'cancel') {
      UI.closeModal();
    } else if (act === 'save') {
      save();
    } else if (act === 'archive') {
      collect(); draft.archived = !draft.archived;
      Store.upsertKitten(draft); UI.closeModal();
      UI.toast(draft.archived ? 'Archived. Find it under Settings → Archive.' : 'Restored');
    } else if (act === 'delete') {
      if (confirm('Delete ' + (draft.name || 'this kitten') + ' and all of their weights and documents? This cannot be undone.\n\nTip: use Archive instead to keep their records.')) {
        Store.deleteKitten(draft.id); UI.closeModal(); UI.toast('Deleted');
      }
    }
  }

  function save() {
    collect();
    if (draft.cNumber && !Store.CNUM_RE.test(draft.cNumber) &&
      !confirm('The C number "' + draft.cNumber + '" doesn\'t match the usual format (c123-26). Save anyway?')) return;
    if (!draft.name && !draft.cNumber && !confirm('This kitten has no name or C number. Save anyway?')) return;
    var g = readWeight('ke-w'), wdate = $('#ke-wdate', root).value || Store.today();
    if (!Store.upsertKitten(draft)) return;
    if (g != null && g > 0) Store.setWeight(draft.id, wdate, g);
    UI.closeModal();
    UI.toast(isNew ? 'Kitten added' : 'Saved');
  }

  function open(id, stageId) {
    var existing = id ? Store.getKitten(id) : null;
    isNew = !existing;
    pane = 'info'; pendingWeight = null;
    draft =JSON.parse(JSON.stringify(existing || Store.newKitten(stageId)));
    draft.dewormGiven = draft.dewormGiven || []; draft.fvrcpGiven = draft.fvrcpGiven || [];
    render();
    if (!isNew) {
      var w = Store.getWeight(draft.id, Store.today());
      if (w) fillWeight('ke-w', w.grams);
    }
  }

  window.KittenEditor = { open: open };
})();
