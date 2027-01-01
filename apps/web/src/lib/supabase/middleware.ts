import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@growth-os/db";

const PROTECTED = new Set([
  "ask", "dashboard", "files", "onboarding", "settings", "invite", "review", "notifications", "security", "analytics", "automations", "blog", "board", "calendar",
  "carousel-studio", "client", "clients", "content", "create", "intelligence", "leads", "manual", "projects", "publishing", "strategy", "studio", "task-rules", "trend-alerts", "trends", "video-studio", "workload", "workspace-unavailable",
]);

export async function updateSession(request: NextRequest) {
  const requestId = request.headers.get("x-request-id") || crypto.randomUUID();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  let supabaseResponse = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  supabaseResponse.headers.set("x-request-id", requestId);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    // If Supabase keys are not yet configured, allow request to proceed
    return supabaseResponse;
  }

  const supabase = createServerClient<Database>(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({
          request: {
            headers: requestHeaders,
          },
        });
        supabaseResponse.headers.set("x-request-id", requestId);
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  // IMPORTANT: Use getUser() for secure server verification, not getSession()
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;

  // Every screen behind a login. Each page checks again by itself; listing it here also brings people back to the page
  // they asked for once they have signed in.
  const isProtectedRoute = PROTECTED.has(pathname.split("/")[1] ?? "");

  const isAuthRoute = pathname === "/login" || pathname === "/login/code" || pathname === "/signup";

  if (!user && isProtectedRoute) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    // keep the query too, so an emailed link still opens its post after sign-in
    redirectUrl.search = "";
    redirectUrl.searchParams.set("redirect", pathname + request.nextUrl.search);
    return NextResponse.redirect(redirectUrl);
  }

  if (user && isAuthRoute) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/dashboard";
    return NextResponse.redirect(redirectUrl);
  }

  return supabaseResponse;
}
