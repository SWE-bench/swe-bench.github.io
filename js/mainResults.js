// Dictionary mapping status to natual language
// Store loaded leaderboards to avoid re-rendering
const loadedLeaderboards = new Set();
let leaderboardData = null;

const sortState = { field: 'resolved', direction: 'desc' };

function escapeAttr(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}

function loadLeaderboardData() {
    if (!leaderboardData) {
        const dataScript = document.getElementById('leaderboard-data');
        if (dataScript) {
            leaderboardData = JSON.parse(dataScript.textContent);
        }
    }
    return leaderboardData;
}

function sortItems(a, b, field, direction) {
    const getValue = (item, field) => {
        switch (field) {
            case 'name':
                return (item.name || '').toLowerCase();
            case 'model':
                return (item.model_display || item.name || '').toLowerCase();
            case 'agent':
                return (item.agent || '').toLowerCase();
            case 'resolved':
                return parseFloat(item.resolved) || 0;
            case 'org':
                return getOrgName(item);
            case 'date':
                return item.date || '';
            case 'logs':
            case 'trajs':
            case 'site':
                return item[field] ? 1 : 0;
            case 'instance_cost':
                return parseFloat(item.instance_cost) || 0;
            case 'trajs_docent':
                return item.trajs_docent && item.trajs_docent !== false ? 1 : 0;
            case 'release':
                return (item['mini-swe-agent_version'] || '').toLowerCase();
            default:
                return '';
        }
    };
    
    const av = getValue(a, field);
    const bv = getValue(b, field);
    
    let result;
    if (typeof av === 'number' && typeof bv === 'number') {
        result = av - bv;
    } else {
        result = av.toString().localeCompare(bv.toString());
    }
    
    return direction === 'asc' ? result : -result;
}

// Display-only cleanup of model names. The raw `name` stays untouched so that
// data-model attributes, chart labels and shareable links keep matching the data.
//
// Only a fallback now: the table reads `model_display`, and `display_name` is
// used if some older data still carries it.
const DATE_SUFFIX_RE = /\s*\((?:\d{8}|\d{4}-\d{2}-\d{2})\)/g;

function formatModelName(name) {
    // "GPT-5.2 (2025-12-11) (high reasoning)" -> "GPT-5.2 (2025-12-11) (high)"
    return (name || '').replace(/\(([^)]*?)\s+reasoning\)/gi, '($1)');
}

// Drop the trailing version date, e.g. "Claude 4.5 Opus medium (20251101)" ->
// "Claude 4.5 Opus medium". The table already has a Date column, so the date is
// redundant -- except where it is the only thing telling two entries of the same
// product apart (e.g. "nFactorial (2024-11-05)" vs "nFactorial (2024-10-30)"),
// in which case that entry keeps its date.
function buildDisplayNames(results) {
    const strippedCounts = new Map();
    results.forEach(item => {
        const stripped = formatModelName(item.name).replace(DATE_SUFFIX_RE, '').trim();
        strippedCounts.set(stripped, (strippedCounts.get(stripped) || 0) + 1);
    });

    const displayNames = new Map();
    results.forEach(item => {
        if (item.display_name) {
            displayNames.set(item.name, item.display_name);
            return;
        }
        const withReasoningRemoved = formatModelName(item.name);
        const stripped = withReasoningRemoved.replace(DATE_SUFFIX_RE, '').trim();
        const isAmbiguous = strippedCounts.get(stripped) > 1;
        displayNames.set(item.name, isAmbiguous ? withReasoningRemoved : stripped);
    });
    return displayNames;
}

// Rows with no logo get a muted initial circle instead of an empty cell. The
// colour is derived from the agent, so one product looks the same on every board
// and across reloads; the circle is decorative, since the name is already in the
// row (hence aria-hidden).
const LOGO_PLACEHOLDER_COLOURS = 6;

function placeholderKey(item) {
    const agent = item.agent && item.agent !== 'Undisclosed' ? item.agent : '';
    return agent || item.model_display || item.name || '';
}

function placeholderInitial(item) {
    const match = placeholderKey(item).match(/[a-z0-9]/i);
    return match ? match[0].toUpperCase() : '?';
}

function placeholderColour(item) {
    const key = placeholderKey(item).toLowerCase();
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
        hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    }
    return hash % LOGO_PLACEHOLDER_COLOURS;
}

function getOrgName(item) {
    if (item.tags && item.tags.length > 0) {
        const orgTag = item.tags.find(tag => tag.startsWith('Org: '));
        if (orgTag) {
            return orgTag.substring(5).toLowerCase(); // Remove 'Org: ' prefix
        }
    }
    return (item.name || '').toLowerCase();
}

function getDefaultSortDirection(field) {
    const textFields = ['name', 'model', 'agent', 'org', 'release'];
    return textFields.includes(field) ? 'asc' : 'desc';
}

// The Verified board cross-lists every mini-SWE-agent run, so what used to be the
// "Bash Only" board is Verified with the Agent filter set to that one agent. The
// filter is applied for you on first load (see DEFAULT_AGENT_FILTER in
// leaderboardFilters.js) rather than being a separate mode.
const MINI_SWE_AGENT = 'mini-SWE-agent';

function boardSupportsMiniView(leaderboard) {
    return leaderboard.name.toLowerCase() === 'verified';
}

// Some boards (Multilingual) are made up entirely of mini-SWE-agent runs
function boardIsAllMini(leaderboard) {
    const results = leaderboard.results || [];
    return results.length > 0 && results.every(item => item.agent === MINI_SWE_AGENT);
}

// Every board gets row selection and Compare. Boards outside the mini-SWE-agent
// runs only carry resolution rates, so the chart picker greys out the chart types
// that need cost or per-instance data (see CHART_REQUIREMENTS in analysis.js).
function boardSupportsCompare() {
    return true;
}

// Checkboxes only appear once you start picking entries to compare
let selectingRows = false;

function setRowSelecting(on) {
    selectingRows = !!on;
    const cancel = document.getElementById('compare-cancel');
    if (cancel) cancel.style.display = selectingRows ? '' : 'none';
    const leaderboard = currentLeaderboardName ? findLeaderboard(currentLeaderboardName) : null;
    if (leaderboard) renderLeaderboardTable(leaderboard);
    updateCompareLabel();
}

function isRowSelecting() {
    return selectingRows;
}

function updateCompareLabel() {
    const label = document.getElementById('compare-btn-label');
    if (!label) return;
    if (!selectingRows) {
        label.textContent = 'Compare';
        return;
    }
    const n = document.querySelectorAll('#leaderboard-container input.row-select:checked').length;
    label.textContent = n ? `Compare ${n} selected` : 'Pick entries to compare';
}

window.setRowSelecting = setRowSelecting;
window.isRowSelecting = isRowSelecting;
window.updateCompareLabel = updateCompareLabel;

// Cost, trajectories and a harness version are only reported by mini-SWE-agent
// runs, so those columns appear exactly when the view is narrowed to that agent.
function showsHarnessColumns(leaderboard) {
    if (boardIsAllMini(leaderboard)) return true;
    if (!boardSupportsMiniView(leaderboard)) return false;
    const agents = typeof getSelectedFilterValues === 'function'
        ? getSelectedFilterValues('agent')
        : [];
    return agents.length === 1 && agents[0] === MINI_SWE_AGENT;
}

function visibleResults(leaderboard) {
    return leaderboard.results.filter(item => !item.warning);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}` : (iso || '');
}

// The submission's own mark. mini-SWE-agent runs also list the mini icon, which
// the Agent column (or the Bash only view) already conveys.
function rowLogo(item) {
    const logos = (item.logo || []).filter(url => url && !/mini-icon\.svg$/.test(url));
    return logos[0] || '';
}

function firstSite(item) {
    return Array.isArray(item.site) ? item.site[0] : item.site;
}

function renderLeaderboardTable(leaderboard) {
    const container = document.getElementById('leaderboard-container');
    const withHarness = showsHarnessColumns(leaderboard);
    const withSelect = selectingRows;
    const withAgent = !withHarness;
    const unfiltered = visibleResults(leaderboard);

    // Re-rendering (sorting, column changes) must not drop a selection in progress
    const checked = new Set(
        Array.from(container.querySelectorAll('input.row-select:checked')).map(cb => cb.getAttribute('data-model'))
    );

    // Rank reflects the score, not whichever column is currently sorted. Keyed by
    // the entry itself: submission names are not unique (several products have
    // more than one entry under the same name).
    const ranks = new Map();
    unfiltered
        .slice()
        .sort((a, b) => (parseFloat(b.resolved) || 0) - (parseFloat(a.resolved) || 0))
        .forEach((item, index) => ranks.set(item, index + 1));

    const results = unfiltered
        .slice()
        .sort((a, b) => sortItems(a, b, sortState.field, sortState.direction));

    const displayNames = buildDisplayNames(results);
    const modelName = item => item.model_display || displayNames.get(item.name) || item.name;
    const columnCount = 4 + (withSelect ? 1 : 0) + (withAgent ? 1 : 0) + (withHarness ? 3 : 0);

    // Fixed layout: every column is sized here except Model, which takes the rest
    const colgroup = [
        withSelect ? '<col class="cw-select">' : '',
        '<col class="cw-rank">',
        '<col>',
        withAgent ? '<col class="cw-agent">' : '',
        '<col class="cw-resolved">',
        withHarness ? '<col class="cw-cost">' : '',
        withHarness ? '<col class="cw-trajs">' : '',
        '<col class="cw-date">',
        withHarness ? '<col class="cw-release">' : ''
    ].join('');

    const logoCell = item => {
        const logo = rowLogo(item);
        return logo
            ? `<img src="${escapeAttr(logo)}" alt="" class="org-logo" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'), {className: 'org-placeholder org-placeholder-${placeholderColour(item)}', textContent: '${placeholderInitial(item)}'}))">`
            : `<span class="org-placeholder org-placeholder-${placeholderColour(item)}" aria-hidden="true">${placeholderInitial(item)}</span>`;
    };

    const agentCell = item => {
        const site = firstSite(item);
        const name = escapeAttr(item.agent || '—');
        return site
            ? `<a class="agent-name" href="${escapeAttr(site)}" target="_blank" rel="noopener noreferrer">${name}</a>`
            : `<span class="agent-name">${name}</span>`;
    };

    const tableHtml = `
        <div class="tabcontent active" id="leaderboard-${leaderboard.name}">
            <div class="lb-table-wrap">
                <table class="lb-table" data-harness="${withHarness}">
                    <colgroup>${colgroup}</colgroup>
                    <thead>
                        <tr>
                            ${withSelect ? '<th class="select-col"><input type="checkbox" id="select-all-checkbox" aria-label="Select all models" title="Select all visible models"></th>' : ''}
                            <th class="col-rank">#</th>
                            <th class="sortable col-model" data-sort="model">Model</th>
                            ${withAgent ? '<th class="sortable col-agent" data-sort="agent">Agent</th>' : ''}
                            <th class="sortable col-resolved" data-sort="resolved" title="Share of task instances solved">% Resolved</th>
                            ${withHarness ? '<th class="sortable col-num" data-sort="instance_cost" title="Average cost per task instance">Avg. cost</th>' : ''}
                            ${withHarness ? '<th class="sortable col-center" data-sort="trajs_docent" title="Agent trajectories">Trajs</th>' : ''}
                            <th class="sortable col-date" data-sort="date">Date</th>
                            ${withHarness ? '<th class="sortable col-release" data-sort="release" title="mini-SWE-agent release the run used. Results are generally comparable across releases.">Version</th>' : ''}
                        </tr>
                    </thead>
                    <tbody>
                        ${results.map(item => `
                                <tr
                                    data-os_model="${item.os_model ? 'true' : 'false'}"
                                    data-os_system="${item.os_system ? 'true' : 'false'}"
                                    data-checked="${item.checked ? 'true' : 'false'}"
                                    data-agent="${escapeAttr(item.agent)}"
                                    data-model="${escapeAttr(modelName(item))}"
                                    data-effort="${escapeAttr(item.reasoning_effort || '')}"
                                    data-model-org="${escapeAttr(item.model_org || '')}"
                                    data-agent-org="${escapeAttr(item.agent_org || '')}"
                                    data-resolved="${parseFloat(item.resolved) || 0}"
                                    data-tags="${item.tags ? escapeAttr(item.tags.join(',')) : ''}"
                                >
                                    ${withSelect ? `<td class="select-col"><input type="checkbox" class="row-select" aria-label="Select ${escapeAttr(modelName(item))}" data-model="${escapeAttr(item.name)}" data-resolved="${parseFloat(item.resolved).toFixed(2)}" data-cost="${item.instance_cost != null && !isNaN(item.instance_cost) ? item.instance_cost : ''}" ${checked.has(item.name) ? 'checked' : ''}></td>` : ''}
                                    <td class="rank-cell">${ranks.get(item) || ''}</td>
                                    <td class="model-cell">
                                        <div class="model-cell-inner">
                                            ${logoCell(item)}
                                            <span class="model-name">${modelName(item)}</span>
                                            ${item.reasoning_effort ? `<span class="model-effort" title="Reasoning effort">${item.reasoning_effort}</span>` : ''}
                                            ${item.os_model ? '<span class="model-tag model-tag-open" title="Open-weights model" aria-label="Open-weights model"><i class="fa-solid fa-lock-open"></i></span>' : ''}
                                            ${!withHarness && item.checked ? '<span class="model-tag model-tag-verified" title="The agent run was performed by or directly checked by the SWE-bench team" aria-label="Checked by the SWE-bench team"><i class="fa-solid fa-circle-check"></i></span>' : ''}
                                        </div>
                                    </td>
                                    ${withAgent ? `<td class="agent-cell">${agentCell(item)}</td>` : ''}
                                    <td class="resolved-cell">
                                        <span class="resolved-value">${parseFloat(item.resolved).toFixed(2)}</span>
                                    </td>
                                    ${withHarness ? `<td class="num-cell">${item.instance_cost !== null && item.instance_cost !== undefined && item.instance_cost !== 0 && !isNaN(item.instance_cost) ? '$' + parseFloat(item.instance_cost).toFixed(2) : '<span class="text-muted">—</span>'}</td>` : ''}
                                    ${withHarness ? `<td class="center-cell">
                                        ${item.trajs_docent && item.trajs_docent !== false ? `<a href="${item.trajs_docent}" target="_blank" rel="noopener noreferrer" title="View trajectories"><i class="fa-solid fa-arrow-up-right-from-square"></i></a>` : '<span class="text-muted">—</span>'}
                                    </td>` : ''}
                                    <td class="date-cell">${formatDate(item.date)}</td>
                                    ${withHarness
                                        ? `<td class="release-cell">${item['mini-swe-agent_version'] && item['mini-swe-agent_version'] !== '0.0.0' ? `<a href="https://github.com/SWE-agent/mini-swe-agent/tree/v${item['mini-swe-agent_version']}" target="_blank" rel="noopener noreferrer">${item['mini-swe-agent_version']}</a>` : (item['mini-swe-agent_version'] || '—')}</td>`
                                        : ''}
                                </tr>
                            `).join('')}
                        <tr class="no-results" style="display: none;">
                            <td colspan="${columnCount}">
                                No entries match. Try a different search or fewer filters.
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>
    `;

    container.innerHTML = tableHtml;
    container.classList.toggle('selecting', withSelect);
    loadedLeaderboards.add(leaderboard.name);

    updateSortIndicators();
    attachSortHandlers(leaderboard.name);

    if (withSelect) {
        attachSelectAllHandler(leaderboard.name);
        updateSelectAllCheckbox();
    }

    // Re-apply search, filters and the top-N cut to the fresh rows
    if (typeof updateTable === 'function') updateTable();
}

function attachSortHandlers(leaderboardName) {
    const container = document.getElementById('leaderboard-container');
    const tableWrapper = container.querySelector(`#leaderboard-${leaderboardName}`);
    if (!tableWrapper) return;
    
    const sortableHeaders = tableWrapper.querySelectorAll('th.sortable');
    sortableHeaders.forEach(th => {
        th.addEventListener('click', () => handleSortClick(th, leaderboardName));
    });
}

function handleSortClick(header, leaderboardName) {
    const field = header.getAttribute('data-sort');
    
    if (sortState.field === field) {
        sortState.direction = sortState.direction === 'asc' ? 'desc' : 'asc';
    } else {
        sortState.field = field;
        sortState.direction = getDefaultSortDirection(field);
    }
    
    const data = loadLeaderboardData();
    if (!data) return;
    
    const leaderboard = data.find(lb => lb.name === leaderboardName);
    if (leaderboard) {
        renderLeaderboardTable(leaderboard);
    }
}

function updateSortIndicators() {
    const container = document.getElementById('leaderboard-container');
    if (!container) return;
    
    const headers = container.querySelectorAll('th.sortable');
    headers.forEach(th => {
        const field = th.getAttribute('data-sort');
        const isActive = field === sortState.field;
        
        th.classList.remove('sort-active', 'sort-inactive', 'sort-asc', 'sort-desc');
        th.classList.add(isActive ? 'sort-active' : 'sort-inactive');
        if (isActive) {
            th.classList.add(sortState.direction === 'asc' ? 'sort-asc' : 'sort-desc');
        }
    });
}

function attachSelectAllHandler(leaderboardName) {
    const selectAllCheckbox = document.getElementById('select-all-checkbox');
    if (!selectAllCheckbox) return;
    
    selectAllCheckbox.addEventListener('change', (e) => {
        const container = document.getElementById('leaderboard-container');
        const active = container ? container.querySelector('.tabcontent.active') : null;
        if (!active) return;
        
        const visibleCheckboxes = Array.from(active.querySelectorAll('tbody tr:not(.no-results)'))
            .filter(row => row.style.display !== 'none')
            .map(row => row.querySelector('input.row-select'))
            .filter(cb => cb !== null);
        
        const isChecked = e.target.checked;
        visibleCheckboxes.forEach(cb => {
            cb.checked = isChecked;
        });
        updateCompareLabel();
        
        // Trigger chart update if modal is open
        if (document.getElementById('compare-modal')?.classList.contains('show')) {
            // Dispatch change event to trigger chart update
            const changeEvent = new Event('change', { bubbles: true });
            if (visibleCheckboxes.length > 0) {
                visibleCheckboxes[0].dispatchEvent(changeEvent);
            }
        }
    });
    
}

function updateSelectAllCheckbox() {
    const selectAllCheckbox = document.getElementById('select-all-checkbox');
    if (!selectAllCheckbox) return;
    
    const container = document.getElementById('leaderboard-container');
    const active = container ? container.querySelector('.tabcontent.active') : null;
    if (!active) return;
    
    const visibleCheckboxes = Array.from(active.querySelectorAll('tbody tr:not(.no-results)'))
        .filter(row => row.style.display !== 'none')
        .map(row => row.querySelector('input.row-select'))
        .filter(cb => cb !== null);
    
    if (visibleCheckboxes.length === 0) {
        selectAllCheckbox.checked = false;
        selectAllCheckbox.indeterminate = false;
        return;
    }
    
    const checkedCount = visibleCheckboxes.filter(cb => cb.checked).length;
    
    if (checkedCount === 0) {
        selectAllCheckbox.checked = false;
        selectAllCheckbox.indeterminate = false;
    } else if (checkedCount === visibleCheckboxes.length) {
        selectAllCheckbox.checked = true;
        selectAllCheckbox.indeterminate = false;
    } else {
        selectAllCheckbox.checked = false;
        selectAllCheckbox.indeterminate = true;
    }
}

// Make the function globally accessible for filter updates
window.updateSelectAllCheckbox = updateSelectAllCheckbox;

let currentLeaderboardName = null;

function closeMoreMenu() {
    const menu = document.getElementById('lb-more-menu');
    const toggle = document.getElementById('lb-more-toggle');
    if (menu) menu.hidden = true;
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
}

function findLeaderboard(name) {
    const data = loadLeaderboardData();
    if (!data) return null;
    return data.find(lb => lb.name === name) || null;
}

function openLeaderboard(leaderboardName) {
    const leaderboard = findLeaderboard(leaderboardName);
    if (!leaderboard) return;

    currentLeaderboardName = leaderboardName;

    // A selection belongs to one board, so switching tabs ends it
    selectingRows = false;
    const cancel = document.getElementById('compare-cancel');
    if (cancel) cancel.style.display = 'none';

    if (typeof applyDefaultFilters === 'function') {
        applyDefaultFilters(leaderboardName);
    }

    // Always re-render: which columns and rows are shown depends on the
    // mini-SWE-agent view, which can change between visits to a tab.
    renderLeaderboardTable(leaderboard);

    const tablinks = document.querySelectorAll('.tablinks');
    tablinks.forEach(link => link.classList.remove('active'));

    const activeButton = document.querySelector(`.tablinks[data-leaderboard="${leaderboardName}"]`);
    if (activeButton) {
        activeButton.classList.add('active');
    }

    // A board picked from the "More" menu takes over that button's label
    const moreToggle = document.getElementById('lb-more-toggle');
    const moreLabel = document.getElementById('lb-more-label');
    const inMore = !!(activeButton && activeButton.closest('#lb-more-menu'));
    if (moreToggle) moreToggle.classList.toggle('active', inMore);
    if (moreLabel) moreLabel.textContent = inMore ? activeButton.textContent : 'More';
    closeMoreMenu();

    if (typeof updateLeaderboardDescription === 'function') {
        updateLeaderboardDescription(leaderboardName, leaderboard);
    }

    if (typeof rebuildFilterFacets === 'function') {
        rebuildFilterFacets();
    }

    if (typeof updateBashOnlyToggle === 'function') {
        updateBashOnlyToggle();
    }

    if (typeof updateTable === 'function') {
        setTimeout(updateTable, 0);
    }

    updateCompareLabel();
}

// Re-render when the filter selection changes the set of columns that apply
function refreshLeaderboardColumns() {
    if (!currentLeaderboardName) return false;
    const leaderboard = findLeaderboard(currentLeaderboardName);
    if (!leaderboard) return false;

    const container = document.getElementById('leaderboard-container');
    const table = container ? container.querySelector('.lb-table') : null;
    const rendered = table ? table.getAttribute('data-harness') === 'true' : false;
    if (rendered === showsHarnessColumns(leaderboard)) return false;

    renderLeaderboardTable(leaderboard);
    return true;
}

window.refreshLeaderboardColumns = refreshLeaderboardColumns;

document.addEventListener('DOMContentLoaded', function() {
    const currentPath = window.location.pathname;
    const currentPage = currentPath.split('/').pop().split('.')[0] || 'index';
    
    const navLinks = document.querySelectorAll('.nav-link');
    navLinks.forEach(link => {
        const linkPage = link.getAttribute('data-page');
        
        link.classList.remove('active');
        
        if (linkPage === currentPage) {
            link.classList.add('active');
        }
        
        if (currentPage === 'index' && window.location.hash) {
            const currentHash = window.location.hash.substring(1);
            
            if (linkPage === currentHash && !['bash-only', 'verified', 'lite', 'test', 'multimodal'].includes(currentHash.toLowerCase())) {
                link.classList.add('active');
            }
        }
    });
    
    const container = document.getElementById('leaderboard-container');
    if (container) {
        container.addEventListener('change', (e) => {
            if (e.target && e.target.classList.contains('row-select')) {
                updateSelectAllCheckbox();
                updateCompareLabel();
            }
        });
    }

    const cancel = document.getElementById('compare-cancel');
    if (cancel) cancel.addEventListener('click', () => setRowSelecting(false));

    const moreToggle = document.getElementById('lb-more-toggle');
    const moreMenu = document.getElementById('lb-more-menu');
    if (moreToggle && moreMenu) {
        moreToggle.addEventListener('click', (e) => {
            e.stopPropagation();
            const open = moreMenu.hidden;
            moreMenu.hidden = !open;
            moreToggle.setAttribute('aria-expanded', String(open));
        });
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.lb-more-tabs')) closeMoreMenu();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeMoreMenu();
        });
    }

    const tabLinks = document.querySelectorAll('.tablinks');
    tabLinks.forEach(tab => {
        tab.addEventListener('click', function() {
            const leaderboardType = this.getAttribute('data-leaderboard');
            openLeaderboard(leaderboardType);
        });
    });

    // Load the tab named in the hash, defaulting to Verified. #bash-only is kept
    // as an alias: those submissions now live in the Verified board, reachable
    // through the Bash Only filter preset rather than a board of their own.
    // as an alias for the mini-SWE-agent view of Verified so old links still work.
    const hash = window.location.hash.slice(1).toLowerCase();
    const tabsByHash = {
        'bash-only': 'Verified',
        'verified': 'Verified',
        'lite': 'Lite',
        'test': 'Test',
        'multimodal': 'Multimodal',
        'multilingual': 'Multilingual'
    };

    openLeaderboard(tabsByHash[hash] || 'Verified');
});
