/** Shared by window, module workers and headless Node (no browser context flag). */
export function requireWebCrypto() {
  const subtle = globalThis.crypto?.subtle;
  if (
    globalThis.isSecureContext === false ||
    (typeof location !== 'undefined' && globalThis.isSecureContext !== true)
  )
    throw Error(
      'Web Crypto: HTTP qua LAN không an toàn. Dùng HTTPS với chứng chỉ tin cậy (npm run dev:lan) hoặc http://localhost trên máy chủ.',
    );
  if (typeof subtle?.digest !== 'function')
    throw Error(
      'Web Crypto: thiếu crypto.subtle.digest. Dùng trình duyệt hỗ trợ SHA-256 qua HTTPS tin cậy hoặc Node.js 24 cho headless.',
    );
  return subtle;
}
