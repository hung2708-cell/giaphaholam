import { CLAN_INFO, isFirebaseConfigured } from "../firebaseConfig.js";
import { store } from "./storage.js";
import { FamilyTreeRenderer } from "./tree.js";
import {
  convertLunar2Solar,
  convertSolar2Lunar,
  getCanChiYear,
  getUpcomingAnniversary
} from "./lunar.js";
import { calculateKinship } from "./kinship.js";
import { encryptBackup, decryptBackup } from "./crypto.js";

// =============================================================================
// DOM REFERENCES & STATE
// =============================================================================
const $ = (id) => document.getElementById(id);

let currentState = {
  members: [],
  auditLogs: [],
  currentUser: null,
  useFirebase: false
};
let selectedMemberId = null;

const treeRenderer = new FamilyTreeRenderer(
  $("tree-wrapper"),
  $("tree-stage"),
  $("tree-svg"),
  $("tree-nodes"),
  (id) => openMemberDrawer(id)
);

// =============================================================================
// TOAST NOTIFICATION
// =============================================================================
function showToast(message) {
  const container = $("toast-container");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function removeDiacritics(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

// =============================================================================
// NAVIGATION (4 MAIN TABS)
// =============================================================================
document.querySelectorAll(".nav-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    const viewId = btn.dataset.view;
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".view-section").forEach((s) => s.classList.remove("active"));
    btn.classList.add("active");
    $(viewId).classList.add("active");
  });
});

// =============================================================================
// RENDERING HELPERS
// =============================================================================
function renderHeaderAndPermissions() {
  $("clan-title").textContent = CLAN_INFO.title;
  $("clan-subtitle").textContent = CLAN_INFO.subtitle;

  const isAdmin = store.isAdmin();
  const badge = $("role-badge");
  const label = $("role-label");

  const authBtn = $("btn-auth-modal");
  if (!currentState.currentUser) {
    badge.className = "role-pill viewer";
    label.textContent = "Chưa đăng nhập";
    authBtn.textContent = "👤 Đăng nhập";
  } else if (isAdmin) {
    badge.className = "role-pill admin";
    label.textContent = currentState.useFirebase ? "Admin (Cloud)" : "Admin (Dùng thử)";
    const shortName = (currentState.currentUser.displayName || currentState.currentUser.email).split("@")[0];
    authBtn.textContent = `👤 ${shortName}`;
  } else {
    badge.className = "role-pill viewer";
    label.textContent = "Viewer (Chỉ xem)";
    const shortName = (currentState.currentUser.displayName || currentState.currentUser.email).split("@")[0];
    authBtn.textContent = `👤 ${shortName}`;
  }

  if (currentState.lastError) {
    showToast(`Lỗi Firestore: ${currentState.lastError}`);
  }

  $("btn-add-member-tree").classList.toggle("hidden", !isAdmin);
  $("btn-add-member-list").classList.toggle("hidden", !isAdmin);
  $("drawer-footer").classList.toggle("hidden", !isAdmin);
  $("btn-reset-demo").classList.toggle("hidden", !isAdmin || currentState.useFirebase);
}

function populateFilters() {
  const branches = Array.from(
    new Set(currentState.members.map((m) => m.branch).filter(Boolean))
  ).sort();
  const gens = Array.from(
    new Set(currentState.members.map((m) => Number(m.generation) || 1))
  ).sort((a, b) => a - b);

  const prevTreeBranch = $("tree-branch-filter").value;
  const prevListBranch = $("list-branch-filter").value;
  const prevListGen = $("list-gen-filter").value;

  const branchOptions = `<option value="ALL">Tất cả chi / nhánh</option>` +
    branches.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join("");

  $("tree-branch-filter").innerHTML = branchOptions;
  $("list-branch-filter").innerHTML = branchOptions;
  $("tree-branch-filter").value = branches.includes(prevTreeBranch) ? prevTreeBranch : "ALL";
  $("list-branch-filter").value = branches.includes(prevListBranch) ? prevListBranch : "ALL";

  $("list-gen-filter").innerHTML =
    `<option value="ALL">Tất cả các đời</option>` +
    gens.map((g) => `<option value="${g}">Đời ${g}</option>`).join("");
  $("list-gen-filter").value = gens.map(String).includes(prevListGen) ? prevListGen : "ALL";
}

function renderTreeView() {
  treeRenderer.render(currentState.members, {
    searchQuery: $("tree-search").value,
    branchFilter: $("tree-branch-filter").value,
    selectedId: selectedMemberId
  });
}

function renderMemberListView() {
  const q = removeDiacritics($("list-search").value.trim());
  const genFilter = $("list-gen-filter").value;
  const branchFilter = $("list-branch-filter").value;

  const filtered = currentState.members
    .filter((m) => {
      if (genFilter !== "ALL" && String(m.generation) !== genFilter) return false;
      if (branchFilter !== "ALL" && m.branch !== branchFilter) return false;
      if (q) {
        const hay = removeDiacritics(`${m.fullName} ${m.tabooName || ""} ${m.burialPlace || ""} ${m.address || ""} ${m.branch || ""}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const genDiff = (Number(a.generation) || 1) - (Number(b.generation) || 1);
      if (genDiff !== 0) return genDiff;
      const aInLaw = a.relationRole === "dau" || a.relationRole === "re" ? 1 : 0;
      const bInLaw = b.relationRole === "dau" || b.relationRole === "re" ? 1 : 0;
      if (aInLaw !== bInLaw) return aInLaw - bInLaw;
      return (a.birthOrder || 99) - (b.birthOrder || 99) || (a.birthYear || 9999) - (b.birthYear || 9999);
    });

  const grid = $("member-grid");
  if (filtered.length === 0) {
    if (currentState.members.length === 0) {
      grid.innerHTML = `
        <div style="grid-column:1/-1; text-align:center; padding:32px 16px; color:var(--ink-secondary);">
          <p style="margin-bottom:12px;">Gia Phả Họ Lâm hiện chưa có thành viên nào.</p>
          ${store.isAdmin()
            ? `<button id="btn-empty-add-member" class="btn btn-primary">+ Thêm thành viên đầu tiên</button>`
            : `<p style="font-size:0.85rem; color:var(--ink-muted);">Đăng nhập tài khoản Admin (mật khẩu mặc định: 1984) để thêm thành viên.</p>`}
        </div>
      `;
      $("btn-empty-add-member")?.addEventListener("click", () => openMemberForm(null));
    } else {
      grid.innerHTML = `<p style="color:var(--ink-muted);">Không tìm thấy thành viên phù hợp.</p>`;
    }
    return;
  }

  grid.innerHTML = filtered
    .map((m) => {
      const initials = m.fullName.split(" ").slice(-2).map((w) => w[0]).join("").toUpperCase();
      const avatar = m.avatarUrl
        ? `<img class="node-avatar" src="${escapeHtml(m.avatarUrl)}" alt="${escapeHtml(m.fullName)}" />`
        : `<div class="node-avatar">${escapeHtml(initials)}</div>`;
      const life = m.isLiving
        ? `${m.birthYear || "?"} – nay`
        : `${m.birthYear || "?"} – ${m.deathYear || "?"}`;

      const roleTag = m.relationRole === "dau"
        ? ` • <span style="color:var(--son-red); font-weight:600;">Con dâu</span>`
        : m.relationRole === "re"
          ? ` • <span style="color:var(--son-red); font-weight:600;">Con rể</span>`
          : "";

      return `
        <article class="member-card" data-id="${escapeHtml(m.id)}">
          <div class="member-card-head">
            ${avatar}
            <div class="member-card-info">
              <h3>${escapeHtml(m.fullName)}</h3>
              <p>Đời ${m.generation} • ${escapeHtml(m.branch || "Chi Gốc")} • ${life}</p>
            </div>
          </div>
          <div class="member-card-foot">
            <span>${m.gender === "male" ? "Nam" : "Nữ"}${m.tabooName ? ` • Húy: ${escapeHtml(m.tabooName)}` : ""}${roleTag}</span>
            <span class="badge ${m.isLiving ? "badge-green" : "badge-red"}">
              ${m.isLiving ? "Còn sống" : `Giỗ ${m.lunarDeathDay || "?"}/${m.lunarDeathMonth || "?"} ÂL`}
            </span>
          </div>
        </article>
      `;
    })
    .join("");

  grid.querySelectorAll(".member-card").forEach((card) => {
    card.addEventListener("click", () => openMemberDrawer(card.dataset.id));
  });
}

function renderAnniversariesView() {
  const now = new Date();
  const todayLunar = convertSolar2Lunar(now.getDate(), now.getMonth() + 1, now.getFullYear());
  $("today-lunar-badge").textContent = `Hôm nay: ${todayLunar.day}/${todayLunar.month}/${todayLunar.year} ÂL (${getCanChiYear(todayLunar.year)})`;

  const items = currentState.members
    .filter((m) => !m.isLiving && m.lunarDeathDay && m.lunarDeathMonth)
    .map((m) => ({
      member: m,
      info: getUpcomingAnniversary(Number(m.lunarDeathDay), Number(m.lunarDeathMonth), now)
    }))
    .filter((x) => x.info !== null)
    .sort((a, b) => a.info.daysRemaining - b.info.daysRemaining);

  const banner = $("nearest-anniversary-banner");
  if (items.length > 0) {
    const nearest = items[0];
    banner.classList.remove("hidden");
    banner.innerHTML = `
      <div>
        <div style="font-size:0.8rem; text-transform:uppercase; letter-spacing:0.6px; opacity:0.9;">🕯️ Ngày Giỗ Gần Nhất</div>
        <h3>${escapeHtml(nearest.member.fullName)} (Đời ${nearest.member.generation})</h3>
        <div style="font-size:0.9rem; margin-top:4px;">
          Âm lịch: <strong>${nearest.info.lunarFormatted}</strong> • Dương lịch sắp tới: <strong>${nearest.info.solarFormatted}</strong>
        </div>
      </div>
      <div class="countdown-box">
        <div class="countdown-num">${nearest.info.isToday ? "HÔM NAY" : nearest.info.daysRemaining}</div>
        <div style="font-size:0.78rem;">${nearest.info.isToday ? "Đúng ngày giỗ" : "ngày nữa"}</div>
      </div>
    `;
  } else {
    banner.classList.add("hidden");
  }

  const listEl = $("anniversary-list");
  if (items.length === 0) {
    listEl.innerHTML = `<p style="color:var(--ink-muted);">Chưa có dữ liệu ngày giỗ Âm lịch.</p>`;
    return;
  }

  listEl.innerHTML = items
    .map(
      ({ member, info }) => `
      <div class="anniv-card" data-id="${escapeHtml(member.id)}">
        <div>
          <strong class="serif" style="font-size:1rem;">${escapeHtml(member.fullName)}</strong>
          <div style="font-size:0.82rem; color:var(--ink-muted);">
            Đời ${member.generation} • ${escapeHtml(member.branch || "")}
          </div>
          <div style="font-size:0.84rem; margin-top:4px;">
            Âm lịch: <strong>${info.lunarFormatted}</strong> → Dương: <strong>${info.solarFormatted}</strong>
          </div>
        </div>
        <div class="anniv-days">
          <strong>${info.isToday ? "Hôm nay" : `${info.daysRemaining} ngày`}</strong>
          <span style="font-size:0.75rem; color:var(--ink-muted);">còn lại</span>
        </div>
      </div>
    `
    )
    .join("");

  listEl.querySelectorAll(".anniv-card").forEach((c) => {
    c.addEventListener("click", () => openMemberDrawer(c.dataset.id));
  });
}

function renderKinshipSelectors() {
  const sorted = currentState.members
    .slice()
    .sort((a, b) => a.generation - b.generation || a.fullName.localeCompare(b.fullName, "vi"));

  const selA = $("kinship-a");
  const selB = $("kinship-b");
  const prevA = selA.value;
  const prevB = selB.value;

  const opts = sorted
    .map((m) => `<option value="${escapeHtml(m.id)}">Đời ${m.generation} — ${escapeHtml(m.fullName)}</option>`)
    .join("");

  selA.innerHTML = opts;
  selB.innerHTML = opts;

  if (sorted.some((m) => m.id === prevA)) selA.value = prevA;
  else if (sorted.length > 0) selA.value = sorted[0].id;

  if (sorted.some((m) => m.id === prevB)) selB.value = prevB;
  else if (sorted.length > 1) selB.value = sorted[Math.min(6, sorted.length - 1)].id;

  updateKinshipOutput();
}

function updateKinshipOutput() {
  const idA = $("kinship-a").value;
  const idB = $("kinship-b").value;
  const region = $("kinship-region").value;
  const A = currentState.members.find((m) => m.id === idA);
  const B = currentState.members.find((m) => m.id === idB);

  if (!A || !B) {
    $("kinship-output").innerHTML = `<p>Chưa đủ dữ liệu thành viên để tra cứu.</p>`;
    return;
  }

  const res = calculateKinship(currentState.members, idA, idB, { region });
  const chainHtml = Array.isArray(res.chain) && res.chain.length > 0
    ? `
      <div style="margin-top:14px; padding-top:12px; border-top:1px dashed var(--border-subtle);">
        <div style="font-size:0.8rem; color:var(--ink-muted); margin-bottom:8px;">Sơ đồ chuỗi huyết thống bắc cầu (LCA):</div>
        <div style="display:flex; flex-wrap:wrap; justify-content:center; align-items:center; gap:6px;">
          ${res.chain.map((step, i) => `
            <span class="badge ${step.includes("👑") ? "badge-red" : "badge-gold"}">${escapeHtml(step)}</span>
            ${i < res.chain.length - 1 ? `<span style="color:var(--ink-muted);">→</span>` : ""}
          `).join("")}
        </div>
      </div>
    `
    : "";

  $("kinship-output").innerHTML = `
    <div style="font-size:0.9rem; color:var(--ink-secondary);">
      Kết quả tra cứu vai vế (${region === "north" ? "Chuẩn Bắc Bộ" : "Linh hoạt Nam Bộ"})
    </div>
    <div class="kinship-pair">
      <div class="kinship-call">
        <div class="label"><strong>${escapeHtml(A.fullName)}</strong> gọi <strong>${escapeHtml(B.fullName)}</strong> là:</div>
        <div class="term">${escapeHtml(res.aCallsB)}</div>
      </div>
      <div class="kinship-call">
        <div class="label"><strong>${escapeHtml(B.fullName)}</strong> gọi <strong>${escapeHtml(A.fullName)}</strong> là:</div>
        <div class="term">${escapeHtml(res.bCallsA)}</div>
      </div>
    </div>
    <p style="margin:0; font-size:0.88rem; color:var(--ink-secondary);">💡 ${escapeHtml(res.explanation)}</p>
    ${chainHtml}
  `;
}

// =============================================================================
// MEMBER DETAIL DRAWER (WITH VIEWER MASKING FOR SENSITIVE LIVING DATA)
// =============================================================================
function openMemberDrawer(id) {
  const m = currentState.members.find((x) => x.id === id);
  if (!m) return;
  selectedMemberId = id;

  // Highlight node if on tree
  document.querySelectorAll(".tree-node").forEach((el) => {
    el.classList.toggle("selected", el.dataset.id === id);
  });

  const isAdmin = store.isAdmin();
  const maskSensitive = m.isLiving && !isAdmin;

  const initials = m.fullName.split(" ").slice(-2).map((w) => w[0]).join("").toUpperCase();
  const avatarHtml = m.avatarUrl
    ? `<img class="profile-avatar-lg" src="${escapeHtml(m.avatarUrl)}" alt="${escapeHtml(m.fullName)}" />`
    : `<div class="profile-avatar-lg">${escapeHtml(initials)}</div>`;

  const father = currentState.members.find((x) => x.id === m.fatherId);
  const mother = currentState.members.find((x) => x.id === m.motherId);
  const spouses = (m.spouseIds || [])
    .map((sid) => currentState.members.find((x) => x.id === sid))
    .filter(Boolean);
  const children = currentState.members.filter(
    (x) => x.fatherId === m.id || x.motherId === m.id
  );

  // Con dâu / Con rể (vợ hoặc chồng của các con)
  const inLawChildren = [];
  for (const ch of children) {
    for (const spId of ch.spouseIds || []) {
      const sp = currentState.members.find((x) => x.id === spId);
      if (sp) {
        inLawChildren.push({
          person: sp,
          label: sp.gender === "female" ? "Con dâu" : "Con rể"
        });
      }
    }
  }

  // Bố mẹ chồng / vợ (nếu là con dâu / con rể)
  const inLawParents = [];
  for (const sp of spouses) {
    const spSide = sp.gender === "male" ? "chồng" : "vợ";
    const spFather = currentState.members.find((x) => x.id === sp.fatherId);
    const spMother = currentState.members.find((x) => x.id === sp.motherId);
    if (spFather) inLawParents.push({ person: spFather, label: `Bố ${spSide}` });
    if (spMother) inLawParents.push({ person: spMother, label: `Mẹ ${spSide}` });
  }

  const annivInfo = !m.isLiving && m.lunarDeathDay && m.lunarDeathMonth
    ? getUpcomingAnniversary(Number(m.lunarDeathDay), Number(m.lunarDeathMonth))
    : null;

  const chip = (person, role) =>
    `<button type="button" class="rel-chip" data-jump-id="${escapeHtml(person.id)}">${role}: ${escapeHtml(person.fullName)}</button>`;

  const roleBadgeHtml = m.relationRole === "truong_toc"
    ? `<span class="badge badge-red">👑 Trưởng tộc</span>`
    : m.relationRole === "truong_chi"
      ? `<span class="badge badge-gold">🏅 Trưởng chi</span>`
      : m.relationRole === "dau"
        ? `<span class="badge badge-red">Con dâu</span>`
        : m.relationRole === "re"
          ? `<span class="badge badge-red">Con rể</span>`
          : "";

  $("drawer-body").innerHTML = `
    <div class="profile-hero">
      ${avatarHtml}
      <div>
        <h2 id="drawer-member-name" class="serif" style="color:var(--son-red); font-size:1.3rem;">${escapeHtml(m.fullName)}</h2>
        ${m.tabooName ? `<div style="font-size:0.86rem; color:var(--ink-secondary);">Tên húy / tự: <strong>${escapeHtml(m.tabooName)}</strong></div>` : ""}
        <div style="margin-top:6px; display:flex; gap:6px; flex-wrap:wrap;">
          <span class="badge badge-gold">Đời ${m.generation}</span>
          <span class="badge badge-red">${escapeHtml(m.branch || "Chi Gốc")}</span>
          ${roleBadgeHtml}
          <span class="badge ${m.isLiving ? "badge-green" : "badge-gold"}">${m.isLiving ? "Còn sống" : "Đã mất"}</span>
        </div>
      </div>
    </div>

    <div class="detail-list">
      <div class="detail-item">
        <div class="key">Giới tính &amp; Năm sinh – Năm mất</div>
        <div class="val">
          ${m.gender === "male" ? "Nam" : "Nữ"} •
          ${m.birthYear ? `${m.birthYear} (${getCanChiYear(m.birthYear)})` : "Chưa rõ"}
          –
          ${m.isLiving ? "Hiện còn sống" : (m.deathYear ? `${m.deathYear} (${getCanChiYear(m.deathYear)})` : "Chưa rõ")}
        </div>
      </div>

      ${!m.isLiving ? `
        <div class="detail-item">
          <div class="key">Ngày giỗ Âm lịch &amp; Quy đổi Dương lịch</div>
          <div class="val">
            ${annivInfo ? `${annivInfo.lunarFormatted} (Dương lịch tới: ${annivInfo.solarFormatted} — ${annivInfo.isToday ? "Hôm nay" : `còn ${annivInfo.daysRemaining} ngày`})` : "Chưa cập nhật"}
          </div>
        </div>
        <div class="detail-item">
          <div class="key">Nơi an táng</div>
          <div class="val">${escapeHtml(m.burialPlace || "Chưa cập nhật")}</div>
        </div>
      ` : `
        <div class="detail-item">
          <div class="key">Số điện thoại liên hệ</div>
          <div class="val ${maskSensitive ? "masked-val" : ""}">
            ${maskSensitive ? "*** (Ẩn với Viewer — Đăng nhập Admin để xem)" : escapeHtml(m.phone || "Chưa cập nhật")}
          </div>
        </div>
        <div class="detail-item">
          <div class="key">Nơi ở hiện tại</div>
          <div class="val ${maskSensitive ? "masked-val" : ""}">
            ${maskSensitive ? "*** (Ẩn với Viewer — Đăng nhập Admin để xem)" : escapeHtml(m.address || "Chưa cập nhật")}
          </div>
        </div>
      `}

      <div class="detail-item">
        <div class="key">Quan hệ gia đình trực tiếp</div>
        <div class="rel-chips">
          ${father ? chip(father, "Cha") : ""}
          ${mother ? chip(mother, "Mẹ") : ""}
          ${inLawParents.map((p) => chip(p.person, p.label)).join("")}
          ${spouses.map((sp) => chip(sp, sp.gender === "male" ? "Chồng" : "Vợ")).join("")}
          ${children.map((ch) => chip(ch, "Con")).join("")}
          ${inLawChildren.map((il) => chip(il.person, il.label)).join("")}
          ${!father && !mother && inLawParents.length === 0 && spouses.length === 0 && children.length === 0 ? `<span style="color:var(--ink-muted); font-size:0.84rem;">Chưa liên kết người thân</span>` : ""}
        </div>
        ${isAdmin ? `
          <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; padding-top:8px; border-top:1px dashed var(--border-subtle);">
            <button type="button" id="btn-quick-add-spouse" class="btn btn-sm">+ Thêm ${m.gender === "male" ? "Vợ (Con dâu)" : "Chồng (Con rể)"}</button>
            <button type="button" id="btn-quick-add-child" class="btn btn-sm">+ Thêm Con ruột</button>
            ${children.length > 0 ? `<button type="button" id="btn-quick-add-inlaw" class="btn btn-sm btn-gold">+ Thêm Con dâu / Con rể</button>` : ""}
          </div>
        ` : ""}
      </div>

      <div class="detail-item">
        <div class="key">Tiểu sử &amp; Ghi chú</div>
        <div class="val" style="font-weight:400; white-space:pre-line;">${escapeHtml(m.biography || "Chưa có tiểu sử.")}</div>
      </div>
    </div>
  `;

  $("drawer-body").querySelectorAll("[data-jump-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openMemberDrawer(btn.dataset.jumpId);
      treeRenderer.focusMember(btn.dataset.jumpId);
    });
  });

  $("btn-quick-add-spouse")?.addEventListener("click", () => {
    openMemberForm(null, {
      generation: m.generation,
      branch: m.branch,
      gender: m.gender === "male" ? "female" : "male",
      relationRole: m.gender === "male" ? "dau" : "re",
      spouseId: m.id
    });
  });

  $("btn-quick-add-child")?.addEventListener("click", () => {
    const firstSpouseId = m.spouseIds?.[0] || "";
    openMemberForm(null, {
      generation: (Number(m.generation) || 1) + 1,
      branch: m.branch,
      relationRole: "blood",
      fatherId: m.gender === "male" ? m.id : firstSpouseId,
      motherId: m.gender === "female" ? m.id : firstSpouseId
    });
  });

  $("btn-quick-add-inlaw")?.addEventListener("click", () => {
    const targetChild = children.find((c) => !c.spouseIds || c.spouseIds.length === 0) || children[0];
    openMemberForm(null, {
      generation: (Number(m.generation) || 1) + 1,
      branch: m.branch,
      gender: targetChild.gender === "male" ? "female" : "male",
      relationRole: targetChild.gender === "male" ? "dau" : "re",
      spouseId: targetChild.id
    });
  });

  $("member-drawer-backdrop").classList.add("open");
}

function closeMemberDrawer() {
  $("member-drawer-backdrop").classList.remove("open");
}

$("btn-close-drawer").addEventListener("click", closeMemberDrawer);
$("member-drawer-backdrop").addEventListener("click", (e) => {
  if (e.target === $("member-drawer-backdrop")) closeMemberDrawer();
});

// =============================================================================
// ADD / EDIT / DELETE MEMBER (ADMIN ONLY)
// =============================================================================
function toggleLivingDeceasedFields() {
  const isLiving = $("f-isLiving").value === "true";
  document.querySelectorAll(".deceased-only").forEach((el) => el.classList.toggle("hidden", isLiving));
  document.querySelectorAll(".living-only").forEach((el) => el.classList.toggle("hidden", !isLiving));
}

$("f-isLiving").addEventListener("change", toggleLivingDeceasedFields);

function populateMemberFormRelations(editingId = null) {
  const others = currentState.members.filter((m) => m.id !== editingId);
  const makeOpts = (list) =>
    `<option value="">— Không chọn —</option>` +
    list.map((m) => `<option value="${escapeHtml(m.id)}">Đời ${m.generation} — ${escapeHtml(m.fullName)}</option>`).join("");

  $("f-fatherId").innerHTML = makeOpts(others.filter((m) => m.gender === "male"));
  $("f-motherId").innerHTML = makeOpts(others.filter((m) => m.gender === "female"));
  $("f-spouseId").innerHTML = makeOpts(others);
}

function openMemberForm(member = null, presets = null) {
  if (!store.isAdmin()) {
    showToast("Chỉ Admin mới có quyền thêm hoặc sửa thành viên.");
    return;
  }
  populateMemberFormRelations(member?.id || null);

  const titleText = member
    ? `Chỉnh sửa: ${member.fullName}`
    : presets?.relationRole === "dau"
      ? "Thêm Con Dâu"
      : presets?.relationRole === "re"
        ? "Thêm Con Rể"
        : "Thêm Thành Viên Mới";

  $("member-form-title").textContent = titleText;
  $("f-id").value = member?.id || "";
  $("f-fullName").value = member?.fullName || "";
  $("f-tabooName").value = member?.tabooName || "";
  $("f-generation").value = member?.generation || presets?.generation || 1;
  $("f-branch").value = member?.branch || presets?.branch || "Chi Trưởng";
  $("f-gender").value = member?.gender || presets?.gender || "male";
  $("f-relationRole").value = member?.relationRole || presets?.relationRole || "blood";
  $("f-birthOrder").value = member?.birthOrder || 1;
  $("f-birthYear").value = member?.birthYear || "";
  $("f-birthDate").value = member?.birthDate || "";
  $("f-isLiving").value = member ? String(Boolean(member.isLiving)) : "true";
  $("f-deathYear").value = member?.deathYear || "";
  $("f-deathDate").value = member?.deathDate || "";
  $("f-lunarDay").value = member?.lunarDeathDay || "";
  $("f-lunarMonth").value = member?.lunarDeathMonth || "";
  $("f-burialPlace").value = member?.burialPlace || "";
  $("f-fatherId").value = member?.fatherId || presets?.fatherId || "";
  $("f-motherId").value = member?.motherId || presets?.motherId || "";
  $("f-spouseId").value = member?.spouseIds?.[0] || presets?.spouseId || "";
  $("f-phone").value = member?.phone || "";
  $("f-address").value = member?.address || "";
  $("f-avatarUrl").value = member?.avatarUrl || "";
  $("f-biography").value = member?.biography || "";

  toggleLivingDeceasedFields();
  $("member-form-backdrop").classList.add("open");
}

$("f-avatarFile").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    $("f-avatarUrl").value = String(reader.result || "");
    showToast("Đã tải ảnh chân dung lên biểu mẫu.");
  };
  reader.readAsDataURL(file);
});

$("member-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const isLiving = $("f-isLiving").value === "true";
    const spouseId = $("f-spouseId").value;
    const payload = {
      id: $("f-id").value || undefined,
      fullName: $("f-fullName").value.trim(),
      tabooName: $("f-tabooName").value.trim(),
      generation: Number($("f-generation").value) || 1,
      branch: $("f-branch").value.trim() || "Chi Gốc",
      gender: $("f-gender").value,
      relationRole: $("f-relationRole").value || "blood",
      birthOrder: Number($("f-birthOrder").value) || 1,
      birthYear: $("f-birthYear").value ? Number($("f-birthYear").value) : null,
      birthDate: $("f-birthDate").value || "",
      isLiving,
      deathYear: !isLiving && $("f-deathYear").value ? Number($("f-deathYear").value) : null,
      deathDate: !isLiving ? ($("f-deathDate").value || "") : "",
      lunarDeathDay: !isLiving && $("f-lunarDay").value ? Number($("f-lunarDay").value) : null,
      lunarDeathMonth: !isLiving && $("f-lunarMonth").value ? Number($("f-lunarMonth").value) : null,
      burialPlace: !isLiving ? $("f-burialPlace").value.trim() : "",
      fatherId: $("f-fatherId").value || null,
      motherId: $("f-motherId").value || null,
      spouseIds: spouseId ? [spouseId] : [],
      phone: isLiving ? $("f-phone").value.trim() : "",
      address: isLiving ? $("f-address").value.trim() : "",
      avatarUrl: $("f-avatarUrl").value.trim(),
      biography: $("f-biography").value.trim()
    };

    const saved = await store.saveMember(payload);
    $("member-form-backdrop").classList.remove("open");
    showToast(`Đã lưu hồ sơ ${saved.fullName}.`);
    openMemberDrawer(saved.id);
  } catch (err) {
    showToast(err.message || "Lỗi khi lưu hồ sơ.");
  }
});

$("btn-add-member-tree").addEventListener("click", () => openMemberForm(null));
$("btn-add-member-list").addEventListener("click", () => openMemberForm(null));
$("btn-close-member-form").addEventListener("click", () => $("member-form-backdrop").classList.remove("open"));
$("btn-cancel-member-form").addEventListener("click", () => $("member-form-backdrop").classList.remove("open"));

$("btn-edit-member").addEventListener("click", () => {
  const m = currentState.members.find((x) => x.id === selectedMemberId);
  if (m) openMemberForm(m);
});

$("btn-delete-member").addEventListener("click", async () => {
  const m = currentState.members.find((x) => x.id === selectedMemberId);
  if (!m) return;
  if (!confirm(`Bạn có chắc chắn muốn xóa thành viên "${m.fullName}"? Thao tác này vẫn có thể hoàn tác trong Nhật ký Audit Log.`)) {
    return;
  }
  try {
    await store.deleteMember(m.id);
    closeMemberDrawer();
    showToast(`Đã xóa ${m.fullName} (có thể hoàn tác trong Bảo mật → Audit Log).`);
  } catch (err) {
    showToast(err.message);
  }
});

// =============================================================================
// AUTHENTICATION & PIN MODAL
// =============================================================================
function updateAuthModalUI() {
  $("auth-mode-notice").textContent = isFirebaseConfigured()
    ? "Đang kết nối Firebase Cloud. Đăng nhập bằng Email/Mật khẩu, Google hoặc Mã PIN thành viên."
    : "Chế độ Cục bộ — Gia Phả Họ Lâm. Nhập mật khẩu Admin (mặc định: 1984) hoặc Mã PIN thành viên do Admin cấp.";

  $("local-admin-login-box").classList.toggle("hidden", isFirebaseConfigured());

  if (currentState.currentUser) {
    $("auth-current-user").classList.remove("hidden");
    $("auth-user-summary").textContent = `${currentState.currentUser.displayName} (${currentState.currentUser.email}) — Vai trò: ${currentState.currentUser.role.toUpperCase()}`;
  } else {
    $("auth-current-user").classList.add("hidden");
  }
}

$("btn-auth-modal").addEventListener("click", () => {
  updateAuthModalUI();
  $("auth-backdrop").classList.add("open");
});
$("btn-close-auth").addEventListener("click", () => $("auth-backdrop").classList.remove("open"));

$("btn-login-admin-pass").addEventListener("click", async () => {
  try {
    await store.loginAsAdminLocal($("auth-admin-pass").value);
    $("auth-admin-pass").value = "";
    $("auth-backdrop").classList.remove("open");
    showToast("Đã đăng nhập quyền Admin Họ Lâm.");
  } catch (err) {
    showToast(err.message);
  }
});

$("btn-login-email").addEventListener("click", async () => {
  try {
    await store.loginWithEmail($("auth-email").value.trim(), $("auth-password").value);
    $("auth-backdrop").classList.remove("open");
    showToast("Đăng nhập thành công.");
  } catch (err) {
    showToast(err.message || "Đăng nhập thất bại.");
  }
});

$("btn-login-google").addEventListener("click", async () => {
  try {
    await store.loginWithGoogle();
    $("auth-backdrop").classList.remove("open");
    showToast("Đăng nhập Google thành công.");
  } catch (err) {
    showToast(err.message);
  }
});

$("btn-login-pin").addEventListener("click", async () => {
  try {
    await store.loginWithPin($("auth-pin").value);
    $("auth-pin").value = "";
    $("auth-backdrop").classList.remove("open");
    showToast("Đã xác thực thành viên xem gia phả (Viewer).");
  } catch (err) {
    showToast(err.message);
  }
});

$("btn-logout").addEventListener("click", async () => {
  await store.logout();
  updateAuthModalUI();
  showToast("Đã đăng xuất.");
});

// =============================================================================
// SECURITY, AUDIT LOG & ENCRYPTED BACKUP MODAL
// =============================================================================
function renderAuditLogs() {
  const container = $("audit-log-list");
  const isAdmin = store.isAdmin();

  if (!isAdmin) {
    container.innerHTML = `<p style="color:var(--ink-muted);">Chỉ Quản trị viên (Admin) mới có quyền xem và khôi phục Nhật ký thay đổi.</p>`;
    return;
  }

  if (currentState.auditLogs.length === 0) {
    container.innerHTML = `<p style="color:var(--ink-muted);">Chưa có lịch sử thay đổi nào được ghi nhận.</p>`;
    return;
  }

  const actionLabels = {
    CREATE: "Thêm mới",
    UPDATE: "Cập nhật",
    DELETE: "Đã xóa",
    RESTORE: "Khôi phục",
    IMPORT: "Nhập sao lưu"
  };

  container.innerHTML = currentState.auditLogs
    .slice(0, 40)
    .map((log) => {
      const canRestore = ["CREATE", "UPDATE", "DELETE"].includes(log.action) && !log.restored;
      const timeStr = new Date(log.timestamp).toLocaleString("vi-VN");
      return `
        <div class="audit-item">
          <div>
            <div>
              <span class="badge ${log.action === "DELETE" ? "badge-red" : "badge-gold"}">${actionLabels[log.action] || log.action}</span>
              <strong>${escapeHtml(log.targetName)}</strong>
            </div>
            <div style="font-size:0.78rem; color:var(--ink-muted); margin-top:3px;">
              Bởi: ${escapeHtml(log.actor)} • ${timeStr}
            </div>
          </div>
          <div>
            ${canRestore ? `<button class="btn btn-sm" data-restore-id="${escapeHtml(log.id)}">↺ Hoàn tác</button>` : `<span style="font-size:0.78rem; color:var(--ink-muted);">${log.restored ? "Đã hoàn tác" : "—"}</span>`}
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll("[data-restore-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await store.restoreFromAudit(btn.dataset.restoreId);
        renderAuditLogs();
        showToast("Đã khôi phục dữ liệu thành công.");
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

function renderAllowedViewers() {
  const isAdmin = store.isAdmin();
  $("admin-access-panel").classList.toggle("hidden", !isAdmin);
  if (!isAdmin) return;

  const listEl = $("allowed-viewers-list");
  if (!currentState.allowedViewers || currentState.allowedViewers.length === 0) {
    listEl.innerHTML = `<p style="font-size:0.84rem; color:var(--ink-muted); margin:4px 0 10px;">Chưa có thành viên nào được cấp quyền xem riêng. Bạn có thể thêm ở trên.</p>`;
    return;
  }

  listEl.innerHTML = currentState.allowedViewers
    .map(
      (v) => `
      <div class="audit-item">
        <div>
          <strong>${escapeHtml(v.name)}</strong>
          <div style="font-size:0.78rem; color:var(--ink-muted);">
            ${v.email ? `Email: ${escapeHtml(v.email)} • ` : ""}PIN: <code>${escapeHtml(v.pinCode || "—")}</code>
          </div>
        </div>
        <button class="btn btn-sm btn-danger" data-remove-viewer="${escapeHtml(v.id)}">Thu hồi</button>
      </div>
    `
    )
    .join("");

  listEl.querySelectorAll("[data-remove-viewer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.removeAllowedViewer(btn.dataset.removeViewer);
      renderAllowedViewers();
      showToast("Đã thu hồi quyền xem của thành viên.");
    });
  });
}

$("btn-add-viewer").addEventListener("click", () => {
  try {
    const entry = store.addAllowedViewer({
      name: $("viewer-name").value,
      email: $("viewer-email").value,
      pinCode: $("viewer-pin").value
    });
    $("viewer-name").value = "";
    $("viewer-email").value = "";
    $("viewer-pin").value = "";
    renderAllowedViewers();
    showToast(`Đã cấp quyền xem cho ${entry.name}.`);
  } catch (err) {
    showToast(err.message);
  }
});

$("btn-change-admin-pass").addEventListener("click", () => {
  try {
    store.updateAdminPassword($("new-admin-pass").value);
    $("new-admin-pass").value = "";
    showToast("Đã cập nhật mật khẩu Admin mới.");
  } catch (err) {
    showToast(err.message);
  }
});

$("btn-security-modal").addEventListener("click", () => {
  renderAllowedViewers();
  renderAuditLogs();
  $("security-backdrop").classList.add("open");
});
$("btn-close-security").addEventListener("click", () => $("security-backdrop").classList.remove("open"));

$("btn-export-encrypted").addEventListener("click", async () => {
  try {
    const password = $("backup-password").value;
    const encrypted = await encryptBackup(
      {
        clanInfo: CLAN_INFO,
        members: currentState.members,
        auditLogs: currentState.auditLogs
      },
      password
    );
    const blob = new Blob([JSON.stringify(encrypted, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `giapha-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Đã xuất tệp sao lưu mã hóa AES-GCM.");
  } catch (err) {
    showToast(err.message);
  }
});

$("input-import-encrypted").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  try {
    const password = $("backup-password").value;
    const text = await file.text();
    const decrypted = await decryptBackup(text, password);
    await store.importFullBackup(decrypted);
    renderAuditLogs();
    showToast(`Đã giải mã và khôi phục ${decrypted.members.length} thành viên.`);
  } catch (err) {
    showToast(err.message);
  }
});

$("btn-reset-demo").addEventListener("click", () => {
  if (!confirm("Khôi phục lại bộ dữ liệu mẫu 4 đời (15 thành viên Chi trưởng & Chi hai)?")) return;
  store.resetSampleData();
  renderAuditLogs();
  showToast("Đã khôi phục dữ liệu mẫu 4 đời (15 thành viên).");
});

// =============================================================================
// PRINT A4 BOOK VIEW
// =============================================================================
$("btn-print-book").addEventListener("click", () => {
  const container = $("print-book-container");
  const gens = Array.from(
    new Set(currentState.members.map((m) => Number(m.generation) || 1))
  ).sort((a, b) => a - b);

  const isAdmin = store.isAdmin();

  const sectionsHtml = gens
    .map((g) => {
      const list = currentState.members
        .filter((m) => Number(m.generation) === g)
        .sort((a, b) => {
          const aInLaw = a.relationRole === "dau" || a.relationRole === "re" ? 1 : 0;
          const bInLaw = b.relationRole === "dau" || b.relationRole === "re" ? 1 : 0;
          if (aInLaw !== bInLaw) return aInLaw - bInLaw;
          return (a.birthOrder || 99) - (b.birthOrder || 99);
        });

      const rows = list
        .map((m) => {
          const life = m.isLiving
            ? `Sinh năm ${m.birthYear || "?"} (Còn sống)`
            : `${m.birthYear || "?"} – ${m.deathYear || "?"} • Giỗ: ${m.lunarDeathDay || "?"}/${m.lunarDeathMonth || "?"} ÂL`;
          const contact = m.isLiving
            ? (isAdmin ? ` • SĐT: ${m.phone || "—"} • Đ/c: ${m.address || "—"}` : " • Thông tin liên hệ: ***")
            : (m.burialPlace ? ` • An táng: ${m.burialPlace}` : "");

          const roleLabel = m.relationRole === "dau" ? " • Con dâu" : m.relationRole === "re" ? " • Con rể" : "";

          return `
            <div class="print-member-row">
              <strong>${escapeHtml(m.fullName)}</strong> ${m.tabooName ? `(Húy: ${escapeHtml(m.tabooName)})` : ""} — <em>${escapeHtml(m.branch || "")}${roleLabel}</em><br/>
              <span style="font-size:10pt;">${life}${escapeHtml(contact)}</span>
              ${m.biography ? `<div style="font-size:9.5pt; margin-top:4px; color:#333;">${escapeHtml(m.biography)}</div>` : ""}
            </div>
          `;
        })
        .join("");

      return `
        <section class="print-gen-section">
          <h2 class="print-gen-title">Đời Thứ ${g} (${list.length} thành viên)</h2>
          ${rows}
        </section>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="print-cover">
      <div style="font-size:14pt; letter-spacing:2px; color:#C59B27; margin-bottom:10px;">GIA TỘC LƯU TRUYỀN</div>
      <h1>${escapeHtml(CLAN_INFO.title)}</h1>
      <p style="font-size:13pt;">${escapeHtml(CLAN_INFO.subtitle)}</p>
      <hr style="width:120px; border:1px solid #C59B27; margin:24px auto;" />
      <p style="font-style:italic;">"${escapeHtml(CLAN_INFO.motto)}"</p>
      <p style="margin-top:40px; font-size:11pt;">Tổng số thành viên ghi chép: <strong>${currentState.members.length}</strong> người (${gens.length} đời)</p>
      <p style="font-size:10pt; color:#555;">Ấn bản lưu hành nội bộ — Năm ${CLAN_INFO.compiledYear}</p>
    </div>
    ${sectionsHtml}
  `;

  window.print();
});

// =============================================================================
// TREE & SEARCH CONTROLS + CONVERTER + KINSHIP EVENTS
// =============================================================================
$("tree-search").addEventListener("input", renderTreeView);
$("tree-branch-filter").addEventListener("change", renderTreeView);
$("btn-zoom-in").addEventListener("click", () => treeRenderer.zoomBy(0.15));
$("btn-zoom-out").addEventListener("click", () => treeRenderer.zoomBy(-0.15));
$("btn-zoom-reset").addEventListener("click", () => treeRenderer.resetView());

$("list-search").addEventListener("input", renderMemberListView);
$("list-gen-filter").addEventListener("change", renderMemberListView);
$("list-branch-filter").addEventListener("change", renderMemberListView);

$("kinship-a").addEventListener("change", updateKinshipOutput);
$("kinship-b").addEventListener("change", updateKinshipOutput);
$("kinship-region").addEventListener("change", updateKinshipOutput);
$("btn-swap-kinship").addEventListener("click", () => {
  const a = $("kinship-a").value;
  $("kinship-a").value = $("kinship-b").value;
  $("kinship-b").value = a;
  updateKinshipOutput();
});

$("btn-convert-date").addEventListener("click", () => {
  const d = Number($("conv-day").value);
  const m = Number($("conv-month").value);
  const y = Number($("conv-year").value);
  const dir = $("conv-dir").value;

  if (!d || !m || !y) {
    $("conv-result").textContent = "Vui lòng nhập đầy đủ Ngày, Tháng, Năm.";
    return;
  }

  if (dir === "l2s") {
    const res = convertLunar2Solar(d, m, y, 0);
    $("conv-result").textContent = res
      ? `📅 Ngày ${d}/${m}/${y} Âm lịch (${getCanChiYear(y)}) → Dương lịch: ${String(res.day).padStart(2, "0")}/${String(res.month).padStart(2, "0")}/${res.year}`
      : "Không tìm thấy ngày Dương lịch tương ứng.";
  } else {
    const res = convertSolar2Lunar(d, m, y);
    $("conv-result").textContent =
      `🏮 Ngày ${d}/${m}/${y} Dương lịch → Âm lịch: ${String(res.day).padStart(2, "0")}/${String(res.month).padStart(2, "0")}/${res.year}${res.leap ? " (Nhuận)" : ""} (${getCanChiYear(res.year)})`;
  }
});

// =============================================================================
// STORE SUBSCRIPTION & BOOTSTRAP
// =============================================================================
store.subscribe((state) => {
  currentState = state;
  renderHeaderAndPermissions();
  populateFilters();
  renderTreeView();
  renderMemberListView();
  renderAnniversariesView();
  renderKinshipSelectors();
});

store.init();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
