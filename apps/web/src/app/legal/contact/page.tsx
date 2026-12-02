import { LegalPageLayout } from "@/components/public/LegalPageLayout";

export default function ContactPage() {
  return (
    <LegalPageLayout
      title="Contact"
      headings={[
        "General Support",
        "Privacy & Data Requests",
        "Security & Vulnerability Reports",
        "Billing & Enterprise Inquiries",
        "Company Address",
      ]}
    />
  );
}
