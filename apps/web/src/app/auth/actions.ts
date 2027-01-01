"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createLogger, isEmailLinkSession, isOrgKind, isTeamSize, loginCodeFrom, loginCodeSendResult, passwordProblem, workspaceSlug } from "@growth-os/shared";
import { ACTIVE_ORG_COOKIE } from "@/lib/api/with-org";
import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/api/audit";
import { safeRedirect } from "@/lib/safe-redirect";

const CAPTCHA_REQUIRED = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

/** Turnstile token from the form. Supabase Auth verifies it with Cloudflare when captcha is enabled. */
function captchaTokenFrom(formData: FormData): { token?: string; error?: string } {
  const token = (formData.get("cf-turnstile-response") as string) || undefined;
  if (CAPTCHA_REQUIRED && !token) return { error: "Please complete the verification check and try again." };
  return { token };
}

export interface AuthActionResult {
  error?: string;
  success?: string;
}

export async function login(prevState: AuthActionResult | null, formData: FormData): Promise<AuthActionResult> {
  const supabase = await createClient();

  const email = formData.get("email") as string;
  const password = formData.get("password") as string;
  const redirectTo = safeRedirect(formData.get("redirectTo") as string);

  if (!email || !password) {
    return { error: "Email and password are required." };
  }

  const captcha = captchaTokenFrom(formData);
  if (captcha.error) return { error: captcha.error };

  const { data: signedIn, error } = await supabase.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: captcha.token },
  });

  if (error) {
    return { error: error.message };
  }

  if (signedIn.user) {
    try {
      await audit({ userId: signedIn.user.id }, "auth.sign_in", { type: "user", id: signedIn.user.id });
    } catch (e) {
      createLogger({ user_id: signedIn.user.id }).error("audit write failed", { error: e instanceof Error ? e.message : String(e) });
    }
  }

  revalidatePath("/", "layout");
  redirect(redirectTo);
}

export interface CodeRequestResult {
  error?: string;
  /** The address a code was asked for, once Supabase has accepted the request. */
  sentTo?: string;
}

/**
 * Emails a sign-in code to someone who already has an account. It never creates one, and the answer is the same
 * whether the address has an account or not.
 */
export async function requestLoginCode(prevState: CodeRequestResult | null, formData: FormData): Promise<CodeRequestResult> {
  const supabase = await createClient();
  const email = ((formData.get("email") as string) || "").trim();
  if (!email) return { error: "Enter your email address." };

  const captcha = captchaTokenFrom(formData);
  if (captcha.error) return { error: captcha.error };

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: false,
      captchaToken: captcha.token,
      // if the email carries a link as well, it comes back here
      emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/auth/callback`,
    },
  });

  const result = loginCodeSendResult(error);
  if (result === "sent") return { sentTo: email };
  createLogger({}).warn("sign-in code not sent", { code: error?.code, status: error?.status });
  if (result === "wait") return { error: "Too many codes were asked for. Wait a minute and try again. A code already sent still works." };
  if (result === "captcha") return { error: "The verification check did not pass. Please try again." };
  return { error: "We could not send the code. Please try again later, or use your password." };
}

/** Signs in with the emailed code. A code works once; Supabase limits how often one can be guessed. */
export async function verifyLoginCode(prevState: AuthActionResult | null, formData: FormData): Promise<AuthActionResult> {
  const supabase = await createClient();
  const email = ((formData.get("email") as string) || "").trim();
  const redirectTo = safeRedirect(formData.get("redirectTo") as string);
  const token = loginCodeFrom(formData.get("code") as string);
  if (!email || !token) return { error: "Enter the code from the email. It is numbers only." };

  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error || !data.user) {
    if (error?.status === 429) return { error: "Too many tries. Wait a few minutes, then ask for a new code." };
    return { error: "That code is not right, or it has expired. Use the newest one, or ask for a new code." };
  }

  try {
    await audit({ userId: data.user.id }, "auth.sign_in", { type: "user", id: data.user.id }, { method: "email_code" });
  } catch (e) {
    createLogger({ user_id: data.user.id }).error("audit write failed", { error: e instanceof Error ? e.message : String(e) });
  }

  revalidatePath("/", "layout");
  redirect(redirectTo);
}

export async function signup(prevState: AuthActionResult | null, formData: FormData): Promise<AuthActionResult> {
  const supabase = await createClient();

  const fullName = (formData.get("fullName") as string) || "";
  const email = (formData.get("email") as string) || "";
  const password = (formData.get("password") as string) || "";

  if (!email || !password) {
    return { error: "Email and password are required." };
  }

  if (password.length < 10) {
    return { error: "Password must be at least 10 characters long." };
  }

  const captcha = captchaTokenFrom(formData);
  if (captcha.error) return { error: captcha.error };
  // Where to land once the account exists: back to an invitation, otherwise set up a workspace.
  const redirectTo = safeRedirect(formData.get("redirectTo") as string, "/onboarding");

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      captchaToken: captcha.token,
      data: {
        full_name: fullName.trim(),
      },
      emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/auth/callback?next=${encodeURIComponent(redirectTo)}`,
    },
  });

  if (error) {
    return { error: error.message };
  }

  // If Supabase has email confirmation enabled and session is not yet active:
  if (data.user && !data.session) {
    return {
      success: "Account created! Please check your email to verify your account before logging in.",
    };
  }

  revalidatePath("/", "layout");
  redirect(redirectTo);
}

export async function logout(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/login");
}

export async function createOrganizationAction(
  prevState: AuthActionResult | null,
  formData: FormData
): Promise<AuthActionResult> {
  const supabase = await createClient();

  const name = ((formData.get("name") as string) || "").trim().slice(0, 120);
  if (!name) return { error: "Please type your company or team name." };
  const teamSize = formData.get("teamSize");
  const kind = formData.get("kind");
  if (!isTeamSize(teamSize) || !isOrgKind(kind)) return { error: "Please answer both questions about how you will use it." };

  // The short name is made from the name. If it is taken or reserved, try again with a few extra characters.
  let orgId: string | null = null;
  for (let attempt = 0; attempt < 4 && !orgId; attempt++) {
    const slug = workspaceSlug(name, attempt ? crypto.randomUUID().slice(0, 4) : "");
    const { data, error } = await supabase.rpc("create_organization", { p_name: name, p_slug: slug, p_team_size: teamSize, p_kind: kind });
    if (!error) orgId = data;
    else if (!(error.code === "23505" || /unique|reserved/i.test(error.message))) return { error: error.message };
  }
  if (!orgId) return { error: "Could not create the workspace. Please try a slightly different name." };

  (await cookies()).set(ACTIVE_ORG_COOKIE, orgId, { sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
  redirect("/onboarding");
}

/** Sends the reset email. Supabase answers the same way for an address with no account, so nothing is revealed. */
export async function requestPasswordReset(prevState: AuthActionResult | null, formData: FormData): Promise<AuthActionResult> {
  const supabase = await createClient();
  const email = ((formData.get("email") as string) || "").trim();
  if (!email) return { error: "Enter your email address." };

  const captcha = captchaTokenFrom(formData);
  if (captcha.error) return { error: captcha.error };

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/auth/callback?next=/reset-password`,
    captchaToken: captcha.token,
  });

  if (error) {
    // Success is only reported once Supabase has accepted the request.
    createLogger({}).warn("password reset email not sent", { code: error.code, status: error.status });
    if (error.status === 429) return { error: "Too many emails were requested. Please wait a while and try again." };
    return { error: "We could not send the reset email. Please try again later, or contact your workspace admin." };
  }

  return { success: "sent" };
}

/** Sets a new password for the person who opened a reset link, then signs them out everywhere. */
export async function updatePassword(prevState: AuthActionResult | null, formData: FormData): Promise<AuthActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Your reset link has expired. Request a new one." };

  // Only a session that came from an emailed link may set a password without knowing the old one.
  if (!(await cameFromEmailLink(supabase))) return { error: "Open the reset link from your email to change your password." };

  const password = (formData.get("password") as string) || "";
  const problem = passwordProblem(password, (formData.get("confirmPassword") as string) || "");
  if (problem) return { error: problem };

  // Supabase refuses a password change on an account with an authenticator until this session has passed it.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
    const code = ((formData.get("code") as string) || "").trim();
    if (!/^\d{6}$/.test(code)) return { error: "Enter the 6-digit code from your authenticator app." };
    const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
    const factor = factors?.totp.find((f) => f.status === "verified");
    if (listError || !factor) return { error: "We could not read your authenticator. Request a new reset link." };
    const { error: codeError } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (codeError) return { error: "That code is not right. Use the newest code from your app." };
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === "same_password") return { error: "Choose a password that is different from your old one." };
    return { error: error.message };
  }

  try {
    await audit({ userId: user.id }, "auth.password_changed", { type: "user", id: user.id });
  } catch (e) {
    createLogger({ user_id: user.id }).error("audit write failed", { error: e instanceof Error ? e.message : String(e) });
  }

  // Someone who had the old password may have connected an AI app with it.
  const { error: appsError } = await supabase.rpc("ai_apps_remove_mine", {});
  if (appsError) createLogger({ user_id: user.id }).error("AI apps were not removed after a password change", { error: appsError.message });

  // The password changed: every session, including this one, has to sign in again.
  const { error: signOutError } = await supabase.auth.signOut();
  if (signOutError) createLogger({ user_id: user.id }).error("sign-out after password change failed", { error: signOutError.message });

  // A redirect, not a message on the same page: that page needs the session we just ended.
  revalidatePath("/", "layout");
  redirect("/login?reset=done");
}

async function cameFromEmailLink(supabase: Awaited<ReturnType<typeof createClient>>): Promise<boolean> {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return isEmailLinkSession(data?.currentAuthenticationMethods);
}
