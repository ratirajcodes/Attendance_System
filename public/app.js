/**
 * app.js — Attendance Dashboard Client Logic
 *
 * Responsibilities:
 *  - Fetch /api/stats and update stat cards
 *  - Fetch /api/attendance (or /today) and render the table
 *  - Support live search/filter without re-fetching
 *  - Auto-refresh every 30 seconds
 *  - Tab switching between All Logs / Today / Register
 *  - WebRTC webcam capture → POST base64 frames to /api/register
 */

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let allRows   = [];          // full dataset fetched from server
let activeTab = "all";       // "all" | "today"
let searchVal = "";

// Webcam / registration state
let mediaStream      = null;   // active MediaStream from getUserMedia
let capturedFrames   = [];     // array of base64 DataURL strings
let captureInterval  = null;   // setInterval handle during capture
let isCapturing      = false;
const TOTAL_SAMPLES  = 30;     // number of frames to collect

// ---------------------------------------------------------------------------
// DOM refs (resolved after DOMContentLoaded)
// ---------------------------------------------------------------------------
let $tbody, $totalStudents, $todayCount, $totalLogs, $lastSeen,
    $searchInput, $tabAll, $tabToday, $recordCount, $refreshBtn,
    $emptyState, $loadingSpinner, $table,
    // Register panel
    $navRegister, $navLogs, $logsSection, $registerSection,
    $regVideo, $regCanvas, $regName, $regRoll, $startCaptureBtn,
    $captureProgress, $captureProgressFill, $captureCount,
    $registerStatus, $progressRing, $progressRingCircle;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
function formatTime(isoString) {
  if (!isoString) return "—";
  const d = new Date(isoString);
  return d.toLocaleString("en-IN", {
    day:    "2-digit",
    month:  "short",
    year:   "numeric",
    hour:   "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

function timeAgo(isoString) {
  if (!isoString) return "";
  const diff = Math.floor((Date.now() - new Date(isoString)) / 1000);
  if (diff < 60)  return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function statusBadge(isoString) {
  const d     = new Date(isoString);
  const today = new Date();
  const isToday =
    d.getDate()     === today.getDate()  &&
    d.getMonth()    === today.getMonth() &&
    d.getFullYear() === today.getFullYear();
  return isToday
    ? `<span class="badge badge--today">Today</span>`
    : `<span class="badge badge--past">${d.toLocaleDateString("en-IN", { day:"2-digit", month:"short", year:"numeric" })}</span>`;
}

function initials(name = "") {
  return name
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("");
}

// Deterministic avatar hue from name string
function nameToHue(name = "") {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return Math.abs(hash) % 360;
}

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------
async function fetchStats() {
  try {
    const res  = await fetch("/api/stats");
    const json = await res.json();
    if (!json.success) throw new Error(json.error);

    const { total_students, today_logs, total_logs, last_entry } = json.data;
    $totalStudents.textContent = total_students;
    $todayCount.textContent    = today_logs;
    $totalLogs.textContent     = total_logs;
    $lastSeen.textContent      = last_entry
      ? `${last_entry.student_name} — ${timeAgo(last_entry.timestamp)}`
      : "No entries yet";
  } catch (err) {
    console.warn("[stats] Fetch error:", err.message);
  }
}

async function fetchAttendance() {
  setLoading(true);
  try {
    const endpoint = activeTab === "today" ? "/api/attendance/today" : "/api/attendance";
    const res      = await fetch(endpoint);
    const json     = await res.json();
    if (!json.success) throw new Error(json.error);

    allRows = json.data;
    renderTable();
  } catch (err) {
    console.error("[attendance] Fetch error:", err.message);
    showError(err.message);
  } finally {
    setLoading(false);
  }
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------
function renderTable() {
  const query   = searchVal.toLowerCase().trim();
  const filtered = allRows.filter((row) => {
    if (!query) return true;
    return (
      row.student_name.toLowerCase().includes(query) ||
      row.roll_number.toLowerCase().includes(query)
    );
  });

  $recordCount.textContent = `${filtered.length} record${filtered.length !== 1 ? "s" : ""}`;

  if (filtered.length === 0) {
    $table.style.display    = "none";
    $emptyState.style.display = "flex";
    return;
  }

  $table.style.display      = "";
  $emptyState.style.display = "none";

  $tbody.innerHTML = filtered
    .map((row, idx) => {
      const hue = nameToHue(row.student_name);
      return `
        <tr style="animation-delay:${idx * 25}ms" class="table-row-anim">
          <td class="td-serial">${idx + 1}</td>
          <td>
            <div class="student-cell">
              <div class="avatar" style="--hue:${hue}deg">${initials(row.student_name)}</div>
              <div class="student-info">
                <span class="student-name">${row.student_name}</span>
                <span class="student-roll">${row.roll_number}</span>
              </div>
            </div>
          </td>
          <td class="td-roll">${row.roll_number}</td>
          <td>${formatTime(row.timestamp)}</td>
          <td>${statusBadge(row.timestamp)}</td>
        </tr>
      `;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------
function setLoading(on) {
  $loadingSpinner.style.display = on ? "flex" : "none";
  if (on) {
    $table.style.display      = "none";
    $emptyState.style.display = "none";
  }
}

function showError(msg) {
  $emptyState.style.display = "flex";
  $emptyState.querySelector(".empty-title").textContent    = "Error loading data";
  $emptyState.querySelector(".empty-subtitle").textContent = msg;
}

function setActiveTab(tab) {
  activeTab = tab;
  $tabAll.classList.toggle("tab--active",   tab === "all");
  $tabToday.classList.toggle("tab--active", tab === "today");
  fetchAttendance();
}

function refresh() {
  $refreshBtn.classList.add("spinning");
  Promise.all([fetchStats(), fetchAttendance()]).finally(() => {
    setTimeout(() => $refreshBtn.classList.remove("spinning"), 600);
  });
}

// ---------------------------------------------------------------------------
// Navigation: Logs ↔ Register
// ---------------------------------------------------------------------------
function showSection(section) {
  const showLogs = section === "logs";
  $logsSection.style.display     = showLogs ? "block" : "none";
  $registerSection.style.display = showLogs ? "none"  : "block";
  $navLogs.classList.toggle("nav-tab--active",     showLogs);
  $navRegister.classList.toggle("nav-tab--active", !showLogs);
  if (!showLogs) startWebcam();
  else           stopWebcam();
}

// ---------------------------------------------------------------------------
// Webcam helpers
// ---------------------------------------------------------------------------
async function startWebcam() {
  if (mediaStream) return;   // already running
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
      audio: false,
    });
    $regVideo.srcObject = mediaStream;
    await $regVideo.play();
    setRegisterStatus("", "");
  } catch (err) {
    setRegisterStatus("Cannot access webcam: " + err.message, "error");
  }
}

function stopWebcam() {
  if (captureInterval) { clearInterval(captureInterval); captureInterval = null; }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
    $regVideo.srcObject = null;
  }
  resetCaptureUI();
}

// Grab a single JPEG DataURL snapshot from the current video frame
function grabFrame() {
  const ctx = $regCanvas.getContext("2d");
  $regCanvas.width  = $regVideo.videoWidth  || 640;
  $regCanvas.height = $regVideo.videoHeight || 480;
  ctx.drawImage($regVideo, 0, 0, $regCanvas.width, $regCanvas.height);
  return $regCanvas.toDataURL("image/jpeg", 0.85);
}

// ---------------------------------------------------------------------------
// Capture loop
// ---------------------------------------------------------------------------
function startCapture() {
  const name = $regName.value.trim();
  const roll = $regRoll.value.trim();

  if (!name) { setRegisterStatus("Please enter the student name.", "error"); return; }
  if (!roll) { setRegisterStatus("Please enter the roll number.",  "error"); return; }
  if (!mediaStream)  { setRegisterStatus("Webcam not ready. Allow camera access.", "error"); return; }
  if (isCapturing)   return;

  isCapturing    = true;
  capturedFrames = [];
  $startCaptureBtn.disabled = true;
  $regName.disabled         = true;
  $regRoll.disabled         = true;
  setRegisterStatus("Capturing face samples… Look at the camera!", "info");
  updateProgress(0);

  captureInterval = setInterval(() => {
    if (!mediaStream) { stopCapture(); return; }

    const frame = grabFrame();
    capturedFrames.push(frame);
    updateProgress(capturedFrames.length);

    if (capturedFrames.length >= TOTAL_SAMPLES) {
      stopCapture();
      submitRegistration(name, roll);
    }
  }, 150);   // ~6.7 fps → 30 samples in ~4.5 seconds
}

function stopCapture() {
  if (captureInterval) { clearInterval(captureInterval); captureInterval = null; }
  isCapturing = false;
}

function resetCaptureUI() {
  stopCapture();
  capturedFrames = [];
  updateProgress(0);
  if ($startCaptureBtn) {
    $startCaptureBtn.disabled = false;
    $startCaptureBtn.textContent = "Start Capture";
  }
  if ($regName) { $regName.disabled = false; $regRoll.disabled = false; }
}

function updateProgress(count) {
  const pct = Math.min(count / TOTAL_SAMPLES, 1);

  // Progress bar fill
  $captureProgressFill.style.width = `${pct * 100}%`;
  $captureCount.textContent        = `${count} / ${TOTAL_SAMPLES}`;
  $captureProgress.style.display   = "flex";

  // SVG ring
  const radius      = 54;
  const circumference = 2 * Math.PI * radius;
  $progressRingCircle.style.strokeDasharray  = `${circumference}`;
  $progressRingCircle.style.strokeDashoffset = `${circumference * (1 - pct)}`;
  $progressRing.style.display = "block";
}

// ---------------------------------------------------------------------------
// Submit registration to /api/register
// ---------------------------------------------------------------------------
async function submitRegistration(name, roll) {
  setRegisterStatus("Uploading samples to server…", "info");
  $startCaptureBtn.textContent = "Uploading…";

  try {
    const res  = await fetch("/api/register", {
      method : "POST",
      headers: { "Content-Type": "application/json" },
      body   : JSON.stringify({ name, roll_number: roll, images: capturedFrames }),
    });
    const json = await res.json();

    if (!json.success) throw new Error(json.error);

    setRegisterStatus(
      `✅ ${json.name} registered! Label ID: ${json.label_id} — ${json.images_saved} samples saved.`,
      "success"
    );
    // Clear the form
    $regName.value = "";
    $regRoll.value = "";
    // Refresh stats so the new student count updates immediately
    fetchStats();
  } catch (err) {
    setRegisterStatus("Registration failed: " + err.message, "error");
  } finally {
    resetCaptureUI();
  }
}

function setRegisterStatus(msg, type) {
  $registerStatus.textContent = msg;
  $registerStatus.className   = "register-status register-status--" + type;
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
document.addEventListener("DOMContentLoaded", () => {
  // --- Logs / stats DOM refs ---
  $tbody          = document.getElementById("attendance-tbody");
  $totalStudents  = document.getElementById("stat-total-students");
  $todayCount     = document.getElementById("stat-today");
  $totalLogs      = document.getElementById("stat-total-logs");
  $lastSeen       = document.getElementById("stat-last-seen");
  $searchInput    = document.getElementById("search-input");
  $tabAll         = document.getElementById("tab-all");
  $tabToday       = document.getElementById("tab-today");
  $recordCount    = document.getElementById("record-count");
  $refreshBtn     = document.getElementById("refresh-btn");
  $emptyState     = document.getElementById("empty-state");
  $loadingSpinner = document.getElementById("loading-spinner");
  $table          = document.getElementById("attendance-table");

  // --- Navigation refs ---
  $navLogs         = document.getElementById("nav-logs");
  $navRegister     = document.getElementById("nav-register");
  $logsSection     = document.getElementById("section-logs");
  $registerSection = document.getElementById("section-register");

  // --- Register panel refs ---
  $regVideo            = document.getElementById("reg-video");
  $regCanvas           = document.getElementById("reg-canvas");
  $regName             = document.getElementById("reg-name");
  $regRoll             = document.getElementById("reg-roll");
  $startCaptureBtn     = document.getElementById("start-capture-btn");
  $captureProgress     = document.getElementById("capture-progress");
  $captureProgressFill = document.getElementById("capture-progress-fill");
  $captureCount        = document.getElementById("capture-count");
  $registerStatus      = document.getElementById("register-status");
  $progressRing        = document.getElementById("progress-ring");
  $progressRingCircle  = document.getElementById("progress-ring-circle");

  // Initial load
  fetchStats();
  fetchAttendance();

  // --- Log tab events ---
  $tabAll.addEventListener("click",   () => setActiveTab("all"));
  $tabToday.addEventListener("click", () => setActiveTab("today"));
  $refreshBtn.addEventListener("click", refresh);
  $searchInput.addEventListener("input", (e) => {
    searchVal = e.target.value;
    renderTable();
  });

  // --- Navigation events ---
  $navLogs.addEventListener("click",     () => showSection("logs"));
  $navRegister.addEventListener("click", () => showSection("register"));

  // --- Register panel events ---
  $startCaptureBtn.addEventListener("click", startCapture);

  // Stop webcam if user closes/leaves
  window.addEventListener("beforeunload", stopWebcam);

  // Auto-refresh every 30 seconds (logs only)
  setInterval(refresh, 30_000);
});
