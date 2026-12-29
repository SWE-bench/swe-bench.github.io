---
title: "The SWE-plosion"
date: 2026-12-24
description: An interactive map of every benchmark, dataset, and method that took the SWE name since SWE-bench
authors:
  - John Yang
extra_css:
  - css/swe-plosion.css
extra_js:
  - js/swePlosion.js
---

When we released SWE-bench in October 2023, it was one benchmark. Three years later, "SWE" has become a prefix (and suffix) for a whole research area: new benchmarks, training environments, RL recipes, and agent scaffolds.

Below is every work we could find whose name contains "SWE" on purpose, from SWE-agent and SWE-bench Verified to SWE-sweep and SWE-Together. Each dot is one work, stacked in the month it was first released. Hover to light up its family, click to read about it, drag the slider to travel through time, or hit "Surprise me".

<div id="swe-plosion" markdown="0">
<div class="swe-stats">
<div class="swe-stat"><span class="swe-stat-value" data-stat="total">–</span><span class="swe-stat-label" data-stat="total-label">SWE-named works</span></div>
<div class="swe-stat"><span class="swe-stat-value" data-stat="year">–</span><span class="swe-stat-label" data-stat="year-label"></span></div>
<div class="swe-stat"><span class="swe-stat-value" data-stat="peak">–</span><span class="swe-stat-label" data-stat="peak-label"></span></div>
</div>
<div class="swe-frame">
<div class="swe-controls">
<div class="swe-legend" aria-label="Filter by category"></div>
<div class="swe-actions">
<input class="swe-search" type="search" placeholder="Search names, titles, authors" aria-label="Search works">
<button type="button" class="swe-btn swe-random"><i class="fa-solid fa-dice"></i><span>Surprise me</span></button>
<button type="button" class="swe-btn swe-play"><i class="fa-solid fa-rotate-left"></i><span>Replay</span></button>
</div>
</div>
<div class="swe-chart-frame">
<div class="swe-chart"></div>
<div class="swe-tooltip" role="tooltip" hidden></div>
</div>
<div class="swe-scrubber">
<input class="swe-slider" type="range" min="0" max="0" value="0" step="1" aria-label="Show works released through month">
<span class="swe-slider-label"></span>
</div>
<div class="swe-card" tabindex="-1" aria-live="polite" hidden></div>
</div>
<p class="swe-footnote">A curated list, not an exhaustive one. It includes works named with "SWE" on purpose (SWE-X, X-SWE), not every paper that evaluates on SWE-bench. Dates are arXiv v1 where available. Inspired by <a href="https://x.com/rishi_desai2/status/2116224292803551619" target="_blank" rel="noopener noreferrer">Rishi's SWE-plosion figure</a>.</p>
<details class="swe-table-wrap">
<summary>All works as a table</summary>
<table class="swe-table">
<thead><tr><th>Date</th><th>Name</th><th>Title</th><th>Category</th></tr></thead>
<tbody></tbody>
</table>
</details>
</div>

## Categories

- **Evaluation:** benchmarks and evaluation methodology (SWE-bench Pro, SWE-Lancer, SWE-fficiency).
- **Data & environments:** training tasks, environment synthesis, and infrastructure (SWE-Gym, SWE-smith, SWE-rebench V2).
- **Training:** RL and fine-tuning recipes, reward models, and verifiers (SWE-RL, SWE-RM, SWE-Lego).
- **Agents & inference:** scaffolds, test-time scaling, and context management (SWE-agent, SWE-Search, SWE-Pruner).

Missing something? The index lives in [`data/swe_papers.json`](https://github.com/SWE-bench/swe-bench.github.io/blob/master/data/swe_papers.json). Open a pull request to add it.
