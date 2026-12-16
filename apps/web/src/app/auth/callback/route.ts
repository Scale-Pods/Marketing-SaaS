import { NextResponse } from "next/server";
import { safeRedirect } from "@/lib/safe-redirect";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = safeRedirect(searchParams.get("next"));

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  // A reset link that cannot be used goes back to where a new one can be requested.
  if (next.startsWith("/reset-password")) return NextResponse.redirect(`${origin}/forgot-password?error=link`);

  // Return the user to an error page or login with error
  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}
