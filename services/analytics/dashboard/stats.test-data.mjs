import {offsetDay} from './model.mjs';

const categories = [
  ['active_installations', 'day'], ['active_installations', 'month'],
  ['cpu_percent', 'backend'], ['features', 'chat'], ['features', 'settings'],
  ['features', 'workbench'], ['language', 'es'], ['messages', 'total'],
  ['models', 'codex_gpt6'], ['new_installations', 'total'], ['opens', 'total'],
  ['ram_mib', 'backend'], ['ram_mib', 'webview'], ['session_seconds', 'total'],
  ['startup_ms', 'total'],
];

export function unavailableStats(range, empty = false) {
  const day = offsetDay(range.to, -1) < range.from ? range.from : offsetDay(range.to, -1);
  const metrics = empty ? [] : categories.map(([metric, key]) => ({metric, key, value: null, suppressed: true}));
  return {
    range, metrics, series: metrics.map(row => ({day, ...row})),
    activeInstallations: null, activeSeries: empty ? [] : [{day, value: null}],
    activeMonths: empty ? [] : [{month: day.slice(0, 7), value: null, complete: false, suppressed: true}],
    threshold: 3, versions: [], githubDownloads: null,
  };
}
