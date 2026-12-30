/* Trajectory viewer: trace.html?split=<board>&model=<folder>&task=<instance_id>.
 * Ported from ProgramBench's viewer.
 *
 * Trajectories aren't vendored into this site: they're fetched at view time from
 * the submission's own repo on raw.githubusercontent.com (CORS-open). Which file is
 * a run's trajectory, its format, and where report.json / patch.diff are come from
 * `trace` in the page's viewer-data (data/trace_index.json, made at build time), so
 * nothing is guessed here. Known formats are laid out turn by turn by
 * js/traceFormats.js; any other trajectory is shown as raw text.
 */
(function () {
  'use strict';

  var FOCUS_MAX_LINES = 24;

  // ── helpers ────────────────────────────────────────────────────────────────

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function fmtCost(v) {
    if (v === null || v === undefined) return '–';
    return '$' + (v < 1000 ? v.toFixed(2) : Math.round(v).toLocaleString());
  }

  function fmtNum(v) {
    return v === null || v === undefined ? '–' : Math.round(v).toLocaleString();
  }

  function fmtTokens(v) {
    if (v === null || v === undefined) return '–';
    if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return (v / 1e3).toFixed(1) + 'k';
    return String(Math.round(v));
  }

  function fmtClock(seconds) {
    if (seconds === null || seconds === undefined || isNaN(seconds)) return '';
    var s = Math.max(0, Math.round(seconds));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(h) + ':' + p(m) + ':' + p(sec);
  }

  function fmtDuration(seconds) {
    if (!seconds && seconds !== 0) return '–';
    if (seconds < 60) return seconds.toFixed(1) + 's';
    var m = Math.floor(seconds / 60);
    if (m < 60) return m + 'm ' + Math.round(seconds % 60) + 's';
    return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
  }

  function num(v) { return typeof v === 'number' && !isNaN(v) ? v : 0; }

  // ── charts (small inline SVG, no chart library needed) ──────────────────────

  function sparkline(values, opts) {
    opts = opts || {};
    var W = 260, H = 54, pad = 2;
    var vals = values.map(function (v) { return num(v); });
    if (!vals.length) return '';
    var max = Math.max.apply(null, vals) || 1;
    var n = vals.length;
    var x = function (i) { return pad + (n === 1 ? 0 : (i * (W - 2 * pad)) / (n - 1)); };
    var y = function (v) { return H - pad - (v / max) * (H - 2 * pad); };

    var body;
    if (opts.bars) {
      var bw = Math.max(1, (W - 2 * pad) / n - 0.5);
      body = vals.map(function (v, i) {
        var h = Math.max(v > 0 ? 1 : 0, (v / max) * (H - 2 * pad));
        return '<rect x="' + (x(i) - bw / 2).toFixed(2) + '" y="' + (H - pad - h).toFixed(2) +
          '" width="' + bw.toFixed(2) + '" height="' + h.toFixed(2) + '" class="tv-spark-bar"/>';
      }).join('');
    } else {
      var line = vals.map(function (v, i) { return (i ? 'L' : 'M') + x(i).toFixed(2) + ' ' + y(v).toFixed(2); }).join(' ');
      var area = line + ' L' + x(n - 1).toFixed(2) + ' ' + (H - pad) + ' L' + x(0).toFixed(2) + ' ' + (H - pad) + ' Z';
      body = '<path d="' + area + '" class="tv-spark-area"/><path d="' + line + '" class="tv-spark-line"/>';
    }
    return '<svg class="tv-spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' + body + '</svg>';
  }

  function railCard(title, valueLabel, values, opts) {
    return '<div class="tv-rail-card">' +
      '<div class="tv-rail-head"><span>' + esc(title) + '</span><span class="tv-rail-val">' + esc(valueLabel) + '</span></div>' +
      sparkline(values, opts) +
      '</div>';
  }

  function railHtml(traj) {
    var turns = traj.turns;
    if (!turns.length) return '';

    var cum = 0;
    var cumCost = turns.map(function (t) { cum += num(t.cost); return cum; });
    var outTok = turns.map(function (t) { return t.usage ? t.usage.output : 0; });
    var ctx = turns.map(function (t) { return t.usage ? num(t.usage.input) + num(t.usage.cached) + num(t.usage.cacheWrite) : 0; });
    var outBytes = turns.map(function (t) {
      return t.actions.reduce(function (s, a) { return s + (a.output ? a.output.length : 0); }, 0);
    });
    var cmdSecs = turns.map(function (t) {
      return t.actions.reduce(function (s, a) { return s + num(a.duration); }, 0);
    });

    var hasCost = cum > 0;
    var hasTokens = ctx.some(function (v) { return v > 0; });
    var hasTiming = cmdSecs.some(function (v) { return v > 0; });

    return '<div class="tv-rail-title">One point per turn, in order</div>' +
      (hasCost ? railCard('Cumulative cost', fmtCost(cum), cumCost) : '') +
      (hasTokens ? railCard('Context size', fmtTokens(Math.max.apply(null, ctx)) + ' peak', ctx) : '') +
      (hasTokens ? railCard('Output tokens', fmtTokens(traj.totals.output) + ' total', outTok, { bars: true }) : '') +
      railCard('Observation size', fmtTokens(outBytes.reduce(function (a, b) { return a + b; }, 0)) + ' chars', outBytes, { bars: true }) +
      (hasTiming ? railCard('Command time', fmtDuration(cmdSecs.reduce(function (a, b) { return a + b; }, 0)), cmdSecs, { bars: true }) : '') +
      '<div class="tv-rail-note">' + esc(traj.format || 'trajectory') + '</div>';
  }

  // ── sidebar ────────────────────────────────────────────────────────────────

  function statRow(label, value, sub, indent) {
    return '<div class="tv-stat"><span class="tv-stat-label' + (indent ? ' is-indented' : '') + '">' + esc(label) + '</span>' +
      '<span class="tv-stat-value">' + esc(value) + (sub ? ' <span class="tv-stat-sub">' + esc(sub) + '</span>' : '') + '</span></div>';
  }

  // Logo for the model's org / the agent, or a letter tile when there is none
  // (or the agent's mark is too wide to read at this size).
  function letterTile(name) {
    return '<span class="tv-mark tv-mark-letter" aria-hidden="true">' + esc((name || '?').trim().charAt(0).toUpperCase()) + '</span>';
  }

  function modelMark(run) {
    var logo = typeof rowLogo === 'function' ? rowLogo(run) : null;
    return logo ? '<img class="tv-mark' + (MONO_ORG_LOGOS.has(logo) ? ' is-mono' : '') + '" src="' + esc(logo) + '" alt="">'
      : letterTile(run.model_org || run.model_display || run.name);
  }

  function agentMark(run) {
    var logo = typeof agentLogo === 'function' ? agentLogo(run) : null;
    var aspect = logo && typeof logoAspect === 'function' ? logoAspect(logo) : null;
    if (!logo || !aspect || Math.max(aspect, 1 / aspect) > MAX_LOGO_ASPECT) return letterTile(run.agent);
    return '<img class="tv-mark' + (Math.abs(aspect - 1) > 0.02 ? ' is-fill' : '') + '" src="' + esc(logo) + '" alt="">';
  }

  function identRow(mark, name, sub, label) {
    return '<span class="tv-ident-row" title="' + esc(label) + '">' + mark +
      '<span class="tv-ident-name">' + esc(name) + (sub ? ' <span class="tv-ident-sub">' + esc(sub) + '</span>' : '') + '</span></span>';
  }

  function sideHtml(ctx) {
    var traj = ctx.traj, run = ctx.run, task = ctx.task;
    var verdict = ctx.resolved === null ? '' :
      '<div class="tv-verdict ' + (ctx.resolved ? 'is-pass' : 'is-fail') + '">' +
        '<i class="fa-solid ' + (ctx.resolved ? 'fa-check' : 'fa-xmark') + '"></i>' + (ctx.resolved ? 'Resolved' : 'Not resolved') + '</div>';
    var miniVersion = traj ? traj.miniVersion : '';

    // Model and agent get equal billing: one row each, logo + name.
    var html = '<h1 class="tv-ident">' +
        identRow(modelMark(run), run.model_display || run.name,
          run.reasoning_effort ? '(' + run.reasoning_effort + ')' : '', 'Model') +
        (run.agent && run.agent !== 'Undisclosed'
          ? identRow(agentMark(run), run.agent, miniVersion, 'Agent') : '') +
      '</h1>' +
      '<div class="tv-side-task">' +
        '<a href="' + esc(issueUrl(task.id)) + '" target="_blank" rel="noopener">' + esc(task.id) + '</a>' +
      '</div>' + verdict;
    if (traj) {
      html += '<div class="tv-stats">' +
        statRow('Turns', fmtNum(traj.turns.length), traj.stepLimit ? '/ ' + fmtNum(traj.stepLimit) + ' limit' : '') +
        statRow('Duration', fmtDuration(traj.duration)) +
        statRow('Cost', traj.instanceCost ? fmtCost(traj.instanceCost) : '–', traj.instanceCost ? '' : 'not tracked') +
        statRow('Exit status', traj.exitStatus || '–') +
      '</div>' +
      (traj.totals.input || traj.totals.output ? '<div class="tv-stats">' +
        '<div class="tv-stats-title">Token usage</div>' +
        statRow('Input', fmtTokens(traj.totals.input)) +
        (traj.totals.cached ? statRow('Cache read', fmtTokens(traj.totals.cached)) : '') +
        (traj.totals.cacheWrite ? statRow('Cache write', fmtTokens(traj.totals.cacheWrite)) : '') +
        statRow('Output', fmtTokens(traj.totals.output)) +
        (traj.totals.reasoning ? statRow('of which reasoning', fmtTokens(traj.totals.reasoning), '', true) : '') +
      '</div>' : '');
    } else {
      html += '<div class="tv-stats">' + statRow('Harness', agent) + '</div>';
    }
    return html +
      '<div class="tv-side-links">' +
        '<a href="' + esc(ctx.dirUrl) + '" target="_blank" rel="noopener">Browse task files &#8599;</a>' +
        (ctx.trajUrl ? '<a href="' + esc(ctx.trajUrl) + '" target="_blank" rel="noopener">Raw trajectory file &#8599;</a>' : '') +
        ctx.otherTrajs.map(function (o) {
          return '<a href="' + esc(o.url) + '" target="_blank" rel="noopener">' + esc(o.name) + ' &#8599;</a>';
        }).join('') +
        '<a href="' + esc(analysisUrl(ctx)) + '">All tasks in this run &rarr;</a>' +
      '</div>';
  }

  function renderSide(ctx) {
    document.getElementById('tvSide').querySelector('.tv-side-inner').innerHTML = sideHtml(ctx);
  }


  // ── timeline ───────────────────────────────────────────────────────────────

  function outputBlock(action, density) {
    var out = action.output;
    if (out === null || out === undefined) {
      return '<div class="tv-out tv-out-missing">no output recorded</div>';
    }
    var trimmed = out.replace(/\s+$/, '');
    if (!trimmed) return '<div class="tv-out tv-out-empty">(no output)</div>';
    var lines = trimmed.split('\n');
    var long = lines.length > FOCUS_MAX_LINES;
    var collapsed = density === 'focus' && long;
    var shown = collapsed ? lines.slice(0, FOCUS_MAX_LINES).join('\n') : trimmed;
    return '<div class="tv-out' + (collapsed ? ' is-collapsed' : '') + '">' +
      '<div class="tv-out-head"><span>output</span>' +
        (long ? '<button class="tv-out-toggle" data-full="' + esc(trimmed) + '">' +
          (collapsed ? '+ show all ' + lines.length + ' lines' : '&minus; collapse') + '</button>' : '') +
      '</div>' +
      '<pre class="tv-out-body">' + esc(shown) + '</pre>' +
      '</div>';
  }

  function turnBlock(turn, density) {
    var parts = [];

    if (turn.reasoning) {
      var lines = turn.reasoning.split('\n');
      var preview = lines.length > 3 || turn.reasoning.length > 260;
      parts.push('<details class="tv-think"' + (density === 'full' ? ' open' : '') + '>' +
        '<summary>Thinking <span class="tv-think-len">' + fmtTokens(turn.reasoning.length) + ' chars</span></summary>' +
        '<div class="tv-think-body">' + esc(turn.reasoning) + '</div></details>');
      void preview;
    }
    if (turn.text) {
      parts.push('<div class="tv-say">' + esc(turn.text) + '</div>');
    }
    turn.actions.forEach(function (action) {
      var rc = action.returncode;
      parts.push('<div class="tv-action">' +
        '<div class="tv-cmd-head"><span class="tv-tool">' + esc(action.name || 'bash') + '</span>' +
          (rc !== null && rc !== undefined && rc !== 0 ? '<span class="tv-rc">exit ' + esc(rc) + '</span>' : '') +
        '</div>' +
        '<pre class="tv-cmd"><span class="tv-prompt-sign">$</span> ' + esc(action.command || '') + '</pre>' +
        outputBlock(action, density) +
        '</div>');
    });
    if (!parts.length) parts.push('<div class="tv-say tv-say-empty">(empty turn)</div>');

    var cost = turn.cost ? '<span class="tv-turn-cost">' + fmtCost(turn.cost) + '</span>' : '';
    return '<div class="tv-turn" id="turn-' + turn.n + '" data-turn="' + turn.n + '">' +
      '<div class="tv-gutter">' +
        '<span class="tv-turn-n">#' + turn.n + '</span>' +
        '<span class="tv-turn-time">' + esc(fmtClock(turn.elapsed)) + '</span>' + cost +
      '</div>' +
      '<div class="tv-turn-body">' + parts.join('') + '</div>' +
      '</div>';
  }

  function timelineHtml(traj, density) {
    return traj.turns.map(function (t) { return turnBlock(t, density); }).join('') +
      '<div class="tv-end"><span class="tv-end-dot"></span>' +
        esc(traj.exitStatus ? 'Run finished — ' + traj.exitStatus : 'End of trajectory') +
      '</div>';
  }

  function renderTimeline(traj, density) {
    document.getElementById('tvTimeline').innerHTML = timelineHtml(traj, density);
    document.getElementById('tvToolbar').hidden = false;
    document.getElementById('tvTurnMeta').innerHTML =
      '<strong>' + traj.turns.length + '</strong> turns <span class="sep">·</span> ' +
      '<strong>' + fmtNum(traj.apiCalls) + '</strong> API calls <span class="sep">·</span> ' +
      '<span class="tv-dim">' + traj.nMessages + ' source messages</span>';
  }

  // ── tests, patch + prompt tabs ─────────────────────────────────────────────

  // report.json: tests_status.{FAIL_TO_PASS, PASS_TO_PASS, ...}.{success, failure}
  var TEST_GROUPS = [
    ['FAIL_TO_PASS', 'Fail → pass', 'tests the fix must make pass'],
    ['PASS_TO_PASS', 'Pass → pass', 'tests that must keep passing'],
    ['FAIL_TO_FAIL', 'Fail → fail', ''],
    ['PASS_TO_FAIL', 'Pass → fail', '']
  ];

  function testsHtml(report, err) {
    var status = report && report.tests_status;
    if (err || !status) {
      var why = report && report.patch_successfully_applied === false ? ' The patch did not apply.' :
        report && report.patch_exists === false ? ' The run produced no patch.' : '';
      return '<div class="tv-note">No test results for this task.' + why +
        (err ? ' <span class="tv-dim">(' + esc(err) + ')</span>' : '') + '</div>';
    }
    var head = '<div class="tv-tests-head"><div>' +
      (report.resolved ? '<strong>Resolved</strong>: every required test passes.' :
        '<strong>Not resolved</strong>: at least one required test fails.') + '</div></div>';
    return head + TEST_GROUPS.map(function (g) {
      var s = status[g[0]];
      if (!s) return '';
      var ok = s.success || [], bad = s.failure || [];
      if (!ok.length && !bad.length) return '';
      var total = ok.length + bad.length;
      var tests = bad.map(function (t) { return { name: t, status: 'failed' }; })
        .concat(ok.map(function (t) { return { name: t, status: 'passed' }; }));
      var shown = tests.slice(0, 400);
      return '<details class="tv-test-group"' + (bad.length || g[0] === 'FAIL_TO_PASS' ? ' open' : '') + '>' +
        '<summary><span class="tv-test-mod">' + esc(g[1]) + (g[2] ? ' <span class="tv-dim">· ' + esc(g[2]) + '</span>' : '') + '</span>' +
          '<span class="tv-test-count' + (bad.length ? ' is-fail' : ' is-pass') + '">' + ok.length + '/' + total + '</span></summary>' +
        '<ul class="tv-test-list">' + shown.map(function (t) {
          return '<li class="tv-test tv-test-' + t.status + '"><span class="tv-test-dot"></span>' + esc(t.name) +
            (t.status !== 'passed' ? '<span class="tv-test-status">failed</span>' : '') + '</li>';
        }).join('') +
        (tests.length > shown.length ? '<li class="tv-test tv-dim">… ' + (tests.length - shown.length) + ' more</li>' : '') +
        '</ul></details>';
    }).join('');
  }

  function patchHtml(diff) {
    if (!diff || !diff.trim()) return '<div class="tv-note">The run produced no patch for this task.</div>';
    return '<pre class="tv-diff">' + diff.replace(/\s+$/, '').split('\n').map(function (line) {
      var cls = /^(\+\+\+|---|diff --git|index )/.test(line) ? 'd-file' :
        line[0] === '+' ? 'd-add' : line[0] === '-' ? 'd-del' : line.slice(0, 2) === '@@' ? 'd-hunk' : '';
      return '<span' + (cls ? ' class="' + cls + '"' : '') + '>' + (esc(line) || ' ') + '</span>';
    }).join('') + '</pre>';
  }

  function promptHtml(traj) {
    if (!traj) return '<div class="tv-note">No trajectory, so no prompts recorded.</div>';
    return '<div class="tv-note">The exact prompts this run was given.</div>' +
      '<details class="tv-test-group" open><summary><span class="tv-test-mod">System prompt</span></summary>' +
        '<pre class="tv-prompt-body">' + esc(traj.systemPrompt || '(none recorded)') + '</pre></details>' +
      '<details class="tv-test-group"><summary><span class="tv-test-mod">Task prompt</span></summary>' +
        '<pre class="tv-prompt-body">' + esc(traj.instancePrompt || '(none recorded)') + '</pre></details>';
  }

  function renderInto(id, html) {
    document.getElementById(id).innerHTML = html;
  }

  // ── wiring ─────────────────────────────────────────────────────────────────

  function fail(message, detail) {
    document.getElementById('tvTimeline').innerHTML =
      '<div class="tv-error"><strong>' + esc(message) + '</strong>' +
      (detail ? '<div class="tv-dim">' + esc(detail) + '</div>' : '') +
      '<div><a href="index.html">Back to the leaderboard &rarr;</a></div></div>';
    document.getElementById('tvSide').querySelector('.tv-side-inner').innerHTML = '';
  }

  // "django__django-11099" -> the upstream issue isn't known here; link the repo.
  function issueUrl(instanceId) {
    var m = /^(.+?)__(.+)-\d+$/.exec(instanceId);
    return m ? 'https://github.com/' + m[1] + '/' + m[2] : '#';
  }

  function analysisUrl(ctx) {
    return 'viewer.html?' + new URLSearchParams({ split: ctx.board, model: ctx.run.folder }).toString();
  }

  function traceUrl(board, run, taskId) {
    return 'trace.html?' + new URLSearchParams({ split: board, model: run.folder, task: taskId }).toString();
  }

  /** Breadcrumb: leaderboard → run → task. */
  function crumbsHtml(ctx) {
    return '<a href="index.html#' + esc(ctx.board) + '">Leaderboard</a> <span class="tv-crumb-sep">/</span> ' +
      '<a href="' + esc(analysisUrl(ctx)) + '">' + esc(ctx.run.model_display || ctx.run.name) +
        (ctx.run.agent && ctx.run.agent !== 'Undisclosed' ? ' + ' + esc(ctx.run.agent) : '') + '</a> ' +
      '<span class="tv-crumb-sep">/</span> ' + esc(ctx.task.id);
  }

  function navHtml(ctx) {
    var i = ctx.tasks.indexOf(ctx.task.id);
    function link(j, label) {
      var id = ctx.tasks[j];
      return id ? '<a href="' + esc(traceUrl(ctx.board, ctx.run, id)) + '" title="' + esc(id) + '">' + label + '</a>'
        : '<a aria-disabled="true">' + label + '</a>';
    }
    return link(i - 1, '&larr; Previous task') + link(i + 1, 'Next task &rarr;');
  }


  function setupTabs() {
    var tabs = document.getElementById('tvTabs');
    tabs.hidden = false;
    tabs.addEventListener('click', function (e) {
      var btn = e.target.closest('.tv-tab');
      if (!btn) return;
      tabs.querySelectorAll('.tv-tab').forEach(function (b) { b.classList.toggle('is-active', b === btn); });
      document.querySelectorAll('.tv-panel').forEach(function (p) {
        p.classList.toggle('tv-hidden', p.dataset.panel !== btn.dataset.tab);
      });
    });
  }

  function setupTimelineControls(traj) {
    var density = 'focus';
    document.querySelector('.tv-seg').addEventListener('click', function (e) {
      var btn = e.target.closest('.tv-seg-btn');
      if (!btn || btn.dataset.density === density) return;
      density = btn.dataset.density;
      document.querySelectorAll('.tv-seg-btn').forEach(function (b) { b.classList.toggle('is-active', b === btn); });
      renderTimeline(traj, density);
    });

    document.getElementById('tvTimeline').addEventListener('click', function (e) {
      var btn = e.target.closest('.tv-out-toggle');
      if (!btn) return;
      var box = btn.closest('.tv-out');
      var pre = box.querySelector('.tv-out-body');
      if (box.classList.contains('is-collapsed')) {
        pre.textContent = btn.dataset.full;
        box.classList.remove('is-collapsed');
        btn.innerHTML = '&minus; collapse';
      } else {
        var lines = btn.dataset.full.split('\n');
        pre.textContent = lines.slice(0, FOCUS_MAX_LINES).join('\n');
        box.classList.add('is-collapsed');
        btn.textContent = '+ show all ' + lines.length + ' lines';
      }
    });

    var jump = document.getElementById('tvJump');
    jump.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var n = parseInt(jump.value, 10);
      var target = document.getElementById('turn-' + n);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        target.classList.add('is-flash');
        setTimeout(function () { target.classList.remove('is-flash'); }, 1200);
      }
    });
  }

  function repoParts(run) {
    var m = /github\.com\/([^/]+)\/([^/#?]+)/.exec(run.repo || '');
    return m ? { owner: m[1], name: m[2].replace(/\.git$/, '') } : null;
  }

  /** URL of a file in the run's repo: from GitHub, or the local copy when the site was
   * built with SWEBENCH_LOCAL_REPOS. `path` is relative to the repo root. */
  function fileUrl(run, path, local) {
    var r = repoParts(run);
    if (local) return 'local-repos/' + r.name + '/' + path;
    return 'https://raw.githubusercontent.com/' + r.owner + '/' + r.name + '/' + (run.repo_commit || 'main') + '/' + path;
  }

  function fill(template, taskId) { return template.split('{id}').join(taskId); }

  function fetchOk(url, as) {
    return fetch(url).then(function (r) { return r.ok ? r[as]() : null; }).catch(function () { return null; });
  }

  /** Text of a file; files over GitHub's size limit were stored gzipped as <name>.gz. */
  function fetchText(url) {
    return fetchOk(url, 'text').then(function (text) {
      if (text !== null || typeof DecompressionStream === 'undefined') return text;
      return fetch(url + '.gz').then(function (r) {
        if (!r.ok) return null;
        return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text();
      }).catch(function () { return null; });
    });
  }

  function readJson(id) {
    try { return JSON.parse(document.getElementById(id).textContent) || {}; } catch (e) { return {}; }
  }

  /** A trajectory without a dedicated reader, as text (JSON pretty-printed). */
  function rawHtml(text) {
    var shown = text;
    try { shown = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* not JSON */ }
    return '<div class="tv-note">This trajectory format has no dedicated view, so it is shown as is.</div>' +
      '<pre class="tv-raw">' + esc(shown) + '</pre>';
  }

  function start() {
    var params = new URLSearchParams(window.location.search);
    var board = (params.get('split') || '').toLowerCase();
    var folder = params.get('model');
    var taskId = params.get('task');
    var data = readJson('viewer-data');
    var config = readJson('trace-config');
    var run = data[board] && data[board][folder];

    if (!run || !taskId) return fail('No trajectory selected.', 'Open a task from a submission’s Analysis page.');
    if (!repoParts(run) || !run.trace) return fail('This submission didn’t publish per-task files.', '');

    var r = repoParts(run), trace = run.trace, ref = run.repo_commit || 'main';
    var trajPaths = (trace.traj || []).map(function (t) { return fill(t, taskId); });
    var reportPath = fill(trace.report || '{id}/report.json', taskId);
    var taskDir = reportPath.replace(/\/[^/]*$/, '');
    var ctx = {
      board: board, run: run, task: { id: taskId }, tasks: [], resolved: null, traj: null,
      trajUrl: trajPaths.length ? fileUrl(run, trajPaths[0], config.local) : null,
      otherTrajs: trajPaths.slice(1).map(function (p) {
        return { name: p.split('/').pop(), url: 'https://github.com/' + r.owner + '/' + r.name + '/blob/' + ref + '/' + p };
      }),
      dirUrl: 'https://github.com/' + r.owner + '/' + r.name + '/tree/' + ref + '/' + taskDir
    };
    document.title = (run.model_display || run.name) + ' · ' + taskId + ' · SWE-bench';
    renderInto('tvCrumbs', crumbsHtml(ctx));

    Promise.all([
      ctx.trajUrl ? fetchText(ctx.trajUrl) : Promise.resolve(null),
      fetchOk(fileUrl(run, reportPath, config.local), 'json'),
      fetchOk(fileUrl(run, fill(trace.patch || '{id}/patch.diff', taskId), config.local), 'text'),
      fetchOk(fileUrl(run, '_stats/resolved.json', config.local), 'json')
    ]).then(function (res) {
      var text = res[0], diff = res[2], resolved = res[3];
      // report.json is keyed by task id (SWE-bench harness) or flat (mini-SWE-agent runs).
      var report = res[1] && (res[1][taskId] || ('resolved' in res[1] ? res[1] : null));
      if (resolved) {
        ctx.tasks = Object.keys(resolved).sort();
        if (taskId in resolved) ctx.resolved = !!resolved[taskId];
      }
      if (report && typeof report.resolved === 'boolean') ctx.resolved = report.resolved;
      renderInto('tvNav', navHtml(ctx));

      var traj = text !== null ? TraceFormats.read(trace.format, text) : null;
      ctx.traj = traj;
      renderSide(ctx);
      setupTabs();
      renderInto('tvTests', testsHtml(report));
      renderInto('tvPatch', patchHtml(diff));
      renderInto('tvPrompt', promptHtml(traj));
      if (traj) {
        renderTimeline(traj, 'focus');
        renderInto('tvRail', railHtml(traj));
        document.getElementById('tvStatsTab').hidden = false;
        setupTimelineControls(traj);
      } else if (text !== null) {
        document.getElementById('tvTimeline').innerHTML = rawHtml(text);
      } else {
        document.getElementById('tvTimeline').innerHTML = '<div class="tv-note">' +
          (trajPaths.length ? 'No trajectory was published for this task. '
            : 'This submission published evaluation logs only, no agent trajectories. ') +
          '<a href="' + esc(ctx.dirUrl) + '" target="_blank" rel="noopener">Browse the task files &#8599;</a></div>';
      }
    });
  }

  start();
})();
