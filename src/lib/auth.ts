import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { db } from "@/lib/db";
import {
  sendExistingAccountNotice,
  sendVerificationEmail,
} from "@/lib/email";
import { createBetterAuthRateLimitStorage } from "@/lib/rate-limit";

export function isGoogleAuthEnabled(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET,
  );
}

const googleSocialProvider = isGoogleAuthEnabled()
  ? {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID!,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      },
    }
  : undefined;

const baseURL =
  process.env.BETTER_AUTH_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "http://localhost:3000");

const trustedOrigins = process.env.VERCEL_URL
  ? [`https://${process.env.VERCEL_URL}`]
  : undefined;

export const auth = betterAuth({
  baseURL,
  ...(trustedOrigins ? { trustedOrigins } : {}),
  database: prismaAdapter(db, {
    provider: "postgresql",
  }),
  advanced: {
    database: {
      // Keep UUID primary keys consistent across User, Session, Account, Verification, and Period tables.
      generateId: "uuid",
    },
    ipAddress: {
      // On Vercel only platform-set headers are trusted; never fall back to
      // client-spoofable x-forwarded-for in production.
      ipAddressHeaders:
        process.env.VERCEL || process.env.VERCEL_ENV
          ? ["x-vercel-forwarded-for", "x-real-ip"]
          : ["x-vercel-forwarded-for", "x-real-ip", "x-forwarded-for"],
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 60,
    // Postgres-backed so counters survive serverless cold starts and lambdas (ADR 0019).
    customStorage: createBetterAuthRateLimitStorage(),
    customRules: {
      "/sign-in/*": { window: 60, max: 10 },
      "/sign-up/*": { window: 300, max: 5 },
      "/send-verification-email": { window: 300, max: 5 },
      "/request-password-reset": { window: 300, max: 5 },
    },
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    onExistingUserSignUp: async ({ user }) => {
      await sendExistingAccountNotice({
        to: user.email,
        name: user.name,
        loginUrl: `${baseURL}/login`,
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendVerificationEmail({
        to: user.email,
        name: user.name,
        url,
      });
    },
  },
  ...(googleSocialProvider ? { socialProviders: googleSocialProvider } : {}),
  user: {
    additionalFields: {
      // Viewer-only mode is a preference, not a role: the server re-reads it on
      // every request instead of trusting a client claim (ADR 0017).
      trackingEnabled: {
        type: "boolean",
        required: false,
        defaultValue: true,
        input: true,
      },
    },
  },
  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: ["google"],
    },
  },
  onAPIError: {
    // Redirect OAuth/auth errors to our app's login page instead of Better Auth's raw /api/auth/error view.
    errorURL: "/login",
  },
  plugins: [nextCookies()],
});

export type AuthSession = typeof auth.$Infer.Session;
