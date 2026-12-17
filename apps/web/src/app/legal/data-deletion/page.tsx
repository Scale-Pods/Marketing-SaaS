import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageLayout } from "@/components/public/LegalPageLayout";
import { CONTACT_EMAIL, LEGAL_UPDATED } from "@/components/public/contact";

export const metadata: Metadata = {
  title: "Data Deletion | ScalePods Growth OS",
  description: "How to delete your ScalePods Growth OS data, including data collected through a Facebook or Instagram connection.",
};

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function DataDeletionPage() {
  return (
    <LegalPageLayout
      title="Data Deletion"
      updated={LEGAL_UPDATED}
      sections={[
        {
          heading: "How to ask us to delete your data",
          body: (
            <>
              <p>
                You can have your ScalePods Growth OS data deleted at any time, including information we received through a Facebook or Instagram (Meta)
                connection. Send an email to {mail} with the subject <strong>Data deletion request</strong> and tell us:
              </p>
              <ul>
                <li>the email address you use for Growth OS (we reply only to that address, to make sure it is really you);</li>
                <li>the name of the workspace, if you know it, and whether you want the whole workspace deleted or only the data from one connected account;</li>
                <li>the Facebook or Instagram account name or ID, if the request is about data collected through a connected account;</li>
                <li>
                  or, if you are not a customer but someone whose comment or message reached a Growth OS customer through Instagram, the Instagram username
                  you used and the post or account it concerned.
                </li>
              </ul>
              <p>
                We confirm your request by email, delete the data, and write to you again when it is done. We complete requests within 30 days. If you want a
                copy of your data first, ask for an export in the same email.
              </p>
            </>
          ),
        },
        {
          heading: "Stop Growth OS accessing your Facebook or Instagram account",
          body: (
            <>
              <p>
                You can end our access yourself at any time, without waiting for us. This stops us reading or publishing to the account, but it does not by
                itself delete what we already collected, so also send the email above if you want that deleted.
              </p>
              <ol>
                <li>On Facebook open <strong>Settings and privacy, then Settings, then Apps and Websites</strong>. On Instagram open <strong>Settings, then Apps and Websites</strong>.</li>
                <li>Find <strong>Growth OS</strong> (or the name of our publishing provider) in the list of active apps and choose <strong>Remove</strong>.</li>
              </ol>
            </>
          ),
        },
        {
          heading: "What we delete",
          body: (
            <p>
              For a workspace: its brands, content, posts, uploaded files, connected-account records, analytics, comment and lead records, and member records.
              For a single connected account: the account details, post performance, comments and lead records we collected through it. For a person who
              commented on a customer’s post: the comment text, username and lead record we hold about them. Copies in backups are removed as the backups
              expire.
            </p>
          ),
        },
        {
          heading: "What we may keep",
          body: (
            <p>
              We may keep what the law requires, such as invoices and payment records for tax and accounting, and a short security log that does not contain
              workspace content, for as long as the law or fraud prevention needs.
            </p>
          ),
        },
        {
          heading: "Questions",
          body: (
            <p>
              Write to {mail} or see our <Link href="/legal/privacy">Privacy Policy</Link> and <Link href="/legal/contact">contact page</Link>.
            </p>
          ),
        },
      ]}
    />
  );
}
