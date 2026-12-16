import { AuthLayout } from "@/components/auth/AuthLayout";
import { ForgotPasswordForm } from "./ForgotPasswordForm";

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <AuthLayout>
      <ForgotPasswordForm linkFailed={error === "link"} />
    </AuthLayout>
  );
}
