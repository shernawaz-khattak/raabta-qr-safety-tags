const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{AsyncLocalStorage}=require('async_hooks');
const PORT=process.env.PORT||3000,FILE=process.env.DATA_FILE||path.join(__dirname,'data.json'),SECRET=process.env.SESSION_SECRET||crypto.randomBytes(32).toString('hex'),IS_PROD=process.env.NODE_ENV==='production',requestStore=new AsyncLocalStorage();
const pool=process.env.DATABASE_URL?new (require('pg').Pool)({connectionString:process.env.DATABASE_URL,max:5,connectionTimeoutMillis:8000,idleTimeoutMillis:10000}):null;
const hashPassword=(p,s=crypto.randomBytes(16).toString('hex'))=>`${s}.${crypto.scryptSync(p,s,64).toString('hex')}`;
const passwordOk=(p,h)=>{try{let [s,v]=h.split('.'),a=crypto.scryptSync(p,s,64),b=Buffer.from(v,'hex');return a.length===b.length&&crypto.timingSafeEqual(a,b)}catch{return false}};
const emptyState=()=>({users:[],people:[],reports:[],history:[],rateLimits:{}}),productionSeed=()=>({users:[{id:crypto.randomUUID(),email:'coordinator@raabta.app',name:'Raabta Coordinator',role:'coordinator',password:hashPassword(process.env.RAABTA_COORDINATOR_PASSWORD),created:new Date().toISOString()}],people:[],reports:[],history:[],rateLimits:{}});
if(IS_PROD&&(!pool||!process.env.RAABTA_COORDINATOR_PASSWORD||!process.env.SESSION_SECRET))throw Error('Production requires DATABASE_URL, RAABTA_COORDINATOR_PASSWORD, and SESSION_SECRET.');
if(!pool&&!fs.existsSync(FILE)){let seed=emptyState();if(!IS_PROD){seed.users=[{id:'demo-guardian',email:'sara@raabta.demo',name:'Sara Khan',role:'guardian',password:hashPassword('SaraDemo2026!'),demo:true,created:new Date().toISOString()},{id:'demo-coordinator',email:'coordinator@raabta.demo',name:'Raabta Coordinator',role:'coordinator',password:hashPassword('RaabtaCoord2026!'),demo:true,created:new Date().toISOString()}];seed.people=[{id:'p-1',name:'Ayesha Khan',type:'Child',age:8,notes:'May feel anxious in crowds. Please speak gently.',token:'raabta-demo-ayesha',active:true,guardian:'Sara Khan',phone:'+92 300 1234567',ownerId:'demo-guardian',created:new Date().toISOString()}]}else seed.users=[{id:crypto.randomUUID(),email:'coordinator@raabta.app',name:'Raabta Coordinator',role:'coordinator',password:hashPassword(process.env.RAABTA_COORDINATOR_PASSWORD),created:new Date().toISOString()}];fs.mkdirSync(path.dirname(FILE),{recursive:true});fs.writeFileSync(FILE,JSON.stringify(seed,null,2))}
const db=()=>{const ctx=requestStore.getStore();if(pool&&ctx?.data)return ctx.data;let d=JSON.parse(fs.readFileSync(FILE,'utf8'));d.users ||= [];d.people ||= [];d.reports ||= [];d.history ||= [];d.rateLimits ||= {};if(!d.users.length&&!IS_PROD){d.users=[{id:'demo-guardian',email:'sara@raabta.demo',name:'Sara Khan',role:'guardian',password:hashPassword('SaraDemo2026!'),demo:true,created:new Date().toISOString()},{id:'demo-coordinator',email:'coordinator@raabta.demo',name:'Raabta Coordinator',role:'coordinator',password:hashPassword('RaabtaCoord2026!'),demo:true,created:new Date().toISOString()}];for(const p of d.people)if(!p.ownerId)p.ownerId='demo-guardian';save(d)}return d};
const save=x=>{const ctx=requestStore.getStore();if(pool&&ctx?.client){ctx.data=x;ctx.dirty=true;return}fs.writeFileSync(FILE,JSON.stringify(x,null,2))};
let storageReady;
async function initializeStorage() {
  await pool.query('CREATE TABLE IF NOT EXISTS raabta_state (id smallint PRIMARY KEY CHECK (id=1), data jsonb NOT NULL)');
  const existing = await pool.query('SELECT id FROM raabta_state WHERE id=1');
  if (!existing.rowCount) {
    await pool.query('INSERT INTO raabta_state (id,data) VALUES (1,$1::jsonb) ON CONFLICT (id) DO NOTHING', [JSON.stringify(productionSeed())]);
  }
}
async function loadRequestData(req) {
  const ctx = requestStore.getStore();
  if (!pool) return db();
  storageReady ??= initializeStorage().catch(error => {
    storageReady = undefined;
    throw error;
  });
  await storageReady;
  const route = new URL(req.url,'http://localhost').pathname;
  ctx.mutating = req.method === 'POST' && (/^\/api\/auth\/register$|^\/api\/report$|^\/api\/people$|^\/api\/report\/|^\/api\/finder-note\/|^\/api\/replace\//).test(route);
  ctx.client = await pool.connect();
  if (ctx.mutating) {
    await ctx.client.query('BEGIN');
    ctx.inTransaction = true;
  }
  const result = await ctx.client.query('SELECT data FROM raabta_state WHERE id=1' + (ctx.mutating ? ' FOR UPDATE' : ''));
  ctx.data = result.rows[0].data;
  ctx.data.rateLimits ||= {};
  return ctx.data;
}
async function finishResponse(res,status,data,type='application/json'){let ctx=requestStore.getStore();if(ctx?.client){try{if(ctx.rollback){if(ctx.inTransaction)await ctx.client.query('ROLLBACK')}else{if(ctx.dirty)await ctx.client.query('UPDATE raabta_state SET data=$1::jsonb WHERE id=1',[JSON.stringify(ctx.data)]);if(ctx.inTransaction)await ctx.client.query('COMMIT')}}catch{status=500;data={error:'Something went wrong. Please try again.'};type='application/json';try{await ctx.client.query('ROLLBACK')}catch{}}finally{ctx.client.release();ctx.client=null}}res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'",'Strict-Transport-Security':IS_PROD?'max-age=31536000; includeSubDomains':'','Set-Cookie':res.cookie||''});res.end(type.includes('json')?JSON.stringify(data):data)}
function send(res,status,data,type='application/json'){return finishResponse(res,status,data,type)}
function body(req){if(req.body!==undefined){const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);if(Buffer.byteLength(raw)>20000)throw Error('Request too large');return JSON.parse(raw||'{}')}return new Promise((resolve,reject)=>{let s='';req.on('data',c=>{s+=c;if(s.length>20000)reject(Error('Request too large'))});req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch{resolve({})}})})}
const signature=id=>crypto.createHmac('sha256',SECRET).update(id).digest('hex');function me(req,d){let c=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('rq_session='));if(!c)return null;let [id,sig]=(decodeURIComponent(c.slice(11))||'').split('.');if(!id||!sig||sig.length!==64||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(signature(id))))return null;return d.users.find(x=>x.id===id)||null}
const publicUser=u=>u?({id:u.id,name:u.name,email:u.email,role:u.role}):null,counts=new Map();function limit(req,key,max=8){let now=Date.now(),ctx=requestStore.getStore();if(pool&&ctx?.inTransaction){let a=(ctx.data.rateLimits[key]||[]).filter(x=>now-x<60000);if(a.length>=max){ctx.data.rateLimits[key]=a;ctx.dirty=true;return false}a.push(now);ctx.data.rateLimits[key]=a;ctx.dirty=true;return true}let a=counts.get(key)||[];a=a.filter(x=>now-x<60000);if(a.length>=max){counts.set(key,a);return false}a.push(now);counts.set(key,a);return true}
const app=fs.readFileSync(path.join(__dirname,'index.html'));
const handler=(req,res)=>requestStore.run({data:null,client:null,dirty:false,inTransaction:false,rollback:false},async()=>{try{const u=new URL(req.url,'http://localhost');
if(req.method==='GET' && ['/assets/raabta.js','/assets/raabta.css'].includes(u.pathname)){
  const type=u.pathname.endsWith('.js')?'application/javascript':'text/css';
  return send(res,200,fs.readFileSync(path.join(__dirname,u.pathname.slice(1))),type+'; charset=utf-8');
}
let d=await loadRequestData(req),user=me(req,d),ip=req.headers['x-forwarded-for']||req.socket.remoteAddress||'local';
if(req.method==='GET'&&u.pathname==='/'){return send(res,200,app,'text/html; charset=utf-8')}
if(req.method==='GET'&&u.pathname==='/health')return send(res,200,{ok:true});
if(req.method==='GET'&&u.pathname==='/api/health')return send(res,200,{ok:true});
if(req.method==='GET'&&u.pathname==='/api/me')return send(res,200,{user:publicUser(user),freeSlots:Math.max(0,50-d.users.filter(x=>x.role==='guardian'&&!x.demo).length)});
if(req.method==='POST'&&u.pathname==='/api/auth/register'){if(!limit(req,'signup:'+ip,5))return send(res,429,{error:'Too many attempts. Try again shortly.'});let b=await body(req);d=db();let email=String(b.email||'').trim().toLowerCase(),password=String(b.password||''),name=String(b.name||'').trim();if(!name||!/^\S+@\S+\.\S+$/.test(email)||password.length<10)return send(res,400,{error:'Add your name, a valid email, and a password with at least 10 characters.'});if(d.users.some(x=>x.email===email))return send(res,409,{error:'An account with this email already exists.'});if(d.users.filter(x=>x.role==='guardian'&&!x.demo).length>=50)return send(res,402,{error:'The first 50 guardian accounts are claimed. Paid registration is not configured yet.'});let x={id:crypto.randomUUID(),email,name,role:'guardian',password:hashPassword(password),created:new Date().toISOString()};d.users.push(x);save(d);res.cookie=`rq_session=${encodeURIComponent(x.id+'.'+signature(x.id))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${process.env.NODE_ENV==='production'?'; Secure':''}`;return send(res,201,{user:publicUser(x),freeSlots:Math.max(0,50-d.users.filter(x=>x.role==='guardian'&&!x.demo).length)})}
if(req.method==='POST'&&u.pathname==='/api/auth/login'){if(!limit(req,'login:'+ip,12))return send(res,429,{error:'Too many attempts. Try again shortly.'});let b=await body(req),x=d.users.find(v=>v.email===String(b.email||'').trim().toLowerCase());if(!x||!passwordOk(String(b.password||''),x.password))return send(res,401,{error:'Email or password is incorrect.'});res.cookie=`rq_session=${encodeURIComponent(x.id+'.'+signature(x.id))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${process.env.NODE_ENV==='production'?'; Secure':''}`;return send(res,200,{user:publicUser(x)})}
if(req.method==='POST'&&u.pathname==='/api/auth/logout'){res.cookie='rq_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';return send(res,200,{ok:true})}
if(req.method==='GET'&&u.pathname==='/api/qr.svg'){let token=u.searchParams.get('t'),p=d.people.find(x=>x.token===token&&x.active);if(!p)return send(res,404,{error:'Tag is unavailable'});const QR=require('qrcode'),base=process.env.RAABTA_BASE_URL||`${req.headers['x-forwarded-proto']||'http'}://${req.headers.host}`,svg=await QR.toString(`${base}/?t=${encodeURIComponent(token)}`,{type:'svg',margin:4,width:360,color:{dark:'#142b2a',light:'#ffffff'}});return send(res,200,svg,'image/svg+xml; charset=utf-8')}
if(req.method==='GET'&&u.pathname.startsWith('/api/tag/')){let token=decodeURIComponent(u.pathname.slice('/api/tag/'.length)),p=d.people.find(x=>x.token===token&&x.active);return send(res,200,p?{valid:true,finderNote:p.finderNote||""}:{valid:false})}
if(req.method==='POST' && u.pathname==='/api/report'){
  const input=await body(req);
  d=db();
  const person=d.people.find(person=>person.token===input.token && person.active);
  if(!person)return send(res,404,{error:'This tag is unavailable.'});
  const requestId=/^[a-f0-9-]{32,36}$/i.test(String(input.requestId||''))?input.requestId:null;
  const previous=requestId && d.reports.find(report=>report.personId===person.id && report.requestId===requestId);
  if(previous)return send(res,200,{id:previous.id});
  if(!limit(req,'report:'+ip,6))return send(res,429,{error:'Please wait before sending another report.'});
  const landmark=String(input.landmark||'').trim().slice(0,120);
  const coord=(v,max)=>['number','string'].includes(typeof v) && String(v).trim()!=='' && Number.isFinite(Number(v)) && Math.abs(Number(v))<=max;
  const pin=input.location;
  const location=pin && coord(pin.lat,90) && coord(pin.lng,180)?{lat:Number(pin.lat),lng:Number(pin.lng)}:null;
  if(!landmark && !location)return send(res,400,{error:'Add a nearby landmark or share your location.'});
  const report={id:'R-'+crypto.randomBytes(6).toString('hex').toUpperCase(),requestId,personId:person.id,person:person.name,kind:person.type,landmark,
    message:String(input.message||'').trim().slice(0,300),callback:String(input.callback||'').trim().slice(0,24),location,
    status:'New',created:new Date().toISOString(),updates:[]};
  d.reports.unshift(report);
  d.history.unshift({reportId:report.id,text:'Finder report received',at:report.created,private:false});
  save(d);return send(res,201,{id:report.id});
}
if(u.pathname==='/api/state'&&req.method==='GET'){if(!user)return send(res,401,{error:'Please sign in.'});let people=user.role==='coordinator'?d.people:d.people.filter(p=>p.ownerId===user.id),ids=new Set(people.map(p=>p.id)),reports=user.role==='coordinator'?d.reports:d.reports.filter(r=>ids.has(r.personId)),rids=new Set(reports.map(r=>r.id)),history=d.history.filter(h=>rids.has(h.reportId)&&(user.role==='coordinator'||!h.private));return send(res,200,{people,reports,history,user:publicUser(user)})}
if(req.method==='POST'&&u.pathname==='/api/people'){if(!user||user.role!=='guardian')return send(res,401,{error:'Guardian sign-in required.'});let b=await body(req);d=db();user=me(req,d);if(!user||user.role!=='guardian')return send(res,401,{error:'Guardian sign-in required.'});if(!b.name||!b.type||!b.phone)return send(res,400,{error:'Name, support type and guardian phone are required.'});let p={id:crypto.randomUUID(),name:String(b.name).slice(0,100),type:String(b.type).slice(0,40),age:Number(b.age)||null,notes:String(b.notes||'').slice(0,500),finderNote:String(b.finderNote||'').trim().slice(0,500),token:crypto.randomBytes(32).toString('hex'),active:true,guardian:user.name,phone:String(b.phone).slice(0,30),ownerId:user.id,created:new Date().toISOString()};d.people.unshift(p);save(d);return send(res,201,p)}
if(req.method==='POST'&&u.pathname.startsWith('/api/report/')){if(!user||user.role!=='coordinator')return send(res,403,{error:'Coordinator access required.'});let id=u.pathname.split('/').pop(),b=await body(req);d=db();user=me(req,d);if(!user||user.role!=='coordinator')return send(res,403,{error:'Coordinator access required.'});let r=d.reports.find(x=>x.id===id);if(!r)return send(res,404,{error:'Case not found'});if(b.status&&['New','In Progress','Resolved'].includes(b.status)){r.status=b.status;r.updates.push({text:b.update||`Case moved to ${b.status}`,at:new Date().toISOString(),private:false});d.history.unshift({reportId:id,text:b.update||`Case moved to ${b.status}`,at:new Date().toISOString(),private:false})}if(b.update&&!b.status){r.updates.push({text:String(b.update).slice(0,300),at:new Date().toISOString(),private:false});d.history.unshift({reportId:id,text:String(b.update).slice(0,300),at:new Date().toISOString(),private:false})}if(b.note)d.history.unshift({reportId:id,text:String(b.note).slice(0,500),at:new Date().toISOString(),private:true});if(b.contact)d.history.unshift({reportId:id,text:'Guardian contact attempt recorded',at:new Date().toISOString(),private:true});save(d);return send(res,200,{id:r.id,status:r.status})}
if(req.method==='POST' && u.pathname.startsWith('/api/finder-note/')){
  if(user?.role!=='guardian') return send(res,403,{error:'Guardian access required.'});
  const input=await body(req);
  if(typeof input.finderNote!=='string'||input.finderNote.length>500) return send(res,400,{error:'Use up to 500 characters.'});
  const current=db();
  const profile=current.people.find(person=>person.id===u.pathname.split('/').pop() && person.ownerId===user.id);
  if(!profile) return send(res,404,{error:'Profile unavailable.'});
  profile.finderNote=input.finderNote.trim();
  save(current);
  return send(res,200,{finderNote:profile.finderNote});
}
if(req.method==='POST'&&u.pathname.startsWith('/api/replace/')){if(!user||user.role!=='guardian')return send(res,403,{error:'Guardian access required.'});let id=u.pathname.split('/').pop(),p=d.people.find(x=>x.id===id&&x.ownerId===user.id);if(!p)return send(res,404,{error:'Profile not found'});p.token=crypto.randomBytes(32).toString('hex');save(d);return send(res,200,p)}
send(res,404,{error:'Not found'});
}catch(e){const ctx=requestStore.getStore();if(ctx)ctx.rollback=true;console.error('Request failed');return send(res,500,{error:'Something went wrong. Please try again.'})}});
if(require.main===module)http.createServer(handler).listen(PORT,()=>console.log(`Raabta QR running at http://localhost:${PORT}`));
module.exports=handler;
