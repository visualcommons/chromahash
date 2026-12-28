/** The style sheet and script of the report page. */

export const PAGE_STYLE = `  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, sans-serif; background: #1a1a2e; color: #e0e0e0; padding: 0 20px 20px; }
  body.light { background: #f5f5f5; color: #333; }
  h1 { text-align: center; margin: 18px 0 4px; font-size: 1.5rem; }
  h2 { font-size: 1.25rem; margin: 4px 0 10px; }
  h3 { font-size: 1rem; margin: 22px 0 6px; }
  h4 { font-size: 0.9rem; margin: 14px 0 5px; }
  .tagline { text-align: center; font-size: 0.85rem; color: #aaa; margin-bottom: 14px; }
  body.light .tagline { color: #666; }
  .lede { font-size: 0.92rem; line-height: 1.65; max-width: 78ch; margin: 8px 0; }
  /* The tab bar sticks: the galleries are long, and a reader who scrolls into
     one should never have to scroll back up to leave it. */
  .topbar { position: sticky; top: 0; z-index: 20; background: #1a1a2e;
            padding: 8px 0; margin-bottom: 12px; border-bottom: 1px solid #444; }
  body.light .topbar { background: #f5f5f5; border-color: #ddd; }
  .controls { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; justify-content: center; }
  .controls button { padding: 7px 14px; border: 1px solid #555; border-radius: 4px; cursor: pointer; background: #2a2a4a; color: #e0e0e0; font-size: 0.85rem; }
  .controls button.active { background: #4a4aff; border-color: #4a4aff; color: #fff; }
  .controls .spacer { flex-basis: 100%; height: 0; }
  body.light .controls button { background: #fff; color: #333; border-color: #ccc; }
  body.light .controls button.active { background: #4a4aff; color: #fff; }
  .tab-content { display: none; }
  .tab-content.active { display: block; }
  .table-scroll { overflow-x: auto; margin: 14px 0; }
  table { border-collapse: collapse; width: 100%; margin: 14px 0; }
  .table-scroll table { margin: 0; }
  th, td { padding: 7px 11px; border: 1px solid #444; text-align: center; font-size: 0.83rem; white-space: nowrap; }
  td.name, th:first-child { text-align: left; }
  body.light th, body.light td { border-color: #ddd; }
  th { background: #2a2a4a; }
  body.light th { background: #e8e8e8; color: #333; }
  th a.metric-link { color: inherit; text-decoration: none; border-bottom: 1px dotted currentColor; }
  th a.metric-link:hover { border-bottom-style: solid; }
  table.headline th, table.headline td { font-size: 0.92rem; padding: 10px 14px; }
  .na { color: #888; cursor: help; }
  .banner { border-left: 4px solid #ff9800; background: rgba(255,152,0,0.12);
            padding: 11px 14px; margin: 10px 0 14px; font-size: 0.87rem; line-height: 1.6; max-width: 90ch; }
  ul.index { margin: 8px 0 8px 20px; font-size: 0.88rem; line-height: 1.75; max-width: 88ch; }
  ul.index a { color: #8ab4ff; }
  body.light ul.index a { color: #2a4ad0; }
  nav.jumps { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 12px; }
  nav.jumps .jump { font-size: 0.78rem; padding: 4px 9px; border: 1px solid #555;
                    border-radius: 999px; text-decoration: none; color: #ccc; }
  nav.jumps .jump:hover { border-color: #4a4aff; color: #fff; }
  body.light nav.jumps .jump { color: #444; border-color: #ccc; }
  .jump-n { opacity: 0.6; font-weight: 400; }
  .section-note { margin: 6px 0 10px; font-size: 0.82rem; line-height: 1.65; color: #aaa; max-width: 88ch; }
  body.light .section-note { color: #666; }
  .image-row { display: flex; gap: 8px; align-items: flex-start; flex-wrap: wrap; margin: 8px 0; padding: 8px; background: #222244; border-radius: 4px; }
  body.light .image-row { background: #fff; border: 1px solid #ddd; }
  .image-cell { text-align: center; min-width: 128px; max-width: 300px; }
  /* Every cell in a row shares one normalization box, sized by the generator
     from the original's aspect ratio (long edge 150px, short edge floored at
     8px) and passed down as --box-w/--box-h. Formats decode at wildly
     different resolutions -- 4x4 for a minimum-size WebP, 97x100 for
     ChromaHash t3 -- and a max-width/max-height pair only caps, never
     scales up, so each preview would render at its own native size and the
     small ones would be invisible. content-box overrides the global
     border-box so the frame sits outside the media area and --box-* is the
     true rendered size. */
  .image-box {
    box-sizing: content-box;
    width: var(--box-w); height: var(--box-h);
    display: flex; align-items: center; justify-content: center;
    margin: 0 auto;
    border: 1px solid #555;
  }
  body.light .image-box { border-color: #ccc; }
  /* The generator emits each preview's exact contain-fit size, so the element
     is never stretched by the layout; pixelated keeps a 37x-magnified 4x4
     decode reading as the 16 samples it actually stored. */
  .image-box img { display: block; image-rendering: pixelated; }
  body.smooth .image-box img { image-rendering: auto; }
  .image-box .decode-error { width: 100%; height: 100%; background: #333; display: flex; align-items: center; justify-content: center; color: #f44; font-size: 0.7rem; }
  .original-wrap { position: relative; }
  /* Both layers fill the box exactly -- the box is built from this original's
     own aspect ratio -- so the hover overlay registers pixel-for-pixel. */
  .original-wrap img { width: 100%; height: 100%; }
  .original-wrap .img-lores { position: absolute; top: 0; left: 0; opacity: 0; transition: opacity 0.15s; }
  .original-wrap:hover .img-lores { opacity: 1; }
  .original-wrap .img-hires { image-rendering: auto; }
  .image-cell .label { font-size: 0.75rem; margin-top: 2px; color: #aaa; }
  body.light .image-cell .label { color: #666; }
  .image-cell .css-preview { width: 100%; height: 100%; }
  .image-name { font-weight: bold; font-size: 0.85rem; min-width: 120px; display: flex; align-items: center; }
  .pass { color: #4caf50; }
  .fail { color: #f44336; font-weight: bold; }
  .image-box.mismatch { outline: 3px solid #f44336; }
  .metric-good { color: #4caf50; font-weight: 600; }
  .metric-warn { color: #ff9800; }
  .metric-bad  { color: #f44336; font-weight: 600; }
  details.methodology, details.gallery { margin: 10px 0; border: 1px solid #555; border-radius: 4px; }
  body.light details.methodology, body.light details.gallery { border-color: #ccc; }
  details summary { padding: 9px 13px; cursor: pointer; font-size: 0.88rem; user-select: none; }
  details .inner { padding: 10px 14px; font-size: 0.82rem; line-height: 1.6; }
  details.methodology table { font-size: 0.82rem; }
  .metric-card { border: 1px solid #555; border-radius: 4px; padding: 14px 16px; margin: 12px 0; max-width: 92ch; }
  body.light .metric-card { border-color: #ddd; background: #fff; }
  .metric-card h3 { margin: 0 0 6px; font-size: 1rem; }
  .metric-full { font-weight: 400; color: #aaa; font-size: 0.85rem; }
  body.light .metric-full { color: #666; }
  .metric-why { font-size: 0.87rem; line-height: 1.65; margin-bottom: 8px; }
  .metric-meta { display: grid; grid-template-columns: max-content 1fr; gap: 3px 14px; font-size: 0.82rem; }
  .metric-meta dt { color: #aaa; }
  body.light .metric-meta dt { color: #666; }
  .metric-meta a { color: #8ab4ff; }
  body.light .metric-meta a { color: #2a4ad0; }
  .badge { font-size: 0.68rem; padding: 2px 7px; border-radius: 999px; vertical-align: middle; font-weight: 500; }
  .badge-iqa { background: #33335c; color: #bbb; }
  .badge-local { background: #3a2d1a; color: #ffb74d; }
  body.light .badge-iqa { background: #eee; color: #555; }
  body.light .badge-local { background: #fff3e0; color: #b26a00; }
  footer.report-footer { margin-top: 40px; padding-top: 16px; text-align: center; font-size: 0.78rem; color: #888; border-top: 1px solid #444; }
  body.light footer.report-footer { color: #777; border-color: #ddd; }
  footer.report-footer a { color: inherit; }
`;

export const PAGE_SCRIPT = `function switchTab(tab) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.controls button[data-tab]').forEach(el => el.classList.remove('active'));
  var panel = document.getElementById('tab-' + tab);
  if (panel) panel.classList.add('active');
  // Match on the button's own data-tab rather than on the click target: the
  // target is whatever inner element was clicked, so a button containing any
  // markup would leave the bar unhighlighted.
  document.querySelectorAll('.controls button[data-tab="' + tab + '"]').forEach(el => el.classList.add('active'));
  window.scrollTo(0, 0);
}
document.addEventListener('click', function (e) {
  var el = e.target.closest('[data-tab]');
  if (!el) return;
  e.preventDefault();
  switchTab(el.getAttribute('data-tab'));
});
// A link into a collapsed gallery has to open it, or the anchor jumps to a
// closed summary and appears to do nothing.
document.addEventListener('click', function (e) {
  var a = e.target.closest('a[href^="#"]');
  if (!a) return;
  var id = a.getAttribute('href').slice(1);
  var target = document.getElementById(id);
  if (!target) return;
  var host = target.closest('.tab-content');
  if (host && !host.classList.contains('active')) {
    var m = host.id.replace(/^tab-/, '');
    switchTab(m);
  }
  if (target.tagName === 'DETAILS') target.open = true;
  var d = target.closest('details');
  if (d) d.open = true;
  setTimeout(function () { target.scrollIntoView({ block: 'start' }); }, 0);
});
function toggleTheme() { document.body.classList.toggle('light'); }
function toggleSmoothing() { document.body.classList.toggle('smooth'); }
`;
