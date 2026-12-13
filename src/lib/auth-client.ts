"use client";

import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields } from "better-auth/client/plugins";
import type { auth } from "@/lib/auth";

// Same-origin client: works automatically on localhost, Vercel previews, and production.
// `inferAdditionalFields` teaches the client about `User.trackingEnabled` so sign-up
// can send it without casts.
export const authClient = createAuthClient({
  plugins: [inferAdditionalFields<typeof auth>()],
});
