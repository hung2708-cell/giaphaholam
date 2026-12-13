/**
 * LỚP LƯU TRỮ, XÁC THỰC, PHÂN QUYỀN & NHẬT KÝ THAY ĐỔI (AUDIT LOG)
 * Hỗ trợ song song Firebase Auth + Firestore (khi đã cấu hình)
 * và Chế độ Cục bộ (Local Mode) với mật khẩu Admin mặc định "1984".
 */

import {
  firebaseConfig,
  ADMIN_EMAILS,
  DEFAULT_ADMIN_PASSWORD,
  CLAN_VIEWER_PIN,
  isFirebaseConfigured
} from "../firebaseConfig.js";
import { SAMPLE_MEMBERS } from "./sampleData.js";

const LS_MEMBERS_KEY = "giapha_lam_v2_members";
const LS_AUDIT_KEY = "giapha_lam_v2_audit";
const LS_SESSION_KEY = "giapha_lam_v2_session";
const LS_ACCESS_KEY = "giapha_lam_v2_access";

class GiaPhaStore {
  constructor() {
    this.useFirebase = isFirebaseConfigured();
    this.members = [];
    this.auditLogs = [];
    this.allowedViewers = []; // [{ id, name, email, pinCode, addedAt }]
    this.adminPassword = DEFAULT_ADMIN_PASSWORD;
    this.viewerPin = CLAN_VIEWER_PIN;
    this.currentUser = null; // { email, displayName, role: "admin" | "viewer", authType }
    this.listeners = new Set();
    this.fb = null;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) {
      fn({
        members: this.members,
        auditLogs: this.auditLogs,
        allowedViewers: this.allowedViewers,
        currentUser: this.currentUser,
        useFirebase: this.useFirebase,
        lastError: this.lastError || null
      });
    }
  }

  isAdmin() {
    return this.currentUser?.role === "admin";
  }

  isAuthenticated() {
    return Boolean(this.currentUser);
  }

  resolveRoleByEmail(email) {
    if (!email) return null;
    const normalized = email.trim().toLowerCase();
    if (ADMIN_EMAILS.map((e) => e.toLowerCase()).includes(normalized)) {
      return "admin";
    }
    if (this.allowedViewers.some((v) => v.email && v.email.toLowerCase() === normalized)) {
      return "viewer";
    }
    return this.useFirebase ? "viewer" : null;
  }

  async init() {
    if (this.useFirebase) {
      await this.initFirebase();
    } else {
      this.initLocal();
    }
  }

  // ===========================================================================
  // LOCAL MODE (LOCALSTORAGE)
  // ===========================================================================
  initLocal() {
    const rawMembers = localStorage.getItem(LS_MEMBERS_KEY);
    if (rawMembers) {
      try {
        this.members = JSON.parse(rawMembers);
      } catch {
        this.members = structuredClone(SAMPLE_MEMBERS);
      }
    } else {
      this.members = structuredClone(SAMPLE_MEMBERS);
      localStorage.setItem(LS_MEMBERS_KEY, JSON.stringify(this.members));
    }

    const rawAudit = localStorage.getItem(LS_AUDIT_KEY);
    if (rawAudit) {
      try {
        this.auditLogs = JSON.parse(rawAudit);
      } catch {
        this.auditLogs = [];
      }
    }

    const rawAccess = localStorage.getItem(LS_ACCESS_KEY);
    if (rawAccess) {
      try {
        const parsed = JSON.parse(rawAccess);
        this.adminPassword = parsed.adminPassword || DEFAULT_ADMIN_PASSWORD;
        this.viewerPin = parsed.viewerPin || CLAN_VIEWER_PIN;
        this.allowedViewers = Array.isArray(parsed.allowedViewers) ? parsed.allowedViewers : [];
      } catch {
        this.allowedViewers = [];
      }
    }

    const rawSession = localStorage.getItem(LS_SESSION_KEY);
    if (rawSession) {
      try {
        this.currentUser = JSON.parse(rawSession);
      } catch {
        this.currentUser = null;
      }
    }

    this.notify();
  }

  saveLocalState() {
    localStorage.setItem(LS_MEMBERS_KEY, JSON.stringify(this.members));
    localStorage.setItem(LS_AUDIT_KEY, JSON.stringify(this.auditLogs));
    localStorage.setItem(
      LS_ACCESS_KEY,
      JSON.stringify({
        adminPassword: this.adminPassword,
        viewerPin: this.viewerPin,
        allowedViewers: this.allowedViewers
      })
    );
  }

  // ===========================================================================
  // FIREBASE MODE (CDN MODULAR SDK v10)
  // ===========================================================================
  async initFirebase() {
    const [appMod, authMod, fsMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js")
    ]);

    const app = appMod.initializeApp(firebaseConfig);
    const auth = authMod.getAuth(app);
    const db = fsMod.getFirestore(app);

    this.fb = { app, auth, db, authMod, fsMod };

    // Xử lý kết quả nếu người dùng vừa quay lại từ signInWithRedirect
    authMod.getRedirectResult(auth).catch((err) => {
      console.warn("Redirect auth error:", err);
    });

    authMod.onAuthStateChanged(auth, async (user) => {
      if (user) {
        const role = this.resolveRoleByEmail(user.email) || "viewer";
        this.currentUser = {
          email: user.email,
          displayName: user.displayName || user.email,
          role,
          authType: "firebase"
        };
        this.lastError = null;
        this.notify();
        try {
          await this.loadFromFirestore();
        } catch (err) {
          console.error("Firestore load error:", err);
          this.lastError = err?.message || "Không thể đọc dữ liệu Firestore (kiểm tra Rules).";
          this.notify();
        }
      } else {
        this.currentUser = null;
        this.members = [];
        this.auditLogs = [];
        this.lastError = null;
        this.notify();
      }
    });
  }

  async loadFromFirestore() {
    const { db, fsMod } = this.fb;
    const snap = await fsMod.getDocs(fsMod.collection(db, "members"));
    this.members = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    if (this.isAdmin()) {
      try {
        const q = fsMod.query(
          fsMod.collection(db, "audit_logs"),
          fsMod.orderBy("timestamp", "desc")
        );
        const logSnap = await fsMod.getDocs(q);
        this.auditLogs = logSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      } catch (auditErr) {
        console.warn("Audit log read skipped:", auditErr);
        this.auditLogs = [];
      }
    } else {
      this.auditLogs = [];
    }
    this.notify();
  }

  // ===========================================================================
  // AUTHENTICATION ACTIONS
  // ===========================================================================
  async loginAsAdminLocal(password) {
    if (String(password) !== String(this.adminPassword)) {
      throw new Error("Mật khẩu Admin không chính xác.");
    }
    this.currentUser = {
      email: ADMIN_EMAILS[0] || "admin@giaphaholam.vn",
      displayName: "Quản trị viên Họ Lâm (Admin)",
      role: "admin",
      authType: "local-admin"
    };
    localStorage.setItem(LS_SESSION_KEY, JSON.stringify(this.currentUser));
    this.notify();
  }

  async loginWithEmail(email, password) {
    if (this.useFirebase) {
      await this.fb.authMod.signInWithEmailAndPassword(this.fb.auth, email, password);
      return;
    }

    const normalized = String(email || "").trim().toLowerCase();
    const isAdminEmail = !normalized || ADMIN_EMAILS.map((e) => e.toLowerCase()).includes(normalized);

    if (isAdminEmail && String(password) === String(this.adminPassword)) {
      await this.loginAsAdminLocal(password);
      return;
    }

    const allowed = this.allowedViewers.find(
      (v) =>
        (v.email && v.email.toLowerCase() === normalized) &&
        (!v.pinCode || String(v.pinCode) === String(password))
    );
    if (allowed) {
      this.currentUser = {
        email: allowed.email,
        displayName: `${allowed.name} (Thành viên)`,
        role: "viewer",
        authType: "local-viewer"
      };
      localStorage.setItem(LS_SESSION_KEY, JSON.stringify(this.currentUser));
      this.notify();
      return;
    }

    throw new Error("Email chưa được Admin cấp quyền hoặc mật khẩu không đúng.");
  }

  async loginWithGoogle() {
    if (this.useFirebase) {
      const provider = new this.fb.authMod.GoogleAuthProvider();
      try {
        await this.fb.authMod.signInWithPopup(this.fb.auth, provider);
      } catch (err) {
        if (
          err?.code === "auth/popup-blocked" ||
          err?.code === "auth/operation-not-supported-in-this-environment"
        ) {
          await this.fb.authMod.signInWithRedirect(this.fb.auth, provider);
          return;
        }
        throw err;
      }
      return;
    }
    throw new Error("Đăng nhập Google khả dụng khi đã kết nối cấu hình Firebase.");
  }

  async loginWithPin(pin) {
    const cleanPin = String(pin || "").trim();
    const matchedViewer = this.allowedViewers.find((v) => v.pinCode && v.pinCode === cleanPin);
    const matchesGlobalPin = cleanPin && cleanPin === String(this.viewerPin);

    if (!matchedViewer && !matchesGlobalPin) {
      throw new Error("Mã PIN dòng họ không chính xác hoặc chưa được Admin cấp.");
    }

    this.currentUser = {
      email: matchedViewer?.email || "viewer@giaphaholam.vn",
      displayName: matchedViewer ? `${matchedViewer.name} (Thành viên)` : "Thành viên Họ Lâm (Viewer)",
      role: "viewer",
      authType: "pin"
    };
    if (!this.useFirebase) {
      localStorage.setItem(LS_SESSION_KEY, JSON.stringify(this.currentUser));
    }
    this.notify();
  }

  async logout() {
    if (this.useFirebase) {
      await this.fb.authMod.signOut(this.fb.auth);
    }
    this.currentUser = null;
    localStorage.removeItem(LS_SESSION_KEY);
    this.notify();
  }

  // ===========================================================================
  // ADMIN ACCESS MANAGEMENT (THÊM THÀNH VIÊN ĐƯỢC PHÉP XEM & ĐỔI MẬT KHẨU)
  // ===========================================================================
  addAllowedViewer({ name, email, pinCode }) {
    this.assertAdmin();
    if (!name || (!email && !pinCode)) {
      throw new Error("Vui lòng nhập tên và ít nhất Email hoặc Mã PIN riêng.");
    }
    const entry = {
      id: "vw_" + Date.now(),
      name: name.trim(),
      email: (email || "").trim().toLowerCase(),
      pinCode: (pinCode || "").trim(),
      addedAt: new Date().toISOString()
    };
    this.allowedViewers.unshift(entry);
    this.saveLocalState();
    this.notify();
    return entry;
  }

  removeAllowedViewer(id) {
    this.assertAdmin();
    this.allowedViewers = this.allowedViewers.filter((v) => v.id !== id);
    this.saveLocalState();
    this.notify();
  }

  updateAdminPassword(newPassword) {
    this.assertAdmin();
    if (!newPassword || String(newPassword).length < 4) {
      throw new Error("Mật khẩu Admin phải có ít nhất 4 ký tự.");
    }
    this.adminPassword = String(newPassword);
    this.saveLocalState();
    this.notify();
  }

  // ===========================================================================
  // CRUD & AUDIT LOGGING
  // ===========================================================================
  assertAdmin() {
    if (!this.isAdmin()) {
      throw new Error("Chỉ Quản trị viên (Admin) mới có quyền thực hiện thao tác này.");
    }
  }

  async recordAudit(action, targetId, targetName, beforeData, afterData) {
    const logEntry = {
      id: "log_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      action,
      targetId,
      targetName,
      actor: this.currentUser?.email || "admin",
      timestamp: new Date().toISOString(),
      beforeData: beforeData ? structuredClone(beforeData) : null,
      afterData: afterData ? structuredClone(afterData) : null,
      restored: false
    };

    if (this.useFirebase) {
      const { db, fsMod } = this.fb;
      await fsMod.setDoc(fsMod.doc(db, "audit_logs", logEntry.id), logEntry);
    }
    this.auditLogs.unshift(logEntry);
  }

  async saveMember(memberData) {
    this.assertAdmin();
    const isUpdate = Boolean(memberData.id && this.members.some((m) => m.id === memberData.id));
    const id = isUpdate ? memberData.id : "m_" + Date.now();
    const clean = { ...memberData, id };

    const existing = isUpdate ? this.members.find((m) => m.id === id) : null;

    if (this.useFirebase) {
      const { db, fsMod } = this.fb;
      await fsMod.setDoc(fsMod.doc(db, "members", id), clean);
    }

    if (isUpdate) {
      this.members = this.members.map((m) => (m.id === id ? clean : m));
      await this.recordAudit("UPDATE", id, clean.fullName, existing, clean);
    } else {
      this.members.push(clean);
      await this.recordAudit("CREATE", id, clean.fullName, null, clean);
    }

    await this.syncSpouseLinks(clean);

    if (!this.useFirebase) this.saveLocalState();
    this.notify();
    return clean;
  }

  async syncSpouseLinks(member) {
    if (!Array.isArray(member.spouseIds)) return;
    for (const spId of member.spouseIds) {
      const sp = this.members.find((m) => m.id === spId);
      if (sp && (!Array.isArray(sp.spouseIds) || !sp.spouseIds.includes(member.id))) {
        const updatedSp = {
          ...sp,
          spouseIds: Array.from(new Set([...(sp.spouseIds || []), member.id]))
        };
        if (this.useFirebase) {
          const { db, fsMod } = this.fb;
          await fsMod.setDoc(fsMod.doc(db, "members", sp.id), updatedSp);
        }
        this.members = this.members.map((m) => (m.id === sp.id ? updatedSp : m));
      }
    }
  }

  async deleteMember(id) {
    this.assertAdmin();
    const existing = this.members.find((m) => m.id === id);
    if (!existing) return;

    if (this.useFirebase) {
      const { db, fsMod } = this.fb;
      await fsMod.deleteDoc(fsMod.doc(db, "members", id));
    }

    this.members = this.members.filter((m) => m.id !== id);
    await this.recordAudit("DELETE", id, existing.fullName, existing, null);

    if (!this.useFirebase) this.saveLocalState();
    this.notify();
  }

  async restoreFromAudit(logId) {
    this.assertAdmin();
    const log = this.auditLogs.find((l) => l.id === logId);
    if (!log) throw new Error("Không tìm thấy bản ghi lịch sử.");

    if (log.action === "CREATE") {
      const target = this.members.find((m) => m.id === log.targetId);
      if (target) {
        if (this.useFirebase) {
          const { db, fsMod } = this.fb;
          await fsMod.deleteDoc(fsMod.doc(db, "members", log.targetId));
        }
        this.members = this.members.filter((m) => m.id !== log.targetId);
        await this.recordAudit("RESTORE", log.targetId, log.targetName, target, null);
      }
    } else if (log.action === "UPDATE" || log.action === "DELETE") {
      if (!log.beforeData) throw new Error("Không có dữ liệu gốc để khôi phục.");
      const restored = structuredClone(log.beforeData);
      const current = this.members.find((m) => m.id === restored.id) || null;

      if (this.useFirebase) {
        const { db, fsMod } = this.fb;
        await fsMod.setDoc(fsMod.doc(db, "members", restored.id), restored);
      }
      if (current) {
        this.members = this.members.map((m) => (m.id === restored.id ? restored : m));
      } else {
        this.members.push(restored);
      }
      await this.recordAudit("RESTORE", restored.id, restored.fullName, current, restored);
    }

    log.restored = true;
    if (!this.useFirebase) this.saveLocalState();
    this.notify();
  }

  async importFullBackup(payload) {
    this.assertAdmin();
    if (!payload || !Array.isArray(payload.members)) {
      throw new Error("Dữ liệu sao lưu không hợp lệ.");
    }

    if (this.useFirebase) {
      const { db, fsMod } = this.fb;
      for (const m of payload.members) {
        await fsMod.setDoc(fsMod.doc(db, "members", m.id), m);
      }
    }

    this.members = payload.members;
    if (Array.isArray(payload.auditLogs)) {
      this.auditLogs = payload.auditLogs;
    }
    await this.recordAudit("IMPORT", "backup", `Nhập ${payload.members.length} thành viên`, null, null);

    if (!this.useFirebase) this.saveLocalState();
    this.notify();
  }

  resetSampleData() {
    if (this.useFirebase) return;
    this.assertAdmin();
    this.members = structuredClone(SAMPLE_MEMBERS);
    this.auditLogs = [];
    this.saveLocalState();
    this.notify();
  }
}

export const store = new GiaPhaStore();
