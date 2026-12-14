/**
 * LỚP LƯU TRỮ, XÁC THỰC, PHÂN QUYỀN & NHẬT KÝ THAY ĐỔI (AUDIT LOG)
 * Đã khóa tài khoản chỉ xem (Viewer) và bỏ mật khẩu mặc định.
 * Chỉ Admin (hung.2708@gmail.com) hoặc email được cấp phép mới có quyền truy cập.
 */

import {
  firebaseConfig,
  ADMIN_EMAILS,
  ALLOWED_VIEWER_EMAILS,
  isFirebaseConfigured
} from "../firebaseConfig.js";
import { SAMPLE_MEMBERS } from "./sampleData.js";

const LS_MEMBERS_KEY = "giapha_lam_v2_members";
const LS_AUDIT_KEY = "giapha_lam_v2_audit";

class GiaPhaStore {
  constructor() {
    this.useFirebase = isFirebaseConfigured();
    this.members = [];
    this.auditLogs = [];
    this.currentUser = null;
    this.lastError = null;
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
    if (ALLOWED_VIEWER_EMAILS.map((e) => e.toLowerCase()).includes(normalized)) {
      return "viewer";
    }
    return null;
  }

  async init() {
    if (this.useFirebase) {
      await this.initFirebase();
    } else {
      this.initLocal();
    }
  }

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
    }
    const rawAudit = localStorage.getItem(LS_AUDIT_KEY);
    if (rawAudit) {
      try {
        this.auditLogs = JSON.parse(rawAudit);
      } catch {
        this.auditLogs = [];
      }
    }
    this.currentUser = null;
    this.notify();
  }

  saveLocalState() {
    localStorage.setItem(LS_MEMBERS_KEY, JSON.stringify(this.members));
    localStorage.setItem(LS_AUDIT_KEY, JSON.stringify(this.auditLogs));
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
    let db;
    try {
      db = fsMod.initializeFirestore(app, {
        experimentalAutoDetectLongPolling: true
      });
    } catch {
      db = fsMod.getFirestore(app);
    }

    this.fb = { app, auth, db, authMod, fsMod };

    authMod.getRedirectResult(auth).catch((err) => {
      console.warn("Redirect auth error:", err);
    });

    authMod.onAuthStateChanged(auth, async (user) => {
      if (user) {
        const role = this.resolveRoleByEmail(user.email);
        if (!role) {
          // Tài khoản chỉ xem đã bị khóa -> đăng xuất ngay
          await authMod.signOut(auth);
          this.currentUser = null;
          this.members = [];
          this.auditLogs = [];
          this.lastError = `Tài khoản ${user.email} không có quyền truy cập (tài khoản chỉ xem đã bị khóa).`;
          this.notify();
          return;
        }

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
  async loginWithEmail(email, password) {
    if (!this.useFirebase) {
      throw new Error("Ứng dụng yêu cầu cấu hình Firebase để đăng nhập.");
    }
    await this.fb.authMod.signInWithEmailAndPassword(this.fb.auth, email, password);
  }

  async loginWithGoogle() {
    if (!this.useFirebase) {
      throw new Error("Đăng nhập Google khả dụng khi đã kết nối cấu hình Firebase.");
    }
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
  }

  async logout() {
    if (this.useFirebase) {
      await this.fb.authMod.signOut(this.fb.auth);
    }
    this.currentUser = null;
    this.lastError = null;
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

  withTimeout(promise, ms = 12000, label = "Kết nối máy chủ Firestore quá thời gian") {
    return Promise.race([
      promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`${label}. Vui lòng kiểm tra mạng hoặc Firestore Security Rules.`)), ms)
      )
    ]);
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
      try {
        const { db, fsMod } = this.fb;
        await this.withTimeout(
          fsMod.setDoc(fsMod.doc(db, "audit_logs", logEntry.id), logEntry),
          8000,
          "Ghi nhật ký thay đổi quá thời gian"
        );
      } catch (err) {
        console.warn("Audit log write skipped:", err);
      }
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
      await this.withTimeout(
        fsMod.setDoc(fsMod.doc(db, "members", id), clean),
        12000,
        "Lưu thành viên lên Firestore quá thời gian"
      );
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
