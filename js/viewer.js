/**
 * Analysis page (viewer.html): one submission, opened from its leaderboard row
 * as viewer.html?split=<board>&model=<folder>.
 *
 * The summary comes from the leaderboard data embedded in the page. The extra
 * detail comes from the submission's folder in the experiments repo:
 *   _stats/resolved.json, calls.json, cost.json  (per task; calls/cost optional)
 *   README.md  (notes, optional)
 * plus the split's task list and task years from the experiments repo's data/.
 * Sections without data stay hidden, so a page never shows empty tables.
 *
 * Helpers (rowLogo, agentLogo, logoAspect, formatDate, placeholder*) come
 * from mainResults.js, which every page loads.
 */

const EXPERIMENTS_RAW = 'https://raw.githubusercontent.com/swe-bench/experiments/main/evaluation';
const EXPERIMENTS_DATA = 'https://raw.githubusercontent.com/swe-bench/experiments/main/data';
const EXPERIMENTS_TREE = 'https://github.com/swe-bench/experiments/tree/main/evaluation';

// The "test" board is presented as "Full" everywhere else on the site
const BOARD_LABELS = {
    test: 'Full',
    verified: 'Verified',
    lite: 'Lite',
    multimodal: 'Multimodal',
    multilingual: 'Multilingual'
};

function viewerEscape(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}

async function fetchJson(url) {
    try {
        const response = await fetch(url);
        return response.ok ? await response.json() : null;
    } catch (e) {
        return null;
    }
}

async function fetchText(url) {
    try {
        const response = await fetch(url);
        if (!response.ok) return null;
        const text = (await response.text()).trim();
        return text && text !== '404: Not Found' ? text : null;
    } catch (e) {
        return null;
    }
}

// "django__django-11099" -> "django/django"
function repoOf(instanceId) {
    const m = /^(.+?)__(.+)-\d+$/.exec(instanceId);
    return m ? `${m[1]}/${m[2]}` : instanceId;
}

function mean(values) {
    const nums = values.filter(v => typeof v === 'number' && !isNaN(v));
    return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}

function percentOf(entry) {
    const total = Number(entry.total) || 0;
    return total ? (Number(entry.resolved) || 0) / total * 100 : 0;
}

// One compact line per key: label, a 0-100% bar, then "80% · 185/231"
function renderBars(containerId, data, keys) {
    document.getElementById(containerId).innerHTML = keys.map(key => {
        const entry = data[key];
        const pct = percentOf(entry);
        const resolved = Number(entry.resolved) || 0;
        const total = Number(entry.total) || 0;
        return `
            <div class="viewer-bar-row" title="${viewerEscape(key)}: ${resolved} of ${total} resolved (${pct.toFixed(1)}%)">
                <span class="viewer-bar-label">${viewerEscape(key)}</span>
                <span class="viewer-bar-track"><span class="viewer-bar-fill" style="width: ${pct.toFixed(1)}%"></span></span>
                <span class="viewer-bar-value">${Math.round(pct)}%<span class="viewer-bar-count">${resolved}/${total}</span></span>
            </div>`;
    }).join('');
}

// "142/231 (61%)"
function taskCount(ids, details) {
    const solved = ids.filter(id => details[id] && details[id].resolved).length;
    return `${solved}/${ids.length} (${Math.round(solved / ids.length * 100)}%)`;
}

// Submissions moved into their own repo get one square per task, grouped by
// repository, each opening that task in the trajectory viewer.
function renderTaskGrid(item, board, details) {
    const groups = {};
    Object.keys(details).sort().forEach(id => {
        (groups[repoOf(id)] = groups[repoOf(id)] || []).push(id);
    });
    document.getElementById('v-task-grid').innerHTML = Object.keys(groups)
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
        .map(repo => `
            <div class="viewer-task-group">
                <span class="viewer-task-repo"><b>${viewerEscape(repo)}</b><span class="viewer-task-count">${taskCount(groups[repo], details)}</span></span>
                <div class="viewer-task-cells">${groups[repo].map(id => {
                    const ok = details[id] && details[id].resolved;
                    const href = `trace.html?${new URLSearchParams({ split: board, model: item.folder, task: id })}`;
                    return `<a class="viewer-task${ok ? ' is-pass' : ''}" href="${viewerEscape(href)}" data-id="${viewerEscape(id)}" aria-label="${viewerEscape(id)}: ${ok ? 'resolved' : 'not resolved'}"></a>`;
                }).join('')}</div>
            </div>`).join('');
}

// Hover shows the task id at once; the search box dims every task that doesn't match.
function bindTaskGrid(details) {
    const grid = document.getElementById('v-task-grid');
    const hover = document.getElementById('v-task-hover');
    const input = document.getElementById('v-task-search');
    const label = id => `${id} · ${details[id] && details[id].resolved ? 'resolved' : 'not resolved'}`;
    grid.addEventListener('mouseover', e => {
        const cell = e.target.closest('.viewer-task');
        if (cell) hover.textContent = label(cell.dataset.id);
    });
    grid.addEventListener('mouseleave', () => { hover.textContent = ''; });
    input.addEventListener('input', () => {
        const q = input.value.trim().toLowerCase();
        let shown = [];
        grid.querySelectorAll('.viewer-task-group').forEach(group => {
            let any = false;
            group.querySelectorAll('.viewer-task').forEach(cell => {
                const hit = !q || cell.dataset.id.toLowerCase().includes(q);
                cell.classList.toggle('is-dim', !hit);
                if (hit) { any = true; if (q) shown.push(cell.dataset.id); }
            });
            group.classList.toggle('is-empty', Boolean(q) && !any);
        });
        hover.textContent = !q ? '' : shown.length === 1 ? label(shown[0]) : `${shown.length} matching`;
    });
    // Enter opens the task when the search narrows to one
    input.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const hits = grid.querySelectorAll('.viewer-task:not(.is-dim)');
        if (input.value.trim() && hits.length === 1) window.location.href = hits[0].href;
    });
}

function show(id, on = true) {
    const el = document.getElementById(id);
    if (el) el.hidden = !on;
}

function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
}

function renderIdentity(item, board) {
    const name = item.model_display || item.name || item.folder;
    document.title = `${name} · Analysis`;

    const logo = rowLogo(item);
    const slot = document.getElementById('v-logo');
    slot.innerHTML = logo
        ? `<img src="${viewerEscape(logo)}" alt="${viewerEscape(item.model_org || '')}" class="viewer-logo${MONO_ORG_LOGOS.has(logo) ? ' viewer-logo-mono' : ''}">`
        : `<span class="viewer-logo viewer-logo-placeholder org-placeholder-${placeholderColour(item)}" aria-hidden="true">${placeholderInitial(item)}</span>`;

    setText('v-model', name);
    if (item.reasoning_effort) {
        setText('v-effort', item.reasoning_effort);
        show('v-effort');
    }

    // Agent (with its own mark when square enough), board, date
    const parts = [];
    if (item.agent && item.agent !== 'Undisclosed') {
        const agentMark = agentLogo(item);
        const aspect = agentMark ? logoAspect(agentMark) : null;
        const usable = agentMark && aspect && Math.max(aspect, 1 / aspect) <= MAX_LOGO_ASPECT;
        parts.push(`<span class="viewer-agent">${usable ? `<img src="${viewerEscape(agentMark)}" alt="" class="viewer-agent-logo${Math.abs(aspect - 1) > 0.02 ? ' logo-fill' : ''}">` : ''}${viewerEscape(item.agent)}</span>`);
    }
    parts.push(`SWE-bench ${viewerEscape(BOARD_LABELS[board] || board)}`);
    if (item.date) parts.push(viewerEscape(formatDate(item.date)));
    document.getElementById('v-sub').innerHTML = parts.join('<span class="viewer-dot">·</span>');

    const resolved = parseFloat(item.resolved);
    setText('v-resolved', isNaN(resolved) ? '—' : `${resolved.toFixed(2)}%`);

    if (item.trajs_docent) {
        document.getElementById('v-trajs').href = item.trajs_docent;
        show('v-trajs');
    }
    document.getElementById('v-files').href = item.repo || `${EXPERIMENTS_TREE}/${board}/${item.folder}`;
}

function renderStats(item, details) {
    const instances = details ? Object.values(details) : [];
    if (instances.length) {
        const solved = instances.filter(d => d && d.resolved).length;
        setText('v-tasks', `${solved} / ${instances.length}`);
        show('v-tasks-wrap');
    }
    const cost = typeof item.instance_cost === 'number' ? item.instance_cost : mean(instances.map(d => d && d.cost));
    if (cost) {
        setText('v-cost', `$${cost.toFixed(2)}`);
        show('v-cost-wrap');
    }
    const calls = typeof item.instance_calls === 'number' ? item.instance_calls : mean(instances.map(d => d && d.api_calls));
    if (calls) {
        setText('v-calls', Math.round(calls).toString());
        show('v-calls-wrap');
    }
}

// Per-task results come from the entry's _stats/ in the experiments repo:
//   resolved.json {instance_id: bool}, calls.json / cost.json {instance_id: number}.
// Breakdowns divide by every task in the split (a task without a result counts as
// unresolved, as on the leaderboard), using the split's id list and each task's year.
function perTaskDetails(resolved, calls, cost) {
    if (!resolved) return null;
    const out = {};
    Object.entries(resolved).forEach(([id, ok]) => {
        out[id] = { resolved: ok };
        if (calls && calls[id] != null) out[id].api_calls = calls[id];
        if (cost && cost[id] != null) out[id].cost = cost[id];
    });
    return out;
}

function breakdown(ids, resolved, keyOf) {
    const out = {};
    ids.forEach(id => {
        const key = keyOf(id);
        if (key == null) return;
        const entry = out[key] || (out[key] = { resolved: 0, total: 0 });
        entry.total += 1;
        if (resolved[id]) entry.resolved += 1;
    });
    return out;
}

async function loadDetail(item, board) {
    const base = `${EXPERIMENTS_RAW}/${board}/${item.folder}`;
    const [resolved, calls, cost, readme, splitList, years] = await Promise.all([
        fetchJson(`${base}/_stats/resolved.json`),
        fetchJson(`${base}/_stats/calls.json`),
        fetchJson(`${base}/_stats/cost.json`),
        fetchText(`${base}/README.md`),
        fetchText(`${EXPERIMENTS_DATA}/${board}.txt`),
        fetchJson(`${EXPERIMENTS_DATA}/created_year.json`)
    ]);
    const details = perTaskDetails(resolved, calls, cost);
    const splitIds = splitList ? splitList.split(/\s+/).filter(Boolean) : (resolved ? Object.keys(resolved) : []);
    const byRepo = resolved ? breakdown(splitIds, resolved, repoOf) : null;
    const byTime = resolved && years ? breakdown(splitIds, resolved, id => years[id]) : null;

    renderStats(item, details);

    // Repositories, alphabetical.
    const repoData = byRepo;
    // The task grid (below) already groups by repository with counts, so the
    // bars are only for submissions without one.
    const hasTaskGrid = Boolean(item.repo && details);
    const repoKeys = repoData && !hasTaskGrid ? Object.keys(repoData).filter(k => repoData[k] && Number(repoData[k].total)) : [];
    if (repoKeys.length) {
        repoKeys.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        renderBars('bars-by-repo', repoData, repoKeys);
        show('sec-repo');
    }

    // Years the issues were opened, newest first
    const yearKeys = byTime ? Object.keys(byTime).filter(k => byTime[k] && Number(byTime[k].total)) : [];
    if (yearKeys.length) {
        yearKeys.sort((a, b) => (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0));
        renderBars('bars-by-year', byTime, yearKeys);
        show('sec-year');
    }
    document.querySelector('.viewer-breakdowns').classList.toggle('viewer-breakdowns-single', !(repoKeys.length && yearKeys.length));

    if (hasTaskGrid) {
        renderTaskGrid(item, board, details);
        bindTaskGrid(details);
        show('sec-tasks');
    }

    if (readme) {
        const box = document.getElementById('v-readme');
        if (typeof marked !== 'undefined') {
            box.innerHTML = marked.parse(readme);
        } else {
            box.textContent = readme;
            box.classList.add('viewer-readme-plain');
        }
        show('sec-notes');
    }

    show('v-loading', false);
    show('v-no-detail', !repoKeys.length && !yearKeys.length && !readme && !hasTaskGrid);
}

document.addEventListener('DOMContentLoaded', () => {
    let data = {};
    try {
        data = JSON.parse(document.getElementById('viewer-data').textContent) || {};
    } catch (e) {
        data = {};
    }

    const params = new URLSearchParams(location.search);
    const board = (params.get('split') || '').toLowerCase();
    const item = data[board] && data[board][params.get('model')];

    if (!item) {
        show('viewer-empty');
        return;
    }

    // Same breadcrumb as the trajectory page, one level up
    const runName = viewerEscape(item.model_display || item.name || item.folder) +
        (item.agent && item.agent !== 'Undisclosed' ? ' + ' + viewerEscape(item.agent) : '');
    document.getElementById('viewer-crumbs').innerHTML =
        `<a href="index.html#${viewerEscape(board)}">Leaderboard</a> <span class="viewer-crumb-sep">/</span> ${runName}`;
    renderIdentity(item, board);
    show('viewer-body');
    loadDetail(item, board);
});
