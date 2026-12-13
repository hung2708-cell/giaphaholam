/**
 * CẤU HÌNH FIREBASE & PHÂN QUYỀN DÒNG HỌ LÂM
 * ---------------------------------------------------------------------------
 * Hướng dẫn:
 * 1. Tạo dự án trên Firebase Console (https://console.firebase.google.com/).
 * 2. Bật Authentication (Email/Password và Google) và Cloud Firestore.
 * 3. Dán thông số firebaseConfig của bạn vào bên dưới (thay thế các giá trị mẫu).
 * 4. Cập nhật danh sách ADMIN_EMAILS (và đồng bộ vào file firestore.rules).
 * 5. Khi chưa điền apiKey thật (vẫn để "YOUR_API_KEY"), ứng dụng tự động chạy
 *    ở Chế độ Cục bộ (Local Mode) với mật khẩu Admin mặc định là "1984".
 */

export const firebaseConfig = {
  apiKey: "AIzaSyBLtDopoPT5cWlXAbkVvg_Jj-Efo5w0naE",
  authDomain: "giaphaholam-98502.firebaseapp.com",
  projectId: "giaphaholam-98502",
  storageBucket: "giaphaholam-98502.firebasestorage.app",
  messagingSenderId: "127054750472",
  appId: "1:127054750472:web:c54578cf144cedc74dc2bd"
};

/**
 * Danh sách Email có quyền Quản trị viên (Admin):
 * Toàn quyền thêm, sửa, xóa thành viên, quản lý quyền xem
 * và hoàn tác (khôi phục) lịch sử thay đổi.
 */
export const ADMIN_EMAILS = [
  "admin@giaphaholam.vn"
];

/**
 * Mật khẩu Admin mặc định (khi dùng chế độ cục bộ / chưa gắn Firebase)
 */
export const DEFAULT_ADMIN_PASSWORD = "1984";

/**
 * Mã PIN mặc định dành cho thành viên họ Lâm xem gia phả (quyền Viewer)
 * Admin có thể thay đổi trong mục Bảo mật.
 */
export const CLAN_VIEWER_PIN = "1984";

/**
 * Thông tin chung của Gia Phả (hiển thị ở tiêu đề và trang bìa in A4)
 */
export const CLAN_INFO = {
  title: "Gia Phả Họ Lâm",
  subtitle: "Lưu Truyền Hậu Thế • Tôn Ti Trật Tự",
  motto: "Uống nước nhớ nguồn • Tôn ti trật tự • Lưu truyền hậu thế",
  compiledYear: "2026"
};

/**
 * Kiểm tra xem người dùng đã điền cấu hình Firebase thật chưa
 */
export function isFirebaseConfigured() {
  return Boolean(
    firebaseConfig &&
    firebaseConfig.apiKey &&
    firebaseConfig.apiKey !== "YOUR_API_KEY" &&
    firebaseConfig.projectId &&
    firebaseConfig.projectId !== "YOUR_PROJECT_ID"
  );
}
