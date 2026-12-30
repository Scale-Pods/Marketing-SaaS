import { Suspense } from "react";
import type { Metadata } from "next";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { CodeLoginForm } from "./CodeLoginForm";

export const metadata: Metadata = { title: "Sign in with a code | ScalePods Growth OS" };

export default function CodeLoginPage() {
  return (
    <AuthLayout>
      <Suspense fallback={<div className="w-full max-w-sm text-center text-sm text-muted-foreground">Loading...</div>}>
        <CodeLoginForm />
      </Suspense>
    </AuthLayout>
  );
}
