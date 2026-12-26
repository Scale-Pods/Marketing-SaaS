import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageLayout } from "@/components/public/LegalPageLayout";
import { CONTACT_EMAIL } from "@/components/public/contact";

export const metadata: Metadata = {
  title: "Refunds & Cancellation | ScalePods Growth OS",
  description: "How to cancel a ScalePods Growth OS plan, what happens afterwards and when a payment is refunded.",
};

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

// This page restates the billing section of the Terms: change the two together.
export default function RefundsPage() {
  return (
    <LegalPageLayout
      title="Refunds & Cancellation"
      updated="26 December 2026"
      sections={[
        {
          heading: "Cancelling your plan",
          body: (
            <>
              <p>
                The workspace owner can cancel at any time in <strong>Settings → Credits &amp; billing</strong>. The plan then runs to the end of the
                period already paid for, and nothing further is charged.
              </p>
              <p>
                After that the workspace becomes read-only. Nothing is deleted because a plan ended, and you can subscribe again whenever you like. To
                remove your data, see <Link href="/legal/data-deletion">Data deletion</Link>.
              </p>
            </>
          ),
        },
        {
          heading: "Refunds",
          body: (
            <>
              <p>Unless the law requires otherwise, fees already paid are not refunded.</p>
              <p>
                If you think you were charged in error, write to {mail} with the workspace name, the date and the amount, and we will look into it. An
                approved refund goes back to the same payment method.
              </p>
            </>
          ),
        },
        {
          heading: "If a payment fails",
          body: (
            <p>
              AI features pause while a payment is outstanding. If it is not settled within 7 days the workspace becomes read-only. Nothing is deleted.
            </p>
          ),
        },
        {
          heading: "Delivery",
          body: <p>Growth OS is an online service. Access starts as soon as the payment is confirmed; nothing is shipped.</p>,
        },
      ]}
    />
  );
}
