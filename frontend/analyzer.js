// SAME origin for API calls (server serves this file)
const SERVER = '';

// ---------- small helpers ----------
const byId = (id)=>document.getElementById(id);
const M_PER_MI = 1609.34;
const DAY_MS = 24 * 60 * 60 * 1000;

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const fmtMi = (n)=>`${Number(n||0).toFixed(1)} mi`;
const toLocalDate = (d)=>{ const t=new Date(d); return new Date(t.getFullYear(),t.getMonth(),t.getDate()); };
const addDays = (d,n)=>{ const x=new Date(d); x.setDate(x.getDate()+n); return x; };
const startOfWeek=(date, weekStartsOn=1)=>{ const d=toLocalDate(date); const day=d.getDay(); const diff=(day<weekStartsOn?7:0)+day-weekStartsOn; const r=new Date(d); r.setDate(d.getDate()-diff); return r; };
const fmtDate=(d)=>new Date(d).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
const fmtWeekday=(d)=>new Date(d).toLocaleDateString(undefined,{weekday:'short'});
const escapeHtml=(s='')=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const pacePerMi=(secs,mi)=>(!secs||!mi)?'':(()=>{const s=secs/mi;const m=Math.floor(s/60),c=Math.round(s%60).toString().padStart(2,'0');return `${m}:${c}/mi`;})();

function getFetchBtn(){ return byId('btnFetch') || byId('fetch'); }
function getTheme(){ return document.body.getAttribute('data-theme')||'light'; }
function initTheme(){
  const t = localStorage.getItem('mba:theme') || 'light';
  document.body.setAttribute('data-theme', t);
  const btn = byId('themeBtn');
  if(btn){
    btn.onclick=()=>{
      const cur=getTheme(); const nxt=cur==='dark'?'light':'dark';
      document.body.setAttribute('data-theme', nxt);
      localStorage.setItem('mba:theme', nxt);
      render(); // recolor chart
    };
  }
}

// ---------- remember accordion open/closed ----------
function persistDetails(id, defaultOpen=false){
  const el = document.getElementById(id);
  if(!el) return;
  const key = `mba:details:${id}`;
  const saved = localStorage.getItem(key);
  el.open = saved===null ? !!defaultOpen : (saved==='1');
  el.addEventListener('toggle', ()=>localStorage.setItem(key, el.open ? '1' : '0'));
}

// ---------- Local storage keys ----------
const LS = {
  MARATHONS:'mba:marathons',
  UPCOMING:'mba:upcoming',
  INCLUDE_CUR:'mba:includeCurrent',
  WEEK_MON:'mba:weekMon',
  SERIES_VIS:'mba:seriesVis',
};

// ---------- App state ----------
let activities=[];            // normalized [{id,date,miles,move_s,name,workout_type,description?}]
let marathons=[];             // [{id,name,date}]
let upcomingRace='';          // yyyy-mm-dd
let includeCurrent=true;
let weekStartsOn=1;           // 1=Mon
let seriesVis={};             // id->bool
let selected=null;            // {seriesId, weekIdx}
const actDetailCache=new Map();

// --- selected row styles (week comparison) ---
(function addSelectedRowStyles(){
  if (document.getElementById('weekRowSelStyle')) return;
  const s = document.createElement('style');
  s.id = 'weekRowSelStyle';
  s.textContent = `
    .cmp-row { border-radius: 8px; }
    .cmp-row.selected { background: rgba(59,130,246,0.12); } /* faint blue */
    .cmp-row:hover:not(.selected) { background: rgba(59,130,246,0.08); }
  `;
  document.head.appendChild(s);
})();

// ---------- IDB cache ----------
const DB='mba-db', STORE='kv';
function idb(){ return new Promise((res,rej)=>{ const r=indexedDB.open(DB,1); r.onupgradeneeded=()=>r.result.createObjectStore(STORE,{keyPath:'k'}); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); });}
async function idbGet(k){ try{ const d=await idb(); return await new Promise((res,rej)=>{ const t=d.transaction(STORE,'readonly').objectStore(STORE).get(k); t.onsuccess=()=>res(t.result||null); t.onerror=()=>rej(t.error);}); }catch{return null;} }
async function idbSet(k,v){ try{ const d=await idb(); return await new Promise((res,rej)=>{ const t=d.transaction(STORE,'readwrite').objectStore(STORE).put({k,v,t:Date.now()}); t.onsuccess=()=>res(true); t.onerror=()=>rej(t.error);}); }catch{return false;} }
const cacheKey=(a,b)=>`mba:idb:${a||'na'}:${b||'na'}`;
async function cacheGet(a,b){ const r=await idbGet(cacheKey(a,b)); if(!r) return null; if(Date.now()-r.t>6*3600e3) return null; byId('cacheNote')&& (byId('cacheNote').textContent='from cache'); return r.v; }
async function cachePut(a,b,v){ const ok=await idbSet(cacheKey(a,b),v); byId('cacheNote')&&(byId('cacheNote').textContent=ok?'cached ✓':'cache failed'); }

// ---------- persist inputs ----------
function saveInputs(){
  localStorage.setItem(LS.MARATHONS, JSON.stringify(marathons));
  localStorage.setItem(LS.UPCOMING, upcomingRace||'');
  localStorage.setItem(LS.INCLUDE_CUR, JSON.stringify(includeCurrent));
  localStorage.setItem(LS.WEEK_MON, JSON.stringify(weekStartsOn===1));
  localStorage.setItem(LS.SERIES_VIS, JSON.stringify(seriesVis));
}
function loadInputs(){
  try{ marathons=JSON.parse(localStorage.getItem(LS.MARATHONS)||'[]'); }catch{ marathons=[]; }
  upcomingRace=localStorage.getItem(LS.UPCOMING)||'';
  includeCurrent=JSON.parse(localStorage.getItem(LS.INCLUDE_CUR)||'true');
  weekStartsOn=(JSON.parse(localStorage.getItem(LS.WEEK_MON)||'true'))?1:0;
  try{ seriesVis=JSON.parse(localStorage.getItem(LS.SERIES_VIS)||'{}'); }catch{ seriesVis={}; }
  byId('upcoming')&&(byId('upcoming').value=upcomingRace);
  byId('includeCurrent')&&(byId('includeCurrent').checked=includeCurrent);
  byId('weekMonday')&&(byId('weekMonday').checked=(weekStartsOn===1));
  renderMarathonChips();
}
window.addEventListener('beforeunload', saveInputs);

// ---------- auth ----------
async function getStatus(){
  const r = await window.fetch(`${SERVER}/api/status`, {credentials:'include'});
  if(!r.ok) return {ok:false};
  return r.json();
}
function setAthletePill(status){
  const pill=byId('athlete'), link=byId('connectLink');
  if(!pill) return;
  if(status?.ok && status.athlete){
    pill.innerHTML=`Connected: ${[status.athlete.firstname,status.athlete.lastname].filter(Boolean).join(' ')} (${status.athlete.id})`;
    link && (link.style.display='none');
  }else{
    pill.textContent='not authed';
    link && (link.style.display='');
  }
}
async function initAuthStatus(){
  const link = byId('connectLink');
  if (link) link.href = `${location.origin}/auth/start`;

  async function refresh(){
    try { setAthletePill(await getStatus()); }
    catch { setAthletePill(null); }
  }

  if (location.hash === '#authed') {
    try { history.replaceState(null,'',location.pathname);}catch{}
    for (let i=0;i<10;i++){
      try { const s=await getStatus(); if(s?.ok){ setAthletePill(s); break; } } catch {}
      await new Promise(r=>setTimeout(r,300));
    }
  } else {
    await refresh();
  }

  window.addEventListener('hashchange',()=>{ if(location.hash==='#authed') refresh(); });
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden) refresh(); });
}

// ---------- robust activity date ----------
function activityLocalDate(a){
  if(a.start_date && typeof a.utc_offset==='number'){
    const t = new Date(a.start_date).getTime() + a.utc_offset*1000;
    const d = new Date(t); return new Date(d.getFullYear(),d.getMonth(),d.getDate());
  }
  if(a.start_date_local){
    const s = String(a.start_date_local).replace(/Z$/, '');
    const d = new Date(s);
    return new Date(d.getFullYear(),d.getMonth(),d.getDate());
  }
  return toLocalDate(a.start_date||Date.now());
}

// ---------- fetch + normalize ----------
function dedupeRaw(arr){
  const out=[], seen=new Set();
  for(const a of arr){
    const key = `id:${a.id}`;
    if(seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

async function fetchActivities(afterUnix, beforeUnix){
  const controller = new AbortController();
  const t = setTimeout(()=>controller.abort(new Error('Client timeout after 180s')), 180000);

  try{
    const cached = await cacheGet(afterUnix,beforeUnix);
    if (cached) return cached;

    const u = new URL(`${SERVER}/api/activities/all`, location.origin);
    if(afterUnix) u.searchParams.set('after', String(afterUnix));
    if(beforeUnix) u.searchParams.set('before', String(beforeUnix));

    const res = await window.fetch(u.toString(), {
      credentials:'include',
      signal: controller.signal,
      cache: 'no-store',
    });

    if(!res.ok){
      const text = await res.text().catch(()=> '');
      if (res.status === 401) throw new Error('Strava auth expired. Click “Connect Strava” again.');
      if (res.status === 429) throw new Error('Strava rate limit hit. Try a smaller date range or wait a minute.');
      throw new Error(`Server error ${res.status}: ${text.slice(0,200)}`);
    }
    const data = await res.json();
    await cachePut(afterUnix,beforeUnix,data);
    return data;
  }catch(e){
    if (e?.name === 'AbortError') throw new Error('Request timed out. Try a smaller date range or retry.');
    throw e;
  }finally{
    clearTimeout(t);
  }
}

function normalizeRuns(arr){
  return dedupeRaw(arr)
    .filter(a=>String(a.type)==='Run')
    .map(a=>({
      id:a.id, date:activityLocalDate(a),
      miles:(Number(a.distance)||0)/M_PER_MI, move_s:Number(a.moving_time)||0,
      name:a.name||'', workout_type:a.workout_type??null,
      description: a.description || ''
    }))
    .sort((a,b)=>a.date-b.date);
}

// ---------- activity persistence + merge ----------
const ACTS_KEY = 'mba:activities:v1';

function mergeActivities(current, incoming){
  const byId = new Map();
  (current||[]).forEach(a=>byId.set(String(a.id), a));
  (incoming||[]).forEach(a=>byId.set(String(a.id), a));
  return [...byId.values()].sort((a,b)=>a.date - b.date);
}

async function persistActivities(){
  try { await idbSet(ACTS_KEY, activities); } catch {}
}

async function loadPersistedActivities(){
  try {
    const rec = await idbGet(ACTS_KEY);
    if (rec && rec.v && Array.isArray(rec.v)) {
      activities = rec.v.map(a=>({...a, date: toLocalDate(a.date)}))
                       .sort((a,b)=>a.date-b.date);
    }
  } catch {}
}

// ---------- DST-safe week indexing ----------
function weekIndexFrom(windowStartLocal, weekStartLocal) {
  const a = Date.UTC(windowStartLocal.getFullYear(),windowStartLocal.getMonth(),windowStartLocal.getDate());
  const b = Date.UTC(weekStartLocal.getFullYear(),weekStartLocal.getMonth(),weekStartLocal.getDate());
  return 1 + Math.floor((b - a) / (7 * DAY_MS));
}

// ---------- build 16-week series ----------
function buildSeries(){
  const all=[];
  const make = (raceDate, id, name, isCurrent=false)=>{
    const base = addDays(startOfWeek(raceDate, weekStartsOn), -15*7);
    const buckets=new Map(), guards=new Map();
    for(let i=1;i<=16;i++){ buckets.set(i,[]); guards.set(i,new Set()); }

    for(const a of activities){
      const wkStart = startOfWeek(a.date, weekStartsOn);
      const idx = weekIndexFrom(base, wkStart);
      if(idx>=1&&idx<=16){
        const g=guards.get(idx);
        if(!g.has(a.id)){ g.add(a.id); buckets.get(idx).push(a); }
      }
    }

    const data=[];
    for(let i=1;i<=16;i++){
      const acts=buckets.get(i)||[];
      const mi=acts.reduce((s,x)=>s+x.miles,0);
      data.push({week:i,miles:Number(mi.toFixed(1)),acts});
    }
    all.push({id,name,date:raceDate,isCurrent,data});
  };

  marathons.forEach(m=>make(toLocalDate(m.date), m.id, m.name, false));
  if(includeCurrent && upcomingRace) make(toLocalDate(upcomingRace), '__current__','Current Build', true);

  return all;
}

// ---------- colors ----------
const RACE_COLORS=['#2563eb','#16a34a','#ef4444','#7c3aed','#f97316','#eab308'];
function colorForSeries(s,idx){ return s.isCurrent ? (getTheme()==='dark'?'#fff':'#000') : (RACE_COLORS[idx]||'#0ea5e9'); }

// ---------- tooltip infra ----------
let tipEl=null; function tip(){ if(!tipEl){ tipEl=document.createElement('div'); tipEl.className='tooltip'; document.body.appendChild(tipEl);} return tipEl; }
function moveTip(ev){ const t=tip(); const pad=12; t.style.left=(ev.clientX+pad)+'px'; t.style.top=(ev.clientY+pad)+'px'; }
function hideTip(){ if(tipEl) tipEl.style.display='none'; }

// ---------- detect key workout tags ----------
function detectTag(a){
  const text = ((a.name || '') + ' ' + (a.description || '')).toLowerCase();

  if (a.workout_type === 1 || /\brace\b|time trial|\btt\b/.test(text)) return 'Race';
  if (a.workout_type === 2 || a.miles >= 16 || /long run/.test(text)) return 'Long Run';
  if (a.workout_type === 3 || a._workout_inferred === true || a.workout === true) return 'Workout';
  return '';
}

const mode=(arr)=>{ const m=new Map(); let best=null,bn=0; for(const x of arr){ const n=(m.get(x)||0)+1; m.set(x,n); if(n>bn){bn=n; best=x;} } return best; };

// ---------- Activity detail (for rich hovers) ----------
async function getActivityDetail(id){
  if(actDetailCache.has(id)) return actDetailCache.get(id);
  const r=await window.fetch(`${SERVER}/api/activities/${encodeURIComponent(id)}`, {credentials:'include'});
  if(!r.ok) return null; const j=await r.json(); actDetailCache.set(id,j); return j;
}
async function showActivityTooltip(ev,a){
  const t=tip(); t.style.display='block'; moveTip(ev);
  const d=await getActivityDetail(a.id);
  const desc = (d?.description || a.description) ? `<div style="margin-top:6px">${escapeHtml(d?.description || a.description)}</div>` : '';
  const pace = pacePerMi(d?.moving_time||a.move_s, a.miles);
  const src = (a.id && String(a.id).startsWith('xml_')) ? ' · manual' : '';
  t.innerHTML=`<div style="font-weight:600">${escapeHtml(d?.name||a.name||'Run')}</div><div class="small">${fmtDate(a.date)} · ${a.miles.toFixed(2)} mi ${pace? '· '+pace:''}${src}</div>${desc}`;
}

// ---------- chart (responsive + selection; no hover-dimming) ----------
function renderChart(series){
  const svg=byId('chartSvg'); if(!svg) return;
  const w=svg.clientWidth||900, h=svg.clientHeight||360;
  svg.setAttribute('viewBox',`0 0 ${w} ${h}`); svg.innerHTML='';
  const m={l:46,r:16,t:16,b:28}, iw=w-m.l-m.r, ih=h-m.t-m.b;
  const weeks=[...Array(16)].map((_,i)=>i+1);
  const maxMi=Math.max(10,...series.flatMap(s=>s.data.map(d=>d.miles)));
  const x=(wk)=>m.l+((wk-1)*iw/15), y=(mi)=>m.t+(ih-(mi/maxMi)*ih);

  // grid + axis
  for(let i=0;i<=15;i++){ const xx=m.l+(i*iw/15); svg.insertAdjacentHTML('beforeend',`<line x1="${xx}" y1="${m.t}" x2="${xx}" y2="${m.t+ih}" stroke="${getTheme()==='dark'?'#1f2a44':'#e5e7eb'}"/>`); }
  svg.insertAdjacentHTML('beforeend',`<line x1="${m.l}" y1="${m.t+ih}" x2="${m.l+iw}" y2="${m.t+ih}" stroke="${getTheme()==='dark'?'#9ca3af':'#334155'}"/>`);
  const steps=5; for(let i=0;i<=steps;i++){ const val=(i*maxMi/steps),yy=y(val); svg.insertAdjacentHTML('beforeend',`<text x="8" y="${yy+4}" font-size="11" fill="${getTheme()==='dark'?'#9ca3af':'#334155'}">${Math.round(val)}</text>`); }
  weeks.forEach(wk=>{ const xx=x(wk); svg.insertAdjacentHTML('beforeend',`<text x="${xx}" y="${h-8}" font-size="11" fill="${getTheme()==='dark'?'#9ca3af':'#334155'}" text-anchor="middle">W${wk}</text>`); });

  // current week marker + compute clamp
  const cur=series.find(s=>s.isCurrent);
  let currentWeekLimit = null;
  if(cur){
    const base=addDays(startOfWeek(cur.date, weekStartsOn),-15*7), today=startOfWeek(new Date(),weekStartsOn);
    const idx=1+Math.floor((Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()) - Date.UTC(base.getFullYear(),base.getMonth(),base.getDate()))/(7*DAY_MS));
    const clipped=clamp(idx,1,16);
    const xx=x(clipped);
    svg.insertAdjacentHTML('beforeend',`<line x1="${xx}" y1="${m.t}" x2="${xx}" y2="${m.t+ih}" stroke="var(--curline)" stroke-width="1.5" stroke-dasharray="4 4"/>`);
    svg.insertAdjacentHTML('beforeend',`<text x="${xx+6}" y="${m.t+12}" font-size="11" fill="var(--curline)">current week</text>`);
    currentWeekLimit = clipped;
  }

  const legend=byId('legend'); legend && (legend.innerHTML='');
  const visible = series.filter(s=>seriesVis[s.id]!==false);

  // lines + points (no hover-dimming)
  series.forEach((s,idx)=>{
    const color=colorForSeries(s,idx);
    const width = 2;
    const strokeDash=s.isCurrent?' stroke-dasharray="6 4" ':'';

    // Clip current build to current week
    const visibleData = (s.isCurrent && currentWeekLimit) ? s.data.filter(d=>d.week <= currentWeekLimit) : s.data;
    const pts=visibleData.map(d=>`${x(d.week)},${y(d.miles)}`).join(' ');

    if(seriesVis[s.id]!==false){
      svg.insertAdjacentHTML('beforeend',`<polyline class="series" data-series="${escapeHtml(s.id)}" fill="none" stroke="${color}" stroke-width="${width}"${strokeDash} points="${pts}"></polyline>`);
      visibleData.forEach(d=>{
        const cx=x(d.week), cy=y(d.miles);
        svg.insertAdjacentHTML('beforeend',`<circle class="hit" cx="${cx}" cy="${cy}" r="10" fill="transparent" data-series="${escapeHtml(s.id)}" data-week="${d.week}"></circle>`);
        svg.insertAdjacentHTML('beforeend',`<circle class="pt" cx="${cx}" cy="${cy}" r="3.5" fill="${color}" data-series="${escapeHtml(s.id)}" data-week="${d.week}" data-mi="${d.miles}"></circle>`);
      });
    }
  });

  // LEGEND (sorted: current first, then date desc)
  if(legend){
    const orderedLegend=[...series].sort((a,b)=>{
      if (a.isCurrent && !b.isCurrent) return -1;
      if (!a.isCurrent && b.isCurrent) return 1;
      return b.date - a.date;
    });
    orderedLegend.forEach((s)=>{
      const origIdx = series.indexOf(s);
      const color=colorForSeries(s,origIdx);
      const checked = seriesVis[s.id]!==false ? 'checked':'';
      const lbl=document.createElement('label');
      lbl.setAttribute('data-row', s.id);
      const dot=`<span class="series-dot" style="background:${color};${s.isCurrent?'border:1px dashed #666;':''}"></span>`;
      lbl.innerHTML=`<input type="checkbox" data-series="${s.id}" ${checked}/> ${dot}${escapeHtml(s.name)} (${fmtDate(s.date)})`;
      legend.appendChild(lbl);
    });

    legend.querySelectorAll('input[type="checkbox"]').forEach(chk=>{
      chk.onchange=()=>{ seriesVis[chk.dataset.series]=chk.checked; saveInputs(); selected=null; render(); };
    });
  }

  // tooltip + selection
  const t=tip();
  svg.querySelectorAll('circle.pt, circle.hit').forEach(node=>{
    const isHit = node.classList.contains('hit');
    const which = ()=>{
      const sid=node.getAttribute('data-series'), wk=Number(node.getAttribute('data-week'));
      const s=series.find(z=>z.id===sid), d=s?.data[wk-1]; return {s,d,wk,sid};
    };
    if(!isHit){
      node.addEventListener('mouseenter',ev=>{
        const {s,d,wk}=which(ev); if(!s||!d) return;
        const tags=d.acts.map(a=>detectTag(a)).filter(Boolean);
        t.style.display='block'; moveTip(ev);
        t.innerHTML=`<div style="font-weight:600">${escapeHtml(s.name)} · Week ${wk}</div><div class="small">${fmtMi(d.miles)}${tags.length?' · '+tags.join(', '):''}</div>`;
      });
      node.addEventListener('mousemove',moveTip);
      node.addEventListener('mouseleave',()=>t.style.display='none');
    }
    node.addEventListener('click',()=>{
      const {sid,wk}=which();
      selected={seriesId:sid, weekIdx:wk};
      render(); // rebuild fully to avoid stale-series issues
      byId('compareCard')?.scrollIntoView({behavior:'smooth',block:'start'});
    });
  });

  function drawRing(){
    svg.querySelectorAll('circle.selring').forEach(n=>n.remove());
    if(!selected) return; const s=series.find(z=>z.id===selected.seriesId); if(!s) return;
    // respect current build clipping
    const maxW = (s.isCurrent && currentWeekLimit) ? currentWeekLimit : 16;
    const wk = Math.min(selected.weekIdx, maxW);
    const d=s.data[wk-1]; if(!d) return;
    const cx=x(d.week), cy=y(d.miles);
    svg.insertAdjacentHTML('beforeend',`<circle class="selring" cx="${cx}" cy="${cy}" r="6.5" fill="none" stroke="${colorForSeries(s,series.indexOf(s))}" stroke-width="2.2"></circle>`);
  }
  drawRing();

  // click empty plot to select week on first visible series
  svg.onclick=(ev)=>{
    if(ev.target.classList.contains('pt') || ev.target.classList.contains('hit')) return;
    const rect=svg.getBoundingClientRect(), rx=ev.clientX-rect.left;
    const first = visible[0] || series[0]; if(!first) return;
    const weekGuess = clamp(Math.round(1 + (rx - 46) * 15 / (w-46-16)), 1, 16);
    selected={seriesId:first.id, weekIdx:weekGuess};
    render(); // full rebuild
  };
}

// ---------- comparison + inspector ----------
function renderCompareAndInspector(series){
  if(!selected){ byId('compareCard').style.display='none'; byId('inspectorCard').style.display='none'; return; }
  const s=series.find(x=>x.id===selected.seriesId), dp=s?.data?.[selected.weekIdx-1];
  if(!s||!dp){ byId('compareCard').style.display='none'; byId('inspectorCard').style.display='none'; return; }

  const container=byId('weekCompare'); container.innerHTML='';
  const weekIdx=selected.weekIdx;
  container.insertAdjacentHTML('beforeend',`<div style="margin-bottom:10px;font-weight:600">Week ${weekIdx} comparison</div>`);

  // averages (exclude current build)
  const comparable=series.filter(x=>!x.isCurrent);
  const vals=comparable.map(x=>x.data[weekIdx-1]?.miles||0);
  const avg=vals.length?(vals.reduce((a,b)=>a+b,0)/vals.length):0;

  const histKeys = comparable.flatMap(x=>x.data[weekIdx-1]?.acts||[]).map(a=>detectTag(a)).filter(Boolean);
  const suggestion = mode(histKeys) || '—';

  container.insertAdjacentHTML('beforeend',`
    <div class="muted" style="margin:4px 0 10px">
      Suggested focus (from past builds): <strong>${escapeHtml(suggestion)}</strong> ·
      Average mileage (past only): <strong>${fmtMi(avg)}</strong>
    </div>
  `);

  const ordered = [...series].sort((a,b)=>{
    if (a.isCurrent && !b.isCurrent) return -1;
    if (!a.isCurrent && b.isCurrent) return 1;
    return b.date - a.date;
  });

  const grid='display:grid;grid-template-columns:1.9fr .8fr 3fr;gap:10px;align-items:center;';
  container.insertAdjacentHTML('beforeend',`<div style="${grid};font-weight:600;margin-top:6px;border-bottom:1px dashed var(--border);padding-bottom:4px"><div>Build</div><div>Miles</div><div>Key workouts</div></div>`);

  ordered.forEach((cs)=>{
    if(seriesVis[cs.id]===false) return;
    const acts=cs.data[weekIdx-1]?.acts||[];
    const keys=acts.map(a=>({a,tag:detectTag(a)})).filter(x=>x.tag);
    const origIdx = series.indexOf(cs);
    const color=colorForSeries(cs,origIdx);
    const miles=cs.data[weekIdx-1]?.miles||0;
    const delta = miles - avg;
    const badge = isFinite(delta) ? `<span class="chip" style="margin-left:6px">${delta>=0?'+':''}${delta.toFixed(1)}</span>` : '';

    const row=document.createElement('div'); row.setAttribute('style',`${grid};padding:6px 0`);
    row.innerHTML=`<div><span style="display:inline-flex;align-items:center;gap:8px"><span class="series-dot" style="background:${color}"></span>${escapeHtml(cs.name)} <span class="small">(${fmtDate(cs.date)})</span></span></div><div>${fmtMi(miles)} ${badge}</div><div class="chips"></div>`;

    row.classList.add('cmp-row');
    if (selected && selected.seriesId === cs.id) row.classList.add('selected');
    row.style.cursor = 'pointer';
    row.addEventListener('click', ()=>{
      selected = { seriesId: cs.id, weekIdx };
      render(); // rebuild full state (fix for zeroing bug)
    });

    const chips=row.querySelector('.chips');
    if(keys.length===0){ chips.innerHTML='<span class="small">—</span>'; }
    else{
      keys.forEach(({a,tag})=>{
        const c=document.createElement('span'); c.className='chip'; c.style.cursor='pointer';
        let label='';
        if(tag==='Long Run'){
          const p = pacePerMi(a.move_s, a.miles);
          label = `${a.miles.toFixed(1)} mi${p? ' · '+p:''}`;
        }else{
          const title = (a.name||'Run').trim();
          label = title.length>80 ? (title.slice(0,77)+'…') : title;
        }
        c.textContent = label;

        c.onmouseenter=(ev)=>showActivityTooltip(ev,a);
        c.onmousemove=moveTip; 
        c.onmouseleave=()=>tip().style.display='none';
        c.onclick=(ev)=>{ ev.stopPropagation(); window.open(`https://www.strava.com/activities/${a.id}`,'_blank'); };
        chips.appendChild(c);
      });
    }
    container.appendChild(row);
  });
  byId('compareCard').style.display='block';

  // inspector grid (compact)
  const start = addDays(addDays(startOfWeek(s.date,weekStartsOn), -15*7 + (weekIdx-1)*7),0);
  const days = Array.from({length:7},(_,i)=>addDays(start,i));
  const gridEl = byId('weekGrid'); gridEl.innerHTML='';

  days.forEach(d=>{
    const items = dp.acts.filter(a => +toLocalDate(a.date) === +toLocalDate(d));
    const mi = items.reduce((sum,a)=>sum+a.miles,0);

    const card = document.createElement('div'); 
    card.className = 'dayCard';

    const dow = d.toLocaleDateString(undefined,{weekday:'short'});
    const dowDot = /\.$/.test(dow) ? dow : (dow + '.');

    card.innerHTML = `
      <div class="rowDayHeader">
        <div class="dow">${dowDot}</div>
        <div class="totalMi">${fmtMi(mi)}</div>
      </div>
      <div class="items"></div>
      <div class="small dateTiny">${fmtDate(d)}</div>
    `;

    const itemsDiv = card.querySelector('.items');

    if(items.length===0){
      itemsDiv.innerHTML = '<span class="small">Rest / cross-train</span>';
    }else{
      items.forEach(a=>{
        const p = pacePerMi(a.move_s, a.miles);
        const pill = document.createElement('div');
        pill.className = 'runPill';
        pill.innerHTML = `
          <div class="title">${escapeHtml(a.name || 'Run')}</div>
          <div class="meta">${a.miles.toFixed(2)} mi${p ? ' · ' + p : ''}</div>
        `;
        pill.onmouseenter = (ev)=>showActivityTooltip(ev,a);
        pill.onmousemove  = moveTip;
        pill.onmouseleave = ()=>tip().style.display='none';
        pill.onclick = ()=>window.open(`https://www.strava.com/activities/${a.id}`,'_blank');
        itemsDiv.appendChild(pill);
      });
    }

    gridEl.appendChild(card);
  });

  byId('inspectorTitle').textContent=`Week ${weekIdx} · ${s.name} (${fmtDate(s.date)})`;
  byId('inspectorCard').style.display='block';
}

// ---------- marathon chips ----------
function renderMarathonChips(){
  const wrap=byId('marathonChips'); if(!wrap) return; wrap.innerHTML='';
  marathons.forEach(m=>{
    const el=document.createElement('span'); el.className='chip';
    el.innerHTML=`<strong>${escapeHtml(m.name)}</strong><span class="small">${fmtDate(m.date)}</span> <span class="x" title="Remove">✕</span>`;
    el.querySelector('.x').onclick=()=>{ marathons=marathons.filter(x=>x.id!==m.id); delete seriesVis[m.id]; saveInputs(); renderMarathonChips(); selected=null; render(); };
    wrap.appendChild(el);
  });
}

// ---------- default selection ----------
function defaultSelect(series){
  const cur=series.find(s=>s.isCurrent); if(!cur) return false;
  const base=addDays(startOfWeek(cur.date,weekStartsOn),-15*7), today=startOfWeek(new Date(),weekStartsOn);
  const idx=clamp(1+Math.floor((Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()) - Date.UTC(base.getFullYear(),base.getMonth(),base.getDate()))/(7*DAY_MS)),1,16);
  selected={seriesId:cur.id, weekIdx:idx}; return true;
}

// ---------- render ----------
function render(){
  const series=buildSeries();
  renderChart(series);
  if(!selected) defaultSelect(series);
  if(selected) renderCompareAndInspector(series);
  else { byId('compareCard')&&(byId('compareCard').style.display='none'); byId('inspectorCard')&&(byId('inspectorCard').style.display='none'); }
}

// ---------- UI wiring ----------
function setFetchLoading(isLoading,text){
  const btn=getFetchBtn(); if(!btn) return;
  if(isLoading){
    btn.disabled=true; btn.setAttribute('aria-busy','true');
    if(!btn.dataset.origText) btn.dataset.origText=btn.textContent;
    btn.innerHTML=`<span class="spinner"></span><span style="margin-left:8px">${text||'Fetching…'}</span>`;
  }else{
    btn.disabled=false; btn.removeAttribute('aria-busy');
    btn.innerHTML=btn.dataset.origText||'Fetch from Strava';
  }
}
function toUnix(dateStr){ if(!dateStr) return undefined; return Math.floor(new Date(dateStr+'T00:00:00').getTime()/1000); }

async function main(){
  initTheme();
  persistDetails('setupAcc', false);
  await initAuthStatus();
  await loadPersistedActivities(); // restore saved activities
  loadInputs();

  const check=byId('check');
  check && (check.onclick=async()=>{ try{ const s=await getStatus(); setAthletePill(s); alert(s.ok?'Authed ✓':'Not authed'); }catch(e){ alert('Status error: '+(e.message||e)); } });

  byId('includeCurrent') && (byId('includeCurrent').onchange=(e)=>{ includeCurrent=e.target.checked; saveInputs(); selected=null; render(); });
  byId('weekMonday') && (byId('weekMonday').onchange=(e)=>{ weekStartsOn=e.target.checked?1:0; saveInputs(); selected=null; render(); });
  byId('upcoming') && (byId('upcoming').onchange=(e)=>{ upcomingRace=e.target.value; saveInputs(); selected=null; render(); });

  const addBtn=byId('addMarathon');
  addBtn && (addBtn.onclick=()=>{ const name=(byId('mName').value||'').trim(), date=(byId('mDate').value||'').trim(); if(!name||!date){ alert('Enter marathon name and date'); return; } const id=name+'_'+date; marathons.push({id,name,date}); seriesVis[id]=true; saveInputs(); renderMarathonChips(); selected=null; render(); byId('mName').value=''; byId('mDate').value=''; });

  const fetchBtn=getFetchBtn();
  if(fetchBtn){
    fetchBtn.style.cursor='pointer';
    fetchBtn.onclick=async()=>{
      try{
        setFetchLoading(true,'Fetching…');
        byId('cacheNote') && (byId('cacheNote').textContent='');

        const after=toUnix(byId('after')?.value), before=toUnix(byId('before')?.value);

        const st=await getStatus(); setAthletePill(st);
        if(!st.ok) throw new Error('Not connected to Strava. Click “Connect Strava” first.');

        const raw = await fetchActivities(after,before);
        const newActs = normalizeRuns(raw);
        activities = mergeActivities(activities, newActs); // merge, don't replace
        byId('count') && (byId('count').textContent=String(activities.length));
        byId('fetchMsg') && (byId('fetchMsg').textContent=`Loaded ${newActs.length} runs · Total ${activities.length}`);
        await persistActivities();
        selected=null; render();
      }catch(e){ console.error(e); alert(e.message||String(e)); }
      finally{ setFetchLoading(false); }
    };
  }

  render();
}

if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',()=>main().catch(e=>{console.error(e); alert('Init error: '+(e.message||e));}));
else main().catch(e=>{console.error(e); alert('Init error: '+(e.message||e));});

/* ====== SAFE XML IMPORT MODULE (RunningAHEAD Events + Courses fallback) ====== */
(function XML_IMPORT_MODULE(){
  try{
    const xml_km_to_mi = 0.621371;
    const xml_m_per_mi = 1609.34;

    function xml_readFileText(file){
      return new Promise((res,rej)=>{
        const fr=new FileReader();
        fr.onload=()=>res(String(fr.result||'')); fr.onerror=rej; fr.readAsText(file);
      });
    }
    function xml_parseRANameToDate(name){
      if(!name) return null;
      const s=String(name).trim().replace(/_/g,'/').replace(/-/g,'/');
      const m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
      if(!m){ const d=new Date(s); return isNaN(+d)?null:d; }
      let [_,mm,dd,yy]=m; mm=+mm; dd=+dd;
      let yyyy=+yy; if(yy.length===2) yyyy=(yyyy>=70?1900+yyyy:2000+yyyy);
      const d=new Date(yyyy,mm-1,dd); return isNaN(+d)?null:d;
    }

    // Parse Events (preferred) with distance, duration, notes. Fallback Courses if none.
    function xml_parseRuns(text){
      const doc = new DOMParser().parseFromString(text, 'text/xml');
      const runs = [];

      const events = [...doc.querySelectorAll('Event')];
      const parseHMS = (s) => {
        const parts = String(s || '').trim().split(':').map(Number);
        if (parts.some(n => Number.isNaN(n))) return null;
        if (parts.length === 3) return parts[0]*3600 + parts[1]*60 + parts[2];
        if (parts.length === 2) return parts[0]*60 + parts[1];
        return null;
      };

      for (const e of events) {
        const typeName = (e.getAttribute('typeName') || '').toLowerCase();
        const typeCode = String(e.getAttribute('type') || '');
        if (!(typeName.includes('run') || typeCode === '10')) continue;

        const distEl = e.querySelector(':scope > Distance'); if (!distEl) continue;
        let miles = parseFloat(distEl.textContent || 'NaN'); if (!isFinite(miles) || miles <= 0) continue;
        const unit = (distEl.getAttribute('unit') || '').toLowerCase();
        if (unit.startsWith('km') || unit === 'kilometer' || unit === 'kilometre') miles *= xml_km_to_mi;
        else if (unit === 'm' || unit.startsWith('meter')) miles /= xml_m_per_mi;

        const t = e.getAttribute('time') || '';
        const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) continue;
        const d = new Date(+m[1], +m[2]-1, +m[3]);

        const durEl = e.querySelector(':scope > Duration');
        let seconds = null;
        if (durEl) {
          const secAttr = parseFloat(durEl.getAttribute('seconds') || 'NaN');
          if (isFinite(secAttr)) seconds = secAttr;
          else seconds = parseHMS(durEl.textContent || '');
        }

        const notes = (e.querySelector(':scope > Notes')?.textContent || '').trim();

        runs.push({ date: d, miles, seconds, name: 'Manual (XML)', notes });
      }

      if (runs.length === 0) {
        const courses = [...doc.querySelectorAll('CourseCollection > Course')];
        for (const c of courses) {
          const name = c.querySelector(':scope > Name')?.textContent?.trim() || '';
          const dd = c.querySelector(':scope > DefaultDistance');
          if (!dd) continue;
          let miles = parseFloat(dd.textContent || 'NaN'); if (!isFinite(miles) || miles <= 0) continue;
          const unit = (dd.getAttribute('unit') || 'mile').toLowerCase();
          if (unit.startsWith('km') || unit === 'kilometer' || unit === 'kilometre') miles *= xml_km_to_mi;
          else if (unit.startsWith('meter') || unit === 'm') miles /= xml_m_per_mi;

          const dateFromName = xml_parseRANameToDate(name);
          if (!dateFromName) continue;

          runs.push({ date: dateFromName, miles, seconds: null, name: name || 'Manual (XML)', notes: '' });
        }
      }

      runs.sort((a,b)=>a.date - b.date);
      console.log('[XML] Events parsed:', events.length, 'valid run events:', runs.length);
      return runs;
    }

    function xml_ymdLocal(d){ return new Date(d.getFullYear(),d.getMonth(),d.getDate()).toISOString().slice(0,10); }

    function xml_windowFilter(runs, raceDate, weeksBack){
      const end = toLocalDate(raceDate);
      const start = addDays(end, -weeksBack*7);
      return runs.filter(r => r.date>=start && r.date<=end);
    }

    function xml_dedupe(importRuns, existingActs){
      const byDay=new Map();
      for(const a of existingActs||[]){
        const d=toLocalDate(a.date);
        const key=xml_ymdLocal(d);
        const arr=byDay.get(key)||[];
        arr.push({miles:+a.miles||0});
        byDay.set(key,arr);
      }
      const close=(a,b)=>Math.abs((a||0)-(b||0))<=0.5; // ±0.5mi
      return importRuns.filter(r=>{
        const k=xml_ymdLocal(r.date);
        const same=byDay.get(k)||[];
        return !same.some(x=>close(x.miles,r.miles));
      });
    }

    function xml_toNormalized(run){
      const d=toLocalDate(run.date);
      return {
        id:`xml_${xml_ymdLocal(d)}_${(run.miles||0).toFixed(2)}`,
        date:d,
        miles:+run.miles||0,
        move_s: isFinite(run.seconds) ? Math.round(run.seconds) : 0, // pace
        name:run.name||'Manual (XML)',
        description: run.notes || '',
        workout_type:null
      };
    }

    async function xml_importForBuild(file, raceId, weeksBack){
      if(!file) throw new Error('No file selected');

      const _marathons = Array.isArray(marathons) ? marathons : [];
      const _upcoming  = upcomingRace || '';

      let race=_marathons.find(m=>m.id===raceId);
      if(!race && raceId==='__current__' && _upcoming){
        race={id:'__current__', name:'Current Build', date:_upcoming};
      }
      if(!race) throw new Error('Race not found');

      const text = await xml_readFileText(file);
      const parsed = xml_parseRuns(text);
      console.log('[XML] Parsed total runs:', parsed.length);

      const wb = Math.max(1, Math.min(40, Number(weeksBack||16)));
      const inWin = xml_windowFilter(parsed, race.date, wb);
      console.log('[XML] In window:', inWin.length, 'Race:', fmtDate(race.date), 'Weeks back:', wb);

      const existing = Array.isArray(activities) ? activities : [];
      const unique = xml_dedupe(inWin, existing);
      console.log('[XML] After dedupe vs existing:', unique.length);

      if(unique.length===0) return {added:0,total:existing.length};

      if(Array.isArray(activities)){
        activities = mergeActivities(activities, unique.map(xml_toNormalized));
      }

      if(typeof selected!=='undefined') selected={seriesId: race.id, weekIdx:16};
      if(typeof render==='function') render();

      if (typeof persistActivities === 'function') { try { await persistActivities(); } catch {} }

      return {added: unique.length, total: (Array.isArray(activities)?activities.length:NaN)};
    }

    function xml_mountButton(){
      try{
        const anchor = getFetchBtn && getFetchBtn();
        if(!anchor || !anchor.parentNode) return;

        if(document.getElementById('btnImportXml')) return;

        const importBtn=document.createElement('button');
        importBtn.id='btnImportXml';
        importBtn.className='btn';
        importBtn.textContent='Import XML (build)';

        const fileInput=document.createElement('input');
        fileInput.type='file';
        fileInput.accept='.xml';
        fileInput.style.display='none';

        anchor.parentNode.insertBefore(importBtn, anchor.nextSibling);
        anchor.parentNode.insertBefore(fileInput, importBtn.nextSibling);

        importBtn.addEventListener('click', ()=> fileInput.click());

        fileInput.addEventListener('change', async (ev)=>{
          const file=ev.target.files && ev.target.files[0];
          if(!file) return;

          try{
            const opts=[];
            marathons.forEach((m,i)=>opts.push({id:m.id,label:`${i+1}. ${m.name} (${fmtDate(m.date)})`}));
            if(upcomingRace) opts.push({id:'__current__',label:`${opts.length+1}. Current Build (${fmtDate(upcomingRace)})`});
            if(opts.length===0){ alert('No races configured. Add a marathon first.'); fileInput.value=''; return; }

            const list=opts.map(o=>o.label).join('\n');
            const pick=prompt(`Import target (enter number):\n${list}\n\nOnly that race week and its build will be imported.`);
            const idx=Number(pick||'');
            if(!Number.isInteger(idx)||idx<1||idx>opts.length){ alert('Canceled.'); fileInput.value=''; return; }
            const raceId=opts[idx-1].id;

            const wbStr=prompt('How many weeks back from race day? (default 16)','16');
            const weeksBack=Math.max(1, Math.min(40, Number(wbStr||16)));

            setFetchLoading && setFetchLoading(true,'Importing XML…');
            const res=await xml_importForBuild(file, raceId, weeksBack);
            alert(`Imported ${res.added} activities into that build window.`);
          }catch(e){
            console.error(e);
            alert(e.message||'XML import failed.');
          }finally{
            setFetchLoading && setFetchLoading(false);
            fileInput.value='';
          }
        });
      }catch(e){
        console.warn('XML import mount skipped:', e);
      }
    }

    if(document.readyState==='loading'){
      document.addEventListener('DOMContentLoaded', xml_mountButton, {once:true});
    }else{
      xml_mountButton();
    }
  }catch(e){
    console.warn('XML module init failed:', e);
  }
})();

/* ====== RUNNING WORKOUT INFERENCE (DROP-IN v2) ======
   Paste at the very bottom of frontend/analyzer.js
   It annotates your global `activities` IN PLACE and works with your `render()` flow.
*/
(() => {
  // --- keyword banks (running only) ---
  const STRUCTURE = [
    "interval","intervals","repeat","repeats","rep","reps",
    "fartlek","tempo","progression","strides","drills",
    "pickup","pickups","hill","hills","hill reps","hill repeats","hill sprints",
    "sprint","sprints",
    "warmup","cooldown","cool-down","session","workout"
  ];
  const PACE = [
    "mp","marathon pace","hmp","half marathon pace","10k pace","5k pace",
    "threshold","t-pace","t pace","lt","lactate threshold",
    "vo2","vo2max","v02","v02max",
    "easy","recovery","aerobic","anaerobic"
  ];
  const NEGATIONS = [
    "no workout","not a workout","skip workout","skipped workout",
    "rest day","restday","rest-day","off day","off-day"
  ];

  const STRUCTURED_SET_REGEXES = [
    /\b\d+\s*[x×]\s*\d+(\.\d+)?\s*(m|km|k|mi|mile|miles)?\b/i,
    /\b\d+\s*[x×]\s*\d+\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes)\b/i,
    /\b\d+\s*on\s*\/\s*\d+\s*off\b/i,
    /\b\d+\s*(mi|mile|miles|k|km)?\s*@\s*(mp|hmp|marathon pace|half marathon pace|tempo|threshold)\b/i
  ];
  const REP_DISTANCE_HINTS = /\b(200|300|400|600|800|1000|1k|1200|1600|mile|mi)\b/i;

  function scoreTextForRunWorkout(textRaw) {
    const text = (textRaw || "").toLowerCase();

    for (const n of NEGATIONS) if (text.includes(n)) return { score: 0, reasons: [`negation:${n}`] };

    let score = 0;
    const reasons = [];

    for (const rx of STRUCTURED_SET_REGEXES) {
      if (rx.test(text)) { score += 3; reasons.push("structured:set"); break; }
    }
    if (REP_DISTANCE_HINTS.test(text) && /\b\d+\s*[x×]\s*\d+/.test(text)) {
      score += 1; reasons.push("structured:rep-distance");
    }

    let bucketHits = 0;
    const buckets = [["structure", STRUCTURE], ["pace", PACE]];
    for (const [name, words] of buckets) {
      let hit = false;
      for (const w of words) { if (text.includes(w)) { hit = true; break; } }
      if (hit) { bucketHits++; reasons.push(`kw:${name}`); }
    }
    score += bucketHits;

    if (text.includes("workout") && (bucketHits > 0 || reasons.includes("structured:set"))) {
      score += 1; reasons.push("soft:workout-word");
    }

    return { score, reasons };
  }

  function inferRunWorkoutFlag(a) {
    const sport = (a?.sport_type || "").toLowerCase();
    if (sport && !/run/.test(sport)) return { derived: false, score: 0, reasons: [] };

    const text = `${a?.name || ""} ${a?.description || ""}`;
    const { score, reasons } = scoreTextForRunWorkout(text);

    const derived = reasons.includes("structured:set") || score >= 2;
    return { derived, score, reasons };
  }

  function annotateActivitiesInPlace(arr) {
    if (!Array.isArray(arr)) return arr;
    for (const a of arr) {
      const already = Boolean(a?.workout || a?.workout_type === 3 || a?.has_workout);
      const { derived, score, reasons } = inferRunWorkoutFlag(a);
      if (!already && derived) {
        a.workout = true;
        a._workout_inferred = true;
      }
      a._workout_score = score;
      a._workout_reasons = reasons;
    }
    return arr;
  }

  function patch() {
    if (typeof window.normalizeRuns === "function") {
      const _orig = window.normalizeRuns;
      window.normalizeRuns = function(...args) {
        const arr = _orig.apply(this, args);
        try { annotateActivitiesInPlace(arr); } catch {}
        return arr;
      };
    }

    if (typeof window.render === "function") {
      const _origRender = window.render;
      window.render = function(...args) {
        try {
          if (Array.isArray(window.activities)) annotateActivitiesInPlace(window.activities);
        } catch {}
        return _origRender.apply(this, args);
      };
    }

    if (typeof window.setAllActivities === "function") {
      const _origSet = window.setAllActivities;
      window.setAllActivities = function(arr, ...rest) {
        try { annotateActivitiesInPlace(arr); } catch {}
        return _origSet.apply(this, [arr, ...rest]);
      };
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", patch, { once: true });
  } else {
    patch();
  }
})();
