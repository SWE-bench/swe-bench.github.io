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

// Rows whose model org has no logo get a muted initial circle instead. The
// colour is derived from the org (or model), so it looks the same on every board
// and across reloads; the circle is decorative, since the name is already in the
// row (hence aria-hidden).
const LOGO_PLACEHOLDER_COLOURS = 6;

function placeholderKey(item) {
    return item.model_org || item.model_display || item.name || '';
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
// "Bash Only" board is Verified with the Agent filter set to that one agent, which
// is applied on first load (see DEFAULT_AGENT_BOARDS in leaderboardFilters.js).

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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Used by the board's "Updated" line and the Analysis page. "2026-02-17" -> "Feb 17, 2026"
function formatDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}` : (iso || '');
}

function visibleResults(leaderboard) {
    return leaderboard.results.filter(item => !item.warning);
}

// Every board shows the logo of the organization behind the model, the same
// way across boards (as on ProgramBench and SWE-sweep). Unknown orgs get a
// muted initial instead.
const ORG_LOGOS = {
    'anthropic': 'img/orgs/anthropic.svg',
    'openai': 'img/orgs/openai.svg',
    'google': 'img/orgs/google.svg',
    'google deepmind': 'img/orgs/google.svg',
    'meta': 'img/orgs/meta.svg',
    'deepseek': 'img/orgs/deepseek.svg',
    'minimax': 'img/orgs/minimax.svg',
    'moonshot ai': 'img/orgs/moonshot-ai.jpg',
    'qwen': 'img/orgs/qwen.png',
    'z.ai': 'img/orgs/zai.svg',
    'z-ai': 'img/orgs/zai.svg',
};

// Plain black marks, flipped to white on the dark theme
const MONO_ORG_LOGOS = new Set(['img/orgs/anthropic.svg', 'img/orgs/openai.svg']);

function rowLogo(item) {
    return ORG_LOGOS[(item.model_org || '').trim().toLowerCase()] || '';
}

// The agent's own mark, from the submission's `logo` list. mini-SWE-agent runs
// list a model picture first, so those use the mini-SWE-agent icon instead.
const MINI_ICON = 'img/mini-icon.svg';

function agentLogo(item) {
    const logos = (item.logo || []).filter(Boolean);
    if (item.agent === 'mini-SWE-agent' || logos.some(url => url.endsWith('mini-icon.svg'))) return MINI_ICON;
    return logos[0] || '';
}

// Width / height of each logo image, measured by build.py
const MAX_LOGO_ASPECT = 1.3;
let logoAspects = null;

function logoAspect(url) {
    if (!logoAspects) {
        const el = document.getElementById('logo-aspects');
        try { logoAspects = el ? JSON.parse(el.textContent) : {}; } catch (e) { logoAspects = {}; }
    }
    return logoAspects[url] || null;
}

function firstSite(item) {
    return Array.isArray(item.site) ? item.site[0] : item.site;
}

function hasTrajectories(item) {
    return !!(item.trajs_docent && item.trajs_docent !== false);
}

// Every row opens that submission's Analysis page (viewer.html), which links on
// to its trajectories when there are any.
function rowHref(leaderboard, item) {
    const split = leaderboard.name.toLowerCase();
    if (!item.folder) return '';
    return `viewer.html?${new URLSearchParams({ split, model: item.folder })}`;
}

function renderLeaderboardTable(leaderboard) {
    const container = document.getElementById('leaderboard-container');
    const withSelect = selectingRows;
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
    // Same four columns on every board: #, Model, Agent, % Resolved
    const columnCount = 4 + (withSelect ? 1 : 0);

    // Fixed layout: every column is sized here except Model, which takes the rest
    const colgroup = [
        withSelect ? '<col class="cw-select">' : '',
        '<col class="cw-rank">',
        '<col>',
        '<col class="cw-agent">',
        '<col class="cw-resolved">'
    ].join('');

    const logoCell = item => {
        const logo = rowLogo(item);
        const mono = MONO_ORG_LOGOS.has(logo) ? ' org-logo-mono' : '';
        return logo
            ? `<img src="${escapeAttr(logo)}" alt="${escapeAttr(item.model_org || '')}" class="org-logo${mono}" loading="lazy">`
            : `<span class="org-placeholder org-placeholder-${placeholderColour(item)}" aria-hidden="true">${placeholderInitial(item)}</span>`;
    };

    const agentCell = item => {
        // mini-SWE-agent runs store the model's page as `site`; link the agent instead
        const site = item.agent === 'mini-SWE-agent' ? 'https://github.com/SWE-agent/mini-swe-agent' : firstSite(item);
        const name = escapeAttr(item.agent || '—');
        const logo = agentLogo(item);
        const mono = MONO_ORG_LOGOS.has(logo) ? ' org-logo-mono' : '';
        // No logo: the agent's initial in a muted circle, same size as a logo
        const initial = ((item.agent || '').match(/[a-z0-9]/i) || ['?'])[0].toUpperCase();
        const placeholder = `<span class="agent-logo org-placeholder org-placeholder-${placeholderColour({ model_org: item.agent })}" aria-hidden="true">${escapeAttr(initial)}</span>`;
        // A logo that fails to load (some files are saved web pages) falls back to the initial
        // Square logos: up to ~1.3:1 is cropped to fill the box; anything wider
        // (wordmarks) or unreadable shows the initial instead
        const aspect = logo ? logoAspect(logo) : null;
        const usable = logo && aspect && Math.max(aspect, 1 / aspect) <= MAX_LOGO_ASPECT;
        const mark = usable
            ? `<img src="${escapeAttr(logo)}" alt="" class="agent-logo${mono}${Math.abs(aspect - 1) > 0.02 ? ' logo-fill' : ''}" loading="lazy" onerror="this.outerHTML=this.nextElementSibling.innerHTML"><template>${placeholder}</template>`
            : placeholder;
        const label = site
            ? `<a class="agent-name" href="${escapeAttr(site)}" target="_blank" rel="noopener noreferrer">${name}</a>`
            : `<span class="agent-name">${name}</span>`;
        return `<div class="agent-cell-inner">${mark}${label}</div>`;
    };

    const tableHtml = `
        <div class="tabcontent active" id="leaderboard-${leaderboard.name}">
            <div class="lb-table-wrap">
                <table class="lb-table">
                    <colgroup>${colgroup}</colgroup>
                    <thead>
                        <tr>
                            ${withSelect ? '<th class="select-col"><input type="checkbox" id="select-all-checkbox" aria-label="Select all models" title="Select all visible models"></th>' : ''}
                            <th class="col-rank">#</th>
                            <th class="sortable col-model" data-sort="model">Model</th>
                            <th class="sortable col-agent" data-sort="agent">Agent</th>
                            <th class="sortable col-resolved" data-sort="resolved" title="Share of task instances solved">% Resolved</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${results.map(item => {
                            const href = rowHref(leaderboard, item);
                            return `
                                <tr${href ? ` class="clickable-row" data-href="${escapeAttr(href)}"` : ''}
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
                                            ${item.checked ? '<span class="model-tag model-tag-verified" title="The agent run was performed by or directly checked by the SWE-bench team" aria-label="Checked by the SWE-bench team"><i class="fa-solid fa-circle-check"></i></span>' : ''}
                                            ${hasTrajectories(item) ? '<span class="model-tag model-tag-trajs" title="Trajectories available: open the row to browse them" aria-label="Trajectories available"><i class="fa-solid fa-route"></i></span>' : ''}
                                        </div>
                                    </td>
                                    <td class="agent-cell">${agentCell(item)}</td>
                                    <td class="resolved-cell">
                                        <span class="resolved-value">${parseFloat(item.resolved).toFixed(2)}</span>
                                    </td>
                                </tr>
                            `;
                        }).join('')}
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
    // Clicking a row opens its Analysis page (Cmd/Ctrl-click: new tab), except
    // when the click lands on a control of its own (agent link, compare
    // checkbox) or while picking rows to compare
    container.querySelectorAll('tr.clickable-row').forEach(row => {
        row.addEventListener('click', e => {
            if (selectingRows || e.target.closest('a, input, button, label')) return;
            if (e.metaKey || e.ctrlKey) window.open(row.dataset.href, '_blank', 'noopener');
            else window.location.href = row.dataset.href;
        });
    });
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

    if (typeof updateTable === 'function') {
        setTimeout(updateTable, 0);
    }

    updateCompareLabel();
}

// Columns are the same on every board and for every filter, so a filter change
// never needs a re-render. Kept because leaderboardFilters.js calls it.
function refreshLeaderboardColumns() {
    return false;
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

    // Load the tab named in the hash, defaulting to Verified. #bash-only is kept as
    // an alias for Verified (which opens on its mini-SWE-agent runs) so old links
    // still work.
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
