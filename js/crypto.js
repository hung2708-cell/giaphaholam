/**
 * MÃ HÓA & GIẢI MÃ SAO LƯU CỤC BỘ BẰNG WEB CRYPTO API (AES-GCM + PBKDF2)
 */

const ITERATIONS = 100000;

function toBase64(bytes) {
  let binary = "";
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.byteLength; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary);
}

function fromBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveKey(password, saltBytes) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: ITERATIONS,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptBackup(payload, password) {
  if (!password || password.length < 4) {
    throw new Error("Mật khẩu mã hóa phải có ít nhất 4 ký tự.");
  }
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error("Trình duyệt không hỗ trợ Web Crypto API (cần HTTPS hoặc localhost).");
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);

  const enc = new TextEncoder();
  const plaintext = enc.encode(JSON.stringify(payload));
  const ciphertextBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plaintext
  );

  return {
    format: "GIAPHA_ENCRYPTED_V1",
    cipher: "AES-GCM-256",
    kdf: "PBKDF2-SHA256",
    iterations: ITERATIONS,
    exportedAt: new Date().toISOString(),
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(ciphertextBuffer)
  };
}

export async function decryptBackup(rawJsonString, password) {
  if (!password) {
    throw new Error("Vui lòng nhập mật khẩu giải mã.");
  }
  let envelope;
  try {
    envelope = typeof rawJsonString === "string" ? JSON.parse(rawJsonString) : rawJsonString;
  } catch {
    throw new Error("Tệp sao lưu không đúng định dạng JSON.");
  }

  if (!envelope || envelope.format !== "GIAPHA_ENCRYPTED_V1" || !envelope.ciphertext) {
    throw new Error("Tệp không phải bản sao lưu được mã hóa của Gia Phả VN.");
  }

  try {
    const salt = fromBase64(envelope.salt);
    const iv = fromBase64(envelope.iv);
    const ciphertext = fromBase64(envelope.ciphertext);
    const key = await deriveKey(password, salt);

    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ciphertext
    );

    const dec = new TextDecoder();
    return JSON.parse(dec.decode(decryptedBuffer));
  } catch {
    throw new Error("Mật khẩu giải mã không chính xác hoặc tệp đã bị thay đổi.");
  }
}
