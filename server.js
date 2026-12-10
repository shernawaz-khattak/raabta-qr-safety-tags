const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{AsyncLocalStorage}=require('async_hooks');
const {readBody,field,locationPin,clientAddress,allowAttempt,sessionKey,sessionUser,startSession,endSession}=require('./lib/security');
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
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(73021482)');
    await client.query('CREATE TABLE IF NOT EXISTS raabta_state (id smallint PRIMARY KEY CHECK (id=1), data jsonb NOT NULL)');
    await client.query(fs.readFileSync(path.join(__dirname,'migrations','002_sessions_and_limits.sql'),'utf8'));
    const existing = await client.query('SELECT id FROM raabta_state WHERE id=1');
    if (!existing.rowCount) {
      const password=process.env.RAABTA_COORDINATOR_PASSWORD||'';
      if(password.length<16 || !password.trim() || ['SaraDemo2026!', 'RaabtaCoord2026!'].includes(password)) {
        throw Error('Set a unique coordinator password of at least 16 characters before initializing a database.');
      }
      await client.query('INSERT INTO raabta_state (id,data) VALUES (1,$1::jsonb) ON CONFLICT (id) DO NOTHING', [JSON.stringify(productionSeed())]);
    }
    await client.query('COMMIT');
  } catch(error) {
    await client.query('ROLLBACK');throw error;
  } finally {client.release()}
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
  if(ctx.mutating && Object.keys(ctx.data.rateLimits || {}).length) {ctx.data.rateLimits={};ctx.dirty=true;}
  return ctx.data;
}
async function finishResponse(res,status,data,type='application/json'){let ctx=requestStore.getStore();if(ctx?.client){try{if(ctx.rollback){if(ctx.inTransaction)await ctx.client.query('ROLLBACK')}else{if(ctx.dirty)await ctx.client.query('UPDATE raabta_state SET data=$1::jsonb WHERE id=1',[JSON.stringify(ctx.data)]);if(ctx.inTransaction)await ctx.client.query('COMMIT')}}catch{status=500;res.cookie='';data={error:'Something went wrong. Please try again.'};type='application/json';try{await ctx.client.query('ROLLBACK')}catch{}}finally{ctx.client.release();ctx.client=null}}res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'",'Strict-Transport-Security':IS_PROD?'max-age=31536000; includeSubDomains':'','Set-Cookie':res.cookie||''});res.end(type.includes('json')?JSON.stringify(data):data)}
function send(res,status,data,type='application/json'){return finishResponse(res,status,data,type)}
const publicUser=u=>u?({id:u.id,name:u.name,email:u.email,role:u.role}):null;
const app=fs.readFileSync(path.join(__dirname,'index.html'));
const handler=(req,res)=>requestStore.run({data:null,client:null,dirty:false,inTransaction:false,rollback:false},async()=>{try{const u=new URL(req.url,'http://localhost');
if(req.method==='GET' && u.pathname==='/privacy.html')return send(res,200,fs.readFileSync(path.join(__dirname,'privacy.html')),'text/html; charset=utf-8');
if(req.method==='GET' && ['/assets/raabta.js','/assets/raabta.css'].includes(u.pathname)){
  const type=u.pathname.endsWith('.js')?'application/javascript':'text/css';
  return send(res,200,fs.readFileSync(path.join(__dirname,u.pathname.slice(1))),type+'; charset=utf-8');
}
const inputBody=req.method==='POST'?await readBody(req):null;
let d=await loadRequestData(req);
const client=requestStore.getStore().client, key=sessionKey(req);
const user=await sessionUser(key,d,client);
const ip=clientAddress(req);
const allowed=(group,id,max)=>allowAttempt(group,id,max,SECRET,client);
if(req.method==='GET'&&u.pathname==='/'){return send(res,200,app,'text/html; charset=utf-8')}
if(req.method==='GET'&&u.pathname==='/health')return send(res,200,{ok:true});
if(req.method==='GET'&&u.pathname==='/api/health')return send(res,200,{ok:true});
if(req.method==='GET'&&u.pathname==='/api/me')return send(res,200,{user:publicUser(user),freeSlots:Math.max(0,50-d.users.filter(x=>x.role==='guardian'&&!x.demo).length)});
if(req.method==='POST' && u.pathname==='/api/auth/register'){
  if(!await allowed('signup',ip,5))return send(res,429,{error:'Too many attempts. Try again shortly.'});
  const name=field(inputBody.name,'your name',100,true);
  const email=field(inputBody.email,'email',254,true).toLowerCase(), password=inputBody.password;
  if(!/^\S+@\S+\.\S+$/.test(email) || typeof password!=='string' || password.length<10 || password.length>256)
    return send(res,400,{error:'Enter a valid email and a password of 10 to 256 characters.'});
  d=db();
  if(d.users.some(x=>x.email===email))return send(res,409,{error:'An account with this email already exists.'});
  const claimed=d.users.filter(x=>x.role==='guardian'&&!x.demo).length;
  if(claimed>=50)return send(res,402,{error:'All free guardian accounts are claimed.'});
  const account={id:crypto.randomUUID(),email,name,role:'guardian',password:hashPassword(password),created:new Date().toISOString()};
  d.users.push(account);
  res.cookie=await startSession(account.id,d,client,save);
  if(client)save(d);
  return send(res,201,{user:publicUser(account),freeSlots:49-claimed});
}
if(req.method==='POST' && u.pathname==='/api/auth/login'){
  if(!await allowed('login',ip,12))return send(res,429,{error:'Too many attempts. Try again shortly.'});
  const email=field(inputBody.email,'email',254,true).toLowerCase();
  d=db();
  const account=d.users.find(x=>x.email===email);
  if(typeof inputBody.password!=='string' || inputBody.password.length>256 || !account || !passwordOk(inputBody.password,account.password))
    return send(res,401,{error:'Email or password is incorrect.'});
  res.cookie=await startSession(account.id,d,client,save);
  return send(res,200,{user:publicUser(account)});
}
if(req.method==='POST' && u.pathname==='/api/auth/logout'){
  res.cookie=await endSession(key,db(),client,save);
  return send(res,200,{ok:true});
}
if(req.method==='GET'&&u.pathname==='/api/qr.svg'){let token=u.searchParams.get('t'),p=d.people.find(x=>x.token===token&&x.active);if(!p)return send(res,404,{error:'Tag is unavailable'});const QR=require('qrcode'),base=process.env.RAABTA_BASE_URL||`${req.headers['x-forwarded-proto']||'http'}://${req.headers.host}`,svg=await QR.toString(`${base}/?t=${encodeURIComponent(token)}`,{type:'svg',margin:4,width:360,color:{dark:'#142b2a',light:'#ffffff'}});return send(res,200,svg,'image/svg+xml; charset=utf-8')}
if(req.method==='GET'&&u.pathname.startsWith('/api/tag/')){let token=decodeURIComponent(u.pathname.slice('/api/tag/'.length)),p=d.people.find(x=>x.token===token&&x.active);return send(res,200,p?{valid:true,finderNote:p.finderNote||""}:{valid:false})}
if(req.method==='POST' && u.pathname==='/api/report'){
  const input=inputBody;
  d=db();
  const person=d.people.find(person=>person.token===input.token && person.active);
  if(!person)return send(res,404,{error:'This tag is unavailable.'});
  const requestId=/^[a-f0-9-]{32,36}$/i.test(String(input.requestId||''))?input.requestId:null;
  const previous=requestId && d.reports.find(report=>report.personId===person.id && report.requestId===requestId);
  if(previous)return send(res,200,{id:previous.id});
  const landmark=field(input.landmark,'the landmark',120);
  const message=field(input.message,'the message',300);
  const callback=field(input.callback,'the callback number',24);
  const location=locationPin(input.location);
  if(!landmark && !location)return send(res,400,{error:'Add a nearby landmark or share your location.'});
  if(!await allowed('report-ip',ip,6) || !await allowed('report-tag',person.id,6))
    return send(res,429,{error:'Please wait a minute before sending another report.'});
  // Local file reads must follow the last asynchronous check, just as PostgreSQL writes use the row lock.
  d=db();
  if(!d.people.some(p=>p.id===person.id && p.token===input.token && p.active))return send(res,404,{error:'This tag is unavailable.'});
  const concurrent=requestId && d.reports.find(r=>r.personId===person.id && r.requestId===requestId);
  if(concurrent)return send(res,200,{id:concurrent.id});
  const report={id:'R-'+crypto.randomBytes(6).toString('hex').toUpperCase(),requestId,personId:person.id,person:person.name,kind:person.type,landmark,
    message,callback,location,
    status:'New',created:new Date().toISOString(),updates:[]};
  d.reports.unshift(report);
  d.history.unshift({reportId:report.id,text:'Finder report received',at:report.created,private:false});
  save(d);return send(res,201,{id:report.id});
}
if(u.pathname==='/api/state'&&req.method==='GET'){if(!user)return send(res,401,{error:'Please sign in.'});let people=user.role==='coordinator'?d.people:d.people.filter(p=>p.ownerId===user.id),ids=new Set(people.map(p=>p.id)),reports=user.role==='coordinator'?d.reports:d.reports.filter(r=>ids.has(r.personId)),rids=new Set(reports.map(r=>r.id)),history=d.history.filter(h=>rids.has(h.reportId)&&(user.role==='coordinator'||!h.private));return send(res,200,{people,reports,history,user:publicUser(user)})}
if(req.method==='POST' && u.pathname==='/api/people'){
  if(user?.role!=='guardian')return send(res,401,{error:'Guardian sign-in required.'});
  const name=field(inputBody.name,'the name',100,true), type=field(inputBody.type,'the support type',40,true);
  const phone=field(inputBody.phone,'the guardian number',30,true);
  const notes=field(inputBody.notes,'the private note',500), finderNote=field(inputBody.finderNote,'the finder note',500);
  const age=inputBody.age==null || inputBody.age===''?null:Number(inputBody.age);
  if(age!==null && (!['string','number'].includes(typeof inputBody.age)||!Number.isInteger(age)||age<1||age>120))
    return send(res,400,{error:'Enter an age between 1 and 120.'});
  d=db();
  const p={id:crypto.randomUUID(),name,type,phone,notes,finderNote,age,token:crypto.randomBytes(32).toString('hex'),
    active:true,guardian:user.name,ownerId:user.id,created:new Date().toISOString()};
  d.people.unshift(p);save(d);return send(res,201,p);
}
if(req.method==='POST' && u.pathname.startsWith('/api/report/')){
  if(user?.role!=='coordinator')return send(res,403,{error:'Coordinator access required.'});
  d=db();
  const id=u.pathname.split('/').pop(), report=d.reports.find(x=>x.id===id);
  if(!report)return send(res,404,{error:'Case not found.'});
  const update=field(inputBody.update,'the update',300), note=field(inputBody.note,'the private note',500);
  const status=inputBody.status, contact=inputBody.contact;
  if((status!==undefined&&!['New','In Progress','Resolved'].includes(status)) ||
    (contact!==undefined&&typeof contact!=='boolean') || !(update||note||status||contact))
    return send(res,400,{error:'Choose a case change or enter an update.'});
  const at=new Date().toISOString();
  function record(text,privateEntry){
    d.history.unshift({reportId:id,text,at,private:privateEntry,actorId:user.id});
    if(!privateEntry)(report.updates ||= []).push({text,at,private:false});
  }
  if(status)report.status=status;
  if(update||status)record(update||'Case moved to '+status,false);
  if(note)record(note,true);
  if(contact)record('Guardian contact attempt recorded',true);
  save(d);return send(res,200,{id,status:report.status});
}
if(req.method==='POST' && u.pathname.startsWith('/api/finder-note/')){
  if(user?.role!=='guardian') return send(res,403,{error:'Guardian access required.'});
  const input=inputBody;
  if(typeof input.finderNote!=='string'||input.finderNote.length>500) return send(res,400,{error:'Use up to 500 characters.'});
  const current=db();
  const profile=current.people.find(person=>person.id===u.pathname.split('/').pop() && person.ownerId===user.id);
  if(!profile) return send(res,404,{error:'Profile unavailable.'});
  profile.finderNote=input.finderNote.trim();
  save(current);
  return send(res,200,{finderNote:profile.finderNote});
}
if(req.method==='POST'&&u.pathname.startsWith('/api/replace/')){if(!user||user.role!=='guardian')return send(res,403,{error:'Guardian access required.'});d=db();let id=u.pathname.split('/').pop(),p=d.people.find(x=>x.id===id&&x.ownerId===user.id);if(!p)return send(res,404,{error:'Profile not found'});p.token=crypto.randomBytes(32).toString('hex');save(d);return send(res,200,p)}
send(res,404,{error:'Not found'});
}catch(e){const ctx=requestStore.getStore();if(ctx)ctx.rollback=true;if(e.status===400 || e.status===413)return send(res,e.status,{error:e.message});console.error('Request failed');return send(res,500,{error:'Something went wrong. Please try again.'})}});
if(require.main===module)http.createServer(handler).listen(PORT,()=>console.log(`Raabta QR running at http://localhost:${PORT}`));
module.exports=handler;
