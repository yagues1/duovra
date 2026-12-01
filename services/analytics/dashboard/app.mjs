import {METRICS,HISTOGRAM_EDGES,utcDay,offsetDay,rangeFor,previousRange,validateRange,statsUrl,normalizeStats,metricDisplayValue,metricSuppressed,categoryValues,countTotal,dailyPoints,chartState,isMean,percentileRange,growth,uncleanRate} from './model.mjs';
import {translate} from './i18n.mjs';

const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el;};
let locale='es',data=null,tab='overview',controller=null,statusKey='',signedOut=false;
let comparison=null,comparisonUnavailable=false,updatedAt=null;
let chartChoice='opens|total',selectedDay=null;
const t=key=>translate(locale,key);
const emptyLabel=suppressed=>t(suppressed?'dataSuppressed':'noData');
const labels={
  overview:['githubDownloads','activeInstallations','new_installations','opens'],
  usage:['models','messages','session_seconds','features','language'],
  performance:['startup_ms'],
  stability:['unexpected_closes','errors','failed_operations']
};
const chartMetrics={
  overview:['activeInstallations','opens','new_installations'],
  usage:['models','messages','session_seconds','features','language'],
  performance:['startup_ms','ram_mib','cpu_percent'],
  stability:['unexpected_closes','errors','failed_operations']
};
const breakdowns={overview:[],usage:['models','features','language'],performance:['startup_ms','ram_mib','cpu_percent'],stability:['errors','failed_operations']};
const format=(value,metric)=>{
  if(value===null)return t('unavailable');
  const fmt=n=>new Intl.NumberFormat(locale,{maximumFractionDigits:isMean(metric)?1:0}).format(n);
  if(metric==='session_seconds')return value>=3600?new Intl.NumberFormat(locale,{maximumFractionDigits:1}).format(value/3600)+' h':fmt(value)+' s';
  if(metric==='startup_ms')return fmt(value)+' ms';
  if(metric==='ram_mib')return fmt(value)+' MiB';
  if(metric==='cpu_percent'||metric==='uncleanRate')return new Intl.NumberFormat(locale,{maximumFractionDigits:1}).format(value)+' %';
  return fmt(value);
};
const setStatus=key=>{statusKey=key;$('status').textContent=key?t(key):'';};
function applyLocale(){
  document.documentElement.lang=locale;
  document.querySelectorAll('[data-i18n]').forEach(el=>{el.textContent=t(el.dataset.i18n);});
  document.querySelector('[role=tablist]').setAttribute('aria-label',t('title'));
  $('status').textContent=statusKey?t(statusKey):'';
  const first=$('version').options[0];if(first)first.textContent=t('allVersions');
  $('compare').options[0].textContent=t('noComparison');$('compare').options[1].textContent=t('previousPeriod');
  if(data)render();
}
function setDates(){
  const today=utcDay();const earliest=offsetDay(today,-89);
  for(const input of [$('from'),$('to')]){input.min=earliest;input.max=today;}
  if($('period').value!=='custom'){
    const range=rangeFor(Number($('period').value),today);
    $('from').value=range.from;$('to').value=range.to;
  }
}
function clearPrivate(){
  data=null;comparison=null;comparisonUnavailable=false;updatedAt=null;selectedDay=null;
  for(const id of ['cards','chart','chart-rows','breakdowns','chart-metric'])$(id).replaceChildren();
  $('chart-detail').textContent='';$('chart-state').textContent='';$('chart-caption').textContent='';
  $('updated').textContent='';$('comparison-status').textContent='';
  $('dashboard').hidden=true;
  $('version').replaceChildren(new Option(t('allVersions'),'all'));
  setComparisons([], 'none');
  $('data-details').open=false;
}
function showAuth(){clearPrivate();$('auth').hidden=false;setStatus('sessionExpired');}
function setVersions(versions,selected){
  $('version').replaceChildren(new Option(t('allVersions'),'all'),...versions.map(version=>new Option(version,version)));
  if(selected!=='all'&&!versions.includes(selected))$('version').add(new Option(selected,selected));
  $('version').value=selected;
}
function setComparisons(versions,selected){
  $('compare').replaceChildren(new Option(t('noComparison'),'none'),new Option(t('previousPeriod'),'previous'),...versions.filter(v=>v!==$('version').value).map(v=>new Option(v,'version:'+v)));
  if([...$('compare').options].some(option=>option.value===selected))$('compare').value=selected;
}
async function requestStats(requested,signal){
  const response=await fetch(statsUrl(requested),{credentials:'same-origin',cache:'no-store',redirect:'manual',headers:{Accept:'application/json'},signal});
  if(response.type==='opaqueredirect'||[301,302,303,307,308,401,403].includes(response.status))throw new Error('auth');
  if(response.status===429)throw new Error('rate');
  if(!response.ok)throw new Error('HTTP error');
  if(!response.headers.get('content-type')?.includes('application/json'))throw new Error('auth');
  return normalizeStats(await response.json(),requested);
}
async function load(){
  if(signedOut)return;
  const selectedComparison=$('compare').value;
  const requested={from:$('from').value,to:$('to').value,version:$('version').value};
  if(!validateRange(requested.from,requested.to)){setStatus('invalidRange');return;}
  controller?.abort();const current=new AbortController();controller=current;
  clearPrivate();setVersions([],requested.version);$('auth').hidden=true;setStatus('loading');
  $('refresh').disabled=true;
  try{
    const normalized=await requestStats(requested,current.signal);
    if(current!==controller||signedOut)return;
    data=normalized;
    setVersions(data.versions,requested.version);setComparisons(data.versions,selectedComparison);
    if(selectedComparison!=='none'){
      const covered=data.earliestDay&&data.range.from>=data.earliestDay;
      const previous=!covered?null:selectedComparison==='previous'?previousRange(data.range,data.earliestDay):selectedComparison.startsWith('version:')&&data.versions.includes(selectedComparison.slice(8))?{...requested,version:selectedComparison.slice(8)}:null;
      if(previous){try{const reference=await requestStats({...previous,version:previous.version??requested.version},current.signal);if(current!==controller||signedOut)return;comparison=reference;}catch(error){if(current!==controller||signedOut||error.name==='AbortError')return;if(error.message==='auth')throw error;comparisonUnavailable=true;}}
      else comparisonUnavailable=true;
    }
    if(current!==controller||signedOut)return;
    updatedAt=new Date();$('dashboard').hidden=false;setStatus(data.earliestDay&&requested.from<data.earliestDay?'partialCoverage':'loaded');render();
  }catch(error){if(current!==controller||signedOut||error.name==='AbortError')return;if(error.message==='auth'){showAuth();return;}clearPrivate();setVersions([],requested.version);setStatus(error.message==='rate'?'rateLimited':'failed');}
  finally{if(current===controller)$('refresh').disabled=false;}
}
function card(metric,value,note,reference=null,empty=t('unavailable')){
  const el=node('article',null,'card');
  el.append(node('h2',t(metric)),node('p',value===null?empty:format(value,metric),'number'+(value===null?' unavailable':'')),node('p',note,'note'));
  if(reference!==null&&value!==null){
    const delta=growth(value,reference);
    el.append(node('p',t('comparisonValue')+': '+format(reference,metric)+(delta===null?'':' · '+new Intl.NumberFormat(locale,{signDisplay:'always',maximumFractionDigits:1}).format(delta)+' %'),'note'));
  }
  return el;
}
function githubNote(){
  const split=data.githubInstallers!==null&&data.githubPortables!==null?' '+t('installers')+': '+format(data.githubInstallers,'opens')+' · '+t('portables')+': '+format(data.githubPortables,'opens')+'.':'';
  return t('githubNote')+split+(data.githubStale?' '+t('githubStale'):'')+(data.githubObservedAt?' '+t('observedAt')+': '+new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(new Date(data.githubObservedAt))+' UTC.':'');
}
function renderCards(){
  $('cards').replaceChildren(...labels[tab].map(metric=>{
    if(metric==='activeInstallations'){
      // Mes natural: solo si el periodo lo cubre desde su primer día (si no, sería una cifra parcial).
      const month=[...data.activeMonths].reverse().find(m=>m.complete&&(m.value!==null||m.suppressed));
      const monthlyNote=month?' · '+t('activeMonth')+' '+month.month+': '+(month.suppressed?emptyLabel(true):format(month.value,'opens')):'';
      return card(metric,data.activeInstallations,t('activeNote')+monthlyNote,comparison?.activeInstallations??null,emptyLabel(metricSuppressed(data,metric)));
    }
    if(metric==='githubDownloads')return card(metric,data.githubDownloads,githubNote());
    const category=METRICS[metric].length>1;
    const value=category?countTotal(data,metric):metricDisplayValue(data,metric,METRICS[metric][0]);
    const ref=comparison?(category?countTotal(comparison,metric):metricDisplayValue(comparison,metric,METRICS[metric][0])):null;
    const total=metric==='session_seconds'?data.metrics.find(r=>r.metric===metric&&r.key==='total'):null;
    const note=t(metric==='session_seconds'?'sessionMeanNote':metric==='startup_ms'?'meanNote':metric==='new_installations'?'participationNote':metric==='unexpected_closes'?'uncleanNote':category?'categoryNote':'countNote');
    return card(metric,value,note+(total?.samples?' · '+t('sessionCount')+': '+format(total.samples,'opens'):''),ref,emptyLabel(metricSuppressed(data,metric)));
  }));
  if(tab==='stability')$('cards').append(card('uncleanRate',uncleanRate(data),t('uncleanRateNote'),comparison?uncleanRate(comparison):null));
}
function renderBreakdowns(){
  $('breakdowns').replaceChildren(...breakdowns[tab].map(metric=>{
    const panel=node('section',null,'panel');panel.append(node('h2',t(metric)));
    if(isMean(metric))panel.append(node('p',t('meanNote'),'muted'));
    const entries=categoryValues(data,metric),observed=entries.filter(row=>row.value!==null);
    const maximum=Math.max(1,...observed.map(row=>row.value));
    if(!observed.length){panel.append(node('p',emptyLabel(metricSuppressed(data,metric)),'muted'));return panel;}
    for(const row of entries){
      const el=node('div',null,'breakdown-row');el.append(node('span',t(row.key)),node('strong',row.value===null?emptyLabel(metricSuppressed(data,metric,row.key)):format(row.value,metric)));
      if(Object.hasOwn(HISTOGRAM_EDGES,metric)&&row.value!==null){
        const source=data.metrics.find(r=>r.metric===metric&&r.key===row.key);
        const median=percentileRange(source,metric,.5),p95=percentileRange(source,metric,.95);
        const interval=r=>format(r.lower,metric)+' – '+format(r.upper,metric);
        el.append(node('p',median&&p95?t('median')+': '+interval(median)+' · '+t('p95')+': '+interval(p95):t('percentileInsufficient'),'muted'));
      }
      if(comparison){const ref=metricDisplayValue(comparison,metric,row.key),delta=growth(row.value,ref);if(ref!==null)el.append(node('p',t('comparisonValue')+': '+format(ref,metric)+(delta===null?'':' · '+new Intl.NumberFormat(locale,{signDisplay:'always',maximumFractionDigits:1}).format(delta)+' %'),'muted'));}
      if(row.value!==null){
        const meter=node('meter');meter.min=0;meter.max=maximum;meter.value=row.value;meter.setAttribute('aria-label',t(row.key));meter.setAttribute('aria-valuetext',format(row.value,metric));el.append(meter);
      }
      panel.append(el);
    }
    return panel;
  }));
}
function renderChartOptions(){
  const options=chartMetrics[tab].flatMap(metric=>(METRICS[metric]??['total']).map(key=>({value:metric+'|'+key,label:t(metric)+(key!=='total'?' · '+t(key):'')})));
  if(!options.length){$('chart-panel').hidden=true;return;}
  $('chart-panel').hidden=false;
  if(!options.some(option=>option.value===chartChoice)){chartChoice=options[0].value;selectedDay=null;}
  $('chart-metric').replaceChildren(...options.map(option=>new Option(option.label,option.value)));$('chart-metric').value=chartChoice;
  renderChart();
}
function renderChart(){
  const [metric,key]=chartChoice.split('|'),points=dailyPoints(data,metric,key),state=chartState(points);
  $('chart-state').textContent=t(state==='unavailable'?'noData':state)+' '+t('chartMissing');
  $('chart-caption').textContent=t(metric)+(key==='total'?'':' · '+t(key));
  const timeLabel=point=>point.day+(point.hour===undefined?'':' '+String(point.hour).padStart(2,'0')+':00');
  const pointLabel=point=>point.value===null?emptyLabel(point.suppressed):format(point.value,metric);
  $('chart-rows').replaceChildren(...points.map(point=>{
    const row=node('tr');row.append(node('th',timeLabel(point)),node('td',pointLabel(point)));row.firstChild.scope='row';return row;
  }));
  $('chart').replaceChildren();$('chart-detail').textContent='';
  if(state==='unavailable'||state==='dataSuppressed'||state==='insufficient')return;
  const maximum=Math.max(1,...points.map(point=>point.value??0));
  const grid=node('div',null,'chart-grid');
  function select(point,button){
    selectedDay=timeLabel(point);
    grid.querySelectorAll('button').forEach(el=>el.setAttribute('aria-pressed',String(el===button)));
    $('chart-detail').textContent=timeLabel(point)+' · '+pointLabel(point);
  }
  const NS='http://www.w3.org/2000/svg';
  points.forEach((point,index)=>{
    const button=node('button',null,'chart-point'+(point.value===null?' is-missing':''));
    button.type='button';button.setAttribute('aria-pressed','false');button.setAttribute('aria-label',timeLabel(point)+' · '+pointLabel(point));
    const svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 20 125');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','bar-svg');
    const rect=document.createElementNS(NS,'rect');const height=point.value===null?2:Math.max(2,point.value/maximum*120);
    rect.setAttribute('x','2');rect.setAttribute('y',String(124-height));rect.setAttribute('width','16');rect.setAttribute('height',String(height));rect.setAttribute('rx','2');rect.setAttribute('class','bar-rect');svg.append(rect);
    button.append(svg,node('span',index%Math.ceil(points.length/8)===0||index===points.length-1?(point.hour===undefined?point.day.slice(5):String(point.hour).padStart(2,'0')+'h'):'','chart-label'));
    button.addEventListener('click',()=>select(point,button));button.addEventListener('focus',()=>select(point,button));
    grid.append(button);
    if(selectedDay===timeLabel(point))select(point,button);
  });
  $('chart').append(grid);
}
function render(){
  if(!data)return;
  renderCards();renderChartOptions();renderBreakdowns();
  $('updated').textContent=updatedAt?t('updatedAt')+': '+new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'}).format(updatedAt):'';
  $('comparison-status').textContent=comparisonUnavailable?t('comparisonUnavailable'):comparison&&data.range.to===utcDay()?t('partialComparison'):'';
}
function setTab(next,focus=false){
  tab=next;selectedDay=null;
  document.querySelectorAll('[role=tab]').forEach(el=>{
    const selected=el.dataset.tab===tab;el.setAttribute('aria-selected',String(selected));el.tabIndex=selected?0:-1;if(selected&&focus)el.focus();
  });
  $('content').setAttribute('aria-labelledby','tab-'+tab);render();
}
document.querySelectorAll('[role=tab]').forEach(el=>{
  el.addEventListener('click',()=>setTab(el.dataset.tab));
  el.addEventListener('keydown',event=>{
    const tabs=Object.keys(labels),index=tabs.indexOf(tab);
    const next=event.key==='ArrowRight'?tabs[(index+1)%tabs.length]:event.key==='ArrowLeft'?tabs[(index+tabs.length-1)%tabs.length]:event.key==='Home'?tabs[0]:event.key==='End'?tabs.at(-1):null;
    if(next){event.preventDefault();setTab(next,true);}
  });
});
$('language').addEventListener('change',()=>{locale=$('language').value==='en'?'en':'es';applyLocale();});
$('period').addEventListener('change',setDates);
for(const id of ['from','to'])$(id).addEventListener('change',()=>{$('period').value='custom';});
$('filters').addEventListener('submit',event=>{event.preventDefault();load();});
$('refresh').addEventListener('click',load);
$('chart-metric').addEventListener('change',()=>{chartChoice=$('chart-metric').value;selectedDay=null;renderChart();});
$('login').addEventListener('click',()=>location.assign('/auth/login'));
$('logout').addEventListener('click',()=>{
  signedOut=true;controller?.abort();clearPrivate();$('auth').hidden=true;setStatus('loggingOut');
  location.assign('/auth/logout');
});
window.addEventListener('pagehide',()=>{controller?.abort();controller=null;clearPrivate();});
window.addEventListener('pageshow',event=>{if(event.persisted){if(signedOut)showAuth();else load();}});
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>{});
setDates();applyLocale();load();

