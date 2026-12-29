/* Trajectory viewer: trace.html?split=<board>&model=<folder>&task=<instance_id>.
 * Ported from ProgramBench's viewer.
 *
 * Trajectories aren't vendored into this site: they're fetched at view time from
 * the submission's own repo (one folder per task) on raw.githubusercontent.com,
 * which is CORS-open. The run's repo + pinned commit come from the leaderboard
 * data embedded in the page (viewer-data).
 *
 * mini-swe-agent stores whatever message shape the provider returned, so
 * parseTrajectory() normalises four of them into one list of turns: OpenAI
 * Responses (`object: "response"`), Anthropic Messages (content blocks +
 * `tool_result`), Chat Completions (`tool_calls` + `role: "tool"`, possibly
 * several per turn), and anything else via `extra.actions`.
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

  /** Strip the observation template wrapper from a tool output. */
  function cleanOutput(raw) {
    if (typeof raw !== 'string') return '';
    var m = raw.match(/<output>\n?([\s\S]*?)\n?<\/output>/);
    if (m) return m[1];
    var head = raw.match(/<output_head>\n?([\s\S]*?)\n?<\/output_head>/);
    var tail = raw.match(/<output_tail>\n?([\s\S]*?)\n?<\/output_tail>/);
    if (head && tail) {
      var elided = raw.match(/<elided_chars>\n?([\s\S]*?)\n?<\/elided_chars>/);
      return head[1] + '\n\n… ' + (elided ? elided[1].trim() : 'output elided') + ' …\n\n' + tail[1];
    }
    return raw;
  }

  function returncodeOf(raw, msg) {
    var rc = msg && msg.extra ? msg.extra.returncode : undefined;
    if (rc !== undefined && rc !== null) return rc;
    var m = typeof raw === 'string' ? raw.match(/<returncode>(-?\d+)<\/returncode>/) : null;
    return m ? parseInt(m[1], 10) : null;
  }

  // ── trajectory parsing ─────────────────────────────────────────────────────

  function isAssistant(msg) {
    return msg && (msg.object === 'response' || msg.role === 'assistant');
  }

  /** {raw, callId, ts, returncode} for a tool-result message, else null. */
  function toolResult(msg) {
    if (!msg || typeof msg !== 'object') return null;
    var ts = msg.extra && msg.extra.timestamp;
    if (msg.type === 'function_call_output') {
      return { raw: msg.output || '', callId: msg.call_id || null, ts: ts, returncode: returncodeOf(msg.output, msg) };
    }
    if (msg.role === 'tool') {
      var c = msg.content;
      if (Array.isArray(c)) c = c.map(function (x) { return x && x.text || ''; }).join('');
      return { raw: c || '', callId: msg.tool_call_id || null, ts: ts, returncode: returncodeOf(c, msg) };
    }
    if (msg.role === 'user' && Array.isArray(msg.content)) {
      var parts = [], id = null;
      msg.content.forEach(function (part) {
        if (!part || part.type !== 'tool_result') return;
        id = id || part.tool_use_id || null;
        var pc = part.content;
        if (Array.isArray(pc)) pc = pc.map(function (x) { return x && x.text || ''; }).join('');
        if (typeof pc === 'string') parts.push(pc);
      });
      if (parts.length) {
        var raw = parts.join('\n');
        return { raw: raw, callId: id, ts: ts, returncode: returncodeOf(raw, msg) };
      }
    }
    return null;
  }

  function parseCommand(argsJson) {
    if (typeof argsJson !== 'string') {
      return argsJson && typeof argsJson === 'object' ? (argsJson.command || '') : '';
    }
    try {
      var a = JSON.parse(argsJson);
      return a.command || a.cmd || argsJson;
    } catch (e) {
      return argsJson;
    }
  }

  /** Thought, reasoning, tool calls and usage from one assistant message. */
  function readAssistant(msg) {
    var out = { text: '', reasoning: '', calls: [], usage: null, cost: null, ts: null, model: null };
    var extra = msg.extra || {};
    out.cost = typeof extra.cost === 'number' ? extra.cost : null;
    out.ts = typeof extra.timestamp === 'number' ? extra.timestamp : null;

    if (msg.object === 'response') {
      // 1. OpenAI Responses
      out.model = msg.model || null;
      (msg.output || []).forEach(function (item) {
        if (item.type === 'reasoning') {
          var t = [].concat(item.summary || [], item.content || [])
            .map(function (x) { return x && x.text || ''; }).join('\n').trim();
          if (t) out.reasoning += (out.reasoning ? '\n\n' : '') + t;
        } else if (item.type === 'message') {
          var txt = (item.content || [])
            .filter(function (c) { return c.type === 'output_text' || c.type === 'text'; })
            .map(function (c) { return c.text || ''; }).join('').trim();
          if (txt) out.text += (out.text ? '\n\n' : '') + txt;
        } else if (item.type === 'function_call') {
          out.calls.push({ id: item.call_id || item.id || null, name: item.name || 'bash', command: parseCommand(item.arguments) });
        }
      });
      var u = msg.usage || {};
      out.usage = {
        input: num(u.input_tokens),
        output: num(u.output_tokens),
        cached: num(u.input_tokens_details && u.input_tokens_details.cached_tokens),
        cacheWrite: 0,
        reasoning: num(u.output_tokens_details && u.output_tokens_details.reasoning_tokens),
      };
      return out;
    }

    var content = msg.content;
    if (Array.isArray(content)) {
      // 2. Anthropic Messages
      content.forEach(function (b) {
        if (!b || typeof b !== 'object') return;
        if (b.type === 'thinking' || b.type === 'redacted_thinking') {
          var t = (b.thinking || '').trim();
          if (t) out.reasoning += (out.reasoning ? '\n\n' : '') + t;
        } else if (b.type === 'text' || b.type === 'output_text') {
          var txt = (b.text || '').trim();
          if (txt) out.text += (out.text ? '\n\n' : '') + txt;
        } else if (b.type === 'tool_use') {
          out.calls.push({ id: b.id || null, name: b.name || 'bash', command: parseCommand(b.input) });
        }
      });
    } else if (typeof content === 'string') {
      out.text = content.trim();
    }

    // 3. Chat Completions
    (msg.tool_calls || []).forEach(function (tc) {
      var fn = tc.function || {};
      out.calls.push({ id: tc.id || null, name: fn.name || tc.name || 'bash', command: parseCommand(fn.arguments) });
    });

    var resp = extra.response || {};
    var choiceMsg = (resp.choices && resp.choices[0] && resp.choices[0].message) || {};
    var reasoningContent = msg.reasoning_content || choiceMsg.reasoning_content;
    if (reasoningContent && String(reasoningContent).trim()) {
      out.reasoning = String(reasoningContent).trim() + (out.reasoning ? '\n\n' + out.reasoning : '');
    }
    out.model = resp.model || msg.model || null;

    var ru = resp.usage;
    if (ru) {
      if (ru.prompt_tokens !== undefined || ru.completion_tokens !== undefined) {
        out.usage = {
          input: num(ru.prompt_tokens),
          output: num(ru.completion_tokens),
          cached: num(ru.prompt_tokens_details && ru.prompt_tokens_details.cached_tokens),
          cacheWrite: 0,
          reasoning: num(ru.completion_tokens_details && ru.completion_tokens_details.reasoning_tokens),
        };
      } else {
        out.usage = {
          input: num(ru.input_tokens),
          output: num(ru.output_tokens),
          cached: num(ru.cache_read_input_tokens),
          cacheWrite: num(ru.cache_creation_input_tokens),
          reasoning: num(ru.output_tokens_details && ru.output_tokens_details.thinking_tokens),
        };
      }
    }

    // Fallback: mini-swe-agent always records the commands it ran.
    if (!out.calls.length && Array.isArray(extra.actions)) {
      extra.actions.forEach(function (a) {
        out.calls.push({ id: a.tool_call_id || null, name: 'bash', command: a.command || '' });
      });
    }
    return out;
  }

  function parseTrajectory(data) {
    var messages = Array.isArray(data.messages) ? data.messages : [];
    var info = data.info || {};
    var cfg = info.config || {};
    var turns = [];
    var systemPrompt = '';
    var instancePrompt = '';
    var exitStatus = info.exit_status || '';
    var sawFirstUser = false;

    messages.forEach(function (msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.role === 'system') { systemPrompt = typeof msg.content === 'string' ? msg.content : systemPrompt; return; }
      if (msg.role === 'exit') { exitStatus = (msg.extra && msg.extra.exit_status) || exitStatus; return; }

      var result = toolResult(msg);
      if (result) {
        var last = turns[turns.length - 1];
        if (!last) return;
        var slot = null;
        if (result.callId) {
          slot = last.actions.filter(function (a) { return a.id === result.callId && a.output === null; })[0] || null;
        }
        if (!slot) slot = last.actions.filter(function (a) { return a.output === null; })[0] || null;
        if (!slot) { slot = { id: result.callId, command: '', output: null, returncode: null }; last.actions.push(slot); }
        slot.output = cleanOutput(result.raw);
        slot.returncode = result.returncode;
        slot.ts = result.ts;
        if (result.ts && last.ts) slot.duration = result.ts - last.ts;
        return;
      }

      if (msg.role === 'user' && !sawFirstUser) {
        sawFirstUser = true;
        if (typeof msg.content === 'string') instancePrompt = msg.content;
        return;
      }

      if (!isAssistant(msg)) return;

      var a = readAssistant(msg);
      turns.push({
        n: turns.length + 1,
        ts: a.ts,
        text: a.text,
        reasoning: a.reasoning,
        cost: a.cost,
        usage: a.usage,
        model: a.model,
        actions: a.calls.map(function (c) {
          return { id: c.id, name: c.name, command: c.command, output: null, returncode: null };
        }),
      });
    });

    var stamps = turns.map(function (t) { return t.ts; }).filter(Boolean);
    var t0 = stamps.length ? Math.min.apply(null, stamps) : null;
    var tEnd = t0;
    turns.forEach(function (t) {
      t.elapsed = t.ts && t0 ? t.ts - t0 : null;
      t.actions.forEach(function (act) { if (act.ts && act.ts > tEnd) tEnd = act.ts; });
      if (t.ts && t.ts > tEnd) tEnd = t.ts;
    });

    var stats = info.model_stats || {};
    var totals = { input: 0, output: 0, cached: 0, cacheWrite: 0, reasoning: 0, cost: 0 };
    turns.forEach(function (t) {
      if (t.usage) {
        totals.input += num(t.usage.input);
        totals.output += num(t.usage.output);
        totals.cached += num(t.usage.cached);
        totals.cacheWrite += num(t.usage.cacheWrite);
        totals.reasoning += num(t.usage.reasoning);
      }
      totals.cost += num(t.cost);
    });

    return {
      format: data.trajectory_format || '',
      miniVersion: info.mini_version || '',
      modelName: (cfg.model && cfg.model.model_name) || (turns[0] && turns[0].model) || '',
      instanceId: info.instance_id || '',
      submissionBranch: info.submission_branch || '',
      exitStatus: exitStatus,
      stepLimit: cfg.agent && cfg.agent.step_limit,
      systemPrompt: systemPrompt,
      instancePrompt: instancePrompt,
      nMessages: messages.length,
      apiCalls: stats.api_calls || turns.length,
      instanceCost: typeof stats.instance_cost === 'number' ? stats.instance_cost : totals.cost,
      duration: t0 && tEnd ? tEnd - t0 : null,
      totals: totals,
      turns: turns,
    };
  }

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

  function sideHtml(ctx) {
    var traj = ctx.traj, run = ctx.run, task = ctx.task;
    var logo = typeof rowLogo === 'function' ? rowLogo(run) : null;
    var logoHtml = logo ? '<img class="tv-logo' + (MONO_ORG_LOGOS.has(logo) ? ' is-mono' : '') + '" src="' + esc(logo) + '" alt="">' : '';
    var verdict = ctx.resolved === null ? '' :
      '<div class="tv-verdict ' + (ctx.resolved ? 'is-pass' : 'is-fail') + '">' +
        '<i class="fa-solid ' + (ctx.resolved ? 'fa-check' : 'fa-xmark') + '"></i>' + (ctx.resolved ? 'Resolved' : 'Not resolved') + '</div>';
    var agent = run.agent || 'mini-SWE-agent';
    var miniVersion = traj ? traj.miniVersion : '';

    var html = '<div class="tv-side-model">' + logoHtml + '<h1>' + esc(run.model_display || run.name) +
        (run.reasoning_effort ? ' <span class="tv-stat-sub">(' + esc(run.reasoning_effort) + ')</span>' : '') + '</h1></div>' +
      '<div class="tv-side-task">' +
        '<a href="' + esc(issueUrl(task.id)) + '" target="_blank" rel="noopener">' + esc(task.id) + '</a>' +
      '</div>' + verdict;
    if (traj) {
      html += '<div class="tv-stats">' +
        statRow('Harness', agent + (miniVersion ? ' ' + miniVersion : '')) +
        statRow('Turns', fmtNum(traj.turns.length), traj.stepLimit ? '/ ' + fmtNum(traj.stepLimit) + ' limit' : '') +
        statRow('Duration', fmtDuration(traj.duration)) +
        statRow('Cost', traj.instanceCost ? fmtCost(traj.instanceCost) : '–', traj.instanceCost ? '' : 'not tracked') +
        statRow('Exit status', traj.exitStatus || '–') +
      '</div>' +
      '<div class="tv-stats">' +
        '<div class="tv-stats-title">Token usage</div>' +
        statRow('Input', fmtTokens(traj.totals.input)) +
        (traj.totals.cached ? statRow('Cache read', fmtTokens(traj.totals.cached)) : '') +
        (traj.totals.cacheWrite ? statRow('Cache write', fmtTokens(traj.totals.cacheWrite)) : '') +
        statRow('Output', fmtTokens(traj.totals.output)) +
        (traj.totals.reasoning ? statRow('of which reasoning', fmtTokens(traj.totals.reasoning), '', true) : '') +
      '</div>';
    } else {
      html += '<div class="tv-stats">' + statRow('Harness', agent) + '</div>';
    }
    return html +
      '<div class="tv-side-links">' +
        '<a href="' + esc(ctx.dirUrl) + '" target="_blank" rel="noopener">Browse task files &#8599;</a>' +
        (traj ? '<a href="' + esc(ctx.trajUrl) + '" target="_blank" rel="noopener">Raw trajectory JSON &#8599;</a>' : '') +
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
      '<a href="' + esc(analysisUrl(ctx)) + '">' + esc(ctx.run.model_display || ctx.run.name) + '</a> ' +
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

  /** Where a run's task folders are served from: its GitHub repo at the pinned
   * commit, or a local copy when the site was built with SWEBENCH_LOCAL_REPOS. */
  function repoParts(run) {
    var m = /github\.com\/([^/]+)\/([^/#?]+)/.exec(run.repo || '');
    return m ? { owner: m[1], name: m[2].replace(/\.git$/, '') } : null;
  }

  function taskBase(run, taskId, local) {
    var r = repoParts(run);
    if (local) return 'local-repos/' + r.name + '/' + taskId + '/';
    return 'https://raw.githubusercontent.com/' + r.owner + '/' + r.name + '/' + (run.repo_commit || 'main') + '/' + taskId + '/';
  }

  function fetchOk(url, as) {
    return fetch(url).then(function (r) { return r.ok ? r[as]() : null; }).catch(function () { return null; });
  }

  function readJson(id) {
    try { return JSON.parse(document.getElementById(id).textContent) || {}; } catch (e) { return {}; }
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
    if (!repoParts(run)) return fail('This submission’s trajectories aren’t browsable here yet.', 'Its files are still in the S3 archive.');

    var base = taskBase(run, taskId, config.local);
    var r = repoParts(run);
    var ctx = {
      board: board, run: run, task: { id: taskId }, tasks: [], resolved: null, traj: null,
      trajUrl: base + taskId + '.traj.json',
      dirUrl: 'https://github.com/' + r.owner + '/' + r.name + '/tree/' + (run.repo_commit || 'main') + '/' + taskId
    };
    document.title = (run.model_display || run.name) + ' · ' + taskId + ' · SWE-bench';
    renderInto('tvCrumbs', crumbsHtml(ctx));

    // Task list (for previous / next) and verdicts come from the run's _stats.
    var statsUrl = config.local ? 'local-repos/' + r.name + '/_stats/resolved.json'
      : 'https://raw.githubusercontent.com/' + r.owner + '/' + r.name + '/' + (run.repo_commit || 'main') + '/_stats/resolved.json';

    Promise.all([
      fetchOk(ctx.trajUrl, 'json'),
      fetchOk(base + 'report.json', 'json'),
      fetchOk(base + 'patch.diff', 'text'),
      fetchOk(statsUrl, 'json')
    ]).then(function (res) {
      var data = res[0], report = res[1], diff = res[2], resolved = res[3];
      if (resolved) {
        ctx.tasks = Object.keys(resolved).sort();
        if (taskId in resolved) ctx.resolved = !!resolved[taskId];
      }
      if (report && typeof report.resolved === 'boolean') ctx.resolved = report.resolved;
      if (!data && !report && !diff) return fail('Could not load this task.', 'Nothing found at ' + base);
      renderInto('tvNav', navHtml(ctx));

      var traj = null;
      if (data) {
        try { traj = parseTrajectory(data); } catch (e) { traj = null; }
        if (traj && !traj.turns.length) traj = null;
      }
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
      } else {
        document.getElementById('tvTimeline').innerHTML = '<div class="tv-note">' +
          (data ? 'This trajectory isn’t in a format the viewer can lay out yet. ' : 'No trajectory was published for this task. ') +
          '<a href="' + esc(ctx.dirUrl) + '" target="_blank" rel="noopener">Browse the task files &#8599;</a></div>';
      }
    });
  }

  start();
})();
