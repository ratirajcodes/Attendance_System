/**
 * student.js — Student Portal Logic
 */

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
let $studentName, $rollBadge, $statusCard, $statusIcon, $statusTitle,
    $statusSub, $tbody, $recordCount, $emptyState, $logoutBtn;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
function formatTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day:"2-digit", month:"short", year:"numeric",
    hour:"2-digit", minute:"2-digit", hour12:true,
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

function initials(name="") {
  return name.split(" ").slice(0,2).map(w=>w[0]?.toUpperCase()||"").join("");
}

// ---------------------------------------------------------------------------
// Logout
// ---------------------------------------------------------------------------
async function logout() {
  await fetch("/api/logout",{method:"POST"});
  window.location.href="/login.html";
}

// ---------------------------------------------------------------------------
// Load & render my attendance
// ---------------------------------------------------------------------------
async function loadMyAttendance(studentId) {
  try {
    const res  = await fetch("/api/attendance/mine");
    if (res.status===401) { window.location.href="/login.html"; return; }
    const json = await res.json();
    if (!json.success) throw new Error(json.error);

    const rows = json.data;
    $recordCount.textContent = `${rows.length} record${rows.length!==1?"s":""}`;

    // Check today's presence
    const today = new Date();
    const markedToday = rows.some(r=>{
      const d=new Date(r.timestamp);
      return d.getDate()===today.getDate() &&
             d.getMonth()===today.getMonth() &&
             d.getFullYear()===today.getFullYear();
    });

    updateStatusCard(markedToday, rows[0]?.timestamp);

    if (!rows.length) {
      $emptyState.style.display="flex"; return;
    }
    $emptyState.style.display="none";

    $tbody.innerHTML = rows.map((row,idx)=>`
      <tr style="animation-delay:${idx*30}ms" class="table-row-anim">
        <td class="td-serial">${idx+1}</td>
        <td>${formatTime(row.timestamp)}</td>
        <td>${timeAgo(row.timestamp)}</td>
        <td style="text-align:center">
          ${markedToday && idx===0
            ? '<span class="badge badge--today">Today</span>'
            : `<span class="badge badge--past">${new Date(row.timestamp).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"})}</span>`
          }
        </td>
      </tr>
    `).join("");
  } catch(err) {
    console.error("[student]",err.message);
  }
}

function updateStatusCard(present, lastTs) {
  if (!$statusCard) return;
  if (present) {
    $statusCard.className    = "status-card status-card--present";
    $statusIcon.textContent  = "✅";
    $statusTitle.textContent = "Present Today";
    $statusSub.textContent   = `Attendance marked · ${lastTs ? timeAgo(lastTs) : ""}`;
  } else {
    $statusCard.className    = "status-card status-card--absent";
    $statusIcon.textContent  = "⏳";
    $statusTitle.textContent = "Not Yet Marked";
    $statusSub.textContent   = "Run the face scanner to mark your attendance.";
  }
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
document.addEventListener("DOMContentLoaded", async ()=>{
  // Role guard
  let me;
  try {
    const r=await fetch("/api/me");
    me=await r.json();
    if (!me.success || me.role!=="student") {
      window.location.href="/login.html"; return;
    }
  } catch(e) { window.location.href="/login.html"; return; }

  $studentName  = document.getElementById("student-name");
  $rollBadge    = document.getElementById("roll-badge");
  $statusCard   = document.getElementById("status-card");
  $statusIcon   = document.getElementById("status-icon");
  $statusTitle  = document.getElementById("status-title");
  $statusSub    = document.getElementById("status-sub");
  $tbody        = document.getElementById("attendance-tbody");
  $recordCount  = document.getElementById("record-count");
  $emptyState   = document.getElementById("empty-state");
  $logoutBtn    = document.getElementById("logout-btn");

  // Populate header
  const av = document.getElementById("student-avatar");
  if ($studentName) $studentName.textContent = me.name;
  if ($rollBadge)   $rollBadge.textContent   = me.roll_number || "";
  if (av) {
    av.textContent = initials(me.name);
    // Deterministic hue from name
    let h=0;
    for(let i=0;i<me.name.length;i++) h=me.name.charCodeAt(i)+((h<<5)-h);
    av.style.background=`hsl(${Math.abs(h)%360}deg,65%,50%)`;
  }

  $logoutBtn?.addEventListener("click", logout);

  loadMyAttendance(me.student_id);
});
