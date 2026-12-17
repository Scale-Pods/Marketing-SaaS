import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageLayout } from "@/components/public/LegalPageLayout";
import { CONTACT_EMAIL, LEGAL_UPDATED } from "@/components/public/contact";

export const metadata: Metadata = {
  title: "Contact | ScalePods Growth OS",
  description: "How to reach ScalePods Growth OS for support, privacy requests and security reports.",
};

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function ContactPage() {
  return (
    <LegalPageLayout
      title="Contact"
      updated={LEGAL_UPDATED}
      sections={[
        { heading: "Support and general questions", body: <p>Email {mail}. Tell us your workspace name and what you were trying to do. You can also use the <Link href="/help">Help page</Link> and the <Link href="/manual">User Manual</Link>.</p> },
        { heading: "Privacy and data requests", body: <p>To access, export, correct or delete your data, email {mail} or follow the steps on the <Link href="/legal/data-deletion">data deletion page</Link>. We reply within 30 days.</p> },
        { heading: "Security reports", body: <p>If you found a security problem, email {mail} with the subject <strong>Security report</strong> and enough detail for us to reproduce it. Please do not access other people’s data while testing.</p> },
        { heading: "Billing and larger teams", body: <p>For invoices, plan changes or an enterprise plan, email {mail} from the address on your account.</p> },
      ]}
    />
  );
}
