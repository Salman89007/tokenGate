/**
 * Local-only request guards.
 *
 * Binding to 127.0.0.1 stops remote machines, but a malicious website can still reach the proxy
 * through the user's own browser:
 *  - DNS rebinding: attacker.com re-resolves to 127.0.0.1, so the browser treats calls as
 *    same-origin. The Host header still says "attacker.com", so we reject non-local Host values.
 *  - Cross-site requests: any http(s) Origin that is not local is rejected outright, even for
 *    "simple" requests that CORS would otherwise let through without a preflight.
 */

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export function extractHostname(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end === -1 ? h : h.slice(0, end + 1);
  }
  return h.split(':')[0];
}

export function isAllowedHost(hostHeader: string | undefined): boolean {
  // HTTP/1.0 clients may omit Host; the socket is already bound to loopback only.
  if (!hostHeader) return true;
  return LOCAL_HOSTNAMES.has(extractHostname(hostHeader));
}

export function isAllowedOrigin(origin: string | undefined): boolean {
  // CLI tools and SDKs (Claude Code, OpenAI/Anthropic SDKs, curl) send no Origin header.
  if (!origin) return true;
  // Sandboxed iframes and file:// pages send "null"; a website can create one, so block it.
  if (origin === 'null') return false;
  try {
    const url = new URL(origin);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return LOCAL_HOSTNAMES.has(url.hostname) || url.hostname === 'tauri.localhost';
    }
    // Custom app schemes (tauri://, vscode-webview://) belong to local desktop apps, not websites.
    return true;
  } catch {
    return false;
  }
}
