export interface VerificationEmailPayload {
  to: string;
  name: string;
  url: string;
}

export interface ExistingAccountNoticePayload {
  to: string;
  name: string;
  loginUrl: string;
}

interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function assertSafeHttpUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Verification URL must use http or https");
  }
  return parsed.toString();
}

export function buildVerificationEmail(
  payload: VerificationEmailPayload,
): EmailContent {
  const safeUrl = assertSafeHttpUrl(payload.url);
  const greetingName = payload.name.trim() || "there";
  const escapedName = escapeHtml(greetingName);
  const escapedUrl = escapeHtml(safeUrl);

  return {
    subject: "Verify your OwnCycle account",
    text: `Hi ${greetingName},\n\nConfirm your email address to finish setting up OwnCycle:\n${safeUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: [
      `<p>Hi ${escapedName},</p>`,
      `<p>Confirm your email address to finish setting up OwnCycle:</p>`,
      `<p><a href="${escapedUrl}">Verify my email</a></p>`,
      `<p>If you did not request this, you can safely ignore this email.</p>`,
    ].join("\n"),
  };
}

/**
 * OWASP anti-enumeration notice: emailed privately when someone attempts to
 * register with an email that already has an account (e.g. via Google OAuth).
 */
export function buildExistingAccountNoticeEmail(
  payload: ExistingAccountNoticePayload,
): EmailContent {
  const safeLoginUrl = assertSafeHttpUrl(payload.loginUrl);
  const greetingName = payload.name.trim() || "there";
  const escapedName = escapeHtml(greetingName);
  const escapedLoginUrl = escapeHtml(safeLoginUrl);

  return {
    subject: "Sign-up attempt on your OwnCycle account",
    text: `Hi ${greetingName},\n\nSomeone tried to create an OwnCycle account using this email address, which is already registered.\n\nLog in using your existing sign-in method here:\n${safeLoginUrl}\n\nIf this wasn't you, no action is needed and your account was not changed.`,
    html: [
      `<p>Hi ${escapedName},</p>`,
      `<p>Someone tried to create an OwnCycle account using this email address, which is already registered.</p>`,
      `<p><a href="${escapedLoginUrl}">Log in to OwnCycle</a> using your existing sign-in method.</p>`,
      `<p>If this wasn&apos;t you, no action is needed and your account was not changed.</p>`,
    ].join("\n"),
  };
}

async function deliverEmail(
  to: string,
  message: EmailContent,
  devLogLine: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "Email delivery is not configured (missing RESEND_API_KEY)",
      );
    }
    // eslint-disable-next-line no-console
    console.info(devLogLine);
    return;
  }

  const from = process.env.EMAIL_FROM || "OwnCycle <onboarding@resend.dev>";

  const response = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: message.subject,
      text: message.text,
      html: message.html,
    }),
  });

  if (!response.ok) {
    // Never log response bodies, recipient addresses, or tokens; surface only safe status context.
    if (response.status === 403 && from.includes("@resend.dev")) {
      throw new Error(
        "Verification email delivery failed (403): Resend sandbox sender (onboarding@resend.dev) can only send to your Resend account email until a custom domain is verified",
      );
    }
    throw new Error(`Verification email delivery failed (${response.status})`);
  }
}

/**
 * Sends an account verification email.
 * - With RESEND_API_KEY set: delivers via Resend's HTTPS API.
 * - Local dev without RESEND_API_KEY: prints the link to stdout so you can click it.
 * - Production without RESEND_API_KEY: fails closed instead of leaking tokens to logs.
 */
export async function sendVerificationEmail(
  payload: VerificationEmailPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const message = buildVerificationEmail(payload);
  await deliverEmail(
    payload.to,
    message,
    `[dev-email] Verification link for ${payload.to}: ${payload.url}`,
    fetchImpl,
  );
}

export async function sendExistingAccountNotice(
  payload: ExistingAccountNoticePayload,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const message = buildExistingAccountNoticeEmail(payload);
  await deliverEmail(
    payload.to,
    message,
    `[dev-email] Existing account notice for ${payload.to} (login at ${payload.loginUrl})`,
    fetchImpl,
  );
}
