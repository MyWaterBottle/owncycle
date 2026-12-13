import { redirect } from "next/navigation";
import { isGoogleAuthEnabled } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { AuthForm } from "@/features/users/auth-form";
import {
  mapAuthErrorCode,
  sanitizeNextPath,
} from "@/features/users/auth-schemas";

export const dynamic = "force-dynamic";

interface LoginPageProps {
  searchParams: Promise<{
    error?: string | string[];
    next?: string | string[];
  }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  // `?next=` is attacker-controlled: it is allowlisted before it can reach a
  // redirect, and the same value is what the form hands back to Better Auth.
  const safeNext = sanitizeNextPath(params.next);

  const session = await getSession();
  if (session) {
    redirect(safeNext);
  }

  const rawError = Array.isArray(params.error) ? params.error[0] : params.error;

  return (
    <AuthForm
      mode="login"
      googleEnabled={isGoogleAuthEnabled()}
      initialError={mapAuthErrorCode(rawError)}
      redirectTo={safeNext}
    />
  );
}
