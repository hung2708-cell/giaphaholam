/**
 * CẤU HÌNH FIREBASE & PHÂN QUYỀN DÒNG HỌ LÂM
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
 */
export const ADMIN_EMAILS = [
  "hung.2708@gmail.com"
];

/**
 * Danh sách Email thành viên được phép xem (Viewer).
 * Để trống [] nghĩa là KHÓA toàn bộ tài khoản chỉ xem (chỉ Admin mới vào được).
 */
export const ALLOWED_VIEWER_EMAILS = [];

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
