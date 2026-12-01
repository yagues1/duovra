export const METRICS = Object.freeze({
  opens:['total'], new_installations:['total'], active_installations:['day','month'],
  models:['claude_haiku','claude_sonnet','claude_opus','codex_gpt6','codex_gpt5','other'],
  messages:['total'], session_seconds:['total'],
  features:['chat','projects','context','activity','workbench','live_preview','settings','plans','questions','worktrees','backup','restore','export'],
  language:['es','en'], startup_ms:['total'], ram_mib:['backend','webview','agents'],
  cpu_percent:['backend','webview','agents'], unexpected_closes:['unclean'],
  errors:['storage','provider','network','internal'],
  failed_operations:['send','queue','backup','restore','worktree','preview','update','export','other']
});
export const DAY_MS=86400000;
export const HISTOGRAM_EDGES=Object.freeze({session_seconds:[60,300,900,1800,3600,7200,14400,28800],startup_ms:[250,500,1000,2000,4000,8000,16000,32000],ram_mib:[32,64,128,256,512,1024,2048,4096],cpu_percent:[1,5,10,20,35,50,75,90]});
export const MAX_SAMPLE={session_seconds:7776000,startup_ms:600000,ram_mib:1048576,cpu_percent:100};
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
    values.set(id,{...(range?{day:item.day}:{}),metric:item.metric,key:item.key,value,samples,counts,...(measure&&counts?{estimated:true}:{}),...(item.suppressed===true?{suppressed:true}:{})});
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
    const duplicate=active.has(row.day);
    active.set(row.day,{day:row.day,value:duplicate?null:number(row.value),...(!duplicate&&row.value===null?{suppressed:true}:{})});
  }
  const months=new Map();
  for(const row of Array.isArray(raw.activeMonths)?raw.activeMonths:[]){
    if(!row||typeof row.month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month))continue;
    const duplicate=months.has(row.month);
    months.set(row.month,{month:row.month,value:duplicate?null:number(row.value),complete:row.complete===true,...(!duplicate&&row.suppressed===true?{suppressed:true}:{})});
  }
  return {
    range,
    versions:[...new Set(Array.isArray(raw.versions)?raw.versions.filter(validVersion):[])].sort().reverse(),
    metrics:rows(raw.metrics),series:rows(raw.series,range),
    activeInstallations:number(raw.activeInstallations),githubDownloads:number(raw.githubDownloads),
    activeSeries:[...active.values()],activeMonths:[...months.values()].sort((a,b)=>a.month<b.month?-1:1),
    githubObservedAt:typeof raw.githubObservedAt==='string'&&Number.isFinite(Date.parse(raw.githubObservedAt))?new Date(raw.githubObservedAt).toISOString():null,
    githubInstallers:number(raw.github?.installers),githubPortables:number(raw.github?.portables),
    githubStale:raw.github?.status==='stale',
    earliestDay:validDay(raw.retention?.earliestDay)?raw.retention.earliestDay:null
  };
}
export function metricValue(data,metric,key='total'){
  return data.metrics.find(row=>row.metric===metric&&row.key===key)?.value??null;
}
export const isMean=metric=>['session_seconds','startup_ms','ram_mib','cpu_percent'].includes(metric);
export function displayValue(row,metric){
  if(!row||row.value===null)return null;
  if(!isMean(metric))return row.value;
  return Number.isInteger(row.samples)&&row.samples>0?row.value/row.samples:null;
}
export function metricDisplayValue(data,metric,key='total'){
  return displayValue(data.metrics.find(row=>row.metric===metric&&row.key===key),metric);
}
export function metricSuppressed(data,metric,key){
  if(metric==='activeInstallations')return data.activeSeries.some(row=>row.suppressed);
  return data.metrics.some(row=>row.metric===metric&&(key===undefined||row.key===key)&&row.suppressed===true);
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
  const found=new Map(source.map(row=>[row.day,row]));
  for(let day=data.range.from;day<=data.range.to;day=offsetDay(day,1)){
    const row=found.get(day);
    points.push({day,value:row?value(row):null,...(row?.suppressed?{suppressed:true}:{})});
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
  if(observed.length===0)return points.some(point=>point.suppressed)?'dataSuppressed':'unavailable';
  return observed.length<2?'insufficient':observed.every(point=>point.value===0)?'zero':'available';
};

