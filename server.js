/**
 * Suivi Calories & Sport — serveur tout-en-un (PostgreSQL).
 *
 * Stack : Node.js (http natif) + PostgreSQL (via le module "pg").
 * Conçu pour un hébergement en ligne (Render + Neon) avec données 100% persistantes.
 *
 * Variables d'environnement :
 *   DATABASE_URL   chaîne de connexion PostgreSQL (obligatoire en ligne)
 *   APP_PASSWORD   mot de passe d'accès partagé (si vide → accès libre, pratique en local)
 *   PORT           port d'écoute (fourni automatiquement par l'hébergeur)
 *
 * Lancer en local :  DATABASE_URL=postgres://... APP_PASSWORD=secret node server.js
 */

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/calsport';
const APP_PASSWORD = process.env.APP_PASSWORD || '';

// Jeton d'authentification dérivé du mot de passe (jamais stocké en clair côté client).
const AUTH_TOKEN = APP_PASSWORD
  ? crypto.createHash('sha256').update('calsport::' + APP_PASSWORD).digest('hex')
  : '';
const AUTH_ENABLED = AUTH_TOKEN !== '';

/* ------------------------------------------------------------------ */
/*  Base de données                                                    */
/* ------------------------------------------------------------------ */

const isLocal = /localhost|127\.0\.0\.1/.test(DATABASE_URL);
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: isLocal ? false : { rejectUnauthorized: false }, // Neon/Render exigent SSL
  max: 5,
  idleTimeoutMillis: 30000,
});

async function query(text, params) {
  return pool.query(text, params);
}

// Création du schéma + des deux profils par défaut, avec une petite logique
// de nouvelle tentative (la base infogérée peut « se réveiller » au 1er appel).
async function initDb(retries = 5) {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS users (
        id   INTEGER PRIMARY KEY,
        name TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meals (
        id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        date       TEXT    NOT NULL,
        name       TEXT    NOT NULL,
        quantity   REAL,
        calories   INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS workouts (
        id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        date        TEXT    NOT NULL,
        title       TEXT    NOT NULL,
        performance TEXT,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE INDEX IF NOT EXISTS idx_meals_user_date    ON meals(user_id, date);
      CREATE INDEX IF NOT EXISTS idx_workouts_user_date ON workouts(user_id, date);
    `);

    const { rows } = await query('SELECT COUNT(*)::int AS n FROM users');
    if (rows[0].n === 0) {
      await query('INSERT INTO users (id, name) VALUES (1, $1), (2, $2)', ['Profil A', 'Profil B']);
    }
    console.log('  Base de données prête.');
  } catch (err) {
    if (retries > 0) {
      console.log(`  Base indisponible, nouvelle tentative dans 2 s… (${retries})`);
      await new Promise((r) => setTimeout(r, 2000));
      return initDb(retries - 1);
    }
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/*  Aides HTTP                                                         */
/* ------------------------------------------------------------------ */

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch { reject(new Error('JSON invalide')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  header.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function isAuthed(req) {
  if (!AUTH_ENABLED) return true;
  return parseCookies(req).auth === AUTH_TOKEN;
}

function isHttps(req) {
  return req.headers['x-forwarded-proto'] === 'https';
}

function validUser(id) { return id === 1 || id === 2; }
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ------------------------------------------------------------------ */
/*  Routeur API                                                        */
/* ------------------------------------------------------------------ */

async function handleApi(req, res, url) {
  const { pathname, searchParams } = url;
  const method = req.method;

  // --- Authentification --------------------------------------------
  if (pathname === '/api/config' && method === 'GET') {
    return sendJSON(res, 200, { authRequired: AUTH_ENABLED, authed: isAuthed(req) });
  }

  if (pathname === '/api/login' && method === 'POST') {
    const body = await readBody(req);
    const pw = String(body.password || '');
    const ok = AUTH_ENABLED &&
      pw.length === APP_PASSWORD.length &&
      crypto.timingSafeEqual(Buffer.from(pw), Buffer.from(APP_PASSWORD));
    if (!ok) return sendJSON(res, 401, { error: 'Mot de passe incorrect' });
    const secure = isHttps(req) ? ' Secure;' : '';
    res.setHeader('Set-Cookie',
      `auth=${AUTH_TOKEN}; HttpOnly; Path=/; Max-Age=31536000; SameSite=Lax;${secure}`);
    return sendJSON(res, 200, { ok: true });
  }

  if (pathname === '/api/logout' && method === 'POST') {
    res.setHeader('Set-Cookie', 'auth=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax;');
    return sendJSON(res, 200, { ok: true });
  }

  // Toutes les autres routes exigent d'être authentifié.
  if (!isAuthed(req)) return sendJSON(res, 401, { error: 'Authentification requise' });

  // --- Utilisateurs -------------------------------------------------
  if (pathname === '/api/users' && method === 'GET') {
    const { rows } = await query('SELECT id, name FROM users ORDER BY id');
    return sendJSON(res, 200, rows);
  }

  const userMatch = pathname.match(/^\/api\/users\/(\d+)$/);
  if (userMatch && method === 'PUT') {
    const id = Number(userMatch[1]);
    if (!validUser(id)) return sendJSON(res, 404, { error: 'Utilisateur inconnu' });
    const body = await readBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendJSON(res, 400, { error: 'Le nom est requis' });
    await query('UPDATE users SET name = $1 WHERE id = $2', [name.slice(0, 40), id]);
    return sendJSON(res, 200, { id, name: name.slice(0, 40) });
  }

  // --- Repas / Calories --------------------------------------------
  if (pathname === '/api/meals' && method === 'GET') {
    const userId = Number(searchParams.get('userId'));
    const date = searchParams.get('date');
    if (!validUser(userId)) return sendJSON(res, 400, { error: 'userId invalide' });
    if (!DATE_RE.test(date || '')) return sendJSON(res, 400, { error: 'date invalide' });
    const { rows } = await query(
      `SELECT id, name, quantity, calories, created_at
         FROM meals WHERE user_id = $1 AND date = $2 ORDER BY id ASC`,
      [userId, date]
    );
    const total = rows.reduce((s, r) => s + r.calories, 0);
    return sendJSON(res, 200, { meals: rows, total });
  }

  if (pathname === '/api/meals' && method === 'POST') {
    const body = await readBody(req);
    const userId = Number(body.userId);
    const date = String(body.date || '');
    const name = String(body.name || '').trim();
    const calories = Math.round(Number(body.calories));
    const quantity = (body.quantity === '' || body.quantity == null) ? null : Number(body.quantity);

    if (!validUser(userId)) return sendJSON(res, 400, { error: 'userId invalide' });
    if (!DATE_RE.test(date)) return sendJSON(res, 400, { error: 'date invalide' });
    if (!name) return sendJSON(res, 400, { error: "Le nom de l'aliment est requis" });
    if (!Number.isFinite(calories) || calories < 0)
      return sendJSON(res, 400, { error: 'Calories invalides' });

    const { rows } = await query(
      `INSERT INTO meals (user_id, date, name, quantity, calories)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [userId, date, name.slice(0, 80), quantity, calories]
    );
    return sendJSON(res, 201, { id: rows[0].id, name: name.slice(0, 80), quantity, calories });
  }

  const mealMatch = pathname.match(/^\/api\/meals\/(\d+)$/);
  if (mealMatch && method === 'DELETE') {
    const id = Number(mealMatch[1]);
    const userId = Number(searchParams.get('userId'));
    if (!validUser(userId)) return sendJSON(res, 400, { error: 'userId invalide' });
    await query('DELETE FROM meals WHERE id = $1 AND user_id = $2', [id, userId]);
    return sendJSON(res, 200, { ok: true });
  }

  // --- Sport / Séances ---------------------------------------------
  if (pathname === '/api/workouts' && method === 'GET') {
    const userId = Number(searchParams.get('userId'));
    if (!validUser(userId)) return sendJSON(res, 400, { error: 'userId invalide' });

    if (searchParams.get('history') === '1') {
      const { rows } = await query(
        `SELECT id, date, title, performance, created_at
           FROM workouts WHERE user_id = $1
          ORDER BY date DESC, id DESC LIMIT 60`,
        [userId]
      );
      return sendJSON(res, 200, { workouts: rows });
    }
    const start = searchParams.get('start');
    const end = searchParams.get('end');
    if (!DATE_RE.test(start || '') || !DATE_RE.test(end || ''))
      return sendJSON(res, 400, { error: 'start/end invalides' });
    const { rows } = await query(
      `SELECT id, date, title, performance, created_at
         FROM workouts WHERE user_id = $1 AND date BETWEEN $2 AND $3
        ORDER BY date ASC, id ASC`,
      [userId, start, end]
    );
    return sendJSON(res, 200, { workouts: rows });
  }

  if (pathname === '/api/workouts' && method === 'POST') {
    const body = await readBody(req);
    const userId = Number(body.userId);
    const date = String(body.date || '');
    const title = String(body.title || '').trim();
    const performance = String(body.performance || '').trim();

    if (!validUser(userId)) return sendJSON(res, 400, { error: 'userId invalide' });
    if (!DATE_RE.test(date)) return sendJSON(res, 400, { error: 'date invalide' });
    if (!title) return sendJSON(res, 400, { error: 'Le titre de la séance est requis' });

    const { rows } = await query(
      `INSERT INTO workouts (user_id, date, title, performance)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [userId, date, title.slice(0, 80), performance]
    );
    return sendJSON(res, 201, { id: rows[0].id, date, title: title.slice(0, 80), performance });
  }

  const workoutMatch = pathname.match(/^\/api\/workouts\/(\d+)$/);
  if (workoutMatch && method === 'PUT') {
    const id = Number(workoutMatch[1]);
    const body = await readBody(req);
    const userId = Number(body.userId);
    const title = String(body.title || '').trim();
    const performance = String(body.performance || '').trim();
    if (!validUser(userId)) return sendJSON(res, 400, { error: 'userId invalide' });
    if (!title) return sendJSON(res, 400, { error: 'Le titre de la séance est requis' });
    await query('UPDATE workouts SET title = $1, performance = $2 WHERE id = $3 AND user_id = $4',
      [title.slice(0, 80), performance, id, userId]);
    return sendJSON(res, 200, { id, title: title.slice(0, 80), performance });
  }

  if (workoutMatch && method === 'DELETE') {
    const id = Number(workoutMatch[1]);
    const userId = Number(searchParams.get('userId'));
    if (!validUser(userId)) return sendJSON(res, 400, { error: 'userId invalide' });
    await query('DELETE FROM workouts WHERE id = $1 AND user_id = $2', [id, userId]);
    return sendJSON(res, 200, { ok: true });
  }

  return sendJSON(res, 404, { error: 'Route inconnue' });
}

/* ------------------------------------------------------------------ */
/*  Fichiers statiques                                                 */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403).end('Forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Page introuvable');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

/* ------------------------------------------------------------------ */
/*  Serveur                                                            */
/* ------------------------------------------------------------------ */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error(err);
    sendJSON(res, 500, { error: 'Erreur serveur' });
  }
});

initDb()
  .then(() => {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`\n  Suivi Calories & Sport`);
      console.log(`  ➜  http://localhost:${PORT}`);
      console.log(`  Authentification : ${AUTH_ENABLED ? 'activée (mot de passe)' : 'désactivée (APP_PASSWORD non défini)'}\n`);
    });
  })
  .catch((err) => {
    console.error('Impossible d’initialiser la base de données :', err.message);
    process.exit(1);
  });
