import { LegalPageLayout } from "@/components/public/LegalPageLayout";

export default function PrivacyPage() {
  return (
    <LegalPageLayout
      title="Privacy Policy"
      headings={[
        "Information We Collect",
        "How We Use Workspace Data",
        "Cookies & Analytics Preferences",
        "Data Sharing & Sub-processors",
        "Data Retention",
        "Your Privacy Rights",
        "Contact Information",
      ]}
    />
  );
}
