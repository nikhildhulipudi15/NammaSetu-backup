const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomBytes, randomUUID, scrypt: scryptCallback, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'reports.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const scrypt = promisify(scryptCallback);
const sessions = new Map();
const SESSION_COOKIE = 'nammasetu_session';

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(payload));
}

async function readReports() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const savedReports = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
    return savedReports.filter((report) => !report.sample).map((report) => ({
      ...report,
      // Older prototype statuses were self-advanced and did not come from an authority.
      status: ['Submitted by me', 'Resolved by me'].includes(report.status) ? report.status : 'Ready to send',
    }));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await fs.writeFile(DATA_FILE, '[]');
    return [];
  }
}

async function writeReports(reports) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(DATA_FILE, JSON.stringify(reports, null, 2));
}

async function readUsers() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    return JSON.parse(await fs.readFile(USERS_FILE, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await fs.writeFile(USERS_FILE, '[]');
    return [];
  }
}

async function writeUsers(users) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(USERS_FILE, JSON.stringify(users, null, 2));
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

function cookieValue(req, name) {
  const cookies = (req.headers.cookie || '').split(';');
  const entry = cookies.map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : '';
}

function setSession(res, userId) {
  const token = randomBytes(32).toString('base64url');
  sessions.set(token, { userId, expiresAt: Date.now() + 12 * 60 * 60 * 1000 });
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`);
}

function clearSession(req, res) {
  const token = cookieValue(req, SESSION_COOKIE);
  if (token) sessions.delete(token);
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
}

async function currentUser(req) {
  const token = cookieValue(req, SESSION_COOKIE);
  const session = sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return null;
  }
  const users = await readUsers();
  return users.find((user) => user.id === session.userId) || null;
}

async function passwordHash(password, salt) {
  return (await scrypt(password, salt, 64)).toString('hex');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(Object.assign(new Error('Request is too large.'), { status: 413 }));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch {
        reject(Object.assign(new Error('Please send valid JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function clean(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

async function handleApi(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, name: 'NammaSetu API', auth: true });
  }

  if (req.method === 'GET' && url.pathname === '/api/auth/me') {
    const user = await currentUser(req);
    return sendJson(res, 200, { user: user ? publicUser(user) : null });
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/register') {
    const body = await readBody(req);
    const name = clean(body.name, 80);
    const email = clean(body.email, 254).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    if (name.length < 2) return sendJson(res, 422, { error: 'Enter your name (at least 2 characters).' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 422, { error: 'Enter a valid email address.' });
    if (password.length < 8 || password.length > 128) return sendJson(res, 422, { error: 'Use a password between 8 and 128 characters.' });

    const users = await readUsers();
    if (users.some((user) => user.email === email)) {
      return sendJson(res, 409, { error: 'An account already uses that email. Sign in instead.' });
    }
    const salt = randomBytes(16).toString('hex');
    const user = {
      id: randomUUID(),
      name,
      email,
      passwordSalt: salt,
      passwordHash: await passwordHash(password, salt),
      createdAt: new Date().toISOString(),
    };
    users.push(user);
    await writeUsers(users);
    setSession(res, user.id);
    return sendJson(res, 201, { user: publicUser(user) });
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/login') {
    const body = await readBody(req);
    const email = clean(body.email, 254).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length > 128) return sendJson(res, 401, { error: 'Email or password is incorrect.' });
    const users = await readUsers();
    const user = users.find((item) => item.email === email);
    if (!user || !password) return sendJson(res, 401, { error: 'Email or password is incorrect.' });
    const supplied = Buffer.from(await passwordHash(password, user.passwordSalt), 'hex');
    const stored = Buffer.from(user.passwordHash, 'hex');
    if (supplied.length !== stored.length || !timingSafeEqual(supplied, stored)) {
      return sendJson(res, 401, { error: 'Email or password is incorrect.' });
    }
    setSession(res, user.id);
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
    clearSession(req, res);
    return sendJson(res, 200, { ok: true });
  }

  const user = await currentUser(req);
  if (!user) return sendJson(res, 401, { error: 'Sign in to access your reports.' });

  if (req.method === 'GET' && url.pathname === '/api/reports') {
    const allReports = await readReports();
    const reports = allReports.filter((report) => report.userId === user.id);
    reports.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return sendJson(res, 200, { reports, user: publicUser(user) });
  }

  if (req.method === 'POST' && url.pathname === '/api/reports') {
    const body = await readBody(req);
    const description = clean(body.description);
    const category = clean(body.category, 40) || 'Other';
    const suppliedArea = clean(body.area, 80);
    const landmark = clean(body.landmark, 120);
    const language = clean(body.language, 30) || 'English';
    const hasLatitude = body.latitude !== undefined && body.latitude !== null;
    const hasLongitude = body.longitude !== undefined && body.longitude !== null;

    if (description.length < 8) {
      return sendJson(res, 422, { error: 'Tell us a little more about what needs fixing.' });
    }
    if (hasLatitude !== hasLongitude) {
      return sendJson(res, 422, { error: 'Send both GPS coordinates together.' });
    }
    if (hasLatitude && (
      typeof body.latitude !== 'number' || !Number.isFinite(body.latitude) || body.latitude < -90 || body.latitude > 90 ||
      typeof body.longitude !== 'number' || !Number.isFinite(body.longitude) || body.longitude < -180 || body.longitude > 180
    )) {
      return sendJson(res, 422, { error: 'GPS coordinates are invalid.' });
    }
    const area = suppliedArea || (hasLatitude ? `GPS ${body.latitude.toFixed(5)}, ${body.longitude.toFixed(5)}` : '');
    if (!area) return sendJson(res, 422, { error: 'Add an area or GPS location for this report.' });

    const reports = await readReports();
    const serial = 109 + reports.filter((report) => !report.sample).length;
    const report = {
      id: `NS-${new Date().getFullYear().toString().slice(-2)}-${String(serial).padStart(4, '0')}`,
      description,
      category,
      area,
      landmark,
      language,
      latitude: hasLatitude ? body.latitude : null,
      longitude: hasLongitude ? body.longitude : null,
      status: 'Ready to send',
      createdAt: new Date().toISOString(),
      userId: user.id,
    };
    reports.unshift(report);
    await writeReports(reports);
    return sendJson(res, 201, { report });
  }

  const match = url.pathname.match(/^\/api\/reports\/([^/]+)$/);
  if (req.method === 'PATCH' && match) {
    const body = await readBody(req);
    const allowed = ['Submitted by me', 'Resolved by me'];
    if (!allowed.includes(body.status)) {
      return sendJson(res, 422, { error: 'Choose a valid personal follow-up status.' });
    }
    const reports = await readReports();
    const report = reports.find((item) => item.id === decodeURIComponent(match[1]) && item.userId === user.id);
    if (!report) return sendJson(res, 404, { error: 'We could not find that report.' });
    const validTransition = (report.status === 'Ready to send' && body.status === 'Submitted by me') ||
      (report.status === 'Submitted by me' && body.status === 'Resolved by me');
    if (!validTransition) {
      return sendJson(res, 409, { error: 'Follow the case steps in order: submit it, then mark it resolved.' });
    }
    report.status = body.status;
    await writeReports(reports);
    return sendJson(res, 200, { report });
  }

  return sendJson(res, 404, { error: 'That API route does not exist.' });
}

async function serveStatic(req, res, url) {
  const requestedPath = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const resolved = path.resolve(PUBLIC, `.${requestedPath}`);
  if (!resolved.startsWith(`${PUBLIC}${path.sep}`)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  try {
    const content = await fs.readFile(resolved);
    res.writeHead(200, {
      'Content-Type': contentTypes[path.extname(resolved)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(content);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    throw error;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      return res.end('Method not allowed');
    }
    return await serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) sendJson(res, error.status || 500, { error: error.message || 'Something went wrong.' });
    else res.destroy();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`NammaSetu is running at http://${HOST}:${PORT}`);
});
