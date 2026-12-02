import { LegalPageLayout } from "@/components/public/LegalPageLayout";

export default function SubProcessorsPage() {
  return (
    <LegalPageLayout
      title="Sub-processors"
      headings={[
        "Cloud Infrastructure & Hosting",
        "Database & Authentication",
        "Object Storage & CDN",
        "AI Model Providers",
        "Transactional Email & Payments",
        "Updates to This List",
      ]}
    />
  );
}
