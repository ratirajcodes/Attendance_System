/**
 * admin.js — Admin Portal Logic
 *
 * Extends the original app.js with:
 *  - Role guard (redirect to /login.html if not admin)
 *  - Logout button
 *  - Export CSV trigger
 *  - All existing attendance / stats / register / webcam functionality
 */

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let allRows   = [];
let activeTab = "all";
let searchVal = "";

// Webcam / registration state
let mediaStream     = null;
let capturedFrames  = [];
let captureInterval = null;
let isCapturing     = false;
const TOTAL_SAMPLES = 30;

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
let $tbody, $totalStudents, $todayCount, $totalLogs, $lastSeen,
    $searchInput, $tabAll, $tabToday, $recordCount, $refreshBtn,
    $emptyState, $loadingSpinner, $table,
    $navRegister, $navLogs, $logsSection, $registerSection,
    $regVideo, $regCanvas, $regName, $regRoll, $startCaptureBtn,
    $captureProgress, $captureProgressFill, $captureCount,
    $registerStatus, $progressRing, $progressRingCircle,
    $exportBtn, $logoutBtn, $adminName;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
function formatTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day:"2-digit", month:"short", year:"numeric",
    hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:true,
  });
}

function timeAgo(iso) {
  if (!iso) return "";
  const diff = Math.floor((Date.now() - new Date(iso)) / 1000);
  if (diff < 60)    return `${diff}s ago`;
  if (diff < 3600)  return `${Math.floor(diff/60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff/3600)}h ago`;
  return `${Math.floor(diff/86400)}d ago`;
}

function statusBadge(iso) {
  const d = new Date(iso), t = new Date();
  const today = d.getDate()===t.getDate() && d.getMonth()===t.getMonth() && d.getFullYear()===t.getFullYear();
  return today
    ? `<span class="badge badge--today">Today</span>`
    : `<span class="badge badge--past">${d.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"})}</span>`;
}

function initials(name="") {
  return name.split(" ").slice(0,2).map(w=>w[0]?.toUpperCase()||"").join("");
}

function nameToHue(name="") {
  let h=0; for(let i=0;i<name.length;i++) h=name.charCodeAt(i)+((h<<5)-h);
  return Math.abs(h)%360;
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------
async function fetchStats() {
  try {
    const res  = await fetch("/api/stats");
    if (res.status===401) return window.location.href="/login.html";
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    const { total_students, today_logs, total_logs, last_entry } = json.data;
    $totalStudents.textContent = total_students;
    $todayCount.textContent    = today_logs;
    $totalLogs.textContent     = total_logs;
    $lastSeen.textContent = last_entry
      ? `${last_entry.student_name} — ${timeAgo(last_entry.timestamp)}`
      : "No entries yet";
  } catch(err) { console.warn("[stats]",err.message); }
}

async function fetchAttendance() {
  setLoading(true);
  try {
    const ep  = activeTab==="today" ? "/api/attendance/today" : "/api/attendance";
    const res  = await fetch(ep);
    if (res.status===401) return window.location.href="/login.html";
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    allRows = json.data;
    renderTable();
  } catch(err) { showError(err.message); }
  finally { setLoading(false); }
}

// ---------------------------------------------------------------------------
// Table render
// ---------------------------------------------------------------------------
function renderTable() {
  const q = searchVal.toLowerCase().trim();
  const filtered = allRows.filter(r =>
    !q || r.student_name.toLowerCase().includes(q) || r.roll_number.toLowerCase().includes(q)
  );
  $recordCount.textContent = `${filtered.length} record${filtered.length!==1?"s":""}`;

  if (!filtered.length) {
    $table.style.display="none"; $emptyState.style.display="flex"; return;
  }
  $table.style.display=""; $emptyState.style.display="none";
  $tbody.innerHTML = filtered.map((row,idx)=>{
    const hue=nameToHue(row.student_name);
    return `<tr style="animation-delay:${idx*25}ms" class="table-row-anim">
      <td class="td-serial">${idx+1}</td>
      <td><div class="student-cell">
        <div class="avatar" style="--hue:${hue}deg">${initials(row.student_name)}</div>
        <div class="student-info">
          <span class="student-name">${row.student_name}</span>
          <span class="student-roll">${row.roll_number}</span>
        </div></div></td>
      <td class="td-roll">${row.roll_number}</td>
      <td>${formatTime(row.timestamp)}</td>
      <td style="text-align:center">${statusBadge(row.timestamp)}</td>
    </tr>`;
  }).join("");
}

function setLoading(on) {
  $loadingSpinner.style.display = on?"flex":"none";
  if(on){ $table.style.display="none"; $emptyState.style.display="none"; }
}

function showError(msg) {
  $emptyState.style.display="flex";
  $emptyState.querySelector(".empty-title").textContent="Error loading data";
  $emptyState.querySelector(".empty-subtitle").textContent=msg;
}

function setActiveTab(tab) {
  activeTab=tab;
  $tabAll.classList.toggle("tab--active",   tab==="all");
  $tabToday.classList.toggle("tab--active", tab==="today");
  fetchAttendance();
}

function refresh() {
  $refreshBtn.classList.add("spinning");
  Promise.all([fetchStats(),fetchAttendance()]).finally(()=>{
    setTimeout(()=>$refreshBtn.classList.remove("spinning"),600);
  });
}

// ---------------------------------------------------------------------------
// Export CSV
// ---------------------------------------------------------------------------
function exportCSV() {
  window.location.href="/api/attendance/export";
}

// ---------------------------------------------------------------------------
// Logout
// ---------------------------------------------------------------------------
async function logout() {
  await fetch("/api/logout",{method:"POST"});
  window.location.href="/login.html";
}

// ---------------------------------------------------------------------------
// Section navigation
// ---------------------------------------------------------------------------
function showSection(section) {
  const showLogs = section==="logs";
  $logsSection.style.display     = showLogs?"block":"none";
  $registerSection.style.display = showLogs?"none":"block";
  $navLogs.classList.toggle("nav-tab--active",     showLogs);
  $navRegister.classList.toggle("nav-tab--active", !showLogs);
  if(!showLogs) startWebcam(); else stopWebcam();
}

// ---------------------------------------------------------------------------
// Webcam
// ---------------------------------------------------------------------------
async function startWebcam() {
  if(mediaStream) return;
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video:{width:{ideal:640},height:{ideal:480},facingMode:"user"}, audio:false
    });
    $regVideo.srcObject=mediaStream;
    await $regVideo.play();
    setRegisterStatus("","");
  } catch(err) { setRegisterStatus("Cannot access webcam: "+err.message,"error"); }
}

function stopWebcam() {
  if(captureInterval){clearInterval(captureInterval);captureInterval=null;}
  if(mediaStream){
    mediaStream.getTracks().forEach(t=>t.stop());
    mediaStream=null; $regVideo.srcObject=null;
  }
  resetCaptureUI();
}

function grabFrame() {
  const ctx=$regCanvas.getContext("2d");
  $regCanvas.width=$regVideo.videoWidth||640;
  $regCanvas.height=$regVideo.videoHeight||480;
  ctx.drawImage($regVideo,0,0,$regCanvas.width,$regCanvas.height);
  return $regCanvas.toDataURL("image/jpeg",0.85);
}

// ---------------------------------------------------------------------------
// Capture loop
// ---------------------------------------------------------------------------
function startCapture() {
  const name=$regName.value.trim(), roll=$regRoll.value.trim();
  if(!name){ setRegisterStatus("Please enter the student name.","error"); return; }
  if(!roll){ setRegisterStatus("Please enter the roll number.","error");  return; }
  if(!mediaStream){ setRegisterStatus("Webcam not ready. Allow camera access.","error"); return; }
  if(isCapturing) return;

  isCapturing=true; capturedFrames=[];
  $startCaptureBtn.disabled=true; $regName.disabled=true; $regRoll.disabled=true;
  setRegisterStatus("Capturing face samples… Look at the camera!","info");
  updateProgress(0);

  captureInterval=setInterval(()=>{
    if(!mediaStream){stopCapture();return;}
    capturedFrames.push(grabFrame());
    updateProgress(capturedFrames.length);
    if(capturedFrames.length>=TOTAL_SAMPLES){
      stopCapture(); submitRegistration(name,roll);
    }
  },150);
}

function stopCapture() {
  if(captureInterval){clearInterval(captureInterval);captureInterval=null;}
  isCapturing=false;
}

function resetCaptureUI() {
  stopCapture(); capturedFrames=[]; updateProgress(0);
  if($startCaptureBtn){ $startCaptureBtn.disabled=false; $startCaptureBtn.textContent="▶ Start Capture"; }
  if($regName){ $regName.disabled=false; $regRoll.disabled=false; }
}

function updateProgress(count) {
  const pct=Math.min(count/TOTAL_SAMPLES,1);
  $captureProgressFill.style.width=`${pct*100}%`;
  $captureCount.textContent=`${count} / ${TOTAL_SAMPLES}`;
  $captureProgress.style.display="flex";
  const r=54, c=2*Math.PI*r;
  $progressRingCircle.style.strokeDasharray=`${c}`;
  $progressRingCircle.style.strokeDashoffset=`${c*(1-pct)}`;
  $progressRing.style.display="block";
}

async function submitRegistration(name,roll) {
  setRegisterStatus("Uploading samples to server…","info");
  $startCaptureBtn.textContent="Uploading…";
  try {
    const res=await fetch("/api/register",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name,roll_number:roll,images:capturedFrames}),
    });
    const json=await res.json();
    if(!json.success) throw new Error(json.error);
    setRegisterStatus(`✅ ${json.name} registered! Label: ${json.label_id} — ${json.images_saved} samples saved.`,"success");
    $regName.value=""; $regRoll.value="";
    fetchStats();
  } catch(err) {
    setRegisterStatus("Registration failed: "+err.message,"error");
  } finally { resetCaptureUI(); }
}

function setRegisterStatus(msg,type) {
  $registerStatus.textContent=msg;
  $registerStatus.className="register-status register-status--"+(type||"");
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
document.addEventListener("DOMContentLoaded", async ()=>{
  // Role guard
  try {
    const me=await (await fetch("/api/me")).json();
    if(!me.success || me.role!=="admin"){
      window.location.href="/login.html"; return;
    }
    if($adminName) $adminName.textContent=me.name;
  } catch(e){ window.location.href="/login.html"; return; }

  // DOM refs — logs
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
  $exportBtn      = document.getElementById("export-btn");
  $logoutBtn      = document.getElementById("logout-btn");
  $adminName      = document.getElementById("admin-name");

  // DOM refs — register
  $navLogs             = document.getElementById("nav-logs");
  $navRegister         = document.getElementById("nav-register");
  $logsSection         = document.getElementById("section-logs");
  $registerSection     = document.getElementById("section-register");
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

  // Load data
  fetchStats(); fetchAttendance();

  // Events
  $tabAll.addEventListener("click",   ()=>setActiveTab("all"));
  $tabToday.addEventListener("click", ()=>setActiveTab("today"));
  $refreshBtn.addEventListener("click", refresh);
  $searchInput.addEventListener("input", e=>{ searchVal=e.target.value; renderTable(); });
  $navLogs.addEventListener("click",     ()=>showSection("logs"));
  $navRegister.addEventListener("click", ()=>showSection("register"));
  $startCaptureBtn.addEventListener("click", startCapture);
  $exportBtn?.addEventListener("click", exportCSV);
  $logoutBtn?.addEventListener("click", logout);
  window.addEventListener("beforeunload", stopWebcam);

  setInterval(refresh, 30_000);
});
