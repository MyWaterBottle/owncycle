export interface SecurityHeader {
  key: string;
  value: string;
}

/**
 * Baseline OWASP HTTP security headers applied to every response via next.config.ts.
 *
 * CSP here enforces clickjacking (`frame-ancestors 'none'`), base-tag (`base-uri 'self'`),
 * and HTML form submission (`form-action 'self'`) boundaries — Better Auth Google OAuth
 * uses a top-level JS redirect, so external form-action origins are not needed.
 * Note: `default-src`/`script-src` XSS mitigation is intentionally deferred to Task 9
 * (nonce-based CSP in `src/proxy.ts`).
 */
export const SECURITY_HEADERS: readonly SecurityHeader[] = [
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Referrer-Policy",
    value: "no-referrer",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  },
] as const;
