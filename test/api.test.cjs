const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {Pool} = require('pg');

test('Raabta API with fictional cases', {timeout:60000}, async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'raabta-api-'));
  const file = path.join(temp, 'fixture.json');
  const children = [];
  const secret = crypto.randomBytes(32).toString('hex');
  const password = 'Fictional-coordinator-test-password';
  let pool, schema, database = '';
  const pgUrl = process.env.RAABTA_TEST_DATABASE_URL;
  t.after(async () => {
    try {
      await Promise.all(children.map(async child => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const exit = once(child,'exit');
        child.kill();
        await exit;
      }));
      if (schema) await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    } finally {
      if (pool) await pool.end();
      if (fs.existsSync(file)) fs.unlinkSync(file);
      fs.rmdirSync(temp);
    }
  });
  if (pgUrl) {
    const url = new URL(pgUrl);
    assert(['localhost','127.0.0.1','[::1]'].includes(url.hostname) && url.pathname === '/raabta_test',
      'Use a disposable loopback database named raabta_test');
    pool = new Pool({connectionString:pgUrl});
    const name = 'test_' + crypto.randomBytes(12).toString('hex');
    await pool.query('CREATE SCHEMA ' + name);
    schema = name;
    url.searchParams.set('options','-csearch_path=' + schema);
    database = url.href;
  }
  async function worker() {
    const child = spawn(process.execPath, ['-e',
      "require('node:http').createServer(require('./server')).listen(0,'127.0.0.1',function(){process.send(this.address().port)})"],
      {cwd:path.resolve(__dirname,'..'), stdio:['ignore','inherit','inherit','ipc'],
       env:{...process.env, NODE_ENV:pgUrl?'production':'development', DATA_FILE:file,
         VERCEL:'1', DATABASE_URL:database, SESSION_SECRET:secret, RAABTA_COORDINATOR_PASSWORD:password}});
    children.push(child);
    const port = await new Promise((resolve,reject) => {
      child.once('message',resolve);
      child.once('error',reject);
      child.once('exit',()=>reject(Error('Test server exited during startup')));
    });
    return 'http://127.0.0.1:' + port;
  }
  const origin = await worker();
  const peer = pgUrl ? await worker() : origin;
  function api(route, data, cookie='', site=origin, ip='192.0.2.1') {
    return fetch(site + route, {
      method:data===undefined?'GET':'POST',
      headers:{'Content-Type':'application/json', Cookie:cookie, 'x-vercel-forwarded-for':ip},
      body: data === undefined ? undefined : JSON.stringify(data)
    });
  }
  function cookie(r) {return r.headers.get('set-cookie').split(';')[0]}
  async function guardian(name) {
    const r=await api('/api/auth/register',{name,email:name+'@example.invalid',password:'Fictional-local-password'});
    assert.equal(r.status,201);
    return cookie(r);
  }
  const owner=await guardian('Owner'), other=await guardian('Other');
  const credentials=pgUrl?{email:'coordinator@raabta.app',password}:{email:'coordinator@raabta.demo',password:'RaabtaCoord2026!'};
  const login=await api('/api/auth/login',credentials);
  assert.equal(login.status,200);
  const coordinator=cookie(login);
  const header=login.headers.get('set-cookie');
  for(const flag of ['HttpOnly','SameSite=Lax','Max-Age=604800'])assert(header.includes(flag));
  if(pgUrl)assert(header.includes('; Secure'));
  async function tag(name) {
    const r=await api('/api/people',{name,type:'Child',phone:'0300 0000000',notes:'Private fixture',finderNote:'Speak Urdu.'},owner);
    assert.equal(r.status,201);
    return r.json();
  }
  const first=await tag('First test profile');
  const publicTag=()=>api('/api/tag/'+first.token);
  await t.test('finders see only the public note and guardians see only their own profiles',async()=>{
    assert.match(first.token,/^[a-f0-9]{64}$/);
    assert.deepEqual(await (await publicTag()).json(),{valid:true,finderNote:'Speak Urdu.'});
    assert.equal((await api('/api/state')).status,401);
    assert.equal((await (await api('/api/state',undefined,other)).json()).people.length,0);
    assert.equal((await api('/api/finder-note/'+first.id,{finderNote:'Edited'},other)).status,404);
    assert.match(await (await api('/privacy.html')).text(),/no automatic deletion period/);
    if(pgUrl){
      assert.equal((await api('/api/auth/login',{email:'coordinator@raabta.demo',password:'RaabtaCoord2026!'})).status,401);
      assert.deepEqual(await (await api('/api/tag/raabta-demo-ayesha')).json(),{valid:false});
    }
  });
  await t.test('report validation bounds fields, payload size and coordinates',async()=>{
    const report=body=>api('/api/report',{token:first.token,landmark:'Fictional gate',...body});
    assert.equal((await report({message:'a'.repeat(301)})).status,400);
    assert.equal((await report({callback:['fictional']})).status,400);
    assert.equal((await report({location:{lat:91,lng:0}})).status,400);
    assert.equal((await report({landmark:''})).status,400);
    assert.equal((await report({message:'a'.repeat(20001)})).status,413);
  });
  await t.test('concurrent reports, receipt retries and retention after resolution',async()=>{
    const data={token:first.token,landmark:'Fictional gate',requestId:crypto.randomUUID()};
    const duplicates=await Promise.all([origin,peer].map(site=>api('/api/report',data,'',site)));
    assert.deepEqual(duplicates.map(r=>r.status).sort(),[200,201]);
    const receipts=await Promise.all(duplicates.map(r=>r.json()));
    assert.equal(receipts[0].id,receipts[1].id);
    const id=receipts[0].id;
    const distinct=await Promise.all([origin,peer].map((site,i)=>api('/api/report',
      {token:first.token,landmark:'Fixture gate '+i,requestId:crypto.randomUUID()},'',site)));
    assert.deepEqual(distinct.map(r=>r.status),[201,201]);
    assert.equal((await api('/api/report/'+id,{status:'Resolved'},owner)).status,403);
    assert.equal((await api('/api/report/'+id,{status:'Resolved',note:'Private staff fixture'},coordinator)).status,200);
    const state=await (await api('/api/state',undefined,owner,peer)).json();
    assert.equal(state.reports.length,3);
    const report=state.reports.find(r=>r.id===id);
    assert.equal(report.status,'Resolved');
    assert.equal(report.location,null);
    assert.equal(report.landmark,'Fictional gate');
    assert(state.history.every(entry=>!entry.private));
    assert.equal((await (await api('/api/state',undefined,other)).json()).reports.length,0);
  });
  await t.test('replacing a tag retires its link and signing out revokes a session',async()=>{
    const replaced=await api('/api/replace/'+first.id,{},owner);
    assert.equal(replaced.status,200);
    assert.notEqual((await replaced.json()).token,first.token);
    assert.deepEqual(await (await publicTag()).json(),{valid:false});
    assert.equal((await api('/api/auth/logout',{},other)).status,200);
    assert.equal((await api('/api/state',undefined,other,peer)).status,401);
  });
  await t.test('report budgets are shared per tag and per client',async()=>{
    const target=await tag('Tag budget');
    const report=(tag,ip,site)=>api('/api/report',{token:tag.token,landmark:'Sample gate'},'',site,ip);
    for(let i=0;i<6;i++)assert.equal((await report(target,'192.0.2.'+(20+i),i%2?peer:origin)).status,201);
    assert.equal((await report(target,'192.0.2.80',peer)).status,429);
    const tags=[await tag('Client A'),await tag('Client B')];
    for(let i=0;i<6;i++)assert.equal((await report(tags[i%2],'192.0.2.90',i%2?peer:origin)).status,201);
    assert.equal((await report(tags[0],'192.0.2.90',peer)).status,429);
  });
  await t.test('login limits span workers and expired sessions require sign-in',async()=>{
    const ip='192.0.2.100';
    for(let i=0;i<12;i++)assert.equal((await api('/api/auth/login',{email:'unused@example.invalid',password:'fictional'},'',i%2?origin:peer,ip)).status,401);
    assert.equal((await api('/api/auth/login',credentials,'',peer,ip)).status,429);
    const hash=crypto.createHash('sha256').update(owner.split('=')[1]).digest('hex');
    if(pool)await pool.query('UPDATE '+schema+".raabta_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[hash]);
    else{
      const data=JSON.parse(fs.readFileSync(file));
      data.sessions[hash].expires=0;
      fs.writeFileSync(file,JSON.stringify(data));
    }
    assert.equal((await api('/api/state',undefined,owner,peer)).status,401);
  });
});
