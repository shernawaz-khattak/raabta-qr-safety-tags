let state = {people: [], reports: [], history: []};
let page = 'home', auth = null, slots = 50, mode = 'login', snapshot = '', updating = false;
let lastChecked = null, refreshVersion = 0;
let urdu = false, loc = null, queueFilter = 'Open', queueQuery = '';
const $ = selector => document.querySelector(selector);
const tagToken = new URLSearchParams(location.search).get('t');
const isPreview = () => tagToken === null && location.hash === '#finder-preview';
const finderSurface = () => isPreview() ? $('#sample') : $('#app');
const previewLink = '<a class="secondary" href="#finder-preview">Finder preview</a>';
const guardianPaths = {home:'#overview',people:'#safety-tags',reports:'#reports'};
let previewOrigin = '';
function guardianPage(){
  if(location.hash.startsWith('#report/'))return 'reports';
  return Object.keys(guardianPaths).find(key=>guardianPaths[key]===location.hash)||'home';
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = value => new Date(value).toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'});
let toastTimer;
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.add('hidden'), 4000);
}
async function api(url, payload) {
  const options = payload === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)};
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || 'Please try again.'), {status:res.status});
  return data;
}
function view(name) {
  document.body.dataset.view = name;
  const workspace = $('#workspace');
  const role = name==='guardian'?'Guardian':name==='coordinator'?'Coordinator':'';
  workspace.textContent = role ? [role, auth?.name].filter(Boolean).join(' · ') : '';
  workspace.title = role ? auth?.email||'' : '';
  for (const button of document.querySelectorAll('.nav')) {
    button.hidden = (button.dataset.page==='coordinator') !== (name==='coordinator');
    button.classList.toggle('active',button.dataset.page===page);
    if (button.dataset.page===page) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
}
function connection(message='') {
  $('#connection').hidden = !message;
  $('#connection').textContent = message;
}
async function refresh(force=true) {
  if (isPreview()) return;
  if (tagToken!==null) {view('finder'); return renderFinder($('#app'))}
  if (!force && (updating || !auth || document.hidden || $('#modal').children.length || document.activeElement.matches('input:not(#caseSearch),select,textarea'))) return;
  updating = true;
  const version=++refreshVersion;
  try {
    if (!auth) {
      const account = await api('/api/me');
      if(version!==refreshVersion) return;
      auth=account.user; slots=account.freeSlots;
      if (!auth) {connection(); return showLogin()}
    }
    const data=await api('/api/state');
    if(version!==refreshVersion) return;
    auth=data.user;
    lastChecked=new Date();
    page=auth.role==='coordinator'?'coordinator':guardianPage();
    view(auth.role); connection();
    const next=JSON.stringify(data);
    if(force || next!==snapshot) {
      state=data; snapshot=next;
      $('#reportcount').textContent=data.reports.filter(r=>r.status!=='Resolved').length||'';
      render();
    }
    showLastCheck();
  } catch(error) {
    if(version!==refreshVersion) return;
    if(error.status===401) {clearSession();showLogin();toast('Please sign in again.')}
    else {
      connection('Could not refresh. Check your connection and try again.');
      if (!snapshot && !$('#authform')) $('#app').innerHTML='<section class="card empty"><button class="secondary" onclick="refresh()">Try again</button></section>';
    }
  } finally {if(version===refreshVersion)updating=false}
}
function go(next) {if(guardianPaths[next])location.hash=guardianPaths[next]}
document.querySelectorAll('.nav').forEach(b=>b.onclick=()=>go(b.dataset.page));
function clearSession(){refreshVersion++;updating=false;auth=null;lastChecked=null;state={people:[],reports:[],history:[]};snapshot='';page='home';queueQuery='';queueFilter='Open';updateDrafts.clear();mode='login';closeModal()}
async function logout(){
  try{await api('/api/auth/logout',{});history.replaceState(null,'',location.pathname+location.search);clearSession();showLogin();await refresh()}catch{toast('Could not sign out. Please try again.')}
}
function showLogin(){
  view('login');
  $('#app').innerHTML=`<section class="welcome"><div class="intro"><div class="eyebrow">QR safety tags</div><h1>Help someone find their way back.</h1><p>Attach a tag to a bag or wallet. If someone needs help, a finder can scan it and reach a coordinator who can contact their guardian.</p>
  <ol><li>Create a private profile</li><li>Print and attach the QR card</li><li>See reports in your guardian account</li></ol>${previewLink}</div>
  <section class="card login-card"><div class="tabs"><button onclick="authMode('login')" id="loginTab">Sign in</button><button onclick="authMode('register')" id="registerTab">Create account</button></div><div id="authform"></div></section></section>`;
  authMode(mode);
}
function authMode(next){
  mode=next;
  const register=mode==='register';
  $('#loginTab').setAttribute('aria-pressed',String(!register));
  $('#registerTab').setAttribute('aria-pressed',String(register));
  $('#authform').innerHTML=`<h2>${register?'Create a guardian account':'Welcome back'}</h2>
  <p class="sub">${register?(slots===0?'All 50 free places have been claimed. New registrations are currently closed.':slots+' of 50 free guardian places available.'):'Sign in to your workspace.'}</p>
  <form onsubmit="authSubmit(event)">
  ${register?'<div class="field"><label for="name">Your name</label><input id="name" name="name" required autocomplete="name"></div>':''}
  <div class="field"><label for="email">Email address</label><input id="email" name="email" type="email" required autocomplete="email"></div>
  <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" required minlength="${register?10:1}" autocomplete="${register?'new-password':'current-password'}">
  ${register?'<small>Use at least 10 characters.</small>':''}</div>
  <p><a href="/privacy.html" target="_blank" rel="noopener noreferrer">Privacy notice</a></p>
  <p id="autherror" role="alert" class="error"></p><button class="primary full" ${register && slots===0?'disabled':''}>${register?'Create account':'Sign in'}</button></form>`;
}
async function authSubmit(e){
  e.preventDefault();
  const button=e.submitter;button.disabled=true;
  try {
    const result=await api('/api/auth/'+mode,Object.fromEntries(new FormData(e.currentTarget)));
    auth=result.user;page='home';await refresh();
  }catch(error){$('#autherror').textContent=error.message}
  finally{button.disabled=false}
}
function render(){
  const a=$('#app');
  if(auth?.role==='coordinator') {renderCoord(a);addRefreshControl();return}
  if(page==='people') return renderPeople(a);
  if(page==='reports') {renderReports(a);addRefreshControl();return}
  const open=state.reports.filter(r=>r.status!=='Resolved').length;
  a.innerHTML=`<div class="greeting"><div><div class="eyebrow">Guardian overview</div><h1 class="heading">Family safety tags</h1>
  <p class="sub">Manage the tags and reports for people in your care.</p></div><div class="tag-actions"><button class="primary" onclick="addPerson()">Create a tag</button>${previewLink}</div></div>
  ${open?`<button class="report-banner" onclick="go('reports')"><strong>${open} open report${open===1?'':'s'}</strong><span>View details →</span></button>`:''}
  <section class="card"><div class="cardhead"><h2>People in my care</h2><span class="tag">${state.people.length}</span></div>
  ${state.people.length?state.people.map(personRow).join(''):'<div class="empty"><h3>Create your first safety tag</h3><p>Add a person and a guardian contact number. Your QR card will be ready to download or print.</p></div>'}</section>
  <section class="card"><div class="cardhead"><h2>Recent activity</h2>${state.reports.length?'<a class="smallbtn" href="#reports">All reports</a>':''}</div>
  ${recentActivity()}</section>`;
}
function recentActivity(){
  const events=state.reports.flatMap(report=>[
    {report,at:report.created,text:report.landmark?'Finder report · '+report.landmark:'Finder report received'},
    ...(report.updates||[]).filter(update=>!update.private).map(update=>({report,at:update.at,text:update.text}))
  ]);
  events.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  return events.slice(0,5).map(({report,at,text})=>`<div class="recent-event">
    <div><strong>${esc(report.person)}</strong><p>${esc(text)}</p><small>${esc(fmt(at))}</small></div>
    <a class="smallbtn" href="#report/${encodeURIComponent(report.id)}" aria-label="View report ${esc(report.id)} for ${esc(report.person)}">View report</a></div>`).join('')
    ||'<p class="sub">Finder reports and coordinator updates will appear here.</p>';
}
function addRefreshControl(){
  const greeting=$('#app .greeting');
  greeting.insertAdjacentHTML('beforeend','<div class="refresh-control"><small id="lastCheck"></small><button class="smallbtn" onclick="refresh()">Refresh</button></div>');
  showLastCheck();
}
function showLastCheck(){
  const element=$('#lastCheck');
  if(element && lastChecked)element.textContent='Last checked '+lastChecked.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
}


function personRow(p){return `<div class="person"><div class="photo">${p.type==='Child'?'🎒':p.type==='Older adult'?'🌿':'🌼'}</div><div><h3>${esc(p.name)} <span class="pill">${esc(p.type)}</span></h3><p>Safety tag active · Added ${fmt(p.created)}</p></div><button class="smallbtn" onclick="showTag('${p.id}')">View tag ↗</button></div>`}
function renderPeople(a){a.innerHTML=`<div class="greeting"><div><div class="eyebrow">YOUR FAMILY CIRCLE</div><h1 class="heading">People in my care</h1><p class="sub">Manage private profiles and safety tags for people in your care.</p></div><button class="primary" onclick="addPerson()">＋ Add a person</button></div><div class="notice">🔒 Private details are never printed on a tag or shown to a finder.</div><div class="card">${state.people.length?state.people.map(p=>`<div class="person"><div class="photo">${p.type==='Child'?'🎒':p.type==='Older adult'?'🌿':'🌼'}</div><div><h3>${esc(p.name)} <span class="pill">${esc(p.type)}</span></h3><p>Guardian contact: ${esc(p.phone)} · Tag active</p></div><button class="smallbtn" onclick="showTag('${p.id}')">QR tag</button></div>`).join(''):`<div class="empty">Your circle is waiting for its first member.</div>`}</div>`}
function finderReportDetails(report) {
  const landmark = String(report.landmark || '').trim();
  const coordinate = (value, limit) => {
    if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
  };
  const lat = coordinate(report.location?.lat, 90);
  const lng = coordinate(report.location?.lng, 180);
  const hasPin = lat !== null && lng !== null;
  const query = hasPin ? lat + ',' + lng : landmark;
  const mapUrl = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
  const phone = String(report.callback || '').trim();
  let digits = phone.replace(/[\s().-]/g, '');
  if (/^03\d{9}$/.test(digits)) digits = '92' + digits.slice(1);
  else digits = digits.replace(/^(?:\+|00)/, '');
  const canChat = /^[1-9]\d{7,14}$/.test(digits);
  const link = (url, label) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`;
  return `<dl class="finder-details">
    <div><dt>Finder’s message</dt><dd>${esc(report.message || 'No message provided')}</dd></div>
    <div><dt>${hasPin ? 'Finder’s reported location' : 'Nearby landmark'}</dt><dd>${query ? link(mapUrl, hasPin ? 'Open reported pin in Google Maps' : 'Search ' + landmark + ' in Google Maps') : 'No location provided'}</dd></div>
    <div><dt>Finder’s callback number</dt><dd>${phone && canChat ? link('https://wa.me/' + digits, phone + ' · WhatsApp') : esc(phone || 'No number provided')}</dd></div>
  </dl>`;
}
function renderReports(a){
  const single=location.hash.startsWith('#report/');
  const key=location.hash.slice('#report/'.length);
  const reports=single?state.reports.filter(report=>encodeURIComponent(report.id)===key):state.reports;
  a.innerHTML=`<div class="greeting"><div>${single?'<a href="#reports">All reports</a>':'<div class="eyebrow">Guardian updates</div>'}
    <h1 class="heading">${single?'Report details':'Reports &amp; updates'}</h1>
    ${single?'':'<p class="sub">Private case updates for people in your safety circle.</p>'}</div></div>
    ${reports.length?reports.map(reportCard).join(''):`<div class="card empty">${single?'This report is unavailable in this account.':'No reports yet. Finder reports will appear here.'}</div>`}`;
}
function reportCard(r){
  return `<article class="card"><div class="cardhead"><h2>${esc(r.person)} · <span class="tag">${esc(r.id)}</span></h2>
    <span class="pill" style="background:${r.status==='Resolved'?'#e2f4e9':'#fff2dc'}">${esc(r.status)}</span></div>
    <p class="sub">${esc(r.landmark||'Finder location shared')} · ${fmt(r.created)}</p>${finderReportDetails(r)}
    ${(r.updates||[]).filter(x=>!x.private).map(x=>`<div class="activity"><span aria-hidden="true">↗</span><div><b>${esc(x.text)}</b><p>${fmt(x.at)}</p></div></div>`).join('')}</article>`;
}
const updateDrafts=new Map();
const pendingCases=new Set();
function renderCoord(a){
  const search=document.activeElement.id==='caseSearch'?document.activeElement:null;
  const opened=new Set(Array.from(a.querySelectorAll('.case-card details[open]'),details=>details.closest('article').dataset.id));
  const reports=state.reports.filter(r=>queueFilter==='All'||(queueFilter==='Open'?r.status!=='Resolved':r.status==='Resolved'));
  a.innerHTML=`<div class="greeting"><div><div class="eyebrow">Coordinator workspace</div><h1 class="heading">Case queue</h1></div></div>
  <section class="card queue-tools"><div class="field"><label for="caseSearch">Find a case</label><input id="caseSearch" type="search" placeholder="Reference, person or landmark" value="${esc(queueQuery)}" oninput="filterCases(this.value)"></div>
  <div class="queue-filters">${['Open','Resolved','All'].map(label=>`<button aria-pressed="${label===queueFilter}" class="${label===queueFilter?'primary':'secondary'}" onclick="queueFilter=this.dataset.filter;render()" data-filter="${label}">${label} · ${state.reports.filter(r=>label==='All'||(label==='Open'?r.status!=='Resolved':r.status==='Resolved')).length}</button>`).join('')}</div></section>
  ${reports.map(caseCard).join('')}
  <p id="caseEmpty" class="card empty" hidden>No matching cases. Try another filter or reference.</p>`;
  filterCases(queueQuery);
  for(const details of a.querySelectorAll('.case-card details'))details.open=opened.has(details.closest('article').dataset.id);
  if(search){
    const field=$('#caseSearch');
    field.focus({preventScroll:true});field.setSelectionRange(search.selectionStart,search.selectionEnd);
  }
}
function filterCases(query){
  queueQuery=query;
  const needle=query.trim().toLowerCase();
  let visible=0;
  for(const card of document.querySelectorAll('[data-search]')){
    card.hidden=!card.dataset.search.toLowerCase().includes(needle);
    if(!card.hidden) visible++;
  }
  $('#caseEmpty').hidden=visible>0;
}
function caseCard(r){
  const profile=state.people.find(p=>p.id===r.personId);
  const phone=String(profile?.phone||'');
  const dial=phone.replace(/[\s().-]/g,'');
  const history=state.history.filter(h=>h.reportId===r.id);
  return `<article class="card case-card" data-id="${esc(r.id)}" data-search="${esc([r.person,r.landmark,r.id].join(' '))}">
  <div class="cardhead"><div><small>${esc(r.id)} · ${fmt(r.created)}</small><h2>${esc(r.person)}</h2></div>
  <label>Status <select aria-label="Case status" onchange="changeStatus('${r.id}',this.value)">${['New','In Progress','Resolved'].map(s=>`<option ${r.status===s?'selected':''}>${s}</option>`).join('')}</select></label></div>
  <p class="sub">Guardian · ${/^\+?\d{7,15}$/.test(dial)?`<a href="tel:${dial}">${esc(phone)}</a>`:esc(phone||'Contact unavailable')}</p>
  ${r.landmark?`<p class="sub">Landmark · ${esc(r.landmark)}</p>`:''}
  ${finderReportDetails(r)}
  <div class="actions"><button class="secondary" onclick="contact('${r.id}')">Record contact attempt</button>
  <button class="smallbtn" onclick="note('${r.id}')">Add private note</button></div>
  <form class="field" onsubmit="event.preventDefault();sendUpdate('${r.id}')"><label for="up-${r.id}">Update for guardian</label>
  <div class="update-row"><input id="up-${r.id}" maxlength="300" required value="${esc(updateDrafts.get(r.id)||'')}" oninput="updateDrafts.set('${r.id}',this.value)">
  <button class="primary">Send update</button></div></form>
  <details><summary>Case history (${history.length})</summary>${history.map(h=>`<div class="activity"><div><b>${h.private?'Coordinator only':'Case update'}</b><p>${esc(h.text)} · ${fmt(h.at)}</p></div></div>`).join('')}</details></article>`;
}
async function caseAction(id,payload,success){
  if(pendingCases.has(id)) return;
  pendingCases.add(id);
  const card=document.getElementById('up-'+id)?.closest('article');
  const controls=card?.querySelectorAll('input,select,button')||[];
  controls.forEach(control=>{control.disabled=true});
  try{
    await api('/api/report/'+id,payload);
    if(payload.update) updateDrafts.delete(id);
    await refresh();toast(success);
  }catch(error){toast(error.message);render()}
  finally{pendingCases.delete(id);controls.forEach(control=>{control.disabled=false})}
}
function changeStatus(id,status){return caseAction(id,{status},'Case status saved.')}
function sendUpdate(id){const update=$('#up-'+id).value.trim();if(update)return caseAction(id,{update},'Update sent to guardian.')}
function contact(id){return caseAction(id,{contact:true},'Contact attempt recorded.')}
function note(id){
  const text=prompt('Private note for coordinators');
  if(text?.trim())return caseAction(id,{note:text.trim()},'Private note saved.');
}


let checkedTag = false, finderNote = '', receipt = '', findingLocation = false, sending = false;
let locationError=false, finderError='';
const draft={landmark:'',message:'',callback:''};
const requestId = crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
const say=(en,ur)=>urdu?ur:en;
function rememberDraft(){
  for(const key of Object.keys(draft)) if($('#'+key)) draft[key]=$('#'+key).value;
}
function toggleLang(){
  rememberDraft();
  urdu=!urdu;document.documentElement.lang=urdu?'ur':'en';
  $('#lang').textContent=urdu?'English':'اردو';
  renderFinder();
}
function previewBar(){
  const back=previewOrigin==='dashboard'?say('Back to dashboard','ڈیش بورڈ پر واپس جائیں'):
    previewOrigin==='register'?say('Back to sign-up','رجسٹریشن پر واپس جائیں'):
    previewOrigin==='login'?say('Back to sign-in','سائن ان پر واپس جائیں'):say('Back to Raabta','رابطہ پر واپس جائیں');
  return `<div class="preview-bar" dir="${urdu?'rtl':'ltr'}"><div><strong>${say('Finder preview','نمونہ ٹیگ')}</strong>
    <p>${say('Try a fictional tag. Sample reports stay in this preview.','یہ ایک فرضی ٹیگ ہے۔ نمونہ رپورٹ صرف یہاں دکھائی جاتی ہے۔')}</p></div>
    <button class="smallbtn" onclick="leavePreview()">${back}</button></div>`;
}
async function renderFinder(a=finderSurface()){
  const dir=urdu?'rtl':'ltr';
  const sample=isPreview();
  if(!sample && !checkedTag){
    a.innerHTML='<section class="finder card" role="status">'+say('Checking tag…','ٹیگ کی تصدیق ہو رہی ہے…')+'</section>';
    try{
      const tag=tagToken ? await api('/api/tag/'+encodeURIComponent(tagToken)) : {valid:false};
      if(!tag.valid){
        a.innerHTML=`<section dir="${dir}" class="finder card"><h1>${say('This tag is unavailable','یہ ٹیگ دستیاب نہیں ہے')}</h1><p>${say('Use the current QR card from the guardian.','سرپرست سے موجودہ کیو آر کارڈ حاصل کریں۔')}</p></section>`;return;
      }
      finderNote=tag.finderNote||'';checkedTag=true;
    }catch{
      a.innerHTML=`<section class="finder card" dir="${dir}"><p>${say('Could not check the tag. Check your connection.','ٹیگ کی تصدیق نہیں ہو سکی۔ اپنا انٹرنیٹ چیک کریں۔')}</p><button class="secondary" onclick="refresh()">${say('Try again','دوبارہ کوشش کریں')}</button></section>`;return;
    }
  }
  const bar=sample?previewBar():'';
  if(sample && receipt){
    a.innerHTML=`${bar}<section class="card finder receipt" dir="${dir}">
      <h1>${say('Sample report complete','نمونہ رپورٹ مکمل ہو گئی')}</h1>
      <p>${say('With a real tag, the guardian and coordinator would now see the report and the finder would receive a case reference.','اصل ٹیگ پر سرپرست اور رابطہ کار کو رپورٹ دکھائی دیتی ہے اور اطلاع دینے والے کو حوالہ نمبر ملتا ہے۔')}</p>
      <strong dir="ltr" class="ref">SAMPLE-001</strong></section>`;return;
  }
  if(receipt){
    a.innerHTML=`<section class="card finder receipt" dir="${dir}"><span class="receipt-mark" aria-hidden="true">✓</span>
    <h1>${say('Report received','اطلاع موصول ہو گئی')}</h1><p>${say('The guardian and coordinator can now see your report. Keep this reference for follow-up.','سرپرست اور رابطہ کار اب آپ کی اطلاع دیکھ سکتے ہیں۔ رابطے کے لیے یہ حوالہ محفوظ رکھیں۔')}</p>
    <strong dir="ltr" class="ref">${esc(receipt)}</strong><button class="secondary" onclick="copyReference()">${say('Copy reference','حوالہ کاپی کریں')}</button></section>`;return;
  }
  const note=sample?say('Please speak slowly. Urdu is easiest for me.','براہ کرم آہستہ بولیں۔ مجھے اردو آسان لگتی ہے۔'):finderNote;
  a.innerHTML=`${bar}<div class="finder" dir="${dir}"><header class="finderhero"><h1>${say('Help someone reconnect','کسی کو اپنے گھر والوں سے ملانے میں مدد کریں')}</h1>
  <p>${say('Send the guardian and coordinator a nearby landmark or your current location.','سرپرست اور رابطہ کار کو قریبی جگہ کا نام یا اپنا موجودہ مقام بھیجیں۔')}</p></header>
  <form class="card finderform" onsubmit="submitReport(event)">
  ${note?`<section class="note-panel"><strong>${say('How you can help','سرپرست کی ہدایات')}</strong><p dir="auto">${esc(note)}</p></section>`:''}
  <div class="field"><label for="landmark">${say('Nearby landmark','قریبی جگہ کا نام')}</label><input id="landmark" maxlength="120" placeholder="${say('For example, Jinnah Park main gate','مثلاً جناح پارک کا مرکزی دروازہ')}" value="${esc(draft.landmark)}"></div>
  <div class="pin-box"><button class="secondary" type="button" onclick="chooseLocation()" ${findingLocation||sending?'disabled':''}>${loc?say('Remove shared location','بھیجا جانے والا مقام ہٹائیں'):sample?say('Try a sample location','نمونہ مقام استعمال کریں'):findingLocation?say('Finding your location…','آپ کا مقام معلوم کیا جا رہا ہے…'):say('Use my current location','میرا موجودہ مقام استعمال کریں')}</button>
  <small role="status">${loc?say('Your location is attached.','آپ کا مقام شامل ہے۔'):locationError?say('Location unavailable. You can type a landmark above.','مقام دستیاب نہیں۔ اوپر قریبی جگہ کا نام لکھیں۔'):say('You can send just a landmark.','صرف قریبی جگہ کا نام بھی لکھ سکتے ہیں۔')}</small></div>
  <div class="field"><label for="message">${say('Message (optional)','پیغام (اختیاری)')}</label><textarea id="message" maxlength="300" rows="2">${esc(draft.message)}</textarea></div>
  <div class="field"><label for="callback">${say('Your callback number (optional)','آپ کا رابطہ نمبر (اختیاری)')}</label><input type="tel" id="callback" dir="ltr" maxlength="24" value="${esc(draft.callback)}"></div>
  <p class="privacy">${sample?say('Use made-up details to try the form.','فارم آزمانے کے لیے فرضی تفصیلات استعمال کریں۔'):say('The guardian and coordinator can see the details you send. For immediate danger, contact local emergency services directly.','آپ کی بھیجی گئی معلومات سرپرست اور رابطہ کار دیکھ سکتے ہیں۔ فوری خطرے میں مقامی ہنگامی خدمات سے براہ راست رابطہ کریں۔')}</p>
  ${sample?'':`<p><a href="/privacy.html${urdu?'#ur':''}" target="_blank" rel="noopener noreferrer">${say('How Raabta uses your report','رابطہ آپ کی رپورٹ کیسے استعمال کرتا ہے؟')}</a></p>`}
  <p class="error" role="alert">${esc(finderError)}</p>
  <button class="primary full" id="submit" ${sending||findingLocation?'disabled':''}>${sample?say('Try a sample report','نمونہ رپورٹ آزمائیں'):sending?say('Sending…','بھیجا جا رہا ہے…'):say('Send private report','نجی اطلاع بھیجیں')}</button>
  </form></div>`;
}
async function copyReference(){
  try{await navigator.clipboard.writeText(receipt);toast(say('Reference copied.','حوالہ کاپی ہو گیا۔'))}
  catch{toast(say('Select the reference to copy it.','حوالہ منتخب کر کے کاپی کریں۔'))}
}
function chooseLocation(){
  rememberDraft();finderError='';
  if(loc){loc=null;return renderFinder()}
  if(isPreview()){loc={lat:31.5,lng:74.3};return renderFinder()}
  if(!navigator.geolocation){locationError=true;return renderFinder()}
  findingLocation=true;locationError=false;renderFinder();
  navigator.geolocation.getCurrentPosition(position=>{
    rememberDraft();findingLocation=false;
    loc={lat:position.coords.latitude.toFixed(5),lng:position.coords.longitude.toFixed(5)};
    renderFinder($('#app'));
  },()=>{rememberDraft();findingLocation=false;locationError=true;renderFinder($('#app'))},{timeout:12000});
}
async function submitReport(event){
  event.preventDefault();
  if(sending || receipt) return;
  rememberDraft();
  if(!draft.landmark.trim() && !loc){
    finderError=say('Enter a landmark or share your location.','قریبی جگہ کا نام لکھیں یا اپنا مقام شامل کریں۔');
    renderFinder();$('#landmark').focus();return;
  }
  if(isPreview()){
    receipt='SAMPLE-001';renderFinder();focusHeading($('#sample'));return;
  }
  sending=true;finderError='';renderFinder($('#app'));
  try{
    const result=await api('/api/report',{...draft,token:tagToken,location:loc,requestId});
    receipt=result.id;loc=null;Object.keys(draft).forEach(key=>draft[key]='');
  }catch(error){
    finderError=error.status===400?say(error.message,'درج کی گئی تفصیلات چیک کریں۔'):error.status===413?say('Shorten your report and try again.','رپورٹ مختصر کر کے دوبارہ کوشش کریں۔'):error.status===404?say('This tag has been replaced or is unavailable.','یہ ٹیگ تبدیل ہو چکا ہے یا دستیاب نہیں۔'):error.status===429?say('Please wait a minute before trying again.','ایک منٹ بعد دوبارہ کوشش کریں۔'):say('Could not confirm delivery. Your details are still here. Please retry.','اطلاع بھیجنے کی تصدیق نہیں ہو سکی۔ آپ کی معلومات یہیں ہیں۔ دوبارہ کوشش کریں۔');
  }finally{sending=false;renderFinder($('#app'))}
}


function addPerson(){modalOpener=document.activeElement; $('#modal').innerHTML=`<div class="modalback" onclick="if(event.target===this)closeModal()"><div class="modal"><button class="close" onclick="closeModal()">×</button><h2>Create a safety tag</h2><p class="sub">Your contact details are available to the coordinator.</p><form onsubmit="savePerson(event)"><div class="field"><label for="profile-name">Person’s name</label><input id="profile-name" name="name" required placeholder="e.g. Ayesha Khan"></div><div class="field"><label for="profile-type">Support type</label><select id="profile-type" name="type"><option>Child</option><option>Older adult</option><option>Person with disability</option></select></div><div class="field"><label for="profile-age">Age (optional)</label><input id="profile-age" name="age" type="number" min="1" max="120" placeholder="Age"></div><div class="field"><label for="profile-phone">Guardian contact number</label><input id="profile-phone" type="tel" name="phone" required placeholder="+92 300 0000000"></div><div class="field"><label for="profile-finderNote">Anyone who scans can read this note (optional)</label><textarea id="profile-finderNote" name="finderNote" maxlength="500" placeholder="For example: Please speak Urdu."></textarea></div><button class="primary" style="width:100%">Create private profile →</button></form></div></div>`;focusDialog()}
let modalOpener=null;
function closeModal(){
  $('#modal').replaceChildren();
  if(modalOpener?.isConnected)modalOpener.focus();
}
function focusDialog(){
  const modal=$('#modal .modal');
  modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');
  modal.setAttribute('aria-label',modal.querySelector('h2').textContent);
  modal.querySelector('.close').setAttribute('aria-label','Close dialog');
  modal.querySelector('input, .close').focus();
}
document.addEventListener('keydown',event=>{
  const modal=$('#modal .modal');if(!modal)return;
  if(event.key==='Escape'){event.preventDefault();closeModal()}
  if(event.key!=='Tab')return;
  const nodes=[...modal.querySelectorAll('button:not(:disabled),a[href],input,textarea,select')];
  const first=nodes[0],last=nodes.at(-1);
  if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus()}
  if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus()}
});
async function savePerson(event){
  event.preventDefault();
  const form=event.currentTarget, button=event.submitter;
  button.disabled=true;
  try{
    const person=await api('/api/people',Object.fromEntries(new FormData(form)));
    state.people.unshift(person);closeModal();render();showTag(person.id);
    toast('Tag created. Download or print the card.');
  }catch(error){toast(error.message)}finally{button.disabled=false}
}
async function saveFinderNote(event,id){
  event.preventDefault();
  const form=event.currentTarget;
  try{
    const response=await fetch('/api/finder-note/'+encodeURIComponent(id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({finderNote:form.elements.finderNote.value})});
    if(!response.ok) throw Error();
    const result=await response.json();
    state.people.find(person=>person.id===id).finderNote=result.finderNote;
    toast(result.finderNote?'Finder note saved to the current QR card.':'Finder note removed.');
  }catch{toast('Could not save the note. Please try again.')}
}
function canShareCard(){
  if(!navigator.canShare) return false;
  try{return navigator.canShare({files:[new File([''],'raabta-safety-tag.png',{type:'image/png'})]})}
  catch{return false}
}
function showTag(id){
  if(!$('#modal .modal'))modalOpener=document.activeElement;
  const person=state.people.find(item=>item.id===id);
  if(!person)return;
  const token=encodeURIComponent(person.token);
  $('#modal').innerHTML=`<div class="modalback" onclick="if(event.target===this)closeModal()"><div class="modal tag-dialog">
    <button class="close" onclick="closeModal()">×</button>
    <h2>${esc(person.name)}</h2>
    <p class="sub">Print on a flat, light surface. Keep the full white border around the QR code, use dark ink, and test the finished tag with a phone before attaching it.</p>
    <div class="qr"><img alt="Scannable Raabta QR tag" width="180" height="180" src="/api/qr.svg?t=${token}"></div>
    <div class="scan-instruction"><b>Raabta QR</b><br>Scan to send a private report.<br><span lang="ur" dir="rtl">نجی اطلاع بھیجنے کے لیے اسکین کریں</span></div>
    <div class="tag-actions"><button class="primary" onclick="downloadCard()">Download printable card</button>
    <button class="secondary" onclick="window.print()">Print</button>
    ${canShareCard()?'<button class="secondary" onclick="downloadCard(true)">Share card</button>':''}</div>
    <a href="/?t=${token}" target="_blank" rel="noopener noreferrer">Open finder page</a>
    <form class="field public-note" onsubmit="saveFinderNote(event,'${person.id}')">
    <label for="finderNote">Anyone who scans can read this note</label>
    <textarea id="finderNote" name="finderNote" maxlength="500" placeholder="For example, please speak Urdu.">${esc(person.finderNote||'')}</textarea>
    <p class="sub">Saving updates the note on the existing QR card.</p>
    <button class="secondary">Save finder note</button></form>
    ${person.notes?`<details class="private-note"><summary>Private profile note</summary>
      <small>Visible to the guardian and coordinator.</small><p dir="auto">${esc(person.notes)}</p></details>`:''}
    <button class="smallbtn" onclick="replaceTag('${person.id}')">Replace lost tag</button></div></div>`;
  focusDialog();
}
async function downloadCard(share=false){
  const image=$('#modal .qr img');
  try{
    await image.decode();
    const canvas=document.createElement('canvas');
    canvas.width=900;canvas.height=550;
    const c=canvas.getContext('2d');
    c.fillStyle='#fff';c.fillRect(0,0,900,550);
    c.fillStyle='#145e4a';c.fillRect(24,24,852,502);
    c.fillStyle='#d7f69c';c.font='bold 42px Arial';c.fillText('Raabta QR',64,103);
    c.fillStyle='white';c.font='bold 32px Arial';c.fillText('Scan to send a report',64,221);
    c.font='24px Arial';c.fillText('to the guardian and coordinator.',64,265);
    c.font='24px Arial';c.direction='rtl';c.textAlign='left';c.fillText('نجی اطلاع بھیجنے کے لیے اسکین کریں',64,327);
    c.direction='ltr';c.font='16px Arial';c.fillText('For immediate danger, contact local emergency services directly.',64,472);
    c.imageSmoothingEnabled=false;
    c.drawImage(image,559,132,270,270);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob)throw Error();
    if(share){
      try{
        await navigator.share({files:[new File([blob],'raabta-safety-tag.png',{type:'image/png'})]});
        return;
      }catch(error){
        if(error.name==='AbortError')return;
        toast('Sharing is unavailable here. Downloading the card instead.');
      }
    }
    const link=document.createElement('a');
    link.download='raabta-safety-tag.png';
    link.href=URL.createObjectURL(blob);link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }catch{toast('Could not prepare the card. Check your connection and try again.')}
}
async function replaceTag(id){
  if(!confirm('Replace this tag? The printed card will stop working immediately.'))return;
  try{
    const updated=await api('/api/replace/'+id,{});
    const index=state.people.findIndex(person=>person.id===id);
    if(index>=0)state.people[index]=updated;
    showTag(id);toast('Download or print the new QR card.');
  }catch(error){toast(error.message)}
}
function focusHeading(root){
  const heading=root.querySelector('h1');
  if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true})}
  window.scrollTo(0,0);
}
function leavePreview(){
  if(previewOrigin)history.back();
  else location.replace(location.pathname);
}
function route(){
  if(tagToken!==null){refresh();return}
  const sample=$('#sample');
  if(isPreview()){
    const current=document.body.dataset.view;
    previewOrigin=current==='guardian'?'dashboard':current==='login'?mode:'';
    refreshVersion++;updating=false;
    connection();view('finder');$('#app').hidden=true;sample.hidden=false;
    Object.assign(draft,{landmark:'Rose Garden entrance',message:'',callback:''});
    loc=null;receipt='';finderError='';locationError=false;
    renderFinder(sample);focusHeading(sample);return;
  }
  const returning=!sample.hidden;
  if(returning){
    sample.hidden=true;sample.replaceChildren();$('#app').hidden=false;
    urdu=false;document.documentElement.lang='en';$('#lang').textContent='اردو';
    Object.assign(draft,{landmark:'',message:'',callback:''});loc=null;receipt='';
  }
  if(auth && snapshot){
    page=auth.role==='guardian'?guardianPage():'coordinator';view(auth.role);render();
    if(returning)$('#app a[href="#finder-preview"]')?.focus();
    else focusHeading($('#app'));
    refresh(false);
  }else if(returning && $('#authform')){
    view('login');$('#app a[href="#finder-preview"]')?.focus();
  }else refresh();
}
window.addEventListener('hashchange',route);
route();
setInterval(()=>{if (tagToken===null) refresh(false)},10000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden && tagToken===null)refresh(false)});
