import {
  METRICS, HISTOGRAM_EDGES, utcDay, offsetDay, rangeFor, previousRange, validateRange,
  statsUrl, normalizeStats, metricDisplayValue, categoryValues, countTotal,
  dailyPoints, chartState, isMean, percentileRange, growth, uncleanRate,
  messagesSummary, messagesPerActiveInstallation, providerBreakdown, histogramSummary,
} from './model.mjs';
import { translate } from './i18n.mjs';

const NS = 'http://www.w3.org/2000/svg';
const $ = id => document.getElementById(id);
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};

let locale = 'es', data = null, tab = 'overview', controller = null, statusKey = '', signedOut = false;
let comparison = null, comparisonUnavailable = false, updatedAt = null;
let chartChoice = 'opens|total', selectedDay = null;
const t = (key, vars) => translate(locale, key, vars);

const TABS = ['overview', 'adoption', 'providers', 'performance', 'health'];
const chartMetrics = {
  overview: ['activeInstallations', 'opens', 'new_installations', 'messages'],
  adoption: ['new_installations', 'activeInstallations', 'opens'],
  providers: ['models'],
  performance: ['startup_ms', 'session_seconds', 'features'],
  health: ['unexpected_closes', 'errors', 'failed_operations', 'ram_mib', 'cpu_percent', 'language'],
};

const format = (value, metric) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return t('unavailable');
  const fmt = n => new Intl.NumberFormat(locale, { maximumFractionDigits: isMean(metric) || metric === 'messagesPerActive' ? 1 : 0 }).format(n);
  if (metric === 'session_seconds') {
    return value >= 3600
      ? new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value / 3600) + ' ' + t('hour')
      : fmt(value) + ' ' + t('second');
  }
  if (metric === 'startup_ms') return fmt(value) + ' ms';
  if (metric === 'ram_mib') return fmt(value) + ' MiB';
  if (metric === 'cpu_percent' || metric === 'uncleanRate' || metric === 'percent') {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value) + ' %';
  }
  return fmt(value);
};

const formatSignedPct = delta =>
  new Intl.NumberFormat(locale, { signDisplay: 'always', maximumFractionDigits: 1 }).format(delta) + ' %';

const formatInterval = (range, metric) => format(range.lower, metric) + ' – ' + format(range.upper, metric);

const setStatus = key => { statusKey = key; $('status').textContent = key ? t(key) : ''; };

function applyLocale() {
  document.documentElement.lang = locale;
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelector('[role=tablist]').setAttribute('aria-label', t('title'));
  $('status').textContent = statusKey ? t(statusKey) : '';
  const first = $('version').options[0];
  if (first) first.textContent = t('allVersions');
  $('compare').options[0].textContent = t('noComparison');
  $('compare').options[1].textContent = t('previousPeriod');
  if (data) render();
}

function setDates() {
  const today = utcDay(), earliest = offsetDay(today, -89);
  for (const input of [$('from'), $('to')]) { input.min = earliest; input.max = today; }
  if ($('period').value !== 'custom') {
    const range = rangeFor(Number($('period').value), today);
    $('from').value = range.from;
    $('to').value = range.to;
  }
}

function clearPrivate() {
  data = null; comparison = null; comparisonUnavailable = false; updatedAt = null; selectedDay = null;
  for (const id of ['section-banner', 'cards', 'highlights', 'chart', 'chart-rows', 'breakdowns', 'chart-metric']) {
    $(id).replaceChildren();
  }
  $('chart-detail').textContent = '';
  $('chart-state').textContent = '';
  $('chart-caption').textContent = '';
  $('updated').textContent = '';
  $('comparison-status').textContent = '';
  $('dashboard').hidden = true;
  $('version').replaceChildren(new Option(t('allVersions'), 'all'));
  setComparisons([], 'none');
  $('data-details').open = false;
}

function showAuth() { clearPrivate(); $('auth').hidden = false; setStatus('sessionExpired'); }

function setVersions(versions, selected) {
  $('version').replaceChildren(new Option(t('allVersions'), 'all'), ...versions.map(v => new Option(v, v)));
  if (selected !== 'all' && !versions.includes(selected)) $('version').add(new Option(selected, selected));
  $('version').value = selected;
}

function setComparisons(versions, selected) {
  $('compare').replaceChildren(
    new Option(t('noComparison'), 'none'),
    new Option(t('previousPeriod'), 'previous'),
    ...versions.filter(v => v !== $('version').value).map(v => new Option(v, 'version:' + v)),
  );
  if ([...$('compare').options].some(option => option.value === selected)) $('compare').value = selected;
}

async function requestStats(requested, signal) {
  const response = await fetch(statsUrl(requested), {
    credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
    headers: { Accept: 'application/json' }, signal,
  });
  if (response.type === 'opaqueredirect' || [301, 302, 303, 307, 308, 401, 403].includes(response.status)) throw new Error('auth');
  if (response.status === 429) throw new Error('rate');
  if (!response.ok) throw new Error('HTTP error');
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('auth');
  return normalizeStats(await response.json(), requested);
}

async function load() {
  if (signedOut) return;
  const selectedComparison = $('compare').value;
  const requested = { from: $('from').value, to: $('to').value, version: $('version').value };
  if (!validateRange(requested.from, requested.to)) { setStatus('invalidRange'); return; }
  controller?.abort();
  const current = new AbortController();
  controller = current;
  clearPrivate();
  setVersions([], requested.version);
  $('auth').hidden = true;
  setStatus('loading');
  $('refresh').disabled = true;
  try {
    const normalized = await requestStats(requested, current.signal);
    if (current !== controller || signedOut) return;
    data = normalized;
    setVersions(data.versions, requested.version);
    setComparisons(data.versions, selectedComparison);
    if (selectedComparison !== 'none') {
      const covered = data.earliestDay && data.range.from >= data.earliestDay;
      const previous = !covered
        ? null
        : selectedComparison === 'previous'
          ? previousRange(data.range, data.earliestDay)
          : selectedComparison.startsWith('version:') && data.versions.includes(selectedComparison.slice(8))
            ? { ...requested, version: selectedComparison.slice(8) }
            : null;
      if (previous) {
        try {
          const reference = await requestStats({ ...previous, version: previous.version ?? requested.version }, current.signal);
          if (current !== controller || signedOut) return;
          comparison = reference;
        } catch (error) {
          if (current !== controller || signedOut || error.name === 'AbortError') return;
          if (error.message === 'auth') throw error;
          comparisonUnavailable = true;
        }
      } else comparisonUnavailable = true;
    }
    if (current !== controller || signedOut) return;
    updatedAt = new Date();
    $('dashboard').hidden = false;
    setStatus(data.earliestDay && requested.from < data.earliestDay ? 'partialCoverage' : 'loaded');
    render();
  } catch (error) {
    if (current !== controller || signedOut || error.name === 'AbortError') return;
    if (error.message === 'auth') { showAuth(); return; }
    clearPrivate();
    setVersions([], requested.version);
    setStatus(error.message === 'rate' ? 'rateLimited' : 'failed');
  } finally {
    if (current === controller) $('refresh').disabled = false;
  }
}

function card(titleKey, value, formatMetric, note, reference = null, extraClass = '', badge = '') {
  const el = node('article', null, 'card' + (extraClass ? ' ' + extraClass : ''));
  if (badge) el.append(node('span', badge, 'source-pill'));
  el.append(
    node('h2', t(titleKey)),
    node('p', format(value, formatMetric), 'number' + (value === null ? ' unavailable' : '')),
    node('p', note, 'note'),
  );
  if (reference !== null && value !== null) {
    const delta = growth(value, reference);
    const deltaEl = node(
      'p',
      t('comparisonValue') + ': ' + format(reference, formatMetric) + (delta === null ? '' : ' · ' + formatSignedPct(delta)),
      'delta' + (delta === null ? '' : delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : ''),
    );
    el.append(deltaEl);
  }
  return el;
}

function githubNote() {
  const split = data.githubInstallers !== null && data.githubPortables !== null
    ? ' ' + t('installers') + ': ' + format(data.githubInstallers, 'opens') + ' · ' + t('portables') + ': ' + format(data.githubPortables, 'opens') + '.'
    : '';
  return t('githubNote') + split + (data.githubStale ? ' ' + t('githubStale') : '') + (data.githubObservedAt
    ? ' ' + t('observedAt') + ': ' + new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(data.githubObservedAt)) + ' UTC.'
    : '');
}

function progressBarSvg(ratio, fillClass, viewWidth = 200, viewHeight = 8) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const svg = svgEl('svg', { viewBox: `0 0 ${viewWidth} ${viewHeight}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  if (pct > 0) {
    svg.append(svgEl('rect', { x: 0, y: 0, width: Math.max(2, +(pct * viewWidth).toFixed(2)), height: viewHeight, rx: viewHeight / 2, class: fillClass }));
  }
  return svg;
}

function segmentedBarSvg(segments) {
  const total = segments.reduce((sum, s) => sum + (s.value ?? 0), 0);
  const svg = svgEl('svg', { viewBox: '0 0 100 10', preserveAspectRatio: 'none', class: 'share-svg', 'aria-hidden': 'true' });
  if (!(total > 0)) return svg;
  let cursor = 0;
  for (const seg of segments) {
    const val = seg.value ?? 0;
    if (val <= 0) continue;
    const width = (val / total) * 100;
    svg.append(svgEl('rect', { x: cursor.toFixed(2), y: 0, width: width.toFixed(2), height: 10, class: seg.cls }));
    cursor += width;
  }
  return svg;
}

function providerIconSvg(id) {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  if (id === 'claude') {
    for (const d of ['M12 2v20', 'M3.3 7l17.4 10', 'M20.7 7L3.3 17']) {
      svg.append(svgEl('path', { d, stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round' }));
    }
  } else if (id === 'codex') {
    svg.append(svgEl('rect', { x: 3, y: 4, width: 18, height: 16, rx: 4, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }));
    svg.append(svgEl('path', { d: 'M8.5 9.5L11.5 12l-3 2.5M13 14.5h3', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  } else if (id === 'google') {
    svg.append(svgEl('path', { d: 'M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z', fill: 'currentColor' }));
  } else {
    svg.append(svgEl('circle', { cx: 12, cy: 12, r: 7, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }));
  }
  return svg;
}

function renderBanner() {
  if (tab !== 'health') {
    $('section-banner').replaceChildren();
    return;
  }
  const box = node('aside', null, 'optional-banner');
  const icon = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  icon.append(
    svgEl('circle', { cx: 12, cy: 12, r: 9 }),
    svgEl('path', { d: 'M12 8v5' }),
    svgEl('circle', { cx: 12, cy: 16.5, r: 0.7, fill: 'currentColor' }),
  );
  const copy = node('div');
  copy.append(node('strong', t('optionalBannerTitle')), node('p', t('optionalBannerBody')));
  box.append(icon, copy);
  $('section-banner').replaceChildren(box);
}

function renderCards() {
  if (tab === 'overview') {
    const month = [...(data.activeMonths ?? [])].reverse().find(m => m.complete && m.value !== null);
    const activeCard = card(
      'activeInstallations',
      data.activeInstallations,
      'opens',
      t('activeNote') + (month ? ' · ' + t('activeMonth') + ' ' + month.month + ': ' + format(month.value, 'opens') : ''),
      comparison?.activeInstallations ?? null,
    );
    const newCard = card(
      'new_installations',
      metricDisplayValue(data, 'new_installations', 'total'),
      'opens',
      t('participationNote'),
      comparison ? metricDisplayValue(comparison, 'new_installations', 'total') : null,
    );
    const opensCard = card(
      'opens',
      metricDisplayValue(data, 'opens', 'total'),
      'opens',
      t('countNote'),
      comparison ? metricDisplayValue(comparison, 'opens', 'total') : null,
    );
    const msg = messagesSummary(data);
    const msgRef = comparison ? messagesSummary(comparison) : null;
    const msgNote = msg.hasBreakdown
      ? t('turnOutcomeNote', {
          success: format(msg.successRate, 'percent'),
          failed: format(msg.errorRate, 'percent'),
          cancelled: format(msg.cancelledRate, 'percent'),
        })
      : t('totalTurnsFallbackNote');
    const turnsCard = card(
      'completedTurns',
      msg.displayCompleted,
      'opens',
      msgNote,
      msgRef ? msgRef.displayCompleted : null,
    );
    const ratio = messagesPerActiveInstallation(data);
    const ratioRef = comparison ? messagesPerActiveInstallation(comparison) : null;
    const ratioCard = card(
      'messagesPerActive',
      ratio,
      'messagesPerActive',
      t('messagesPerActiveNote'),
      ratioRef,
    );
    $('cards').replaceChildren(activeCard, newCard, opensCard, turnsCard, ratioCard);
    return;
  }

  if (tab === 'adoption') {
    const githubCard = card('githubDownloads', data.githubDownloads, 'opens', githubNote(), null, 'card-github', t('sourceGithub'));
    const newCard = card(
      'new_installations',
      metricDisplayValue(data, 'new_installations', 'total'),
      'opens',
      t('participationNote'),
      comparison ? metricDisplayValue(comparison, 'new_installations', 'total') : null,
    );
    const activeCard = card(
      'activeInstallations',
      data.activeInstallations,
      'opens',
      t('activeNote'),
      comparison?.activeInstallations ?? null,
    );
    $('cards').replaceChildren(activeCard, newCard, githubCard);
    return;
  }

  if (tab === 'providers') {
    const summary = providerBreakdown(data);
    const refSummary = comparison ? providerBreakdown(comparison) : null;
    const totalCard = card(
      'models',
      summary.total,
      'opens',
      t('categoryNote'),
      refSummary ? refSummary.total : null,
    );
    const cards = [totalCard];
    for (const id of ['claude', 'codex', 'google']) {
      const p = summary.providers.find(x => x.id === id);
      const r = refSummary?.providers.find(x => x.id === id);
      cards.push(card(
        id,
        p?.share ?? null,
        'percent',
        p?.value !== null && p?.value !== undefined ? format(p.value, 'opens') + ' ' + t('messages').toLowerCase() : t('unavailable'),
        r?.share ?? null,
      ));
    }
    $('cards').replaceChildren(...cards);
    return;
  }

  if (tab === 'performance') {
    const startup = histogramSummary(data, 'startup_ms', 'total');
    const session = histogramSummary(data, 'session_seconds', 'total');
    const refStartup = comparison ? histogramSummary(comparison, 'startup_ms', 'total') : null;
    const refSession = comparison ? histogramSummary(comparison, 'session_seconds', 'total') : null;
    const startupCard = card(
      'startup_ms',
      startup.mean,
      'startup_ms',
      (startup.median && startup.p95
        ? t('medianShort') + ': ' + formatInterval(startup.median, 'startup_ms') + ' · ' + t('p95Short') + ': ' + formatInterval(startup.p95, 'startup_ms')
        : t('percentileInsufficient')) + (startup.samples ? ' (' + format(startup.samples, 'opens') + ' ' + t('samplesLabel') + ')' : ''),
      refStartup?.mean ?? null,
    );
    const sessionCard = card(
      'session_seconds',
      session.mean,
      'session_seconds',
      (session.median && session.p95
        ? t('medianShort') + ': ' + formatInterval(session.median, 'session_seconds') + ' · ' + t('p95Short') + ': ' + formatInterval(session.p95, 'session_seconds')
        : t('percentileInsufficient')) + (session.samples ? ' (' + format(session.samples, 'opens') + ' ' + t('samplesLabel') + ')' : ''),
      refSession?.mean ?? null,
    );
    const featTotal = countTotal(data, 'features');
    const featRef = comparison ? countTotal(comparison, 'features') : null;
    const featuresCard = card('features', featTotal, 'opens', t('categoryNote'), featRef);
    $('cards').replaceChildren(startupCard, sessionCard, featuresCard);
    return;
  }

  // health
  const closes = metricDisplayValue(data, 'unexpected_closes', 'unclean');
  const closesRef = comparison ? metricDisplayValue(comparison, 'unexpected_closes', 'unclean') : null;
  const errTotal = countTotal(data, 'errors');
  const errRef = comparison ? countTotal(comparison, 'errors') : null;
  const failTotal = countTotal(data, 'failed_operations');
  const failRef = comparison ? countTotal(comparison, 'failed_operations') : null;
  $('cards').replaceChildren(
    card('unexpected_closes', closes, 'opens', t('uncleanNote'), closesRef),
    card('uncleanRate', uncleanRate(data), 'uncleanRate', t('uncleanRateNote'), comparison ? uncleanRate(comparison) : null),
    card('errors', errTotal, 'opens', t('categoryNote'), errRef),
    card('failed_operations', failTotal, 'opens', t('categoryNote'), failRef),
  );
}

function renderHighlights() {
  const host = $('highlights');
  host.replaceChildren();

  if (tab === 'overview') {
    const msg = messagesSummary(data);
    if (!msg.hasBreakdown) return;
    const panel = node('section', null, 'panel glass');
    panel.append(node('h2', t('turnOutcomesTitle')));
    panel.append(segmentedBarSvg([
      { value: msg.completed ?? 0, cls: 'seg-completed' },
      { value: msg.failed ?? 0, cls: 'seg-failed' },
      { value: msg.cancelled ?? 0, cls: 'seg-cancelled' },
    ]));
    const pills = node('div', null, 'legend-pills');
    for (const [labelKey, cls, val, pct] of [
      ['completed', 'dot-completed', msg.completed, msg.successRate],
      ['failedOutcome', 'dot-failed', msg.failed, msg.errorRate],
      ['cancelled', 'dot-cancelled', msg.cancelled, msg.cancelledRate],
    ]) {
      if (val === null) continue;
      const item = node('span', null, 'legend-pill');
      item.append(node('span', null, 'dot ' + cls));
      item.append(node('strong', t(labelKey) + ':'));
      item.append(document.createTextNode(' ' + format(val, 'opens') + ' (' + format(pct, 'percent') + ')'));
      pills.append(item);
    }
    panel.append(pills);
    host.append(panel);
    return;
  }

  if (tab === 'adoption') {
    const panel = node('section', null, 'panel glass');
    panel.append(node('h2', t('versionsTitle')), node('p', t('versionsNote'), 'panel-sub'));
    const list = data.versionBreakdown ?? [];
    if (!list.length) {
      panel.append(node('p', t('noVersionsData'), 'muted'));
      host.append(panel);
      return;
    }
    const maxDays = Math.max(1, ...list.map(v => v.activeDays ?? 0));
    const totalDays = list.reduce((sum, v) => sum + (v.activeDays ?? 0), 0);
    const rowsWrap = node('div', null, 'version-list');
    for (const v of list) {
      const row = node('div', null, 'version-row');
      row.append(node('span', v.version, 'version-tag'));
      const share = totalDays > 0 && v.activeDays !== null ? format(100 * v.activeDays / totalDays, 'percent') : '—';
      const stats = node('span', null, 'version-nums');
      stats.append(
        node('strong', format(v.activeDays, 'opens') + ' ' + t('activeDaysColumn').toLowerCase()),
        document.createTextNode(' · ' + format(v.opens, 'opens') + ' ' + t('opensColumn').toLowerCase() + ' · ' + share),
      );
      row.append(node('span', ''), stats);
      const bar = progressBarSvg((v.activeDays ?? 0) / maxDays, 'bar-fill-accent');
      bar.classList.add('version-bar');
      row.append(bar);
      rowsWrap.append(row);
    }
    panel.append(rowsWrap);
    host.append(panel);
    return;
  }

  if (tab === 'providers') {
    const summary = providerBreakdown(data);
    const panel = node('section', null, 'panel glass');
    panel.append(node('h2', t('providersComparisonTitle')), node('p', t('providersComparisonNote'), 'panel-sub'));
    if (!(summary.total > 0)) {
      panel.append(node('p', t('noModelData'), 'muted'));
      host.append(panel);
      return;
    }
    panel.append(segmentedBarSvg(summary.providers.map(p => ({ value: p.value ?? 0, cls: 'seg-' + p.id }))));
    const legend = node('div', null, 'legend-pills');
    for (const p of summary.providers) {
      if (p.value === null) continue;
      const pill = node('span', null, 'legend-pill');
      pill.append(node('span', null, 'dot dot-' + p.id), node('strong', t(p.id) + ':'), document.createTextNode(' ' + format(p.share, 'percent')));
      legend.append(pill);
    }
    panel.append(legend);

    const grid = node('div', null, 'providers-grid');
    for (const p of summary.providers.filter(x => x.id !== 'other' || x.value !== null)) {
      const pCard = node('article', null, 'provider-card');
      pCard.dataset.provider = p.id;
      const head = node('div', null, 'provider-head');
      const title = node('div', null, 'provider-title');
      const iconBox = node('span', null, 'provider-icon');
      iconBox.append(providerIconSvg(p.id));
      title.append(iconBox, node('h3', t(p.id)));
      head.append(title, node('span', format(p.share, 'percent'), 'provider-share'));
      pCard.append(head);
      pCard.append(node('p', (p.value !== null ? format(p.value, 'opens') : t('unavailable')) + ' ' + t('messages').toLowerCase(), 'provider-total'));
      if (p.id === 'google' && p.orchestratorValue !== null) {
        pCard.append(node('span', t('orchestratorBadge', { value: format(p.orchestratorValue, 'opens') }), 'orchestrator-chip'));
      }
      const list = node('div', null, 'model-list');
      const maxModel = Math.max(1, ...p.models.map(m => m.value ?? 0));
      for (const m of p.models) {
        const mRow = node('div', null, 'model-row');
        const label = node('span', t(m.key));
        const val = node('strong', m.value !== null ? format(m.value, 'opens') + (m.shareOfTotal !== null ? ' (' + format(m.shareOfTotal, 'percent') + ')' : '') : t('unavailable'));
        mRow.append(label, val);
        if (m.value !== null) {
          const fill = m.key === 'google_orchestrator' ? 'bar-fill-orchestrator' : 'bar-fill-' + p.id;
          const bar = progressBarSvg(m.value / maxModel, fill);
          bar.classList.add('model-bar');
          mRow.append(bar);
        }
        list.append(mRow);
      }
      pCard.append(list);
      grid.append(pCard);
    }
    panel.append(grid);
    host.append(panel);
    return;
  }

  if (tab === 'performance') {
    const panel = node('section', null, 'panel glass');
    panel.append(node('h2', t('performanceHistTitle')), node('p', t('performanceHistNote'), 'panel-sub'));
    const grid = node('div', null, 'perf-grid');
    for (const metric of ['startup_ms', 'session_seconds']) {
      grid.append(renderHistogramCard(metric, 'total', t(metric)));
    }
    panel.append(grid);
    host.append(panel);
  }
}

function renderHistogramCard(metric, key, title) {
  const sum = histogramSummary(data, metric, key);
  const cardEl = node('article', null, 'hist-card');
  const head = node('div', null, 'hist-head');
  head.append(node('h3', title), node('span', sum.samples ? format(sum.samples, 'opens') + ' ' + t('samplesLabel') : t('unavailable'), 'muted'));
  cardEl.append(head);

  if (!sum.bins.length && sum.mean === null) {
    cardEl.append(node('p', t('unavailable'), 'muted'));
    return cardEl;
  }

  const stats = node('div', null, 'hist-stats');
  for (const [labelKey, text] of [
    ['medianShort', sum.median ? formatInterval(sum.median, metric) : t('unavailable')],
    ['p95Short', sum.p95 ? formatInterval(sum.p95, metric) : t('unavailable')],
    ['meanApprox', format(sum.mean, metric)],
  ]) {
    const cell = node('div', null, 'hist-stat');
    cell.append(node('span', t(labelKey)), node('strong', text));
    stats.append(cell);
  }
  cardEl.append(stats);

  if (sum.bins.length) {
    const maxCount = Math.max(1, ...sum.bins.map(b => b.count));
    const svg = svgEl('svg', { viewBox: '0 0 180 74', class: 'hist-svg', role: 'img', 'aria-label': t('histogramDistribution') + ' · ' + title });
    sum.bins.forEach((bin, i) => {
      const h = bin.count > 0 ? Math.max(4, Math.round((bin.count / maxCount) * 66)) : 2;
      const peak = bin.count === maxCount && bin.count > 0;
      const label = bin.openEnded ? t('openEndedPrefix') + ' ' + format(bin.lower - 1, metric) : formatInterval(bin, metric);
      const rect = svgEl('rect', {
        x: i * 20 + 2, y: 70 - h, width: 16, height: h, rx: 3,
        class: peak ? 'hist-bar-peak' : 'hist-bar',
      });
      const titleTag = document.createElementNS(NS, 'title');
      titleTag.textContent = label + ': ' + format(bin.count, 'opens') + ' (' + format(bin.share, 'percent') + ')';
      rect.append(titleTag);
      svg.append(rect);
    });
    cardEl.append(svg);
    const axis = node('div', null, 'hist-axis');
    axis.append(
      node('span', format(sum.bins[0].lower, metric)),
      node('span', format(sum.bins[4].upper, metric)),
      node('span', t('openEndedPrefix') + ' ' + format(sum.bins[8].lower - 1, metric)),
    );
    cardEl.append(axis);
  }
  if (!sum.median) cardEl.append(node('p', t('percentileInsufficient'), 'muted'));
  return cardEl;
}

function renderBreakdowns() {
  const host = $('breakdowns');
  host.replaceChildren();

  if (tab === 'performance') {
    const panel = node('section', null, 'panel glass');
    panel.append(node('h2', t('featuresKeyTitle')), node('p', t('featuresKeyNote'), 'panel-sub'));
    const entries = categoryValues(data, 'features').sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
    const observed = entries.filter(r => r.value !== null);
    if (!observed.length) {
      panel.append(node('p', t('unavailable'), 'muted'));
      host.append(panel);
      return;
    }
    const maxVal = Math.max(1, ...observed.map(r => r.value));
    const list = node('div', null, 'breakdown-list');
    for (const row of entries) {
      const rEl = node('div', null, 'breakdown-row');
      rEl.append(node('span', t(row.key)), node('strong', format(row.value, 'opens')));
      if (row.value !== null) {
        const meter = node('meter');
        meter.min = 0; meter.max = maxVal; meter.value = row.value;
        meter.setAttribute('aria-label', t(row.key));
        meter.setAttribute('aria-valuetext', format(row.value, 'opens'));
        rEl.append(meter);
      }
      list.append(rEl);
    }
    panel.append(list);
    host.append(panel);
    return;
  }

  if (tab !== 'health') return;

  for (const metric of ['language', 'ram_mib', 'cpu_percent', 'errors', 'failed_operations']) {
    const panel = node('section', null, 'panel glass' + (metric === 'failed_operations' ? ' panel-wide' : ''));
    panel.append(node('h2', t(metric)));
    if (isMean(metric)) panel.append(node('p', t('resourceNote'), 'panel-sub'));
    const entries = categoryValues(data, metric);
    const observed = entries.filter(row => row.value !== null);
    const maximum = Math.max(1, ...observed.map(row => row.value));
    if (!observed.length) {
      panel.append(node('p', t('unavailable'), 'muted'));
      host.append(panel);
      continue;
    }
    const list = node('div', null, 'breakdown-list');
    for (const row of entries) {
      const el = node('div', null, 'breakdown-row');
      el.append(node('span', t(row.key)), node('strong', format(row.value, metric)));
      if (Object.hasOwn(HISTOGRAM_EDGES, metric) && row.value !== null) {
        const source = data.metrics.find(r => r.metric === metric && r.key === row.key);
        const median = percentileRange(source, metric, .5), p95 = percentileRange(source, metric, .95);
        el.append(node('p', median && p95
          ? t('medianShort') + ': ' + formatInterval(median, metric) + ' · ' + t('p95Short') + ': ' + formatInterval(p95, metric)
          : t('percentileInsufficient'), 'muted'));
      }
      if (comparison) {
        const ref = metricDisplayValue(comparison, metric, row.key), delta = growth(row.value, ref);
        if (ref !== null) {
          el.append(node('p', t('comparisonValue') + ': ' + format(ref, metric) + (delta === null ? '' : ' · ' + formatSignedPct(delta)), 'muted'));
        }
      }
      if (row.value !== null) {
        const meter = node('meter');
        meter.min = 0; meter.max = maximum; meter.value = row.value;
        meter.setAttribute('aria-label', t(row.key));
        meter.setAttribute('aria-valuetext', format(row.value, metric));
        el.append(meter);
      }
      list.append(el);
    }
    panel.append(list);
    host.append(panel);
  }
}

function renderChartOptions() {
  const options = (chartMetrics[tab] ?? []).flatMap(metric =>
    (METRICS[metric] ?? ['total']).map(key => ({
      value: metric + '|' + key,
      label: t(metric) + (key !== 'total' ? ' · ' + t(key) : ''),
    })),
  );
  if (!options.length) { $('chart-panel').hidden = true; return; }
  $('chart-panel').hidden = false;
  if (!options.some(option => option.value === chartChoice)) { chartChoice = options[0].value; selectedDay = null; }
  $('chart-metric').replaceChildren(...options.map(option => new Option(option.label, option.value)));
  $('chart-metric').value = chartChoice;
  renderChart();
}

function renderChart() {
  const [metric, key] = chartChoice.split('|'), points = dailyPoints(data, metric, key), state = chartState(points);
  $('chart-state').textContent = t(state) + ' ' + t('chartMissing');
  $('chart-caption').textContent = t(metric) + (key === 'total' ? '' : ' · ' + t(key));
  const timeLabel = point => point.day;
  $('chart-rows').replaceChildren(...points.map(point => {
    const row = node('tr');
    row.append(node('th', timeLabel(point)), node('td', format(point.value, metric)));
    row.firstChild.scope = 'row';
    return row;
  }));
  $('chart').replaceChildren();
  $('chart-detail').textContent = '';
  if (state === 'unavailable' || state === 'insufficient') return;
  const maximum = Math.max(1, ...points.map(point => point.value ?? 0));
  const grid = node('div', null, 'chart-grid');
  function select(point, button) {
    selectedDay = timeLabel(point);
    grid.querySelectorAll('button').forEach(el => el.setAttribute('aria-pressed', String(el === button)));
    $('chart-detail').textContent = timeLabel(point) + ' · ' + (point.value === null ? t('missingDay') : format(point.value, metric));
  }
  points.forEach((point, index) => {
    const button = node('button', null, 'chart-point' + (point.value === null ? ' is-missing' : ''));
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', timeLabel(point) + ' · ' + format(point.value, metric));
    const svg = svgEl('svg', { viewBox: '0 0 20 125', preserveAspectRatio: 'none', 'aria-hidden': 'true', class: 'bar-svg' });
    const height = point.value === null ? 2 : Math.max(2, point.value / maximum * 120);
    svg.append(svgEl('rect', { x: 2, y: 124 - height, width: 16, height, rx: 3, class: 'bar-rect' }));
    const label = index % Math.max(1, Math.ceil(points.length / 8)) === 0 || index === points.length - 1 ? point.day.slice(5) : '';
    button.append(svg, node('span', label, 'chart-label'));
    button.addEventListener('click', () => select(point, button));
    button.addEventListener('focus', () => select(point, button));
    grid.append(button);
    if (selectedDay === timeLabel(point)) select(point, button);
  });
  $('chart').append(grid);
}

function render() {
  if (!data) return;
  renderBanner();
  renderCards();
  renderHighlights();
  renderChartOptions();
  renderBreakdowns();
  $('updated').textContent = updatedAt ? t('updatedAt') + ': ' + new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(updatedAt) : '';
  $('comparison-status').textContent = comparisonUnavailable ? t('comparisonUnavailable') : comparison && data.range.to === utcDay() ? t('partialComparison') : '';
}

function setTab(next, focus = false) {
  tab = next;
  selectedDay = null;
  document.querySelectorAll('[role=tab]').forEach(el => {
    const selected = el.dataset.tab === tab;
    el.setAttribute('aria-selected', String(selected));
    el.tabIndex = selected ? 0 : -1;
    if (selected && focus) el.focus();
  });
  $('content').setAttribute('aria-labelledby', 'tab-' + tab);
  render();
}

document.querySelectorAll('[role=tab]').forEach(el => {
  el.addEventListener('click', () => setTab(el.dataset.tab));
  el.addEventListener('keydown', event => {
    const index = TABS.indexOf(tab);
    const next = event.key === 'ArrowRight'
      ? TABS[(index + 1) % TABS.length]
      : event.key === 'ArrowLeft'
        ? TABS[(index + TABS.length - 1) % TABS.length]
        : event.key === 'Home' ? TABS[0] : event.key === 'End' ? TABS.at(-1) : null;
    if (next) { event.preventDefault(); setTab(next, true); }
  });
});

$('language').addEventListener('change', () => { locale = $('language').value === 'en' ? 'en' : 'es'; applyLocale(); });
$('period').addEventListener('change', setDates);
for (const id of ['from', 'to']) $(id).addEventListener('change', () => { $('period').value = 'custom'; });
$('filters').addEventListener('submit', event => { event.preventDefault(); load(); });
$('refresh').addEventListener('click', load);
$('chart-metric').addEventListener('change', () => { chartChoice = $('chart-metric').value; selectedDay = null; renderChart(); });
$('login').addEventListener('click', () => location.assign('/auth/login'));
$('logout').addEventListener('click', () => {
  signedOut = true;
  controller?.abort();
  clearPrivate();
  $('auth').hidden = true;
  setStatus('loggingOut');
  location.assign('/auth/logout');
});
window.addEventListener('pagehide', () => { controller?.abort(); controller = null; clearPrivate(); });
window.addEventListener('pageshow', event => { if (event.persisted) { if (signedOut) showAuth(); else load(); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});

setDates();
applyLocale();
load();
