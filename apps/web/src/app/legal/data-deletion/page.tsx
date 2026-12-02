import { LegalPageLayout } from "@/components/public/LegalPageLayout";

export default function DataDeletionPage() {
  return (
    <LegalPageLayout
      title="Data Deletion"
      headings={[
        "Exporting Your Workspace Data",
        "Requesting Workspace Deletion",
        "30-Day Grace Period",
        "Permanent Erasure of Media & Backups",
        "Social Platform Data Deletion Requests",
      ]}
    />
  );
}
