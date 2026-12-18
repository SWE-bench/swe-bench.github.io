# SWE-bench CSS

All styles load through `main.css`, which imports the files below in order.
Later files win ties, so keep that order in mind when overriding.

```
css/
|– main.css          # Entry point: @imports everything below
|– core.css          # normalize + DM Sans, design tokens (:root), dark-mode tokens, base elements
|– layout.css        # Container, page header, sidebar, mobile header, footer
|– components.css    # Tables, buttons, citations, copy buttons, theme-toggle icon
|– pages.css         # Page-specific styles (tabs, news timeline, contact, Lite images, ...)
|– admonitions.css   # Blog post admonitions and tables (Markdown output)
|– utilities.css     # Small set of utility classes actually used by the templates/JS
|– leaderboard.css   # Leaderboard table, filters, benchmark cards
|– viewer.css        # Results viewer page
|– vendors/          # normalize.css
`– dmsans/           # DM Sans font files
```

## Design tokens

Defined in `core.css` under `:root` (light) and `.dark-mode` (dark overrides):
colors, font sizes (`--text-*`), spacing (`--size-*`), radii, shadows,
transitions and z-index. Prefer these over raw values.

## Utilities

Only utilities that are used are kept: `d-flex`, `flex-wrap`, `align-center`,
`m-0`, `mt-2`, `mb-0`/`mb-2`/`mb-3`, `pt-2`, `text-center`, `text-right`,
`fw-medium`, `font-mono`, `text-muted`, `border-top`, plus `display-none` /
`display-block`, which JavaScript toggles. Add new ones as needed rather than
pre-defining a full scale.

## Breakpoints

`max-width: 576px` (phones), `768px` (small tablets), `992px` (sidebar
collapses into the mobile header) and `1400px` (container width).
