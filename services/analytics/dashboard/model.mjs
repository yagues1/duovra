export const METRICS = Object.freeze({
  opens:['total'], new_installations:['total'], active_installations:['day','month'],
  models:['claude_haiku','claude_sonnet','claude_opus','claude_other','codex_gpt6','codex_gpt5','codex_other','google_neon','google_carbon','google_hydrogen','google_orchestrator','google_other','other'],
  messages:['total','completed','failed','cancelled'],
  provider_outcomes:['claude_completed','claude_failed','claude_cancelled','codex_completed','codex_failed','codex_cancelled','google_completed','google_failed','google_cancelled'],
  turn_duration_ms:['claude','codex','google'],
  session_seconds:['total'],
  features:['chat','projects','context','activity','workbench','live_preview','settings','plans','questions','worktrees','worktree','backup','restore','export','google','google_orchestrator','news','auto_compact','quota_exhausted','handoff','steer','queue_edit','cli_update'],
  activation:['app_opened','cli_detected','project_opened','first_turn_sent','first_turn_completed'],
  install_age_bucket:['day_0','day_1_3','day_4_7','day_8_30','day_30_plus'],
  cli_combo:['none','claude_only','codex_only','google_only','two_agents','all_three'],
  multi_agent:['single_provider_day','multi_provider_day'],
  updater:['update_available','update_installed','update_failed'],
  language:['es','en'], startup_ms:['total'], ram_mib:['backend','webview','agents'],
  cpu_percent:['backend','webview','agents'], unexpected_closes:['unclean'],
  errors:['cli_not_found','cli_auth_error','cli_nonzero_exit','stream_timeout','git_diff_fail','updater_sig_fail','updater_install_fail','cli_update_fail','internal_error','storage','provider','network','internal'],
  failed_operations:['send','queue','backup','restore','worktree','preview','update','cli_update','export','other']
});
export const DAY_MS=86400000;
export const HISTOGRAM_EDGES=Object.freeze({session_seconds:[60,300,900,1800,3600,7200,14400,28800],startup_ms:[250,500,1000,2000,4000,8000,16000,32000],turn_duration_ms:[1000,3000,8000,15000,30000,60000,120000,300000],ram_mib:[32,64,128,256,512,1024,2048,4096],cpu_percent:[1,5,10,20,35,50,75,90]});
export const MAX_SAMPLE={session_seconds:86400,startup_ms:600000,turn_duration_ms:1800000,ram_mib:1048576,cpu_percent:100};
/**
 * Suma estimada de un histograma: punto medio de cada intervalo y, en el último (abierto), su límite
 * inferior. Es una aproximación declarada: el contrato v2 no transmite valores exactos ni sumas.
 */
export function estimatedSum(metric,counts){
  const edges=HISTOGRAM_EDGES[metric];
  if(!edges||!Array.isArray(counts)||counts.length!==9)return null;
  return counts.reduce((sum,n,i)=>{
    const lower=i===0?0:edges[i-1]+1;
    return sum+n*(i===8?lower:(lower+edges[i])/2);
  },0);
}
export const utcDay=(date=new Date())=>date.toISOString().slice(0,10);
export const offsetDay=(day,offset)=>utcDay(new Date(Date.parse(day+'T00:00:00Z')+offset*DAY_MS));
export const validDay=day=>typeof day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day+'T00:00:00Z')) && utcDay(new Date(day+'T00:00:00Z'))===day;
export const validVersion=value=>typeof value==='string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value);
export function compareVersionsDesc(a,b){
  const pa=a.split('.').map(Number),pb=b.split('.').map(Number);
  for(let i=0;i<3;i++){if(pa[i]!==pb[i])return pb[i]-pa[i];}
  return 0;
}
export function rangeFor(days,today=utcDay()){
  return {from:offsetDay(today,1-days),to:today};
}
// Sin granularidad horaria: el contrato v2 solo agrega por día UTC.
export function previousRange(range,earliestDay){
  if(!earliestDay||range.from<earliestDay||range.hours!==undefined)return null;
  const length=(Date.parse(range.to)-Date.parse(range.from))/DAY_MS+1;
  const from=offsetDay(range.from,-length),to=offsetDay(range.from,-1);
  return from>=earliestDay?{from,to}:null;
}
export function validateRange(from,to,today=utcDay()){
  return validDay(from)&&validDay(to)&&from<=to&&to<=today&&from>=offsetDay(today,-89);
}
export function statsUrl({from,to,version}){
  if(!validateRange(from,to))throw new RangeError('Invalid UTC date range');
  if(version!=='all'&&!validVersion(version))throw new RangeError('Invalid version');
  return '/api/v1/stats?'+new URLSearchParams({from,to,version});
}
const known=(metric,key)=>Object.hasOwn(METRICS,metric)&&METRICS[metric].includes(key);
const number=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
function rows(input,range=null){
  if(!Array.isArray(input))return [];
  const values=new Map();
  for(const item of input){
    if(!item||!known(item.metric,item.key)||'hour' in item)continue;
    if(range&&(!validDay(item.day)||item.day<range.from||item.day>range.to))continue;
    const id=[range?item.day:'',item.metric,item.key].join('|');
    const duplicate=values.has(id);
    const measure=Object.hasOwn(HISTOGRAM_EDGES,item.metric);
    // Duplicate rows are ambiguous; never silently double-count them. Suppressed rows stay unavailable.
    const counts=!duplicate&&measure&&Number.isSafeInteger(item.samples)&&item.samples>0&&Array.isArray(item.counts)&&item.counts.length===9&&item.counts.every(n=>Number.isSafeInteger(n)&&n>=0)&&item.counts.reduce((a,b)=>a+b,0)===item.samples?item.counts.slice():null;
    const samples=counts?item.samples:null;
    // Medidas: el valor es una suma estimada a partir de los intervalos (nunca exacta).
    const value=duplicate?null:measure?(counts?estimatedSum(item.metric,counts):null):number(item.value);
    values.set(id,{...(range?{day:item.day}:{}),metric:item.metric,key:item.key,value,samples,counts,...(measure&&counts?{estimated:true}:{})});
  }
  return [...values.values()];
}
export function normalizeStats(raw,requested){
  if(!raw||!Array.isArray(raw.metrics)||!Array.isArray(raw.series)||!raw.range||
    raw.range.from!==requested.from||raw.range.to!==requested.to)throw new TypeError('Invalid statistics response');
  const range={from:requested.from,to:requested.to};
  if(raw.range.hours!==undefined||requested.hours!==undefined)throw new TypeError('Unexpected hourly range');
  const active=new Map();
  for(const row of Array.isArray(raw.activeSeries)?raw.activeSeries:[]){
    if(!row||!validDay(row.day)||row.day<range.from||row.day>range.to||'hour' in row)continue;
    active.set(row.day,{day:row.day,value:active.has(row.day)?null:number(row.value)});
  }
  const months=new Map();
  for(const row of Array.isArray(raw.activeMonths)?raw.activeMonths:[]){
    if(!row||typeof row.month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month))continue;
    months.set(row.month,{month:row.month,value:months.has(row.month)?null:number(row.value),complete:row.complete===true});
  }
  const versionMap=new Map();
  for(const row of Array.isArray(raw.versionBreakdown)?raw.versionBreakdown:[]){
    if(!row||!validVersion(row.version))continue;
    const duplicate=versionMap.has(row.version);
    versionMap.set(row.version,{
      version:row.version,
      activeDays:duplicate?null:number(row.activeDays),
      opens:duplicate?null:number(row.opens)
    });
  }
  return {
    range,
    versions:[...new Set(Array.isArray(raw.versions)?raw.versions.filter(validVersion):[])].sort(compareVersionsDesc),
    versionBreakdown:[...versionMap.values()].sort((a,b)=>compareVersionsDesc(a.version,b.version)),
    metrics:rows(raw.metrics),series:rows(raw.series,range),
    activeInstallations:number(raw.activeInstallations),githubDownloads:number(raw.githubDownloads),
    activeSeries:[...active.values()],activeMonths:[...months.values()].sort((a,b)=>a.month<b.month?-1:1),
    githubObservedAt:typeof raw.githubObservedAt==='string'&&Number.isFinite(Date.parse(raw.githubObservedAt))?new Date(raw.githubObservedAt).toISOString():null,
    githubInstallers:number(raw.github?.installers),githubPortables:number(raw.github?.portables),
    githubStale:raw.github?.status==='stale',
    turns:normalizeTurns(raw.turns),
    earliestDay:validDay(raw.retention?.earliestDay)?raw.retention.earliestDay:null
  };
}
/** Turnos ya reconciliados por el Worker: misma cifra en mensajes, proveedores y desenlaces. */
function normalizeTurns(raw){
  const total=number(raw?.total);
  if(total===null||!Array.isArray(raw.byProvider))return null;
  return {total,byProvider:Object.fromEntries(raw.byProvider.map(p=>[p?.provider,number(p?.total)]))};
}
export function metricValue(data,metric,key='total'){
  return data.metrics.find(row=>row.metric===metric&&row.key===key)?.value??null;
}
export const isMean=metric=>['session_seconds','startup_ms','turn_duration_ms','ram_mib','cpu_percent'].includes(metric);
export function displayValue(row,metric){
  if(!row||row.value===null)return null;
  if(!isMean(metric))return row.value;
  return Number.isInteger(row.samples)&&row.samples>0?row.value/row.samples:null;
}
export function metricDisplayValue(data,metric,key='total'){
  return displayValue(data.metrics.find(row=>row.metric===metric&&row.key===key),metric);
}
export function categoryValues(data,metric){
  return (METRICS[metric]||[]).map(key=>({key,value:metricDisplayValue(data,metric,key)}));
}
export function countTotal(data,metric){
  const values=categoryValues(data,metric).map(row=>row.value).filter(value=>value!==null);
  return values.length?values.reduce((a,b)=>a+b,0):null;
}
export function dailyPoints(data,metric,key='total'){
  const points=[];
  const source=metric==='activeInstallations'?(data.activeSeries??[]):data.series.filter(row=>row.metric===metric&&row.key===key);
  const value=row=>metric==='activeInstallations'?row.value:displayValue(row,metric);
  const found=new Map(source.map(row=>[row.day,value(row)]));
  for(let day=data.range.from;day<=data.range.to;day=offsetDay(day,1)){
    points.push({day,value:found.get(day)??null});
  }
  return points;
}
export function percentileRange(row,metric,p){
  if(!row||!row.counts||row.samples<20||!Number.isFinite(p)||p<=0||p>1)return null;
  const edges=HISTOGRAM_EDGES[metric];if(!edges)return null;
  const target=Math.ceil(row.samples*p);
  let n=0;
  for(let i=0;i<9;i++){
    n+=row.counts[i];
    if(n>=target)return {lower:i===0?0:edges[i-1]+1,upper:i===8?MAX_SAMPLE[metric]:edges[i]};
  }
  return null;
}
export function growth(current,previous){
  return Number.isFinite(current)&&Number.isFinite(previous)&&previous>0?(current-previous)/previous*100:null;
}
export function uncleanRate(data){
  const opens=metricValue(data,'opens'),closes=metricValue(data,'unexpected_closes','unclean');
  return opens!==null&&opens>0&&closes!==null?100*closes/opens:null;
}
export const chartState=points=>{
  const observed=points.filter(point=>point.value!==null);
  return observed.length===0?'unavailable':observed.length<2?'insufficient':observed.every(point=>point.value===0)?'zero':'available';
};
export function messagesSummary(data){
  const completed=metricValue(data,'messages','completed');
  const failed=metricValue(data,'messages','failed');
  const cancelled=metricValue(data,'messages','cancelled');
  const outcomeValues=[completed,failed,cancelled].filter(v=>v!==null);
  const outcomesTotal=outcomeValues.length?outcomeValues.reduce((a,b)=>a+b,0):null;
  const rawTotal=metricValue(data,'messages','total');
  const total=data.turns?.total??(rawTotal!==null?rawTotal:outcomesTotal);
  const hasBreakdown=outcomeValues.length>0;
  return {
    total,completed,failed,cancelled,outcomesTotal,hasBreakdown,
    displayCompleted:completed!==null?completed:total,
    successRate:completed!==null&&outcomesTotal>0?100*completed/outcomesTotal:null,
    errorRate:failed!==null&&outcomesTotal>0?100*failed/outcomesTotal:null,
    cancelledRate:cancelled!==null&&outcomesTotal>0?100*cancelled/outcomesTotal:null
  };
}
export function messagesPerActiveInstallation(data){
  const total=messagesSummary(data).total;
  if(total===null)return null;
  const series=data.activeSeries??[];
  const activeDaysSum=series.reduce((sum,row)=>sum+(row.value??0),0);
  if(activeDaysSum>0)return total/activeDaysSum;
  if(series.length===0&&data.activeInstallations>0&&data.range.from===data.range.to)return total/data.activeInstallations;
  return null;
}
const PROVIDER_GROUPS=[
  {id:'claude',keys:['claude_haiku','claude_sonnet','claude_opus','claude_other']},
  {id:'codex',keys:['codex_gpt6','codex_gpt5','codex_other']},
  {id:'google',keys:['google_neon','google_carbon','google_hydrogen','google_orchestrator','google_other']},
  {id:'other',keys:['other']}
];
export function providerBreakdown(data){
  const raw=PROVIDER_GROUPS.map(group=>{
    const items=group.keys.map(key=>({key,value:metricDisplayValue(data,'models',key)}));
    const observed=items.filter(item=>item.value!==null);
    const value=data.turns?.byProvider[group.id]??(observed.length?observed.reduce((sum,item)=>sum+item.value,0):null);
    const orchestratorValue=group.id==='google'?metricDisplayValue(data,'models','google_orchestrator'):null;
    return {id:group.id,value,items,orchestratorValue};
  });
  const totalObserved=raw.filter(p=>p.value!==null);
  const total=totalObserved.length?totalObserved.reduce((sum,p)=>sum+p.value,0):null;
  const providers=raw.map(p=>({
    id:p.id,
    value:p.value,
    share:total>0&&p.value!==null?100*p.value/total:null,
    orchestratorValue:p.orchestratorValue,
    models:p.items.map(item=>({
      key:item.key,
      value:item.value,
      shareOfTotal:total>0&&item.value!==null?100*item.value/total:null,
      shareOfProvider:p.value>0&&item.value!==null?100*item.value/p.value:null
    }))
  }));
  return {total,providers};
}
export function histogramSummary(data,metric,key='total'){
  const row=data.metrics.find(item=>item.metric===metric&&item.key===key)??null;
  const edges=HISTOGRAM_EDGES[metric];
  if(!row||!edges)return {row:null,mean:null,samples:null,median:null,p95:null,bins:[]};
  const bins=Array.isArray(row.counts)?row.counts.map((count,index)=>({
    index,
    lower:index===0?0:edges[index-1]+1,
    upper:index===8?MAX_SAMPLE[metric]:edges[index],
    openEnded:index===8,
    count,
    share:row.samples>0?100*count/row.samples:0
  })):[];
  return {
    row,
    mean:displayValue(row,metric),
    samples:row.samples,
    median:percentileRange(row,metric,.5),
    p95:percentileRange(row,metric,.95),
    bins
  };
}

