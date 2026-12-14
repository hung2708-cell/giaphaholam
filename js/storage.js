/**
 * LỚP LƯU TRỮ, XÁC THỰC, PHÂN QUYỀN & NHẬT KÝ THAY ĐỔI (AUDIT LOG)
 * - Firebase Auth (Email/Google)
 * - Firestore REST API với ID Token (tránh treo WebChannel/offline queue, phản hồi lỗi tức thì)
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

function toFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((v) => toFsValue(v)) } };
  }
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFsValue(v) {
  if (!v || "nullValue" in v) return null;
  if ("booleanValue" in v) return Boolean(v.booleanValue);
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("stringValue" in v) return v.stringValue;
  if ("arrayValue" in v) {
    return Array.isArray(v.arrayValue?.values)
      ? v.arrayValue.values.map((item) => fromFsValue(item))
      : [];
  }
  if ("mapValue" in v) {
    return fromFsFields(v.mapValue?.fields || {});
  }
  return null;
}

function toFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFsValue(v);
  }
  return fields;
}

function fromFsFields(fields = {}) {
  const obj = {};
  for (const [k, v] of Object.entries(fields)) {
    obj[k] = fromFsValue(v);
  }
  return obj;
}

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
  // FIREBASE AUTH + FIRESTORE REST API
  // ===========================================================================
  async initFirebase() {
    const [appMod, authMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js")
    ]);

    const app = appMod.initializeApp(firebaseConfig);
    const auth = authMod.getAuth(app);
    this.fb = { app, auth, authMod };

    authMod.getRedirectResult(auth).catch((err) => {
      console.warn("Redirect auth error:", err);
    });

    authMod.onAuthStateChanged(auth, async (user) => {
      if (user) {
        const role = this.resolveRoleByEmail(user.email);
        if (!role) {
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
          this.lastError = err?.message || "Không thể đọc dữ liệu Firestore.";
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

  async fsRequest(path, { method = "GET", body = null } = {}) {
    const user = this.fb?.auth?.currentUser;
    if (!user) throw new Error("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.");
    const token = await user.getIdToken();
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const res = await fetch(`${baseUrl}/${path}`, {
        method,
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error?.message || `HTTP ${res.status}`;
        if (res.status === 403 || msg.toLowerCase().includes("permission")) {
          throw new Error(`Không có quyền Firestore (${msg}). Hãy kiểm tra Rules trong Firebase Console → Firestore → Security đã Publish với email hung.2708@gmail.com chưa.`);
        }
        throw new Error(`Lỗi Firestore: ${msg}`);
      }
      return data;
    } catch (err) {
      if (err.name === "AbortError") {
        throw new Error("Kết nối máy chủ Firestore quá 12 giây. Vui lòng kiểm tra mạng.");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async loadFromFirestore() {
    const data = await this.fsRequest("members?pageSize=500");
    this.members = Array.isArray(data.documents)
      ? data.documents.map((doc) => {
          const id = doc.name.split("/").pop();
          return { id, ...fromFsFields(doc.fields) };
        })
      : [];

    if (this.isAdmin()) {
      try {
        const logData = await this.fsRequest("audit_logs?pageSize=100");
        this.auditLogs = Array.isArray(logData.documents)
          ? logData.documents
              .map((doc) => {
                const id = doc.name.split("/").pop();
                return { id, ...fromFsFields(doc.fields) };
              })
              .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
          : [];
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
        await this.fsRequest(`audit_logs/${encodeURIComponent(logEntry.id)}`, {
          method: "PATCH",
          body: { fields: toFsFields(logEntry) }
        });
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
      await this.fsRequest(`members/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { fields: toFsFields(clean) }
      });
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
          await this.fsRequest(`members/${encodeURIComponent(sp.id)}`, {
            method: "PATCH",
            body: { fields: toFsFields(updatedSp) }
          });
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
      await this.fsRequest(`members/${encodeURIComponent(id)}`, { method: "DELETE" });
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
          await this.fsRequest(`members/${encodeURIComponent(log.targetId)}`, { method: "DELETE" });
        }
        this.members = this.members.filter((m) => m.id !== log.targetId);
        await this.recordAudit("RESTORE", log.targetId, log.targetName, target, null);
      }
    } else if (log.action === "UPDATE" || log.action === "DELETE") {
      if (!log.beforeData) throw new Error("Không có dữ liệu gốc để khôi phục.");
      const restored = structuredClone(log.beforeData);
      const current = this.members.find((m) => m.id === restored.id) || null;

      if (this.useFirebase) {
        await this.fsRequest(`members/${encodeURIComponent(restored.id)}`, {
          method: "PATCH",
          body: { fields: toFsFields(restored) }
        });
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
      for (const m of payload.members) {
        await this.fsRequest(`members/${encodeURIComponent(m.id)}`, {
          method: "PATCH",
          body: { fields: toFsFields(m) }
        });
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
