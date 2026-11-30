import { handleGhostJournal } from "./ghost-journal.js";
import { handleAtlasPlayer,handleAtlasAdmin,ensureAtlasTables,ATLAS_ADMIN_PREVIEW_SENDER } from "./atlas-program.js";
import { ILYA_FINE_FILENAME, ILYA_FINE_BASE64 } from "./dossier-ilya-romanov-fine.js";
const encoder = new TextEncoder();
const ADMIN_EMAIL = "ermakova18.02.01@gmail.com";

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
  });
}

function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(data, b => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: encoder.encode(salt), iterations: 100000, hash: "SHA-256" },
    key,
    256
  );
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, "0")).join("");
}

function cookieValue(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  const entry = cookie.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return entry ? entry.slice(name.length + 1) : "";
}

function sessionCookie(token, maxAge) {
  return `iterum_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

async function currentUser(request, env) {
  const token = cookieValue(request, "iterum_session");
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    "SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?"
  ).bind(tokenHash, new Date().toISOString()).first();
  return row || null;
}



let dossierProfileReady = false;
let dossierProfilePromise = null;
async function ensureDossierProfileColumns(env) {
  if (dossierProfileReady) return;
  if (dossierProfilePromise) return dossierProfilePromise;
  dossierProfilePromise = (async () => {
    const info = await env.DB.prepare("PRAGMA table_info(person_dossiers)").all();
    const columns = new Set((info.results || []).map(column => column.name));
    if (!columns.size) return; // The administrator creates the initial table if not migrated.
    for (const column of ["residence", "workplace", "marital_status", "spouse", "children", "life_status"]) {
      if (columns.has(column)) continue;
      try {
        await env.DB.prepare("ALTER TABLE person_dossiers ADD COLUMN " + column + " TEXT NOT NULL DEFAULT ''").run();
      } catch (error) {
        if (!/duplicate column name/i.test(String(error))) throw error;
      }
    }
    dossierProfileReady = true;
  })().finally(() => { dossierProfilePromise = null; });
  return dossierProfilePromise;
}


let dossierFilesReady = false;
let dossierFilesPromise = null;
async function ensureDossierFilesTable(env) {
  if (dossierFilesReady) return;
  if (dossierFilesPromise) return dossierFilesPromise;
  dossierFilesPromise = (async () => {
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS dossier_files (" +
      "id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL REFERENCES person_dossiers(id) ON DELETE CASCADE, " +
      "file_name TEXT NOT NULL, content_type TEXT NOT NULL, file_size INTEGER NOT NULL, " +
      "file_data BLOB NOT NULL, is_published INTEGER NOT NULL DEFAULT 0 CHECK(is_published IN (0,1)), " +
      "created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))"
    ).run();
    await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_dossier_files_person ON dossier_files(dossier_id, created_at)").run();
    dossierFilesReady = true;
  })().finally(() => { dossierFilesPromise = null; });
  return dossierFilesPromise;
}
// Attach the approved speed-camera ruling to Ilya Romanov's saved dossier.
 // One-time D1 marker prevents re-creating the attachment if the author later deletes it.
const ILYA_FINE_EVIDENCE_KEY = "ilya-romanov-speed-2025-02-12";
async function ensureIlyaFineInDossier(env, dossierId) {
  const profile = await env.DB.prepare("SELECT full_name FROM person_dossiers WHERE id = ?").bind(dossierId).first();
  if (!profile) return;
  const normalized = normalizePersonName(profile.full_name);
  if (!/^(романов илья( михайлович)?|илья (михайлович )?романов)$/.test(normalized)) return;
  await ensureDossierFilesTable(env);
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS dossier_evidence_seed_markers (" +
    "dossier_id TEXT NOT NULL REFERENCES person_dossiers(id) ON DELETE CASCADE, " +
    "evidence_key TEXT NOT NULL, PRIMARY KEY (dossier_id, evidence_key))"
  ).run();
  const wasAdded = await env.DB.prepare(
    "SELECT 1 FROM dossier_evidence_seed_markers WHERE dossier_id = ? AND evidence_key = ?"
  ).bind(dossierId, ILYA_FINE_EVIDENCE_KEY).first();
  if (wasAdded) return;
  const prior = await env.DB.prepare(
    "SELECT id FROM dossier_files WHERE dossier_id = ? AND file_name LIKE ?"
  ).bind(dossierId, "%28525021700000000471%").first();
  if (!prior) {
    const raw = atob(ILYA_FINE_BASE64);
    const fileBytes = Uint8Array.from(raw, char => char.charCodeAt(0));
    const fileId = (await sha256(dossierId + ":" + ILYA_FINE_EVIDENCE_KEY)).slice(0, 32);
    await env.DB.prepare(
      "INSERT OR IGNORE INTO dossier_files " +
      "(id, dossier_id, file_name, content_type, file_size, file_data, is_published) " +
      "VALUES (?, ?, ?, 'application/pdf', ?, ?, 1)"
    ).bind(fileId, dossierId, ILYA_FINE_FILENAME, fileBytes.byteLength, fileBytes).run();
  }
  await env.DB.prepare(
    "INSERT OR IGNORE INTO dossier_evidence_seed_markers (dossier_id, evidence_key) VALUES (?, ?)"
  ).bind(dossierId, ILYA_FINE_EVIDENCE_KEY).run();
}

async function dossierFileAccess(env, user, dossierId) {
  const dossier = await env.DB.prepare(
    "SELECT d.id, d.case_id, d.is_published, c.status AS case_status " +
    "FROM person_dossiers d JOIN cases c ON c.id = d.case_id WHERE d.id = ?"
  ).bind(dossierId).first();
  if (!dossier) return { error: "Досье не найдено.", status: 404 };
  const isAdmin = user.email.toLowerCase() === ADMIN_EMAIL;
  if (!isAdmin) {
    if (dossier.is_published !== 1 || dossier.case_status !== "active") return { error: "Досье недоступно.", status: 403 };
    await ensureDossierDiscoveryTable(env);
    const discovered = await env.DB.prepare(
      "SELECT 1 FROM player_dossier_discoveries WHERE user_id = ? AND dossier_id = ? AND case_id = ?"
    ).bind(user.id, dossierId, dossier.case_id).first();
    if (!discovered) return { error: "Сначала откройте досье через поиск данных.", status: 403 };
  }
  return { dossier, isAdmin };
}

let dossierDiscoveryReady = false;
async function ensureDossierDiscoveryTable(env) {
  if (dossierDiscoveryReady) return;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS player_dossier_discoveries (" +
    "user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, " +
    "dossier_id TEXT NOT NULL REFERENCES person_dossiers(id) ON DELETE CASCADE, " +
    "case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, " +
    "discovered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), " +
    "PRIMARY KEY (user_id, dossier_id))").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_player_dossier_discoveries_case " +
    "ON player_dossier_discoveries(user_id, case_id, discovered_at)").run();
  dossierDiscoveryReady = true;
}
const normalizePersonName = value => String(value || "").trim()
  .toLocaleLowerCase("ru-RU").replace(/ё/g, "е").replace(/\s+/g, " ");
function matchesFirstAndLast(fullName, firstName, lastName) {
  const parts = normalizePersonName(fullName).split(" ");
  const first = normalizePersonName(firstName);
  const last = normalizePersonName(lastName);
  // Support «Фамилия Имя Отчество», «Имя Фамилия Отчество» and
  // «Имя Отчество Фамилия», but never match by job or dossier contents.
  return parts.length >= 2 && first.length >= 2 && last.length >= 2 &&
    ((parts[0] === last && parts[1] === first) ||
     (parts[0] === first && parts[1] === last) ||
     (parts[0] === first && parts[parts.length - 1] === last));
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/api/me") {
    const user = await currentUser(request, env);
    if (!user) return json({ authenticated: false, user: null });
    // A lightweight read confirms that the Worker can reach the migrated D1 schema.
    await env.DB.prepare("SELECT COUNT(*) AS total FROM cases").first();
    const isAdmin = user.email.toLowerCase() === ADMIN_EMAIL;
    return json({
      authenticated: true,
      user: { email: user.email },
      databaseConnected: true,
      isAdmin,
      adminConfigured: true
    });
  }


  if (url.pathname === "/api/player/ghost-journal" &&
      ["GET","POST","DELETE"].includes(request.method)) {
    const user=await currentUser(request,env);
    return handleGhostJournal(request,env,user,{
      json,adminEmail:ADMIN_EMAIL,ensureDossierDiscoveryTable,ensureDossierFilesTable
    });
  }

  if (url.pathname.startsWith("/api/player/atlas/")) {
    const user=await currentUser(request,env);
    return handleAtlasPlayer(request,env,user,Boolean(user&&user.email.toLowerCase()===ADMIN_EMAIL));
  }

  const materialFilesRoute = url.pathname.match(/^\/api\/player\/materials\/([a-f0-9]+)\/files$/);
  if (request.method === "GET" && materialFilesRoute) {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    const materialId = materialFilesRoute[1];
    const isAdmin = user.email.toLowerCase() === ADMIN_EMAIL;
    const material = await env.DB.prepare(
      "SELECT m.id, m.case_id, m.is_published, m.delivery_mode, c.status AS case_status FROM materials m JOIN cases c ON c.id = m.case_id WHERE m.id = ?"
    ).bind(materialId).first();
    if (!material) return json({ error: "Материал не найден." }, 404);
    if (!isAdmin && (material.is_published !== 1 || material.case_status !== "active")) return json({ error: "Материал недоступен." }, 403);
    if (!isAdmin && material.delivery_mode === "triggered") {
      const unlocked = await env.DB.prepare("SELECT 1 FROM material_unlocks WHERE user_id = ? AND material_id = ? AND unlocked_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").bind(user.id, materialId).first();
      if (!unlocked) return json({ error: "Материал ещё не открыт." }, 403);
    }
    const files = await env.DB.prepare("SELECT id, file_name, content_type, file_size, created_at FROM material_files WHERE material_id = ? ORDER BY created_at").bind(materialId).all();
    return json({ files: files.results || [], is_preview: isAdmin && (material.is_published !== 1 || material.case_status !== "active") });
  }

  const privateFileRoute = url.pathname.match(/^\/api\/material-files\/([a-f0-9]+)$/);
  if (request.method === "GET" && privateFileRoute) {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    // Read only metadata first. The file BLOB is sliced into small pieces below
    // so a single large D1 result does not have to be held in Worker memory.
    const file = await env.DB.prepare(
      "SELECT f.id, f.file_name, f.content_type, f.file_size, m.id AS material_id, m.is_published, m.delivery_mode, c.status AS case_status FROM material_files f JOIN materials m ON m.id = f.material_id JOIN cases c ON c.id = m.case_id WHERE f.id = ?"
    ).bind(privateFileRoute[1]).first();
    if (!file) return json({ error: "Файл не найден." }, 404);
    const isAdmin = user.email.toLowerCase() === ADMIN_EMAIL;
    if (!isAdmin && (file.is_published !== 1 || file.case_status !== "active")) return json({ error: "Файл недоступен." }, 403);
    if (!isAdmin && file.delivery_mode === "triggered") {
      const unlocked = await env.DB.prepare("SELECT 1 FROM material_unlocks WHERE user_id = ? AND material_id = ? AND unlocked_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").bind(user.id, file.material_id).first();
      if (!unlocked) return json({ error: "Файл ещё не открыт." }, 403);
    }
    const safeName = String(file.file_name || "attachment").replace(/[\\r\\n"]/g, "_");
    const totalSize = Number(file.file_size) || 0;
    if (!totalSize) return json({ error: "Файл отсутствует в хранилище." }, 404);
    const chunkSize = 64 * 1024;
    let offset = 0;
    const body = new ReadableStream({
      async pull(controller) {
        try {
          if (offset >= totalSize) {
            controller.close();
            return;
          }
          // SQLite substr() uses 1-based offsets and preserves the BLOB type.
          const row = await env.DB.prepare(
            "SELECT substr(file_data, ?, ?) AS chunk FROM material_files WHERE id = ?"
          ).bind(offset + 1, Math.min(chunkSize, totalSize - offset), file.id).first();
          if (!row || row.chunk == null) {
            controller.error(new Error("Не удалось прочитать часть файла из D1."));
            return;
          }
          let bytes = row.chunk;
          if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
          else if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
          if (!bytes.byteLength) {
            controller.error(new Error("Получена пустая часть файла из D1."));
            return;
          }
          offset += bytes.byteLength;
          controller.enqueue(bytes);
          if (offset >= totalSize) controller.close();
        } catch (error) {
          controller.error(error);
        }
      }
    });
    return new Response(body, {
      headers: {
        "content-type": file.content_type || "application/octet-stream",
        "content-length": String(totalSize),
        "content-disposition": "inline; filename*=UTF-8''" + encodeURIComponent(safeName),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; frame-ancestors 'self'"
      }
    });
  }

  const playerReadRoute = url.pathname.match(/^\/api\/player\/materials\/([a-f0-9]+)\/read$/);
  if (request.method === "POST" && playerReadRoute) {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    const materialId = playerReadRoute[1];
    const isAdmin = user.email.toLowerCase() === ADMIN_EMAIL;
    const material = await env.DB.prepare("SELECT m.id, m.case_id, m.delivery_mode, m.is_published, c.status AS case_status FROM materials m JOIN cases c ON c.id = m.case_id WHERE m.id = ?").bind(materialId).first();
    if (!material) return json({ error: "Материал не найден." }, 404);
    const isLiveMaterial = material.is_published === 1 && material.case_status === "active";
    if (!isAdmin && !isLiveMaterial) return json({ error: "Материал недоступен." }, 403);
    if (!isAdmin && material.delivery_mode === "triggered") {
      const unlocked = await env.DB.prepare("SELECT 1 FROM material_unlocks WHERE user_id = ? AND material_id = ? AND unlocked_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").bind(user.id, materialId).first();
      if (!unlocked) return json({ error: "Этот материал ещё не открыт." }, 403);
    }
    const wasAlreadyRead = await env.DB.prepare("SELECT 1 FROM player_material_reads WHERE user_id = ? AND material_id = ?").bind(user.id, materialId).first();
    await env.DB.prepare("INSERT OR IGNORE INTO player_material_reads (user_id, material_id) VALUES (?, ?)").bind(user.id, materialId).run();
    if (isLiveMaterial && !wasAlreadyRead) {
      await env.DB.prepare("INSERT INTO material_unlocks (user_id, material_id, unlocked_at) SELECT ?, id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || COALESCE(delivery_delay_seconds, CASE WHEN material_type = 'email' THEN 60 ELSE 0 END) || ' seconds') FROM materials WHERE trigger_material_id = ? AND delivery_mode = 'triggered' AND is_published = 1 ON CONFLICT(user_id, material_id) DO UPDATE SET unlocked_at = excluded.unlocked_at").bind(user.id, materialId).run();
    }
    return json({ ok: true });
  }


  const dossierFilesListRoute = url.pathname.match(/^\/api\/player\/dossiers\/([a-f0-9]{32})\/files$/);
  if (request.method === "GET" && dossierFilesListRoute) {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    await ensureDossierFilesTable(env);
    const access = await dossierFileAccess(env, user, dossierFilesListRoute[1]);
    if (access.error) return json({ error: access.error }, access.status);
    await ensureIlyaFineInDossier(env, dossierFilesListRoute[1]);
    const sql = "SELECT id, file_name, content_type, file_size, created_at FROM dossier_files WHERE dossier_id = ? " +
      (access.isAdmin ? "" : "AND is_published = 1 ") + "ORDER BY created_at, id";
    const rows = await env.DB.prepare(sql).bind(dossierFilesListRoute[1]).all();
    return json({ files: rows.results || [] });
  }
  const dossierFileOpenRoute = url.pathname.match(/^\/api\/dossier-files\/([a-f0-9]{32})$/);
  if (request.method === "GET" && dossierFileOpenRoute) {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    await ensureDossierFilesTable(env);
    const file = await env.DB.prepare(
      "SELECT id, dossier_id, file_name, content_type, file_size, is_published FROM dossier_files WHERE id = ?"
    ).bind(dossierFileOpenRoute[1]).first();
    if (!file) return json({ error: "Файл не найден." }, 404);
    const access = await dossierFileAccess(env, user, file.dossier_id);
    if (access.error) return json({ error: access.error }, access.status);
    if (!access.isAdmin && file.is_published !== 1) return json({ error: "Файл недоступен." }, 403);
    const total = Number(file.file_size) || 0;
    if (!total) return json({ error: "Пустой файл." }, 404);
    const safeName = String(file.file_name || "document").replace(/[\r\n"]/g, "_");
    let offset = 0;
    const body = new ReadableStream({
      async pull(controller) {
        try {
          if (offset >= total) { controller.close(); return; }
          const row = await env.DB.prepare(
            "SELECT substr(file_data, ?, ?) AS chunk FROM dossier_files WHERE id = ?"
          ).bind(offset + 1, Math.min(64 * 1024, total - offset), file.id).first();
          if (!row || row.chunk == null) { controller.error(new Error("Файл недоступен.")); return; }
          const bytes = row.chunk instanceof Uint8Array ? row.chunk : new Uint8Array(row.chunk);
          if (!bytes.byteLength) { controller.error(new Error("Файл повреждён.")); return; }
          offset += bytes.byteLength;
          controller.enqueue(bytes);
          if (offset >= total) controller.close();
        } catch (error) { controller.error(error); }
      }
    });
    return new Response(body, { headers: {
      "content-type": file.content_type,
      "content-length": String(total),
      "content-disposition": "inline; filename*=UTF-8''" + encodeURIComponent(safeName),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; frame-ancestors 'self'"
    } });
  }

  // Search Data is strictly a personnel catalogue: both name fields required.
  // Documents are intentionally accessed only from the Materials app.
  if (request.method === "GET" && url.pathname === "/api/player/search") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    if (url.searchParams.get("scope") !== "people") {
      return json({ error: "Для поиска нужны имя и фамилия." }, 400);
    }
    const firstName = (url.searchParams.get("firstName") || "").trim();
    const lastName = (url.searchParams.get("lastName") || "").trim();
    if (firstName.length < 2 || lastName.length < 2 ||
        firstName.length > 100 || lastName.length > 100) {
      return json({ error: "Введите имя и фамилию полностью." }, 400);
    }
    const caseId = (url.searchParams.get("caseId") || "").trim();
    if (!/^[a-f0-9]{32}$/.test(caseId)) {
      return json({ error: "Сначала выберите дело." }, 400);
    }

    await ensureDossierProfileColumns(env);
    const isAdmin = user.email.toLowerCase() === ADMIN_EMAIL;
    // Published people in the selected active case, with explicit columns
    // excluding author_notes and other private author-only data.
    const people = await env.DB.prepare(
      "SELECT d.id, d.case_id, c.title AS case_title, d.full_name AS title, " +
      "d.life_status AS summary, d.birth_date, d.residence, d.occupation, " +
      "d.workplace, d.marital_status, d.spouse, d.children, d.life_status, d.biography, d.photo_data, " +
      "0 AS is_preview FROM person_dossiers d JOIN cases c ON c.id = d.case_id " +
      "WHERE c.status = 'active' AND d.is_published = 1 AND d.case_id = ? " +
      "ORDER BY d.full_name COLLATE NOCASE LIMIT 200"
    ).bind(caseId).all();
    let searchablePeople = people.results || [];
    if (isAdmin) {
      const drafts = await env.DB.prepare(
        "SELECT d.id, d.case_id, c.title AS case_title, d.full_name AS title, " +
        "d.life_status AS summary, d.birth_date, d.residence, d.occupation, " +
        "d.workplace, d.marital_status, d.spouse, d.children, d.life_status, d.biography, d.photo_data, " +
        "1 AS is_preview FROM person_dossiers d JOIN cases c ON c.id = d.case_id " +
        "WHERE d.case_id = ? AND (c.status = 'draft' OR d.is_published = 0) " +
        "ORDER BY d.full_name COLLATE NOCASE LIMIT 200"
      ).bind(caseId).all();
      searchablePeople = [...searchablePeople, ...(drafts.results || [])];
    }
    const results = searchablePeople
      .filter(person => matchesFirstAndLast(person.title, firstName, lastName))
      .map(person => ({ ...person, result_type: "person" }))
      .slice(0, 30);
    return json({ results });
  }


  // Persist only an explicitly opened, published dossier for this player.
  const discoverRoute = url.pathname.match(/^\/api\/player\/dossiers\/([a-f0-9]{32})\/discover$/);
  if (request.method === "POST" && discoverRoute) {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Некорректный запрос." }, 400); }
    const caseId = String(body.caseId || "");
    const firstName = String(body.firstName || "").trim();
    const lastName = String(body.lastName || "").trim();
    if (!/^[a-f0-9]{32}$/.test(caseId) || firstName.length < 2 || lastName.length < 2 ||
        firstName.length > 100 || lastName.length > 100) {
      return json({ error: "Укажите дело, имя и фамилию." }, 400);
    }
    const dossier = await env.DB.prepare(
      "SELECT d.id, d.case_id, d.full_name FROM person_dossiers d " +
      "JOIN cases c ON c.id = d.case_id " +
      "WHERE d.id = ? AND d.case_id = ? AND d.is_published = 1 AND c.status = 'active'"
    ).bind(discoverRoute[1], caseId).first();
    if (!dossier || !matchesFirstAndLast(dossier.full_name, firstName, lastName)) {
      return json({ error: "Досье недоступно." }, 404);
    }
    await ensureDossierDiscoveryTable(env);
    await env.DB.prepare(
      "INSERT OR IGNORE INTO player_dossier_discoveries (user_id, dossier_id, case_id) VALUES (?, ?, ?)"
    ).bind(user.id, dossier.id, dossier.case_id).run();
    return json({ ok: true, saved: true });
  }

  if (request.method === "GET" && url.pathname === "/api/player/archive") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    await ensureDossierProfileColumns(env);
    const isAdmin = user.email.toLowerCase() === ADMIN_EMAIL;
    let cases = await env.DB.prepare(
      "SELECT id, title, case_code, description, status FROM cases WHERE status = 'active' ORDER BY created_at"
    ).all();
    let materials = await env.DB.prepare(
      "SELECT materials.id, materials.case_id, cases.title AS case_title, materials.material_type, materials.title, materials.summary, materials.content, materials.release_order, materials.created_at, materials.sender_name, materials.sender_address, materials.sent_at, materials.is_published, 0 AS is_preview, EXISTS(SELECT 1 FROM player_material_reads r WHERE r.user_id = ? AND r.material_id = materials.id) AS is_read FROM materials JOIN cases ON cases.id = materials.case_id WHERE cases.status = 'active' AND materials.is_published = 1 AND (materials.delivery_mode = 'automatic' OR EXISTS(SELECT 1 FROM material_unlocks u WHERE u.user_id = ? AND u.material_id = materials.id AND u.unlocked_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) ORDER BY cases.created_at, materials.release_order, materials.created_at"
    ).bind(user.id, user.id).all();
    if (isAdmin) {
      const draftCases = await env.DB.prepare(
        "SELECT id, title, case_code, description, status FROM cases WHERE status = 'draft' ORDER BY created_at DESC"
      ).all();
      const draftMaterials = await env.DB.prepare(
        "SELECT materials.id, materials.case_id, cases.title AS case_title, materials.material_type, materials.title, materials.summary, materials.content, materials.release_order, materials.created_at, materials.sender_name, materials.sender_address, materials.sent_at, materials.is_published, 1 AS is_preview, CASE WHEN materials.material_type = 'email' AND materials.title = 'Доступ к архиву ATLAS' AND materials.sender_address = ? AND materials.is_published = 0 THEN 1 ELSE 0 END AS is_admin_test_letter, EXISTS(SELECT 1 FROM player_material_reads r WHERE r.user_id = ? AND r.material_id = materials.id) AS is_read FROM materials JOIN cases ON cases.id = materials.case_id WHERE cases.status = 'draft' OR materials.is_published = 0 ORDER BY cases.created_at DESC, materials.release_order, materials.created_at"
      ).bind(ATLAS_ADMIN_PREVIEW_SENDER,user.id).all();
      cases = { results: [...(cases.results || []), ...(draftCases.results || [])] };
      materials = { results: [...(materials.results || []), ...(draftMaterials.results || [])] };
    }
    await ensureDossierDiscoveryTable(env);
    const discovered = await env.DB.prepare(
      "SELECT d.id AS dossier_id, d.case_id, c.title AS case_title, " +
      "d.full_name AS title, d.life_status AS summary, d.birth_date, d.residence, d.occupation, " +
      "d.workplace, d.marital_status, d.spouse, d.children, d.life_status, d.biography, d.photo_data, " +
      "p.discovered_at AS created_at " +
      "FROM player_dossier_discoveries p JOIN person_dossiers d ON d.id = p.dossier_id " +
      "JOIN cases c ON c.id = d.case_id " +
      "WHERE p.user_id = ? AND p.case_id = d.case_id AND d.is_published = 1 AND c.status = 'active' " +
      "ORDER BY p.discovered_at"
    ).bind(user.id).all();
    const savedDossiers = (discovered.results || []).map(d => ({
      ...d, id: "dossier:" + d.dossier_id, material_type: "dossier",
      release_order: 99999, is_read: 1, is_published: 1, is_preview: 0, content: ""
    }));
    return json({ cases: cases.results || [],
      materials: [...(materials.results || []), ...savedDossiers] });
  }


  // Case-scoped dossier reader; draft and author-only fields must not leak.
  if (request.method === "GET" && url.pathname === "/api/player/dossiers") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    const caseId = url.searchParams.get("caseId") || "";
    if (!/^[a-f0-9]{32}$/.test(caseId)) return json({ error: "Неверное дело." }, 400);
    await ensureDossierProfileColumns(env);
    const foundCase = await env.DB.prepare("SELECT status FROM cases WHERE id = ?").bind(caseId).first();
    if (!foundCase) return json({ error: "Дело не найдено." }, 404);
    const isAdmin = user.email.toLowerCase() === ADMIN_EMAIL;
    if (!isAdmin && foundCase.status !== "active") return json({ error: "Дело недоступно." }, 403);
    // Public catalogue access must not disclose all published identities:
    // the searchable name is the player's key, and only their discovered
    // dossiers may be listed through this legacy endpoint.
    await ensureDossierDiscoveryTable(env);
    const baseSelect = "SELECT d.id, d.case_id, d.full_name, d.birth_date, d.residence, d.occupation, " +
      "d.workplace, d.marital_status, d.spouse, d.children, d.life_status, d.biography, d.photo_data " +
      "FROM person_dossiers d WHERE d.case_id = ? AND d.is_published = 1 ";
    const rows = isAdmin
      ? await env.DB.prepare(baseSelect + "ORDER BY d.full_name COLLATE NOCASE").bind(caseId).all()
      : await env.DB.prepare(baseSelect +
          "AND EXISTS (SELECT 1 FROM player_dossier_discoveries p " +
          "WHERE p.dossier_id = d.id AND p.user_id = ? AND p.case_id = ?) " +
          "ORDER BY d.full_name COLLATE NOCASE").bind(caseId, user.id, caseId).all();
    return json({ dossiers: rows.results || [] });
  }

  if (url.pathname.startsWith("/api/admin/atlas/")) {
    const user=await currentUser(request,env);
    return handleAtlasAdmin(request,env,user,ADMIN_EMAIL,randomToken);
  }

  if (url.pathname.startsWith("/api/admin/")) {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "Требуется вход в аккаунт." }, 401);
    if (user.email.toLowerCase() !== ADMIN_EMAIL) {
      return json({ error: "Доступ к панели администратора запрещён." }, 403);
    }



    // First authenticated administrator visit initializes the new D1 table.
    // Migration 0007 is kept for CLI-based, repeatable deployments; this route
    // allows non-technical site owners to activate the feature safely.
    if (request.method === "POST" && url.pathname === "/api/admin/dossiers/initialize") {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS person_dossiers (" +
        "id TEXT PRIMARY KEY, " +
        "case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, " +
        "full_name TEXT NOT NULL, role_name TEXT NOT NULL DEFAULT '', " +
        "birth_date TEXT NOT NULL DEFAULT '', occupation TEXT NOT NULL DEFAULT '', " +
        "biography TEXT NOT NULL DEFAULT '', relationships TEXT NOT NULL DEFAULT '', " +
        "chronology TEXT NOT NULL DEFAULT '', related_materials TEXT NOT NULL DEFAULT '', " +
        "photo_data TEXT NOT NULL DEFAULT '', author_notes TEXT NOT NULL DEFAULT '', " +
        "is_published INTEGER NOT NULL DEFAULT 0 CHECK(is_published IN (0,1)), " +
        "created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), " +
        "updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))" +
        ")"
      ).run();
      await env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_person_dossiers_case_visible ON person_dossiers(case_id, is_published, full_name)"
      ).run();
      await ensureDossierProfileColumns(env);
      await ensureDossierFilesTable(env);
      return json({ ok: true });
    }


    // Dossier management is restricted to the existing server-side administrator role.
    if (request.method === "GET" && url.pathname === "/api/admin/dossiers") {
      await ensureDossierProfileColumns(env);
      const rows = await env.DB.prepare(
        "SELECT d.*, c.title AS case_title FROM person_dossiers d JOIN cases c ON c.id = d.case_id ORDER BY c.created_at DESC, d.full_name COLLATE NOCASE"
      ).all();
      return json({ dossiers: rows.results || [] });
    }


    const dossierUploadRoute = url.pathname.match(/^\/api\/admin\/dossiers\/([a-f0-9]{32})\/files$/);
    if (dossierUploadRoute && (request.method === "GET" || request.method === "POST")) {
      const dossierId = dossierUploadRoute[1];
      const exists = await env.DB.prepare("SELECT id FROM person_dossiers WHERE id = ?").bind(dossierId).first();
      if (!exists) return json({ error: "Сначала сохраните досье." }, 404);
      await ensureDossierFilesTable(env);
      if (request.method === "GET") {
        await ensureIlyaFineInDossier(env, dossierId);
        const records = await env.DB.prepare(
          "SELECT id, file_name, content_type, file_size, is_published, created_at FROM dossier_files " +
          "WHERE dossier_id = ? ORDER BY created_at, id"
        ).bind(dossierId).all();
        return json({ files: records.results || [] });
      }
      let form;
      try { form = await request.formData(); }
      catch { return json({ error: "Не удалось прочитать вложение." }, 400); }
      const uploads = form.getAll("files").filter(f => f && typeof f.arrayBuffer === "function" && f.size > 0);
      if (!uploads.length) return json({ error: "Выберите файлы для загрузки." }, 400);
      if (uploads.length > 8) return json({ error: "За один раз можно загрузить не более 8 файлов." }, 400);
      const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM dossier_files WHERE dossier_id = ?").bind(dossierId).first();
      if (Number(count?.total || 0) + uploads.length > 30) return json({ error: "К одному досье можно прикрепить не более 30 документов." }, 400);
      const allowed = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
      for (const file of uploads) {
        if (!allowed.has(file.type)) return json({ error: "Поддерживаются PDF, JPG, PNG и WEBP." }, 400);
        if (file.size > 1024 * 1024) return json({ error: "Размер одного файла не должен превышать 1 МБ." }, 400);
      }
      const saved = [];
      for (const file of uploads) {
        const id = randomToken(16);
        const name = String(file.name || "document").replace(/[\r\n"]/g, "_").slice(0, 180);
        try {
          const buffer = new Uint8Array(await file.arrayBuffer());
          await env.DB.prepare(
            "INSERT INTO dossier_files (id,dossier_id,file_name,content_type,file_size,file_data,is_published) VALUES (?,?,?,?,?,?,0)"
          ).bind(id, dossierId, name, file.type, file.size, buffer).run();
        } catch (error) {
          console.error("Dossier file upload failed:", error);
          return json({ error: "Не удалось сохранить «" + name + "». Проверьте размер файла." }, 500);
        }
        saved.push({ id, file_name: name, file_size: file.size, content_type: file.type, is_published: 0 });
      }
      return json({ ok: true, files: saved });
    }

    const dossierFileManageRoute = url.pathname.match(/^\/api\/admin\/dossier-files\/([a-f0-9]{32})(?:\/publish)?$/);
    if (dossierFileManageRoute && (request.method === "DELETE" || request.method === "PATCH")) {
      await ensureDossierFilesTable(env);
      const record = await env.DB.prepare("SELECT id FROM dossier_files WHERE id = ?").bind(dossierFileManageRoute[1]).first();
      if (!record) return json({ error: "Файл не найден." }, 404);
      if (request.method === "DELETE") {
        if (url.pathname.endsWith("/publish")) return json({ error: "Недопустимый запрос." }, 405);
        await env.DB.prepare("DELETE FROM dossier_files WHERE id = ?").bind(record.id).run();
        return json({ ok: true });
      }
      if (!url.pathname.endsWith("/publish")) return json({ error: "Недопустимый запрос." }, 405);
      let body;
      try { body = await request.json(); } catch { return json({ error: "Некорректный запрос." }, 400); }
      if (typeof body.isPublished !== "boolean") return json({ error: "Укажите статус публикации." }, 400);
      await env.DB.prepare("UPDATE dossier_files SET is_published = ? WHERE id = ?")
        .bind(body.isPublished ? 1 : 0, record.id).run();
      return json({ ok: true, is_published: body.isPublished ? 1 : 0 });
    }

    const dossierRoute = url.pathname.match(/^\/api\/admin\/dossiers\/([a-f0-9]{32})$/);
    if (request.method === "DELETE" && dossierRoute) {
      const existing = await env.DB.prepare("SELECT id FROM person_dossiers WHERE id = ?").bind(dossierRoute[1]).first();
      if (!existing) return json({ error: "Досье не найдено." }, 404);
      await env.DB.prepare("DELETE FROM person_dossiers WHERE id = ?").bind(dossierRoute[1]).run();
      return json({ ok: true });
    }
    if ((request.method === "POST" && url.pathname === "/api/admin/dossiers") ||
        (request.method === "PUT" && dossierRoute)) {
      await ensureDossierProfileColumns(env);
      let body;
      try { body = await request.json(); } catch { return json({ error: "Проверьте введённые данные." }, 400); }
      const caseId = String(body.caseId || "");
      const fullName = String(body.fullName || "").trim();
      const birthDate = String(body.birthDate || "").trim();
      const residence = String(body.residence || "").trim();
      const occupation = String(body.occupation || "").trim();
      const workplace = String(body.workplace || "").trim();
      const maritalStatus = String(body.maritalStatus || "").trim();
      const spouse = String(body.spouse || "").trim();
      const children = String(body.children || "").trim();
      const lifeStatus = String(body.lifeStatus || "").trim();
      const biography = String(body.biography || "").trim();
      const authorNotes = String(body.authorNotes || "").trim();
      const photoData = String(body.photoData || "");
      const isPublished = body.isPublished === true ? 1 : 0;
      if (!/^[a-f0-9]{32}$/.test(caseId) || !fullName ||
          fullName.length > 160 ||
          (birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) ||
          residence.length > 300 || occupation.length > 200 || workplace.length > 200 ||
          maritalStatus.length > 120 || spouse.length > 200 || children.length > 500 ||
          lifeStatus.length > 120 || biography.length > 10000 || authorNotes.length > 4000 ||
          photoData.length > 550000 ||
          (photoData && !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photoData))) {
        return json({ error: "Проверьте поля досье и размер фотографии." }, 400);
      }
      const foundCase = await env.DB.prepare("SELECT id FROM cases WHERE id = ?").bind(caseId).first();
      if (!foundCase) return json({ error: "Указанное дело не существует." }, 404);
      if (request.method === "POST") {
        const id = randomToken(16);
        await env.DB.prepare(
          "INSERT INTO person_dossiers (id, case_id, full_name, role_name, birth_date, occupation, biography, relationships, chronology, related_materials, photo_data, author_notes, is_published, residence, workplace, marital_status, spouse, children, life_status) " +
          "VALUES (?, ?, ?, '', ?, ?, ?, '', '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(id, caseId, fullName, birthDate, occupation, biography, photoData, authorNotes, isPublished,
          residence, workplace, maritalStatus, spouse, children, lifeStatus).run();
        return json({ ok: true, id });
      }
      const id = dossierRoute[1];
      const existing = await env.DB.prepare("SELECT id FROM person_dossiers WHERE id = ?").bind(id).first();
      if (!existing) return json({ error: "Досье не найдено." }, 404);
      // Keep historical fields (role_name, relationships, chronology, related_materials)
      // intact when this shorter, modern dossier form is saved.
      await env.DB.prepare(
        "UPDATE person_dossiers SET case_id=?, full_name=?, birth_date=?, residence=?, occupation=?, workplace=?, " +
        "marital_status=?, spouse=?, children=?, life_status=?, biography=?, photo_data=?, author_notes=?, is_published=?, " +
        "updated_at=strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id=?"
      ).bind(caseId, fullName, birthDate, residence, occupation, workplace, maritalStatus, spouse,
        children, lifeStatus, biography, photoData, authorNotes, isPublished, id).run();
      return json({ ok: true, id });
    }

    if (request.method === "GET" && url.pathname === "/api/admin/overview") {
      const cases = await env.DB.prepare(
        "SELECT id, title, case_code, description, status, created_at FROM cases ORDER BY created_at DESC"
      ).all();
      const materials = await env.DB.prepare(
        "SELECT materials.id, materials.case_id, cases.title AS case_title, materials.material_type, materials.title, materials.summary, materials.release_order, materials.is_published, materials.delivery_mode, materials.trigger_material_id, materials.delivery_delay_seconds, materials.is_searchable, materials.sender_name, materials.sender_address, materials.sent_at, materials.created_at FROM materials JOIN cases ON cases.id = materials.case_id ORDER BY materials.created_at DESC"
      ).all();
      return json({ cases: cases.results || [], materials: materials.results || [] });
    }


    const resetProgressRoute = url.pathname.match(/^\/api\/admin\/cases\/([a-f0-9]+)\/reset-progress$/);
    if (request.method === "POST" && resetProgressRoute) {
      const caseId = resetProgressRoute[1];
      const existing = await env.DB.prepare("SELECT id FROM cases WHERE id = ?").bind(caseId).first();
      if (!existing) return json({ error: "Дело не найдено." }, 404);

      await ensureDossierDiscoveryTable(env);
      await ensureAtlasTables(env);
      const results = await env.DB.batch([
        env.DB.prepare("DELETE FROM player_material_reads WHERE user_id = ? AND material_id IN (SELECT id FROM materials WHERE case_id = ?)").bind(user.id, caseId),
        env.DB.prepare("DELETE FROM material_unlocks WHERE user_id = ? AND material_id IN (SELECT id FROM materials WHERE case_id = ?)").bind(user.id, caseId),
        env.DB.prepare("DELETE FROM player_progress WHERE user_id = ? AND case_id = ?").bind(user.id, caseId),
        env.DB.prepare("DELETE FROM player_notes WHERE user_id = ? AND case_id = ?").bind(user.id, caseId),
        env.DB.prepare("DELETE FROM player_dossier_discoveries WHERE user_id = ? AND case_id = ?").bind(user.id, caseId),
        env.DB.prepare("DELETE FROM player_clues WHERE user_id = ? AND case_id = ?").bind(user.id, caseId),
        env.DB.prepare("DELETE FROM atlas_installs WHERE user_id = ? AND case_id = ?").bind(user.id, caseId)
      ]);
      const removed = (results || []).reduce((sum, item) => sum + Number(item.meta?.changes || 0), 0);
      return json({ ok: true, removedRecords: removed });
    }

    const caseStatusRoute = url.pathname.match(/^\/api\/admin\/cases\/([a-f0-9]+)\/status$/);
    if (request.method === "POST" && caseStatusRoute) {
      let body;
      try { body = await request.json(); } catch { return json({ error: "Проверьте действие." }, 400); }
      if (!["draft", "active"].includes(body.status)) return json({ error: "Недопустимый статус дела." }, 400);
      const existing = await env.DB.prepare("SELECT id FROM cases WHERE id = ?").bind(caseStatusRoute[1]).first();
      if (!existing) return json({ error: "Дело не найдено." }, 404);
      await env.DB.prepare("UPDATE cases SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
        .bind(body.status, caseStatusRoute[1]).run();
      return json({ ok: true, status: body.status });
    }

    const uploadFilesRoute = url.pathname.match(/^\/api\/admin\/materials\/([a-f0-9]+)\/files$/);
    if (request.method === "POST" && uploadFilesRoute) {
      const materialId = uploadFilesRoute[1];
      const material = await env.DB.prepare("SELECT id FROM materials WHERE id = ?").bind(materialId).first();
      if (!material) return json({ error: "Материал не найден." }, 404);
      let form;
      try { form = await request.formData(); } catch { return json({ error: "Не удалось прочитать выбранные файлы." }, 400); }
      const uploads = form.getAll("files").filter(file => file && typeof file.arrayBuffer === "function" && file.size > 0);
      if (!uploads.length) return json({ error: "Выберите хотя бы один файл." }, 400);
      if (uploads.length > 8) return json({ error: "За один раз можно добавить не более 8 файлов." }, 400);
      const allowed = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "audio/mpeg", "audio/wav", "audio/ogg"]);
      for (const file of uploads) {
        if (!allowed.has(file.type)) return json({ error: "Поддерживаются PDF, JPG, PNG, WEBP, GIF, MP3, WAV и OGG." }, 400);
        if (file.size > 1 * 1024 * 1024) return json({ error: "Размер одного файла не должен превышать 1 МБ. Большие файлы можно будет подключить позже через отдельное хранилище." }, 400);
      }
      const saved = [];
      for (const file of uploads) {
        const id = randomToken(16);
        const originalName = String(file.name || "attachment").replace(/[\r\n]/g, "_").slice(0, 180);
        try {
          const fileData = new Uint8Array(await file.arrayBuffer());
          await env.DB.prepare(
            "INSERT INTO material_files (id, material_id, file_name, content_type, file_size, object_key, file_data) VALUES (?, ?, ?, ?, ?, ?, ?)"
          ).bind(id, materialId, originalName, file.type, file.size, id, fileData).run();
        } catch (error) {
          console.error("Material attachment save failed:", error);
          const reason = error && error.message ? String(error.message).slice(0, 240) : "неизвестная ошибка базы данных";
          return json({ error: "Материал сохранён, но фотографию «" + originalName + "» не удалось записать. Причина: " + reason }, 500);
        }
        saved.push({ id, file_name: originalName, content_type: file.type, file_size: file.size });
      }
      return json({ ok: true, files: saved });
    }

    const deleteFileRoute = url.pathname.match(/^\/api\/admin\/material-files\/([a-f0-9]+)$/);
    if (request.method === "DELETE" && deleteFileRoute) {
      const file = await env.DB.prepare("SELECT id FROM material_files WHERE id = ?").bind(deleteFileRoute[1]).first();
      if (!file) return json({ error: "Файл не найден." }, 404);
      await env.DB.prepare("DELETE FROM material_files WHERE id = ?").bind(file.id).run();
      return json({ ok: true });
    }

    const materialRoute = url.pathname.match(/^\/api\/admin\/materials\/([a-f0-9]+)(?:\/(publish|order))?$/);
    if (materialRoute) {
      const materialId = materialRoute[1];
      const isPublishRoute = materialRoute[2] === "publish";
      const isOrderRoute = materialRoute[2] === "order";
      if (request.method === "GET" && !isPublishRoute && !isOrderRoute) {
        const material = await env.DB.prepare(
          "SELECT id, case_id, material_type, title, summary, content, release_order, is_published, delivery_mode, trigger_material_id, delivery_delay_seconds, is_searchable, sender_name, sender_address, sent_at FROM materials WHERE id = ?"
        ).bind(materialId).first();
        if (!material) return json({ error: "Материал не найден." }, 404);
        return json({ material });
      }

      if (request.method === "PUT" && !isPublishRoute && !isOrderRoute) {
        let body;
        try { body = await request.json(); } catch { return json({ error: "Проверьте введённые данные." }, 400); }
        const caseId = String(body.caseId || "");
        const type = String(body.type || "");
        const title = String(body.title || "").trim();
        const summary = String(body.summary || "").trim();
        const content = String(body.content || "").trim();
        const releaseOrder = Number(body.releaseOrder ?? 0);
        const deliveryMode = String(body.deliveryMode || "automatic");
        const triggerMaterialId = String(body.triggerMaterialId || "") || null;
        const isSearchable = body.isSearchable ? 1 : 0;
        const senderName = String(body.senderName || "").trim();
        const senderAddress = String(body.senderAddress || "").trim();
        const sentAt = String(body.sentAt || "").trim();
        const deliveryDelaySeconds = body.deliveryDelaySeconds === null || body.deliveryDelaySeconds === undefined
          ? null : Number(body.deliveryDelaySeconds);
        const allowedTypes = ["email", "publication", "document", "photo", "audio", "map", "other"];
        if (!caseId || !allowedTypes.includes(type) || !title || title.length > 200 ||
            summary.length > 1000 || content.length > 50000 ||
            !["automatic", "triggered"].includes(deliveryMode) || (deliveryMode === "triggered" && (!triggerMaterialId || triggerMaterialId === materialId)) ||
            (type === "email" && (senderName.length > 120 || senderAddress.length > 200 || sentAt.length > 40)) ||
            !Number.isInteger(releaseOrder) || releaseOrder < 0 || releaseOrder > 100000 ||
            (deliveryDelaySeconds !== null && (!Number.isInteger(deliveryDelaySeconds) || deliveryDelaySeconds < 0 || deliveryDelaySeconds > 2592000))) {
          return json({ error: "Проверьте тип, название, текст и порядок открытия материала." }, 400);
        }
        const targetCase = await env.DB.prepare("SELECT id FROM cases WHERE id = ?").bind(caseId).first();
        if (!targetCase) return json({ error: "Выбранное дело не найдено." }, 404);
        const existing = await env.DB.prepare("SELECT id,sender_address FROM materials WHERE id = ?").bind(materialId).first();
        if (!existing) return json({ error: "Материал не найден." }, 404);
        if(existing.sender_address===ATLAS_ADMIN_PREVIEW_SENDER)return json({error:"Это письмо предназначено только для проверки. Создай отдельное сюжетное письмо."},409);
        if (deliveryMode === "triggered") {
          const prerequisite = await env.DB.prepare("SELECT id FROM materials WHERE id = ? AND case_id = ?").bind(triggerMaterialId, caseId).first();
          if (!prerequisite) return json({ error: "Выберите существующий материал из этого дела как условие открытия." }, 400);
          const cycle = await env.DB.prepare(
            "WITH RECURSIVE dependency_chain(id, trigger_material_id) AS (SELECT id, trigger_material_id FROM materials WHERE id = ? UNION ALL SELECT m.id, m.trigger_material_id FROM materials m JOIN dependency_chain d ON m.id = d.trigger_material_id WHERE d.trigger_material_id IS NOT NULL) SELECT 1 AS found FROM dependency_chain WHERE id = ? LIMIT 1"
          ).bind(triggerMaterialId, materialId).first();
          if (cycle) return json({ error: "Нельзя создать замкнутую цепочку условий: этот материал уже зависит от выбранного." }, 400);
        }
        await env.DB.prepare(
          "UPDATE materials SET case_id = ?, material_type = ?, title = ?, summary = ?, content = ?, release_order = ?, delivery_mode = ?, trigger_material_id = ?, delivery_delay_seconds = ?, is_searchable = ?, sender_name = ?, sender_address = ?, sent_at = ? WHERE id = ?"
        ).bind(caseId, type, title, summary, content, releaseOrder, deliveryMode, deliveryMode === "triggered" ? triggerMaterialId : null, deliveryMode === "triggered" ? deliveryDelaySeconds : null, type === "document" ? isSearchable : 0, type === "email" ? senderName : "", type === "email" ? senderAddress : "", type === "email" ? sentAt : "", materialId).run();
        await env.DB.prepare("DELETE FROM material_unlocks WHERE material_id = ?").bind(materialId).run();
        if (deliveryMode === "triggered") {
          await env.DB.prepare(
            "INSERT INTO material_unlocks (user_id, material_id, unlocked_at) SELECT r.user_id, m.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || COALESCE(m.delivery_delay_seconds, CASE WHEN m.material_type = 'email' THEN 60 ELSE 0 END) || ' seconds') FROM player_material_reads r JOIN materials m ON m.id = ? WHERE r.material_id = m.trigger_material_id AND m.is_published = 1 ON CONFLICT(user_id, material_id) DO UPDATE SET unlocked_at = excluded.unlocked_at"
          ).bind(materialId).run();
        }
        return json({ ok: true });
      }

      if (request.method === "DELETE" && !isPublishRoute && !isOrderRoute) {
        const existing = await env.DB.prepare(
          "SELECT id, is_published FROM materials WHERE id = ?"
        ).bind(materialId).first();
        if (!existing) return json({ error: "Материал не найден." }, 404);
        if (existing.is_published === 1) {
          return json({ error: "Опубликованный материал нельзя удалить. Сначала снимите его с публикации." }, 409);
        }
        await env.DB.prepare("DELETE FROM material_unlocks WHERE material_id = ?").bind(materialId).run();
        await env.DB.prepare("DELETE FROM player_material_reads WHERE material_id = ?").bind(materialId).run();
        await env.DB.prepare("DELETE FROM material_files WHERE material_id = ?").bind(materialId).run();
        await env.DB.prepare("UPDATE materials SET trigger_material_id = NULL WHERE trigger_material_id = ?").bind(materialId).run();
        await env.DB.prepare("DELETE FROM materials WHERE id = ? AND is_published = 0").bind(materialId).run();
        return json({ ok: true });
      }

      if (request.method === "POST" && isOrderRoute) {
        let body;
        try { body = await request.json(); } catch { return json({ error: "Не удалось прочитать направление перемещения." }, 400); }
        if (!["up", "down"].includes(body.direction)) return json({ error: "Выберите перемещение вверх или вниз." }, 400);
        const current = await env.DB.prepare("SELECT id, case_id FROM materials WHERE id = ?").bind(materialId).first();
        if (!current) return json({ error: "Материал не найден." }, 404);
        const result = await env.DB.prepare(
          "SELECT id FROM materials WHERE case_id = ? ORDER BY release_order ASC, created_at ASC, id ASC"
        ).bind(current.case_id).all();
        const orderedIds = (result.results || []).map(item => item.id);
        const currentIndex = orderedIds.indexOf(materialId);
        const targetIndex = currentIndex + (body.direction === "up" ? -1 : 1);
        if (currentIndex < 0 || targetIndex < 0 || targetIndex >= orderedIds.length) {
          return json({ ok: true, moved: false });
        }
        [orderedIds[currentIndex], orderedIds[targetIndex]] = [orderedIds[targetIndex], orderedIds[currentIndex]];
        await env.DB.batch(orderedIds.map((id, index) =>
          env.DB.prepare("UPDATE materials SET release_order = ? WHERE id = ?").bind((index + 1) * 10, id)
        ));
        return json({ ok: true, moved: true });
      }

      if (request.method === "POST" && isPublishRoute) {
        let body;
        try { body = await request.json(); } catch { return json({ error: "Проверьте действие." }, 400); }
        if (typeof body.published !== "boolean") return json({ error: "Не указано состояние публикации." }, 400);
        const existing = await env.DB.prepare("SELECT id,sender_address FROM materials WHERE id = ?").bind(materialId).first();
        if (!existing) return json({ error: "Материал не найден." }, 404);
        if(existing.sender_address===ATLAS_ADMIN_PREVIEW_SENDER && body.published)
          return json({error:"Тестовое письмо нельзя публиковать игрокам. Создай отдельное сюжетное письмо с триггером."},409);
        await env.DB.prepare("UPDATE materials SET is_published = ? WHERE id = ?")
          .bind(body.published ? 1 : 0, materialId).run();
        if (body.published) {
          await env.DB.prepare("INSERT INTO material_unlocks (user_id, material_id, unlocked_at) SELECT r.user_id, m.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || COALESCE(m.delivery_delay_seconds, CASE WHEN m.material_type = 'email' THEN 60 ELSE 0 END) || ' seconds') FROM player_material_reads r JOIN materials m ON m.id = ? WHERE r.material_id = m.trigger_material_id AND m.delivery_mode = 'triggered' ON CONFLICT(user_id, material_id) DO UPDATE SET unlocked_at = excluded.unlocked_at").bind(materialId).run();
        }
        return json({ ok: true, published: body.published });
      }
    }

    if (request.method === "POST" && url.pathname === "/api/admin/cases") {
      let body;
      try { body = await request.json(); } catch { return json({ error: "Проверьте введённые данные." }, 400); }
      const title = String(body.title || "").trim();
      const caseCode = String(body.caseCode || "").trim().toUpperCase();
      const description = String(body.description || "").trim();
      if (!title || title.length > 160 || !/^[A-Z0-9_-]{2,32}$/.test(caseCode) || description.length > 1000) {
        return json({ error: "Проверьте название, код дела и описание." }, 400);
      }
      const id = randomToken(16);
      try {
        await env.DB.prepare(
          "INSERT INTO cases (id, title, case_code, description, status) VALUES (?, ?, ?, ?, 'draft')"
        ).bind(id, title, caseCode, description).run();
      } catch {
        return json({ error: "Не удалось создать дело. Возможно, такой код уже используется." }, 409);
      }
      return json({ ok: true, id });
    }

    if (request.method === "POST" && url.pathname === "/api/admin/materials") {
      let body;
      try { body = await request.json(); } catch { return json({ error: "Проверьте введённые данные." }, 400); }
      const caseId = String(body.caseId || "");
      const type = String(body.type || "");
      const title = String(body.title || "").trim();
      const summary = String(body.summary || "").trim();
      const content = String(body.content || "").trim();
      const releaseOrder = Number(body.releaseOrder ?? 0);
      const deliveryMode = String(body.deliveryMode || "automatic");
      const triggerMaterialId = String(body.triggerMaterialId || "") || null;
      const isSearchable = body.isSearchable ? 1 : 0;
      const senderName = String(body.senderName || "").trim();
      const senderAddress = String(body.senderAddress || "").trim();
      const sentAt = String(body.sentAt || "").trim();
      const deliveryDelaySeconds = body.deliveryDelaySeconds === null || body.deliveryDelaySeconds === undefined
        ? null : Number(body.deliveryDelaySeconds);
      const allowedTypes = ["email", "publication", "document", "photo", "audio", "map", "other"];
      if (!caseId || !allowedTypes.includes(type) || !title || title.length > 200 ||
          summary.length > 1000 || content.length > 50000 ||
          !["automatic", "triggered"].includes(deliveryMode) || (deliveryMode === "triggered" && !triggerMaterialId) ||
          (type === "email" && (senderName.length > 120 || senderAddress.length > 200 || sentAt.length > 40)) ||
          !Number.isInteger(releaseOrder) || releaseOrder < 0 || releaseOrder > 100000 ||
          (deliveryDelaySeconds !== null && (!Number.isInteger(deliveryDelaySeconds) || deliveryDelaySeconds < 0 || deliveryDelaySeconds > 2592000))) {
        return json({ error: "Проверьте тип, название, текст и порядок открытия материала." }, 400);
      }
      const targetCase = await env.DB.prepare("SELECT id FROM cases WHERE id = ?").bind(caseId).first();
      if (!targetCase) return json({ error: "Выбранное дело не найдено." }, 404);
      if (deliveryMode === "triggered") {
        const prerequisite = await env.DB.prepare("SELECT id FROM materials WHERE id = ? AND case_id = ?").bind(triggerMaterialId, caseId).first();
        if (!prerequisite) return json({ error: "Выберите существующий материал из этого дела как условие открытия." }, 400);
      }
      const id = randomToken(16);
      await env.DB.prepare(
        "INSERT INTO materials (id, case_id, material_type, title, summary, content, release_order, is_published, delivery_mode, trigger_material_id, delivery_delay_seconds, is_searchable, sender_name, sender_address, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(id, caseId, type, title, summary, content, releaseOrder, deliveryMode, deliveryMode === "triggered" ? triggerMaterialId : null, deliveryMode === "triggered" ? deliveryDelaySeconds : null, type === "document" ? isSearchable : 0, type === "email" ? senderName : "", type === "email" ? senderAddress : "", type === "email" ? sentAt : "").run();
      return json({ ok: true, id });
    }

    return json({ error: "Не найдено." }, 404);
  }

  if (request.method === "POST" && (url.pathname === "/api/register" || url.pathname === "/api/login")) {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Проверьте введённые данные." }, 400); }
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return json({ error: "Введите корректный адрес электронной почты." }, 400);
    }
    if (password.length < 10 || password.length > 200) {
      return json({ error: "Пароль должен содержать от 10 до 200 символов." }, 400);
    }

    if (url.pathname === "/api/register") {
      const salt = randomToken(16);
      const hash = await passwordHash(password, salt);
      const userId = randomToken(16);
      try {
        await env.DB.prepare(
          "INSERT INTO users (id, email, password_hash, password_salt) VALUES (?, ?, ?, ?)"
        ).bind(userId, email, hash, salt).run();
      } catch {
        return json({ error: "Аккаунт с таким адресом уже существует или регистрация временно недоступна." }, 409);
      }
    }

    const user = await env.DB.prepare(
      "SELECT id, email, password_hash, password_salt FROM users WHERE email = ?"
    ).bind(email).first();
    if (!user) return json({ error: "Неверный адрес электронной почты или пароль." }, 401);
    if (url.pathname === "/api/login") {
      const candidate = await passwordHash(password, user.password_salt);
      if (candidate !== user.password_hash) {
        return json({ error: "Неверный адрес электронной почты или пароль." }, 401);
      }
    }

    const token = randomToken(32);
    const tokenHash = await sha256(token);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare(
      "INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)"
    ).bind(randomToken(16), user.id, tokenHash, expiresAt).run();
    return json(
      { ok: true, user: { email: user.email } },
      200,
      { "set-cookie": sessionCookie(token, 30 * 24 * 60 * 60) }
    );
  }

  if (request.method === "POST" && url.pathname === "/api/logout") {
    const token = cookieValue(request, "iterum_session");
    if (token) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    }
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
  }

  return json({ error: "Не найдено." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        if (!env.DB) return json({ error: "База данных пока не подключена." }, 503);
        return await handleApi(request, env);
      } catch {
        return json({ error: "Внутренняя ошибка. Попробуйте позже." }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  }
};
