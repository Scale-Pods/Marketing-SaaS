import { LegalPageLayout } from "@/components/public/LegalPageLayout";

export default function TermsPage() {
  return (
    <LegalPageLayout
      title="Terms of Service"
      headings={[
        "Acceptance of Terms",
        "Workspace Accounts & Eligibility",
        "Subscriptions, Credits & Billing",
        "Customer Content & Intellectual Property",
        "Acceptable Use",
        "Third-Party Social Platforms",
        "Limitation of Liability",
        "Termination & Changes",
      ]}
    />
  );
}
