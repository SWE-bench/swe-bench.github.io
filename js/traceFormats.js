/* Trajectory readers for the viewer (trace.html).
 *
 * Only formats that many runs share get a reader (10+ runs). A submission names its
 * format in submission.yaml (`outputs.format`); everything else is shown as raw text.
 *
 *   mini-swe-agent  {info: {mini_version, model_stats, config}, messages: [...]}
 *   chat            a list of {role, content} messages (OpenAI Chat Completions or
 *                   Anthropic content blocks), at the top level or under `messages`
 *   swe-agent       {trajectory: [{thought, action, observation}], history, info}
 *
 * Each reader returns {turns: [{text, reasoning, actions: [{name, command, output,
 * returncode, duration}], usage, cost, ts}], systemPrompt, instancePrompt, exitStatus,
 * totals, ...}. Exposed as window.TraceFormats (and module.exports for tests).
 */
(function (root) {
  'use strict';

  function num(v) { return typeof v === 'number' && !isNaN(v) ? v : 0; }
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  /** Strip mini-SWE-agent's observation wrapper (<returncode>, <output>, ...). */
  function cleanOutput(raw) {
    if (typeof raw !== 'string') raw = raw === null || raw === undefined ? '' : String(raw);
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

  /** A tool call's arguments as text: the command itself for {command}, otherwise the
   * arguments one per line. */
  function formatArgs(args) {
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch (e) { return args; }
    }
    if (!isObj(args)) return args === null || args === undefined ? '' : String(args);
    var keys = Object.keys(args);
    if (keys.length === 1 && typeof args[keys[0]] === 'string') return args[keys[0]];
    return keys.map(function (k) {
      var v = typeof args[k] === 'string' ? args[k] : JSON.stringify(args[k], null, 2);
      return v.indexOf('\n') >= 0 ? k + ':\n' + v : k + ': ' + v;
    }).join('\n');
  }

  /** Text of a message content: a string, or a list of blocks. */
  function textOf(c) {
    if (typeof c === 'string') return c;
    if (!Array.isArray(c)) return '';
    return c.map(function (b) {
      if (typeof b === 'string') return b;
      if (!isObj(b)) return '';
      if (b.type === 'image' || b.type === 'image_url') return '[image]';
      return typeof b.text === 'string' ? b.text : (b.content !== undefined ? textOf(b.content) : '');
    }).join('');
  }

  // ── chat messages ──────────────────────────────────────────────────────────

  /** {role, text, reasoning, calls: [{id, name, command}], result: {raw, callId} | null} */
  function readMessage(msg) {
    var out = { role: String(msg.role || '').toLowerCase(), text: '', reasoning: '', calls: [], result: null };
    var extra = msg.extra || {};

    if (msg.object === 'response') {  // OpenAI Responses API
      out.role = 'assistant';
      (msg.output || []).forEach(function (item) {
        if (item.type === 'reasoning') {
          var t = [].concat(item.summary || [], item.content || []).map(function (x) { return x && x.text || ''; }).join('\n').trim();
          if (t) out.reasoning += (out.reasoning ? '\n\n' : '') + t;
        } else if (item.type === 'message') {
          out.text += textOf(item.content);
        } else if (item.type === 'function_call') {
          out.calls.push({ id: item.call_id || item.id || null, name: item.name || 'bash', command: formatArgs(item.arguments) });
        }
      });
      return out;
    }
    if (msg.type === 'function_call_output') {
      out.role = 'tool';
      out.result = { raw: msg.output || '', callId: msg.call_id || null };
      return out;
    }

    if (Array.isArray(msg.content)) {  // Anthropic / OpenAI content blocks
      var results = [], resultId = null;
      msg.content.forEach(function (b) {
        if (!isObj(b)) { if (typeof b === 'string') out.text += b; return; }
        if (b.type === 'thinking' || b.type === 'redacted_thinking') {
          var t = String(b.thinking || '').trim();
          if (t) out.reasoning += (out.reasoning ? '\n\n' : '') + t;
        } else if (b.type === 'tool_use') {
          out.calls.push({ id: b.id || null, name: b.name || 'bash', command: formatArgs(b.input) });
        } else if (b.type === 'tool_result') {
          resultId = resultId || b.tool_use_id || null;
          results.push(textOf(b.content));
        } else {
          out.text += textOf([b]);
        }
      });
      if (results.length) out.result = { raw: results.join('\n'), callId: resultId };
    } else if (typeof msg.content === 'string') {
      out.text = msg.content;
    }

    (msg.tool_calls || []).forEach(function (tc) {  // OpenAI Chat Completions
      if (!isObj(tc)) return;
      var fn = tc.function || {};
      out.calls.push({ id: tc.id || null, name: fn.name || 'bash', command: formatArgs(fn.arguments) });
    });

    var resp = extra.response || {};
    var choice = (resp.choices && resp.choices[0] && resp.choices[0].message) || {};
    var rc = msg.reasoning_content || choice.reasoning_content;
    if (rc && String(rc).trim()) out.reasoning = String(rc).trim() + (out.reasoning ? '\n\n' + out.reasoning : '');

    if ((out.role === 'tool' || out.role === 'function') && !out.result) {
      out.result = { raw: out.text, callId: msg.tool_call_id || null };
      out.text = '';
    }
    // mini-SWE-agent (text-based versions) records the commands it ran here.
    if (out.role === 'assistant' && !out.calls.length && Array.isArray(extra.actions)) {
      extra.actions.forEach(function (a) { out.calls.push({ id: a.tool_call_id || null, name: 'bash', command: a.command || '' }); });
    }
    out.text = out.text.trim();
    return out;
  }

  function usageOf(msg) {
    var extra = msg.extra || {};
    if (msg.object === 'response' && msg.usage) {
      var u = msg.usage;
      return { input: num(u.input_tokens), output: num(u.output_tokens),
        cached: num(u.input_tokens_details && u.input_tokens_details.cached_tokens), cacheWrite: 0,
        reasoning: num(u.output_tokens_details && u.output_tokens_details.reasoning_tokens) };
    }
    var ru = (extra.response || {}).usage;
    if (!isObj(ru)) return null;
    if (ru.prompt_tokens !== undefined || ru.completion_tokens !== undefined) {
      return { input: num(ru.prompt_tokens), output: num(ru.completion_tokens),
        cached: num(ru.prompt_tokens_details && ru.prompt_tokens_details.cached_tokens), cacheWrite: 0,
        reasoning: num(ru.completion_tokens_details && ru.completion_tokens_details.reasoning_tokens) };
    }
    return { input: num(ru.input_tokens), output: num(ru.output_tokens), cached: num(ru.cache_read_input_tokens),
      cacheWrite: num(ru.cache_creation_input_tokens), reasoning: num(ru.output_tokens_details && ru.output_tokens_details.thinking_tokens) };
  }

  function emptyTraj() {
    return { miniVersion: '', modelName: '', exitStatus: '', stepLimit: null, systemPrompt: '', instancePrompt: '',
      nMessages: 0, apiCalls: 0, instanceCost: 0, duration: null,
      totals: { input: 0, output: 0, cached: 0, cacheWrite: 0, reasoning: 0, cost: 0 }, turns: [] };
  }

  /** Number turns and add up timing, tokens and cost. */
  function finish(traj) {
    var stamps = traj.turns.map(function (t) { return t.ts; }).filter(Boolean);
    var t0 = stamps.length ? Math.min.apply(null, stamps) : null;
    var tEnd = t0;
    traj.turns.forEach(function (t, i) {
      t.n = i + 1;
      t.elapsed = t.ts && t0 ? t.ts - t0 : null;
      t.actions.forEach(function (a) { if (a.ts && a.ts > tEnd) tEnd = a.ts; });
      if (t.ts && t.ts > tEnd) tEnd = t.ts;
      if (t.usage) ['input', 'output', 'cached', 'cacheWrite', 'reasoning'].forEach(function (k) { traj.totals[k] += num(t.usage[k]); });
      traj.totals.cost += num(t.cost);
    });
    if (traj.duration === null && t0 && tEnd) traj.duration = tEnd - t0;
    if (!traj.instanceCost) traj.instanceCost = traj.totals.cost;
    if (!traj.apiCalls) traj.apiCalls = traj.turns.length;
    return traj;
  }

  /** Turns from a message list: each assistant message starts a turn; tool results fill
   * its calls; later user messages (observations, in text-based agents) are shown under
   * the turn they answer. */
  function chatTurns(messages) {
    var traj = emptyTraj();
    traj.nMessages = messages.length;
    messages.forEach(function (msg) {
      if (!isObj(msg)) return;
      if (msg.role === 'exit') { traj.exitStatus = (msg.extra && msg.extra.exit_status) || traj.exitStatus; return; }
      var m = readMessage(msg);
      var last = traj.turns[traj.turns.length - 1];
      var ts = msg.extra && typeof msg.extra.timestamp === 'number' ? msg.extra.timestamp : null;

      if (m.role === 'system' || m.role === 'developer') {
        if (!traj.systemPrompt) traj.systemPrompt = m.text;
        return;
      }
      if (m.result || (m.role === 'user' && last)) {
        var raw = m.result ? m.result.raw : m.text;
        if (!last) return;
        var slot = null;
        if (m.result && m.result.callId) slot = last.actions.filter(function (a) { return a.id === m.result.callId && a.output === null; })[0] || null;
        if (!slot) slot = last.actions.filter(function (a) { return a.output === null; })[0] || null;
        if (!slot) {
          slot = { id: null, name: m.result ? 'output' : 'user', command: '', output: null, returncode: null };
          last.actions.push(slot);
        }
        slot.output = cleanOutput(raw);
        slot.returncode = returncodeOf(raw, msg);
        slot.ts = ts;
        if (ts && last.ts) slot.duration = ts - last.ts;
        return;
      }
      if (m.role === 'user') {  // before the first assistant turn: the task prompt
        traj.instancePrompt += (traj.instancePrompt ? '\n\n' : '') + m.text;
        return;
      }
      if (m.role !== 'assistant') return;
      var extra = msg.extra || {};
      traj.turns.push({
        ts: ts, text: m.text, reasoning: m.reasoning, usage: usageOf(msg),
        cost: typeof extra.cost === 'number' ? extra.cost : null,
        model: (extra.response && extra.response.model) || msg.model || null,
        actions: m.calls.map(function (c) { return { id: c.id, name: c.name, command: c.command, output: null, returncode: null }; })
      });
    });
    return finish(traj);
  }

  // ── readers ────────────────────────────────────────────────────────────────

  function miniSweAgent(data) {
    var info = data.info || {}, cfg = info.config || {}, stats = info.model_stats || {};
    var traj = chatTurns(data.messages || []);
    traj.miniVersion = info.mini_version || '';
    traj.exitStatus = traj.exitStatus || info.exit_status || '';
    traj.stepLimit = cfg.agent && cfg.agent.step_limit;
    traj.modelName = (cfg.model && cfg.model.model_name) || (traj.turns[0] && traj.turns[0].model) || '';
    if (stats.api_calls) traj.apiCalls = stats.api_calls;
    if (typeof stats.instance_cost === 'number') traj.instanceCost = stats.instance_cost;
    return traj;
  }

  function chat(data) {
    return chatTurns(Array.isArray(data) ? data : (data.messages || []));
  }

  function sweAgent(data) {
    var info = data.info || {}, stats = info.model_stats || {};
    var traj = emptyTraj();
    var history = Array.isArray(data.history) ? data.history : [];
    traj.nMessages = history.length || data.trajectory.length;
    for (var i = 0; i < history.length; i++) {
      var h = history[i];
      if (!isObj(h)) continue;
      if (h.role === 'system' && !traj.systemPrompt) traj.systemPrompt = textOf(h.content);
      if (h.role === 'user' && !traj.instancePrompt) { traj.instancePrompt = textOf(h.content); break; }
    }
    data.trajectory.forEach(function (s) {
      if (!isObj(s)) return;
      var text = typeof s.thought === 'string' && s.thought.trim() ? s.thought : (typeof s.response === 'string' ? s.response : '');
      traj.turns.push({
        ts: null, text: String(text).trim(), reasoning: '', usage: null, cost: null, model: null,
        actions: [{
          id: null, name: 'action', command: String(s.action || '').replace(/\s+$/, ''),
          output: s.observation === undefined || s.observation === null ? null : String(s.observation),
          returncode: null, duration: typeof s.execution_time === 'number' ? s.execution_time : undefined
        }]
      });
    });
    finish(traj);
    traj.exitStatus = info.exit_status || '';
    if (stats.api_calls) traj.apiCalls = stats.api_calls;
    if (typeof stats.instance_cost === 'number') traj.instanceCost = stats.instance_cost;
    if (stats.tokens_sent || stats.tokens_received) {
      traj.totals.input = num(stats.tokens_sent);
      traj.totals.output = num(stats.tokens_received);
    }
    var secs = traj.turns.reduce(function (sum, t) { return sum + num(t.actions[0].duration); }, 0);
    if (secs) traj.duration = secs;
    return traj;
  }

  var READERS = { 'mini-swe-agent': miniSweAgent, 'chat': chat, 'swe-agent': sweAgent };
  var LABELS = { 'mini-swe-agent': 'mini-SWE-agent', 'chat': 'chat messages', 'swe-agent': 'SWE-agent' };

  /** Turns for a known format, or null if the file doesn't parse as that format. */
  function read(format, text) {
    var reader = READERS[format];
    if (!reader) return null;
    try {
      var traj = reader(JSON.parse(text));
      traj.format = LABELS[format];
      return traj.turns.length ? traj : null;
    } catch (e) {
      return null;
    }
  }

  var api = { read: read, readers: READERS, cleanOutput: cleanOutput, formatArgs: formatArgs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TraceFormats = api;
})(typeof window !== 'undefined' ? window : this);
