import { LegalPageLayout } from "@/components/public/LegalPageLayout";

export default function SecurityPage() {
  return (
    <LegalPageLayout
      title="Security"
      headings={[
        "Tenant Isolation & Row-Level Security",
        "Encryption in Transit and at Rest",
        "Authentication & Multi-Factor Access",
        "Private Media Storage & Signed URLs",
        "Audit Logging & Monitoring",
        "Reporting a Vulnerability",
      ]}
    />
  );
}
