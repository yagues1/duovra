import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rangeFor, estimatedSum, previousRange, validateRange, normalizeStats, metricDisplayValue,
  categoryValues, countTotal, dailyPoints, chartState, statsUrl, utcDay, percentileRange, growth,
  messagesSummary, messagesPerActiveInstallation, providerBreakdown, histogramSummary,
} from './model.mjs';
import {dictionaries} from './i18n.mjs';
import {parseRange,METRICS as serverMetrics} from '../contract.mjs';
import {METRICS as clientMetrics} from './model.mjs';
const range={from:'2026-11-26',to:'2026-11-28'};
const raw={range,versions:['1.0.12','1.0.12','<private>'],metrics:[
  {metric:'opens',key:'total',value:0},
  {metric:'startup_ms',key:'total',value:null,samples:3,counts:[0,1,2,0,0,0,0,0,0]},
  {metric:'ram_mib',key:'backend',value:null,samples:2,counts:[0,0,2,0,0,0,0,0,0]},
  {metric:'models',key:'claude_haiku',value:4},
  {metric:'models',key:'codex_gpt6',value:2},
  {metric:'models',key:'arbitrary private name',value:5}
],series:[
  {day:'2026-11-26',metric:'opens',key:'total',value:0},
  {day:'2026-11-28',metric:'opens',key:'total',value:0},
  {day:'2026-11-26',metric:'startup_ms',key:'total',value:null,samples:2,counts:[0,0,2,0,0,0,0,0,0]},
  {day:'2026-11-28',metric:'startup_ms',key:'total',value:null,samples:1,counts:[0,1,0,0,0,0,0,0,0]},
  {day:'2026-11-25',metric:'opens',key:'total',value:999}
],activeInstallations:0,githubDownloads:null,retention:{liveDays:82,earliestDay:'2026-09-08'}};
const data=normalizeStats(raw,range);
test('inclusive UTC date filters enforce retention maximum and calendar validity',()=>{
  assert.deepEqual(rangeFor(7,'2026-03-02'),{from:'2026-02-24',to:'2026-03-02'});
  assert.equal(validateRange('2026-03-02','2026-03-02','2026-03-02'),true);
  assert.equal(validateRange('2026-02-30','2026-03-02','2026-03-02'),false);
  assert.equal(validateRange('2025-12-02','2026-03-02','2026-03-02'),false);
  assert.equal(validateRange('2025-12-03','2026-03-02','2026-03-02'),true);
  assert.equal(validateRange('2026-03-02','2026-03-03','2026-03-02'),false);
  assert.equal(validateRange('2026-03-02','2026-03-01','2026-03-02'),false);
});
test('stats path is same origin and constrained to version and dates',()=>{
  const current=rangeFor(7,utcDay());
  assert.equal(new URL(statsUrl({...current,version:'1.0.12'}),'https://example.invalid').searchParams.get('version'),'1.0.12');
  assert.deepEqual(parseRange(new URL(statsUrl({...current,version:'all'}),'https://example.invalid')),{...current,version:'all',platform:'all',channel:'release'});
  assert.throws(()=>statsUrl({...current,version:'../private'}),RangeError);
});
test('zero is distinct from absent data and missing days remain gaps',()=>{
  assert.equal(metricDisplayValue(data,'opens'),0);
  assert.equal(metricDisplayValue(data,'messages'),null);
  assert.deepEqual(dailyPoints(data,'opens').map(p=>p.value),[0,null,0]);
  assert.equal(chartState(dailyPoints(data,'opens')),'zero');
  assert.equal(chartState(dailyPoints(data,'messages')),'unavailable');
  assert.equal(chartState([{value:null},{value:0}]),'insufficient');
  assert.equal(data.activeInstallations,0);
  assert.equal(data.githubDownloads,null);
});
test('measures are estimated from ranges, never presented as exact values',()=>{
  // Puntos medios: 251-500 → 375,5; 501-1000 → 750,5.
  assert.equal(metricDisplayValue(data,'startup_ms'),(375.5+2*750.5)/3);
  assert.deepEqual(dailyPoints(data,'startup_ms').map(p=>p.value),[750.5,null,375.5]);
  assert.equal(data.metrics.find(r=>r.metric==='startup_ms').estimated,true);
  assert.equal(metricDisplayValue(data,'ram_mib','backend'),96.5);
  assert.equal(metricDisplayValue(data,'ram_mib','webview'),null,'sin observaciones');
  // El intervalo abierto final usa su límite inferior: la media nunca se exagera.
  assert.equal(estimatedSum('cpu_percent',[0,0,0,0,0,0,0,0,2]),182);
  const inconsistent=normalizeStats({...raw,metrics:[{metric:'cpu_percent',key:'backend',value:null,samples:3,counts:[0,1,0,0,0,0,0,0,0]}]},range);
  assert.equal(metricDisplayValue(inconsistent,'cpu_percent','backend'),null,'un histograma incoherente no se muestra');
});
test('only closed metric keys and semantic versions are accepted',()=>{
  assert.deepEqual(clientMetrics,serverMetrics);
  assert.deepEqual(data.versions,['1.0.12']);
  assert.equal(countTotal(data,'models'),6);
  assert.equal(categoryValues(data,'models').some(row=>row.key.includes('private')),false);
  assert.equal(data.earliestDay,'2026-09-08');
});
test('wrong-range response rejected and duplicates not double counted',()=>{
  assert.throws(()=>normalizeStats({...raw,range:{...range,to:'2026-11-27'}},range),TypeError);
  const duplicate=normalizeStats({...raw,metrics:[...raw.metrics,{metric:'opens',key:'total',value:7}]},range);
  assert.equal(metricDisplayValue(duplicate,'opens'),null);
});
test('ES and EN contain matching keys',()=>{
  assert.deepEqual(Object.keys(dictionaries.es).sort(),Object.keys(dictionaries.en).sort());
});
test('no hourly granularity: hourly ranges and hourly rows are rejected',()=>{
  assert.throws(()=>normalizeStats({...raw,range:{...range,hours:24,fromHour:4,toHour:3}},range),TypeError);
  assert.throws(()=>normalizeStats(raw,{...range,hours:24}),TypeError);
  const hourly=normalizeStats({...raw,series:[{day:'2026-11-26',hour:4,metric:'opens',key:'total',value:2}]},range);
  assert.deepEqual(dailyPoints(hourly,'opens').map(p=>p.value),[null,null,null]);
  assert.equal(new URL(statsUrl({...range,version:'all',hours:24,offset:24}),'https://example.invalid').searchParams.has('hours'),false);
});
test('histogram quantiles are ranges only with sufficient valid samples',()=>{
  const normalized=normalizeStats({...raw,metrics:[{metric:'cpu_percent',key:'backend',value:300,samples:20,counts:[0,10,0,5,3,0,0,0,2]}]},range);
  const row=normalized.metrics[0];
  assert.deepEqual(percentileRange(row,'cpu_percent',.5),{lower:2,upper:5});
  assert.deepEqual(percentileRange(row,'cpu_percent',.95),{lower:91,upper:100});
  assert.equal(percentileRange({...row,samples:19},'cpu_percent',.5),null);
  const malformed=normalizeStats({...raw,metrics:[{metric:'cpu_percent',key:'backend',value:300,samples:20,counts:[0,9,0,5,3,0,0,0,2]}]},range);
  assert.equal(percentileRange(malformed.metrics[0],'cpu_percent',.95),null);
});
test('comparison never divides by zero or uses an uncovered period',()=>{
  assert.deepEqual(previousRange(range,'2026-09-08'),{from:'2026-11-23',to:'2026-11-25'});
  assert.equal(previousRange(range,'2026-11-24'),null);
  assert.equal(previousRange({...range,hours:24},'2026-09-08'),null);
  assert.equal(growth(20,0),null);
  assert.equal(growth(null,20),null);
  assert.equal(growth(30,20),50);
});
test('active installations: daily mean and calendar month, never summed across days',()=>{
  const observed=normalizeStats({...raw,activeInstallations:2.5,activeSeries:[
    {day:'2026-11-26',value:2},{day:'2026-11-28',value:3}
  ],activeMonths:[{month:'2026-11',value:4,complete:false},{month:'2026-10',value:9,complete:true},{month:'2026-13',value:1}]},range);
  assert.equal(observed.activeInstallations,2.5);
  assert.deepEqual(observed.activeMonths,[{month:'2026-10',value:9,complete:true},{month:'2026-11',value:4,complete:false}]);
  assert.deepEqual(dailyPoints(observed,'activeInstallations').map(p=>p.value),[2,null,3]);
  const duplicate=normalizeStats({...raw,activeSeries:[
    {day:'2026-11-26',value:2},{day:'2026-11-26',value:3}
  ]},range);
  assert.equal(dailyPoints(duplicate,'activeInstallations')[0].value,null);
});
test('session duration comes from a histogram of sessions',()=>{
  const observed=normalizeStats({...raw,metrics:[{metric:'session_seconds',key:'total',value:null,samples:2,counts:[0,2,0,0,0,0,0,0,0]}]},range);
  assert.equal(metricDisplayValue(observed,'session_seconds'),180.5);
  assert.equal(observed.metrics[0].samples,2);
  assert.equal(normalizeStats({...raw,metrics:[{metric:'session_seconds',key:'total',value:300,samples:2}]},range).metrics[0].value,null,'una suma exacta sin histograma no se admite');
});
test('derived metrics: turn outcomes, messages per active install, provider share, histograms and version sorting',()=>{
  const rich=normalizeStats({
    range,
    versions:['1.0.12','1.0.19','1.0.18'],
    versionBreakdown:[
      {version:'1.0.12',activeDays:5,opens:10},
      {version:'1.0.19',activeDays:20,opens:42},
      {version:'1.0.18',activeDays:1,opens:2},
    ],
    metrics:[
      {metric:'messages',key:'total',value:100},
      {metric:'messages',key:'completed',value:85},
      {metric:'messages',key:'failed',value:10},
      {metric:'messages',key:'cancelled',value:5},
      {metric:'models',key:'claude_sonnet',value:40},
      {metric:'models',key:'codex_gpt6',value:35},
      {metric:'models',key:'google_neon',value:15},
      {metric:'models',key:'google_orchestrator',value:10},
      {metric:'startup_ms',key:'total',value:null,samples:20,counts:[4,10,4,1,1,0,0,0,0]},
    ],
    series:[],
    activeInstallations:5,
    activeSeries:[{day:'2026-11-26',value:4},{day:'2026-11-28',value:6}],
    githubDownloads:120,
    retention:{liveDays:82,earliestDay:'2026-09-08'},
  },range);
  assert.deepEqual(rich.versions,['1.0.19','1.0.18','1.0.12']);
  assert.equal(rich.versionBreakdown[0].version,'1.0.19');
  assert.equal(rich.versionBreakdown[1].activeDays,1,'una sola aportación se muestra');
  const msg=messagesSummary(rich);
  assert.equal(msg.displayCompleted,85);
  assert.equal(msg.successRate,85);
  assert.equal(msg.errorRate,10);
  assert.equal(msg.cancelledRate,5);
  assert.equal(messagesPerActiveInstallation(rich),10,'100 mensajes / 10 días-instalación observados');
  const legacy=normalizeStats({...raw,metrics:[{metric:'messages',key:'total',value:24}],activeSeries:[{day:'2026-11-26',value:6}]},range);
  assert.equal(messagesSummary(legacy).hasBreakdown,false);
  assert.equal(messagesSummary(legacy).displayCompleted,24);
  const prov=providerBreakdown(rich);
  assert.equal(prov.total,100);
  assert.equal(prov.providers.find(p=>p.id==='claude').share,40);
  assert.equal(prov.providers.find(p=>p.id==='codex').share,35);
  const google=prov.providers.find(p=>p.id==='google');
  assert.equal(google.share,25);
  assert.equal(google.orchestratorValue,10);
  const hist=histogramSummary(rich,'startup_ms','total');
  assert.deepEqual(hist.median,{lower:251,upper:500});
  assert.deepEqual(hist.p95,{lower:1001,upper:2000});
  assert.equal(hist.bins.length,9);
  assert.equal(hist.bins[1].count,10);
});
test('messages and providers use the reconciled turns from the Worker',()=>{
  const d=normalizeStats({...raw,metrics:[{metric:'messages',key:'total',value:21},{metric:'messages',key:'completed',value:76},{metric:'messages',key:'failed',value:9},{metric:'models',key:'claude_opus',value:45}],
    turns:{total:107,byProvider:[{provider:'claude',total:45},{provider:'codex',total:14},{provider:'google',total:0},{provider:'other',total:48}]}},range);
  assert.equal(messagesSummary(d).total,107);
  assert.equal(providerBreakdown(d).total,107);
});
