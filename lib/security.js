const crypto = require('node:crypto');
const net = require('node:net');

const minute = 60_000;
const week = 7 * 24 * 60 * minute;
const localLimits = new Map();
let nextCleanup = 0;

function invalid(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function parseBody(raw) {
  if (Buffer.byteLength(raw) > 20_000) throw invalid('Request is too large.', 413);
  let data;
  try { data = JSON.parse(raw || '{}'); }
  catch { throw invalid('Enter a valid JSON object.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid('Enter a valid JSON object.');
  return data;
}

async function readBody(req) {
  if (Number(req.headers['content-length']) > 20_000) throw invalid('Request is too large.', 413);
  if (req.body !== undefined) {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8')
      : typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    return parseBody(raw);
  }
  const raw = await new Promise((resolve, reject) => {
    let chunks = [], bytes = 0;
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 20_000) { chunks = []; reject(invalid('Request is too large.', 413)); }
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('aborted', () => reject(invalid('Request was interrupted.')));
    req.on('error', reject);
  });
  return parseBody(raw);
}

function field(value, label, max, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw invalid('Check ' + label + ' (up to ' + max + ' characters).');
  }
  return value.trim();
}

function locationPin(pin) {
  if (pin == null) return null;
  function coordinate(value, max) {
    if (!['number','string'].includes(typeof value) || String(value).trim() === '' ||
        !Number.isFinite(Number(value)) || Math.abs(Number(value)) > max) {
      throw invalid('Choose a valid location or enter a nearby landmark.');
    }
    return Number(value);
  }
  return { lat: coordinate(pin.lat, 90), lng: coordinate(pin.lng, 180) };
}

function clientAddress(req) {
  const forwarded = process.env.VERCEL === '1' && req.headers['x-vercel-forwarded-for'];
  const ip = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '';
  return net.isIP(ip) ? ip : req.socket.remoteAddress || 'local';
}

async function allowAttempt(group, identity, max, secret, client) {
  const key = crypto.createHmac('sha256', secret).update(group + ':' + identity).digest('hex');
  const now = Date.now();
  if (now >= nextCleanup) {
    if (client) {
      await client.query('DELETE FROM raabta_rate_limits WHERE expires_at <= now()');
      await client.query('DELETE FROM raabta_sessions WHERE expires_at <= now()');
    } else {
      for (const [id, entry] of localLimits) if (entry.until <= now) localLimits.delete(id);
    }
    nextCleanup = now + minute;
  }
  if (client) {
    const { rows } = await client.query(
      "INSERT INTO raabta_rate_limits AS bucket (bucket_key, attempts, expires_at) VALUES ($1, 1, now() + interval '1 minute') " +
      "ON CONFLICT (bucket_key) DO UPDATE SET attempts = CASE WHEN bucket.expires_at <= now() THEN 1 ELSE LEAST(bucket.attempts + 1, $2::int + 1) END, " +
      "expires_at = CASE WHEN bucket.expires_at <= now() THEN now() + interval '1 minute' ELSE bucket.expires_at END RETURNING attempts",
      [key, max]
    );
    return rows[0].attempts <= max;
  }
  let bucket = localLimits.get(key);
  if (!bucket || bucket.until <= now) {
    bucket = { count:0, until:now + minute };
    localLimits.set(key, bucket);
  }
  return ++bucket.count <= max;
}

const digest = token => crypto.createHash('sha256').update(token).digest('hex');
function sessionKey(req) {
  const token = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('rq_session='))?.slice(11);
  return token && /^[0-9a-f]{64}$/.test(token) ? digest(token) : null;
}
function cookie(token, age) {
  return 'rq_session=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age +
    (process.env.NODE_ENV === 'production' ? '; Secure' : '');
}
async function sessionUser(key, data, client) {
  if (!key) return null;
  let userId;
  if (client) {
    const {rows} = await client.query('SELECT user_id FROM raabta_sessions WHERE token_hash=$1 AND expires_at > now()', [key]);
    userId = rows[0]?.user_id;
  } else {
    const session = data.sessions?.[key];
    if (session && session.expires > Date.now()) userId = session.userId;
  }
  return data.users.find(user => user.id === userId) || null;
}
async function startSession(userId, data, client, save) {
  const token = crypto.randomBytes(32).toString('hex');
  if (client) {
    await client.query("INSERT INTO raabta_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '7 days')", [digest(token), userId]);
  } else {
    data.sessions ||= {};
    const now = Date.now();
    for (const [key,s] of Object.entries(data.sessions)) if (s.expires <= now) delete data.sessions[key];
    data.sessions[digest(token)] = { userId, expires:now + week };
    save(data);
  }
  return cookie(token, week / 1000);
}
async function endSession(key, data, client, save) {
  if (key && client) await client.query('DELETE FROM raabta_sessions WHERE token_hash=$1', [key]);
  else if (key && data.sessions?.[key]) { delete data.sessions[key]; save(data); }
  return cookie('', 0);
}
module.exports = {invalid, readBody, field, locationPin, clientAddress, allowAttempt, sessionKey, sessionUser, startSession, endSession};
