/**
 * server.js  — Face-Recognition Attendance System
 * ================================================
 * Roles     : admin | student  (express-session)
 * CSV export: GET /api/attendance/export
 *
 * Usage: node server.js
 */

const express = require("express");
const sqlite3 = require("sqlite3").verbose();
const cors    = require("cors");
const path    = require("path");
const fs      = require("fs");
const session = require("express-session");

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const app            = express();
const PORT           = process.env.PORT           || 3000;
const DB_PATH        = path.join(__dirname, "attendance.db");
const DATASET_DIR    = path.join(__dirname, "dataset");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const SESSION_SECRET = process.env.SESSION_SECRET || "face-attend-secret-key";
const LOG_SECRET     = process.env.LOG_SECRET     || "attend-log-secret";

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
app.use(cors());
app.use(express.json({ limit: "20mb" }));
app.use(session({
  secret:            SESSION_SECRET,
  resave:            false,
  saveUninitialized: false,
  cookie: { secure: false, maxAge: 8 * 60 * 60 * 1000 }, // 8 hours
}));

// ---------------------------------------------------------------------------
// Database helpers
// ---------------------------------------------------------------------------
let db;

function getDb() {
  if (!db) {
    db = new sqlite3.Database(
      DB_PATH,
      sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE,
      (err) => {
        if (err) { console.error("[db] Open failed:", err.message); process.exit(1); }
        db.run("PRAGMA foreign_keys = ON");
        console.log("[db] Connected:", DB_PATH);
      }
    );
  }
  return db;
}

const dbAll = (sql, p = []) =>
  new Promise((res, rej) => getDb().all(sql, p, (e, r) => e ? rej(e) : res(r)));

const dbGet = (sql, p = []) =>
  new Promise((res, rej) => getDb().get(sql, p, (e, r) => e ? rej(e) : res(r)));

const dbRun = (sql, p = []) =>
  new Promise((res, rej) => getDb().run(sql, p, function(e) {
    e ? rej(e) : res({ lastID: this.lastID, changes: this.changes });
  }));

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------
function requireAdmin(req, res, next) {
  if (req.session.role === "admin") return next();
  return req.path.startsWith("/api/")
    ? res.status(401).json({ success: false, error: "Admin access required." })
    : res.redirect("/login.html");
}

function requireAuth(req, res, next) {
  if (req.session.role) return next();
  return req.path.startsWith("/api/")
    ? res.status(401).json({ success: false, error: "Authentication required." })
    : res.redirect("/login.html");
}

// ---------------------------------------------------------------------------
// Protected page routes  (must come BEFORE express.static)
// ---------------------------------------------------------------------------
app.get("/", (req, res) => {
  if (req.session.role === "admin")   return res.redirect("/admin.html");
  if (req.session.role === "student") return res.redirect("/student.html");
  res.redirect("/login.html");
});

app.get("/admin.html",   requireAdmin, (req, res) =>
  res.sendFile(path.join(__dirname, "public", "admin.html")));

app.get("/student.html", requireAuth, (req, res) =>
  res.sendFile(path.join(__dirname, "public", "student.html")));

// Public static files (login.html, JS, CSS — no auth needed)
app.use(express.static(path.join(__dirname, "public")));

// ---------------------------------------------------------------------------
// AUTH  endpoints
// ---------------------------------------------------------------------------

/** POST /api/login */
app.post("/api/login", async (req, res) => {
  const { role, password, roll_number } = req.body;

  if (role === "admin") {
    if (!password || password !== ADMIN_PASSWORD)
      return res.status(401).json({ success: false, error: "Invalid admin password." });
    req.session.role = "admin";
    return res.json({ success: true, role: "admin", redirect: "/admin.html" });
  }

  if (role === "student") {
    if (!roll_number?.trim())
      return res.status(400).json({ success: false, error: "Roll number is required." });
    const student = await dbGet(
      "SELECT * FROM students WHERE roll_number = ?", [roll_number.trim()]
    ).catch(() => null);
    if (!student)
      return res.status(404).json({
        success: false,
        error: "Roll number not found. Ask your admin to register you first.",
      });
    req.session.role        = "student";
    req.session.studentId   = student.id;
    req.session.studentName = student.name;
    req.session.rollNumber  = student.roll_number;
    return res.json({ success: true, role: "student", redirect: "/student.html" });
  }

  res.status(400).json({ success: false, error: 'Invalid role. Use "admin" or "student".' });
});

/** POST /api/logout */
app.post("/api/logout", (req, res) => {
  req.session.destroy((err) => {
    if (err) return res.status(500).json({ success: false, error: "Logout failed." });
    res.clearCookie("connect.sid");
    res.json({ success: true, redirect: "/login.html" });
  });
});

/** GET /api/me */
app.get("/api/me", requireAuth, (req, res) =>
  res.json({
    success:     true,
    role:        req.session.role,
    name:        req.session.studentName || "Administrator",
    roll_number: req.session.rollNumber  || null,
    student_id:  req.session.studentId   || null,
  })
);

// ---------------------------------------------------------------------------
// Shared SQL fragment
// ---------------------------------------------------------------------------
const BASE_SELECT = `
  SELECT
    al.id                                         AS log_id,
    s.name                                        AS student_name,
    s.roll_number,
    s.label_id,
    al.timestamp,
    CASE WHEN DATE(al.timestamp) = DATE('now','localtime') THEN 'Today'
         ELSE DATE(al.timestamp) END              AS date_label
  FROM attendance_log al
  INNER JOIN students s ON s.id = al.student_id
`;

// ---------------------------------------------------------------------------
// ATTENDANCE  endpoints
// ---------------------------------------------------------------------------

/** GET /api/attendance  — all logs (admin) */
app.get("/api/attendance", requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 200, 1000);
    const rows  = await dbAll(`${BASE_SELECT} ORDER BY al.timestamp DESC LIMIT ?`, [limit]);
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

/** GET /api/attendance/today  — today only (admin) */
app.get("/api/attendance/today", requireAdmin, async (req, res) => {
  try {
    const rows = await dbAll(
      `${BASE_SELECT} WHERE DATE(al.timestamp)=DATE('now','localtime') ORDER BY al.timestamp DESC`
    );
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

/** GET /api/attendance/export  — CSV download (admin) */
app.get("/api/attendance/export", requireAdmin, async (req, res) => {
  try {
    const rows = await dbAll(`${BASE_SELECT} ORDER BY al.timestamp DESC`);
    const header = "Log ID,Student Name,Roll Number,Label ID,Timestamp,Date\r\n";
    const body   = rows
      .map(r => `${r.log_id},"${r.student_name}","${r.roll_number}",${r.label_id},"${r.timestamp}","${r.date_label}"`)
      .join("\r\n");
    const dateStr  = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="attendance_${dateStr}.csv"`);
    res.send("\uFEFF" + header + body); // BOM prefix for Excel compatibility
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

/** GET /api/attendance/mine  — student's own logs */
app.get("/api/attendance/mine", requireAuth, async (req, res) => {
  try {
    if (!req.session.studentId)
      return res.status(403).json({ success: false, error: "Not a student session." });
    const rows = await dbAll(
      `${BASE_SELECT} WHERE al.student_id = ? ORDER BY al.timestamp DESC LIMIT 50`,
      [req.session.studentId]
    );
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

/**
 * POST /api/attendance/log
 * Called from Python attendance.py to log a record via API.
 * Body: { student_id, label_id, secret }
 */
app.post("/api/attendance/log", async (req, res) => {
  const { student_id, label_id, secret } = req.body;
  if (secret !== LOG_SECRET)
    return res.status(403).json({ success: false, error: "Invalid log secret." });
  try {
    const student = await dbGet("SELECT * FROM students WHERE id = ?", [student_id]);
    if (!student)
      return res.status(404).json({ success: false, error: "Student not found." });

    const { cnt } = await dbGet(
      `SELECT COUNT(*) AS cnt FROM attendance_log
       WHERE student_id = ? AND DATE(timestamp) = DATE('now','localtime')`,
      [student_id]
    );
    if (cnt > 0) return res.json({ success: true, already_marked: true });

    await dbRun("INSERT INTO attendance_log (student_id) VALUES (?)", [student_id]);
    res.json({ success: true, already_marked: false, student_name: student.name });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// STUDENTS  endpoint
// ---------------------------------------------------------------------------

/** GET /api/students  (admin) */
app.get("/api/students", requireAdmin, async (req, res) => {
  try {
    const rows = await dbAll(
      "SELECT id, label_id, name, roll_number, registered_at FROM students ORDER BY registered_at DESC"
    );
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

/** GET /api/stats  (admin) */
app.get("/api/stats", requireAdmin, async (req, res) => {
  try {
    const [ts] = await dbAll("SELECT COUNT(*) AS cnt FROM students");
    const [tl] = await dbAll("SELECT COUNT(*) AS cnt FROM attendance_log");
    const [td] = await dbAll(
      `SELECT COUNT(*) AS cnt FROM attendance_log WHERE DATE(timestamp)=DATE('now','localtime')`
    );
    const [le] = await dbAll(`${BASE_SELECT} ORDER BY al.timestamp DESC LIMIT 1`);
    res.json({
      success: true,
      data: { total_students: ts.cnt, total_logs: tl.cnt, today_logs: td.cnt, last_entry: le || null },
    });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// ---------------------------------------------------------------------------
// REGISTER  endpoint  (admin only)
// ---------------------------------------------------------------------------

/** POST /api/register */
app.post("/api/register", requireAdmin, async (req, res) => {
  const { name, roll_number, images } = req.body;
  if (!name?.trim())         return res.status(400).json({ success: false, error: "'name' is required." });
  if (!roll_number?.trim())  return res.status(400).json({ success: false, error: "'roll_number' is required." });
  if (!Array.isArray(images) || images.length === 0)
    return res.status(400).json({ success: false, error: "'images' must be a non-empty array." });

  const cleanName = name.trim();
  const cleanRoll = roll_number.trim();

  try {
    const existing = await dbGet("SELECT id FROM students WHERE roll_number = ?", [cleanRoll]);
    if (existing)
      return res.status(409).json({ success: false, error: `Roll '${cleanRoll}' already registered.` });

    const { next_id } = await dbGet("SELECT COALESCE(MAX(label_id),0)+1 AS next_id FROM students");
    const labelId = next_id;

    const { lastID: studentId } = await dbRun(
      "INSERT INTO students (label_id, name, roll_number) VALUES (?,?,?)",
      [labelId, cleanName, cleanRoll]
    );

    fs.mkdirSync(DATASET_DIR, { recursive: true });
    let savedCount = 0;
    for (let i = 0; i < images.length; i++) {
      const buf = Buffer.from(images[i].replace(/^data:image\/\w+;base64,/, ""), "base64");
      fs.writeFileSync(path.join(DATASET_DIR, `face.${labelId}.${i + 1}.jpg`), buf);
      savedCount++;
    }
    console.log(`[register] '${cleanName}' label=${labelId} — ${savedCount} images saved.`);
    res.status(201).json({
      success: true, student_id: studentId, label_id: labelId,
      name: cleanName, roll_number: cleanRoll, images_saved: savedCount,
    });
  } catch (err) {
    console.error("[register]", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`\n[server] Attendance System  →  http://localhost:${PORT}`);
  console.log(`[server] Admin password  :  ${ADMIN_PASSWORD === "admin123" ? "admin123 (default — set ADMIN_PASSWORD env)" : "(custom)"}`);
  getDb();
});
