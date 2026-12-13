/**
 * SƠ ĐỒ CÂY GIA PHẢ TƯƠNG TÁC (PAN / ZOOM / SEARCH / BRANCH FILTER)
 * Bố cục phân cấp theo Cha Mẹ -> Con cái:
 * - Con huyết thống luôn đứng trước (bên trái), Con dâu / Con rể đứng sau (bên phải), nối bằng 💍.
 * - Con cái được nhóm và căn giữa ngay bên dưới cặp Cha Mẹ của mình, đường nối đi thẳng vào con ruột.
 */

const NODE_W = 186;
const NODE_H = 98;
const SPOUSE_GAP = 42;
const SIBLING_GAP = 36;
const GEN_GAP = 76;
const PADDING_X = 120;
const PADDING_Y = 50;

function isInLaw(m) {
  return m.relationRole === "dau" || m.relationRole === "re";
}

function removeDiacritics(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

export class FamilyTreeRenderer {
  constructor(wrapperEl, stageEl, svgEl, nodesEl, onSelectMember) {
    this.wrapperEl = wrapperEl;
    this.stageEl = stageEl;
    this.svgEl = svgEl;
    this.nodesEl = nodesEl;
    this.onSelectMember = onSelectMember;

    this.scale = 0.92;
    this.panX = 30;
    this.panY = 20;
    this.isDragging = false;
    this.dragStart = { x: 0, y: 0 };
    this.positions = new Map();
    this.selectedId = null;

    this.bindEvents();
  }

  bindEvents() {
    this.wrapperEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".tree-node") || e.target.closest(".tree-controls")) return;
      this.isDragging = true;
      this.dragStart = { x: e.clientX - this.panX, y: e.clientY - this.panY };
      this.wrapperEl.setPointerCapture(e.pointerId);
    });

    this.wrapperEl.addEventListener("pointermove", (e) => {
      if (!this.isDragging) return;
      this.panX = e.clientX - this.dragStart.x;
      this.panY = e.clientY - this.dragStart.y;
      this.applyTransform();
    });

    this.wrapperEl.addEventListener("pointerup", () => {
      this.isDragging = false;
    });

    this.wrapperEl.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.08 : -0.08;
        this.zoomBy(delta, e.clientX, e.clientY);
      },
      { passive: false }
    );
  }

  applyTransform() {
    this.stageEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`;
  }

  zoomBy(delta, clientX = null, clientY = null) {
    const nextScale = Math.min(1.8, Math.max(0.35, this.scale + delta));
    if (clientX !== null && clientY !== null) {
      const rect = this.wrapperEl.getBoundingClientRect();
      const ox = clientX - rect.left;
      const oy = clientY - rect.top;
      this.panX = ox - ((ox - this.panX) / this.scale) * nextScale;
      this.panY = oy - ((oy - this.panY) / this.scale) * nextScale;
    }
    this.scale = nextScale;
    this.applyTransform();
  }

  resetView() {
    this.scale = 0.92;
    this.panX = 24;
    this.panY = 20;
    this.applyTransform();
  }

  focusMember(memberId) {
    const pos = this.positions.get(memberId);
    if (!pos) return;
    this.selectedId = memberId;
    const rect = this.wrapperEl.getBoundingClientRect();
    this.panX = rect.width / 2 - (pos.x + NODE_W / 2) * this.scale;
    this.panY = rect.height / 2 - (pos.y + NODE_H / 2) * this.scale;
    this.applyTransform();

    this.nodesEl.querySelectorAll(".tree-node").forEach((el) => {
      el.classList.toggle("selected", el.dataset.id === memberId);
    });
  }

  render(members, { searchQuery = "", branchFilter = "ALL", selectedId = null } = {}) {
    this.selectedId = selectedId;
    this.nodesEl.innerHTML = "";
    this.svgEl.innerHTML = "";
    this.positions.clear();

    const filtered = branchFilter === "ALL"
      ? members
      : members.filter((m) => m.branch === branchFilter || Number(m.generation) === 1);

    if (filtered.length === 0) {
      this.nodesEl.innerHTML = `<div style="padding:40px; color:var(--ink-secondary); font-family:var(--font-serif); font-size:1.05rem;">Chưa có thành viên nào trong Gia Phả Họ Lâm. Admin hãy nhấn <strong>"+ Thêm thành viên"</strong> để bắt đầu ghi chép phả hệ.</div>`;
      return;
    }

    const memberMap = new Map(filtered.map((m) => [m.id, m]));
    const gens = Array.from(new Set(filtered.map((m) => Number(m.generation) || 1))).sort((a, b) => a - b);
    const genIndexMap = new Map(gens.map((g, idx) => [g, idx]));

    // 1. Tạo các "Unit" (1 người hoặc cặp Vợ-Chồng):
    //    Luôn ưu tiên Con huyết thống đứng TRƯỚC (trái), Con dâu / Con rể đứng SAU (phải).
    const sortedMembers = filtered.slice().sort((a, b) => {
      const genDiff = (Number(a.generation) || 1) - (Number(b.generation) || 1);
      if (genDiff !== 0) return genDiff;
      const inLawDiff = (isInLaw(a) ? 1 : 0) - (isInLaw(b) ? 1 : 0);
      if (inLawDiff !== 0) return inLawDiff;
      return (a.birthOrder || 99) - (b.birthOrder || 99) || (a.birthYear || 9999) - (b.birthYear || 9999);
    });

    const placed = new Set();
    const units = [];
    const memberToUnit = new Map();

    for (const m of sortedMembers) {
      if (placed.has(m.id)) continue;
      placed.add(m.id);

      const spouseId = (m.spouseIds || []).find((sid) => !placed.has(sid) && memberMap.has(sid));
      let pair;
      if (spouseId) {
        placed.add(spouseId);
        const sp = memberMap.get(spouseId);
        // Bảo đảm thành viên huyết thống (hoặc có cha/mẹ trong cây) luôn đứng bên trái
        const mIsBlood = !isInLaw(m) && (Boolean(m.fatherId || m.motherId) || isInLaw(sp));
        pair = mIsBlood || !isInLaw(m) ? [m, sp] : [sp, m];
      } else {
        pair = [m];
      }

      const unit = {
        id: "u_" + pair[0].id,
        primary: pair[0],
        spouse: pair[1] || null,
        members: pair,
        gen: Number(pair[0].generation) || 1,
        children: [],
        selfWidth: pair.length === 2 ? NODE_W * 2 + SPOUSE_GAP : NODE_W,
        subtreeWidth: 0
      };
      units.push(unit);
      pair.forEach((p) => memberToUnit.set(p.id, unit));
    }

    // 2. Liên kết Unit Cha-Mẹ -> Unit Con cái (chỉ nối theo thành viên huyết thống)
    const rootUnits = [];
    for (const u of units) {
      const blood = u.primary;
      const parentUnit =
        (blood.fatherId && memberToUnit.get(blood.fatherId)) ||
        (blood.motherId && memberToUnit.get(blood.motherId)) ||
        null;

      if (parentUnit && parentUnit !== u) {
        parentUnit.children.push(u);
      } else {
        rootUnits.push(u);
      }
    }

    // Sắp xếp các con trong cùng cha mẹ theo thứ tự sinh (con huyết thống)
    for (const u of units) {
      u.children.sort(
        (a, b) =>
          (a.primary.birthOrder || 99) - (b.primary.birthOrder || 99) ||
          (a.primary.birthYear || 9999) - (b.primary.birthYear || 9999)
      );
    }

    // 3. Tính bề rộng cây con (subtreeWidth) từ dưới lên
    const computeWidth = (u) => {
      if (u.children.length === 0) {
        u.subtreeWidth = u.selfWidth;
        u.childrenTotalWidth = 0;
        return u.subtreeWidth;
      }
      let sum = 0;
      u.children.forEach((ch, idx) => {
        sum += computeWidth(ch) + (idx > 0 ? SIBLING_GAP : 0);
      });
      u.childrenTotalWidth = sum;
      u.subtreeWidth = Math.max(u.selfWidth, sum);
      return u.subtreeWidth;
    };

    let totalRootWidth = 0;
    rootUnits.forEach((ru, idx) => {
      totalRootWidth += computeWidth(ru) + (idx > 0 ? SIBLING_GAP * 1.5 : 0);
    });

    const stageWidth = Math.max(920, totalRootWidth + PADDING_X * 2);
    const stageHeight = gens.length * (NODE_H + GEN_GAP) + PADDING_Y * 2;
    this.svgEl.setAttribute("width", stageWidth);
    this.svgEl.setAttribute("height", stageHeight);

    // 4. Đặt tọa độ từng Unit từ trên xuống dưới, căn giữa con dưới cha mẹ
    const marriagePairs = [];
    const assignPositions = (u, leftX) => {
      const rowIdx = genIndexMap.get(u.gen) ?? 0;
      const y = PADDING_Y + rowIdx * (NODE_H + GEN_GAP);
      const unitX = leftX + (u.subtreeWidth - u.selfWidth) / 2;

      this.positions.set(u.primary.id, { x: unitX, y, member: u.primary });
      if (u.spouse) {
        const spX = unitX + NODE_W + SPOUSE_GAP;
        this.positions.set(u.spouse.id, { x: spX, y, member: u.spouse });
        marriagePairs.push({ a: u.primary, b: u.spouse, ax: unitX, bx: spX, y });
      }

      if (u.children.length > 0) {
        let childX = leftX + (u.subtreeWidth - u.childrenTotalWidth) / 2;
        for (const ch of u.children) {
          assignPositions(ch, childX);
          childX += ch.subtreeWidth + SIBLING_GAP;
        }
      }
    };

    let rootCursorX = (stageWidth - totalRootWidth) / 2;
    for (const ru of rootUnits) {
      assignPositions(ru, rootCursorX);
      rootCursorX += ru.subtreeWidth + SIBLING_GAP * 1.5;
    }

    // Nhãn Đời
    gens.forEach((g, idx) => {
      const y = PADDING_Y + idx * (NODE_H + GEN_GAP);
      const genLabel = document.createElement("div");
      genLabel.className = "tree-gen-label";
      genLabel.style.top = `${y + 32}px`;
      genLabel.textContent = `Đời ${g}`;
      this.nodesEl.appendChild(genLabel);
    });

    // 5. Vẽ đường nối Vợ–Chồng (💍)
    for (const pair of marriagePairs) {
      const lineY = pair.y + NODE_H / 2;
      const x1 = pair.ax + NODE_W;
      const x2 = pair.bx;
      this.drawSvgLine(x1, lineY, x2, lineY, "#C59B27", 2.5);

      const ring = document.createElement("div");
      ring.className = "marriage-ring";
      ring.textContent = "💍";
      ring.style.left = `${(x1 + x2) / 2 - 13}px`;
      ring.style.top = `${lineY - 13}px`;
      this.nodesEl.appendChild(ring);
    }

    // 6. Vẽ đường nối Cha Mẹ -> Con cái (nối từ tâm cặp Cha Mẹ xuống thẳng đầu Con huyết thống)
    for (const u of units) {
      if (u.children.length === 0) continue;
      const pPos = this.positions.get(u.primary.id);
      const spPos = u.spouse ? this.positions.get(u.spouse.id) : null;

      const startX = spPos
        ? pPos.x + NODE_W + SPOUSE_GAP / 2
        : pPos.x + NODE_W / 2;
      const startY = spPos
        ? pPos.y + NODE_H / 2
        : pPos.y + NODE_H;

      for (const ch of u.children) {
        const cPos = this.positions.get(ch.primary.id);
        if (!cPos) continue;
        const endX = cPos.x + NODE_W / 2;
        const endY = cPos.y;
        const midY = pPos.y + NODE_H + (endY - (pPos.y + NODE_H)) * 0.5;

        const pathD = `M ${startX} ${startY} L ${startX} ${midY} L ${endX} ${midY} L ${endX} ${endY}`;
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", pathD);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "#8B261D");
        path.setAttribute("stroke-width", "1.9");
        path.setAttribute("stroke-opacity", "0.78");
        this.svgEl.appendChild(path);
      }
    }

    // 7. Render các thẻ thành viên
    const normalizedQuery = removeDiacritics(searchQuery.trim());
    const matchedIds = new Set();
    if (normalizedQuery) {
      for (const m of filtered) {
        const hay = removeDiacritics(`${m.fullName} ${m.tabooName || ""} ${m.branch || ""}`);
        if (hay.includes(normalizedQuery)) matchedIds.add(m.id);
      }
    }

    for (const [id, pos] of this.positions.entries()) {
      const m = pos.member;
      const el = document.createElement("div");
      const isDimmed = normalizedQuery && !matchedIds.has(id);
      el.className = `tree-node ${m.isLiving ? "" : "deceased"} ${id === this.selectedId ? "selected" : ""} ${isDimmed ? "dimmed" : ""}`;
      el.dataset.id = id;
      el.style.left = `${pos.x}px`;
      el.style.top = `${pos.y}px`;

      const initials = m.fullName
        .split(" ")
        .slice(-2)
        .map((w) => w[0])
        .join("")
        .toUpperCase();

      const avatarHtml = m.avatarUrl
        ? `<img class="node-avatar" src="${m.avatarUrl}" alt="${m.fullName}" />`
        : `<div class="node-avatar">${initials}</div>`;

      const yearsText = m.isLiving
        ? `${m.birthYear || "?"} – nay`
        : `${m.birthYear || "?"} – ${m.deathYear || "?"}`;

      const roleBadge = m.relationRole === "truong_toc"
        ? `<span class="badge badge-red">👑 Trưởng tộc</span>`
        : m.relationRole === "truong_chi"
          ? `<span class="badge badge-gold">🏅 Trưởng chi</span>`
          : m.relationRole === "dau"
            ? `<span class="badge badge-red">Con dâu</span>`
            : m.relationRole === "re"
              ? `<span class="badge badge-red">Con rể</span>`
              : "";

      el.title = m.fullName;
      el.innerHTML = `
        <div class="tree-node-top">
          ${avatarHtml}
          <div style="min-width:0; flex:1;">
            <div class="node-name">${m.fullName}</div>
            <div class="node-years">${yearsText}</div>
          </div>
        </div>
        <div class="node-meta">
          <span class="node-meta-left">
            <span class="node-branch-text">${m.branch || "Chi Gốc"}</span>
            ${roleBadge}
          </span>
          <span class="badge ${m.isLiving ? "badge-green" : "badge-gold"}">
            ${m.isLiving ? "Còn sống" : `Giỗ ${m.lunarDeathDay || "?"}/${m.lunarDeathMonth || "?"} ÂL`}
          </span>
        </div>
      `;

      el.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onSelectMember(m.id);
      });
      this.nodesEl.appendChild(el);
    }

    this.applyTransform();
  }

  drawSvgLine(x1, y1, x2, y2, color, width) {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", x1);
    line.setAttribute("y1", y1);
    line.setAttribute("x2", x2);
    line.setAttribute("y2", y2);
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", width);
    this.svgEl.appendChild(line);
  }
}
