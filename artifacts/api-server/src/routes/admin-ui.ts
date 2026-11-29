export const ADMIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Music TCG · Card Studio</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin: 0; background: #0f1117; color: #f1f5f9; }
    header { background: #181b24; border-bottom: 1px solid #2a2f3d; padding: 18px 28px; display: flex; justify-content: space-between; align-items: center; }
    header h1 { margin: 0; font-size: 20px; color: #c4b5fd; }
    .container { max-width: 1100px; margin: 28px auto; padding: 0 20px; }
    .card-box { background: #181b24; border: 1px solid #2a2f3d; border-radius: 12px; padding: 22px; margin-bottom: 28px; }
    .grid-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; }
    label { display: block; font-size: 12px; color: #94a3b8; margin-bottom: 6px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
    input[type="text"], input[type="password"], input[type="file"] { width: 100%; padding: 10px 12px; border-radius: 8px; border: 1px solid #334155; background: #0f1117; color: #f8fafc; font-size: 14px; }
    button { background: #7c3aed; color: white; border: none; padding: 11px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; font-size: 14px; }
    button:hover { background: #6d28d9; }
    button.secondary { background: #334155; padding: 6px 12px; font-size: 12px; }
    button.secondary:hover { background: #475569; }
    button.danger { background: #dc2626; padding: 6px 12px; font-size: 12px; }
    button.danger:hover { background: #b91c1c; }
    .cards-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 18px; }
    .tcg-card { background: #181b24; border: 1px solid #2a2f3d; border-radius: 12px; overflow: hidden; display: flex; flex-direction: column; }
    .tcg-card img { width: 100%; height: 220px; object-fit: cover; background: #0f1117; }
    .tcg-card-body { padding: 14px; flex: 1; display: flex; flex-direction: column; justify-content: space-between; }
    .tcg-card h3 { margin: 0 0 4px; font-size: 16px; color: #f8fafc; }
    .tcg-card p { margin: 0 0 12px; font-size: 13px; color: #94a3b8; }
    .card-actions { display: flex; gap: 8px; }
    .card-actions button { flex: 1; }
    .status { margin-top: 12px; font-size: 14px; color: #a7f3d0; }
    .error { color: #fca5a5; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <header>
    <h1>🎵 Music TCG · Card Studio</h1>
    <button id="logoutBtn" class="hidden" style="background:#334155;">Lock Studio</button>
  </header>
  <div class="container">
    <div id="loginBox" class="card-box" style="max-width: 420px; margin: 60px auto;">
      <h2 style="margin-top:0;">Admin Login</h2>
      <p style="color:#94a3b8; font-size:14px;">Enter your <code>ADMIN_PASSWORD</code> (default: <code>admin123</code>).</p>
      <form id="loginForm">
        <label>Password</label>
        <input type="password" id="passwordInput" placeholder="Enter admin password..." />
        <button type="submit" id="loginBtn" style="margin-top:14px; width:100%;">Unlock Dashboard</button>
      </form>
      <div id="loginError" class="status error"></div>
    </div>
    <div id="dashboard" class="hidden">
      <div class="card-box">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
          <h2 id="formHeading" style="margin:0;">Add New Song Card</h2>
          <button type="button" id="cancelEditBtn" class="secondary hidden">Cancel Edit</button>
        </div>
        <div class="grid-form">
          <div><label>Artist</label><input type="text" id="artistInput" placeholder="e.g. Laufey" /></div>
          <div><label>Album</label><input type="text" id="albumInput" placeholder="e.g. Bewitched" /></div>
          <div><label>Song Title</label><input type="text" id="songInput" placeholder="e.g. Goddess" /></div>
          <div><label id="imageLabel">Card Artwork</label><input type="file" id="imageInput" accept="image/*" /></div>
        </div>
        <div style="margin-top:16px; display:flex; align-items:center; gap:16px;">
          <button type="button" id="addCardBtn">+ Save Card to Game</button>
          <span id="formStatus" class="status"></span>
        </div>
      </div>
      <h2 id="catalogTitle">Active Card Catalog</h2>
      <div id="cardsGrid" class="cards-grid"></div>
    </div>
  </div>
  <script src="/admin/app.js"></script>
</body>
</html>`;

export const ADMIN_JS = `
let password = "";
let editingCardId = null;
try { password = localStorage.getItem("tcg_admin_pw") || ""; } catch {}

const loginBox = document.getElementById("loginBox");
const dashboard = document.getElementById("dashboard");
const logoutBtn = document.getElementById("logoutBtn");
const loginError = document.getElementById("loginError");
const formHeading = document.getElementById("formHeading");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const addCardBtn = document.getElementById("addCardBtn");
const imageLabel = document.getElementById("imageLabel");

function resetFormMode() {
  editingCardId = null;
  formHeading.textContent = "Add New Song Card";
  addCardBtn.textContent = "+ Save Card to Game";
  imageLabel.textContent = "Card Artwork";
  cancelEditBtn.classList.add("hidden");
  document.getElementById("artistInput").value = "";
  document.getElementById("albumInput").value = "";
  document.getElementById("songInput").value = "";
  document.getElementById("imageInput").value = "";
}

cancelEditBtn.addEventListener("click", () => {
  resetFormMode();
  document.getElementById("formStatus").textContent = "";
});

async function loadCards() {
  loginError.textContent = "Checking...";
  try {
    const res = await fetch("/admin/cards?pw=" + encodeURIComponent(password));
    if (!res.ok) {
      loginBox.classList.remove("hidden");
      dashboard.classList.add("hidden");
      logoutBtn.classList.add("hidden");
      loginError.textContent = password ? "Incorrect password." : "";
      return;
    }
    loginError.textContent = "";
    try { localStorage.setItem("tcg_admin_pw", password); } catch {}
    loginBox.classList.add("hidden");
    dashboard.classList.remove("hidden");
    logoutBtn.classList.remove("hidden");

    const data = await res.json();
    const cards = data.cards || [];
    document.getElementById("catalogTitle").textContent = "Active Card Catalog (" + cards.length + " songs)";
    const grid = document.getElementById("cardsGrid");
    grid.innerHTML = "";

    for (const card of cards) {
      const div = document.createElement("div");
      div.className = "tcg-card";

      const img = document.createElement("img");
      img.src = "/admin/card-images/" + encodeURIComponent(card.imageFile) + "?t=" + Date.now();

      const body = document.createElement("div");
      body.className = "tcg-card-body";

      const info = document.createElement("div");
      const h3 = document.createElement("h3");
      h3.textContent = card.song;
      const p = document.createElement("p");
      p.textContent = card.artist + " · " + card.album;
      info.appendChild(h3);
      info.appendChild(p);

      const actions = document.createElement("div");
      actions.className = "card-actions";

      const editBtn = document.createElement("button");
      editBtn.className = "secondary";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", () => {
        editingCardId = card.id;
        formHeading.textContent = "Editing: " + card.song;
        addCardBtn.textContent = "Update Card";
        imageLabel.textContent = "New Artwork (optional)";
        cancelEditBtn.classList.remove("hidden");
        document.getElementById("artistInput").value = card.artist || "";
        document.getElementById("albumInput").value = card.album || "";
        document.getElementById("songInput").value = card.song || "";
        document.getElementById("imageInput").value = "";
        document.getElementById("formStatus").textContent = "";
        window.scrollTo({ top: 0, behavior: "smooth" });
      });

      const delBtn = document.createElement("button");
      delBtn.className = "danger";
      delBtn.textContent = "Remove";
      delBtn.addEventListener("click", async () => {
        if (!confirm("Remove " + card.song + " from future packs?")) return;
        await fetch("/admin/cards/" + encodeURIComponent(card.id) + "?pw=" + encodeURIComponent(password), { method: "DELETE" });
        if (editingCardId === card.id) resetFormMode();
        loadCards();
      });

      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      body.appendChild(info);
      body.appendChild(actions);
      div.appendChild(img);
      div.appendChild(body);
      grid.appendChild(div);
    }
  } catch (err) {
    loginError.textContent = "Error: " + err.message;
  }
}

document.getElementById("loginForm").addEventListener("submit", (e) => {
  e.preventDefault();
  password = document.getElementById("passwordInput").value.trim();
  loadCards();
});

logoutBtn.addEventListener("click", () => {
  password = "";
  try { localStorage.removeItem("tcg_admin_pw"); } catch {}
  loadCards();
});

async function submitCardPayload(payload, songName) {
  const statusEl = document.getElementById("formStatus");
  const isEditing = Boolean(editingCardId);
  const url = isEditing
    ? "/admin/cards/" + encodeURIComponent(editingCardId) + "?pw=" + encodeURIComponent(password)
    : "/admin/cards?pw=" + encodeURIComponent(password);

  const res = await fetch(url, {
    method: isEditing ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pw: password, ...payload })
  });

  if (!res.ok) {
const err = await res.json().catch(() => ({}));
statusEl.className = "status error";
statusEl.textContent = err.error || "Save failed.";
return;
}
statusEl.className = "status";
statusEl.textContent = isEditing ? "Updated " + songName + "!" : "Saved " + songName + "!";
if (isEditing) {
resetFormMode();
} else {
document.getElementById("songInput").value = "";
document.getElementById("imageInput").value = "";
}
loadCards();
}
document.getElementById("addCardBtn").addEventListener("click", () => {
const artist = document.getElementById("artistInput").value.trim();
const album = document.getElementById("albumInput").value.trim();
const song = document.getElementById("songInput").value.trim();
const fileInput = document.getElementById("imageInput");
const statusEl = document.getElementById("formStatus");
const file = fileInput.files && fileInput.files.item(0);
if (!artist || !album || !song || (!editingCardId && !file)) {
statusEl.className = "status error";
statusEl.textContent = editingCardId
? "Artist, Album, and Song are required."
: "Please fill in Artist, Album, Song, and choose an image.";
return;
}
statusEl.className = "status";
statusEl.textContent = editingCardId ? "Updating card..." : "Uploading card...";
if (!file) {
submitCardPayload({ artist, album, song }, song);
return;
}
const reader = new FileReader();
reader.onload = () => {
submitCardPayload(
{ artist, album, song, imageBase64: reader.result, originalFilename: file.name },
song
);
};
reader.readAsDataURL(file);
});
if (password) loadCards();
`;
