/* App shell: tabs, alerts banner, theme. */
(function () {
  'use strict';
  var esc = UI.esc;
  var current = 'board';
  var views = { board: Board, calendar: Calendar, weights: Weights, documents: Documents, settings: Settings };

  function applyDisplay() {
    var cfg = Store.state.settings, root = document.documentElement;
    root.setAttribute('data-theme', cfg.theme);
    root.setAttribute('data-size', cfg.textSize);
  }

  function renderAlerts() {
    var s = Store.state, cfg = s.settings, over = [], soon = [], t = Store.today();
    s.kittens.forEach(function (k) {
      if (!Store.isTracked(k)) return;
      var name = esc(k.name || k.cNumber || 'Unnamed');
      [['Dewormer', Store.nextDewormer(k)], ['Spay/neuter', k.spayDate]].forEach(function (p) {
        var st = Store.dueStatus(p[1]);
        if (p[0] === 'Spay/neuter' && st === 'over') return; // past appointment, assumed done
        var d = p[1] ? Store.daysBetween(t, p[1]) : 0;
        var txt = '<b>' + name + '</b> ' + p[0] + ' ' + (d < 0 ? Math.abs(d) + 'd overdue' : d === 0 ? 'today' : d === 1 ? 'tomorrow' : 'in ' + d + 'd');
        if (st === 'over') over.push(txt); else if (st === 'soon') soon.push(txt);
      });
      // Distemper shots are due within a window of dates.
      var fv = Store.nextFvrcp(k);
      if (fv) {
        var fst = Store.rangeStatus(fv.start, fv.end), lbl = '<b>' + name + '</b> Distemper #' + fv.n + ' ';
        if (fst === 'over') over.push(lbl + Store.daysBetween(fv.end, t) + 'd overdue');
        else if (fst === 'soon') soon.push(lbl + (t >= fv.start ? 'due now (by ' + Store.fmtDate(fv.end) + ')' :
          'window opens in ' + Store.daysBetween(t, fv.start) + 'd'));
      }
    });
    var unweighed = Store.kittensInStage(cfg.chartStageId).filter(function (k) { return !Store.getWeight(k.id, t); })
      .map(function (k) { return esc(k.name || 'Unnamed'); });

    var html = '';
    if (over.length) html += '<div class="alert bad">&#9888; Overdue: ' + over.join(' · ') + '</div>';
    if (soon.length) html += '<div class="alert">Coming up: ' + soon.join(' · ') + '</div>';
    if (unweighed.length && current !== 'weights') html += '<div class="alert">Not weighed today: ' + unweighed.join(', ') + '</div>';
    if (+cfg.backupReminderDays > 0 && s.kittens.length) {
      var lb = s.meta.lastBackup ? Store.daysBetween(Store.toISO(new Date(s.meta.lastBackup)), t) : null;
      if (lb === null || lb >= +cfg.backupReminderDays)
        html += '<div class="alert">' + (lb === null ? 'You haven\'t backed up yet.' : 'Last backup was ' + lb + ' days ago.') +
          ' Go to Settings → Backup &amp; data.</div>';
    }
    document.getElementById('alerts').innerHTML = html;
  }

  function renderAll() {
    if (Board.isDragging()) return;
    renderAlerts();
    views[current].render();
  }

  function show(tab) {
    current = tab;
    UI.$all('.tab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tab') === tab); });
    UI.$all('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + tab); });
    try { sessionStorage.setItem('kt.tab', tab); } catch (e) { /* private mode */ }
    window.scrollTo(0, 0);
    renderAll();
  }

  document.getElementById('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('.tab');
    if (b) show(b.getAttribute('data-tab'));
  });
  document.getElementById('add-kitten').addEventListener('click', function () { KittenEditor.open(null); });

  Store.onChange(renderAll);

  /* ---------- updates ----------
     The iPad's Home Screen app can keep showing an old copy for a long time.
     On launch and whenever the app comes back to the front, fetch a fresh copy of
     index.html (a unique URL skips the cache) and compare version numbers. */
  var metaV = document.querySelector('meta[name="app-version"]');
  var VERSION = metaV ? metaV.getAttribute('content') : '0';
  var bannerEl = document.getElementById('update-banner');

  function applyUpdate(v) {
    try { sessionStorage.setItem('kt.updTried', v); } catch (e) { /* ignore */ }
    location.replace(location.pathname + '?v=' + encodeURIComponent(v) + '&t=' + Date.now());
  }
  function checkForUpdate(manual) {
    if (!window.fetch) return;
    fetch(location.pathname + '?check=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.text(); })
      .then(function (html) {
        var m = /name="app-version" content="([^"]+)"/.exec(html);
        if (!m) { if (manual) UI.toast('Could not check for updates'); return; }
        var latest = m[1];
        if (latest === VERSION) { if (manual) UI.toast('You have the latest version (' + VERSION + ')'); return; }
        var tried = null;
        try { tried = sessionStorage.getItem('kt.updTried'); } catch (e) { /* ignore */ }
        var busy = document.getElementById('modal-back').classList.contains('open') || Board.isDragging();
        // Update straight away unless the user is in the middle of something
        // (or we already tried once and the old copy came back).
        if (!manual && !busy && tried !== latest) { applyUpdate(latest); return; }
        bannerEl.innerHTML = '<div class="alert update">A new version of the app is ready. ' +
          '<button class="btn small primary" id="do-update">Update now</button></div>';
        document.getElementById('do-update').onclick = function () { applyUpdate(latest); };
      })
      .catch(function () { if (manual) UI.toast('Could not check for updates. Are you online?'); });
  }

  // Refresh due-date badges when the app comes back after midnight, and look for updates.
  var lastDay = Store.today();
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    if (Store.today() !== lastDay) { lastDay = Store.today(); renderAll(); }
    checkForUpdate(false);
  });

  /* ---------- offline ---------- */
  // sw.js keeps a copy of the app on this device so it opens without internet.
  function offlineStatus() {
    if (!('serviceWorker' in navigator)) return 'unsupported';
    return navigator.serviceWorker.controller ? 'ready' : 'pending';
  }
  if ('serviceWorker' in navigator && /^https:|^http:\/\/localhost/.test(location.href)) {
    navigator.serviceWorker.register('sw.js').then(function () {
      return navigator.serviceWorker.ready;
    }).then(function () {
      if (current === 'settings') Settings.render();
    })['catch'](function (e) { console.warn('Offline support unavailable', e); });
    navigator.serviceWorker.addEventListener('controllerchange', function () { if (current === 'settings') Settings.render(); });
  }

  window.App = { applyDisplay: applyDisplay, show: show, checkForUpdate: checkForUpdate, version: VERSION, offlineStatus: offlineStatus };
  setTimeout(function () { checkForUpdate(false); }, 1500);

  applyDisplay();
  var saved = null;
  try { saved = sessionStorage.getItem('kt.tab'); } catch (e) { /* ignore */ }
  show(views[saved] ? saved : 'board');
})();
