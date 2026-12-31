import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageLayout } from "@/components/public/LegalPageLayout";
import { CONTACT_EMAIL, LEGAL_UPDATED } from "@/components/public/contact";

export const metadata: Metadata = {
  title: "Sub-processors | ScalePods Growth OS",
  description: "The companies that help ScalePods Growth OS run the service, what each one does, what data it handles and where.",
};

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function SubProcessorsPage() {
  return (
    <LegalPageLayout
      title="Sub-processors"
      updated={LEGAL_UPDATED}
      sections={[
        {
          heading: "Cloud Infrastructure & Hosting",
          body: (
            <>
              <p>
                A sub-processor is a company we use to run ScalePods Growth OS and that may handle personal information on our behalf. We choose them
                carefully and bind them to protect that information. Everything below is also described in our <Link href="/legal/privacy">Privacy Policy</Link>.
              </p>
              <ul>
                <li>
                  <strong>Vercel</strong>: hosts the website and the application. Handles the pages and requests you send while using Growth OS. Our
                  functions run in Mumbai, India.
                </li>
                <li>
                  <strong>Railway</strong>: runs our background worker, which publishes posts, runs AI jobs and collects performance data. Handles the
                  content and identifiers a job needs. Runs in Singapore.
                </li>
              </ul>
            </>
          ),
        },
        {
          heading: "Database & Authentication",
          body: (
            <ul>
              <li>
                <strong>Supabase</strong>: our database and sign-in service. Stores account details, workspace content, connected-channel records, billing
                status and audit logs, and holds the sign-in credentials for your connected social accounts in encrypted form. Hosted in Mumbai, India.
              </li>
            </ul>
          ),
        },
        {
          heading: "Object Storage & CDN",
          body: (
            <ul>
              <li>
                <strong>Cloudflare</strong>: stores the images, videos and files you upload or generate (R2 storage), delivers them, protects the site
                (DNS and firewall) and runs the bot check on sign-in and sign-up forms.
              </li>
            </ul>
          ),
        },
        {
          heading: "AI Model Providers",
          body: (
            <>
              <ul>
                <li>
                  <strong>Anthropic (Claude)</strong>: answers in Ask AI, and writes Intelligence reports and strategies, when Claude is chosen.
                  In Ask AI it receives the question, any files attached to it, and the workspace records looked up to answer it. For a report or a
                  strategy it receives the business profile, the text of the website and public social pages, competitors’ names and the trends picked. It keeps requests to its strongest models for up to 30 days.
                </li>
                <li>
                  <strong>OpenAI</strong>: generates text and images. Receives the instructions, brand details and any text or images you provide for that
                  request. It also answers the help assistant, and receives the question with a short summary of the workspace’s status. In Ask AI it answers when its model is chosen, and it safety-checks every Ask AI question and answer.
                </li>
                <li>
                  <strong>Google (Gemini)</strong>: generates text, images and video. Receives the same kind of request content.
                </li>
              </ul>
              <p>
                We send only what an AI request needs, we do not use your workspace content to train our own models, and these providers process requests
                in their own regions, mainly in the United States.
              </p>
            </>
          ),
        },
        {
          heading: "Transactional Email & Payments",
          body: (
            <ul>
              <li>
                <strong>Amazon Web Services (Simple Email Service)</strong>: sends our emails: sign-in links, password resets, approvals and billing
                notices. Receives the recipient’s email address and the message.
              </li>
              <li>
                <strong>Razorpay</strong>: takes subscription payments. Receives your billing details and payment information directly; we do not store
                card numbers.
              </li>
            </ul>
          ),
        },
        {
          heading: "Data Collection & Connected Platforms",
          body: (
            <>
              <ul>
                <li>
                  <strong>Apify</strong>: collects publicly available information for the Trends feature. Receives search terms and public pages we ask it
                  to look at, not your workspace content or customer data.
                </li>
                <li>
                  <strong>The social platforms you connect</strong>: Meta (Facebook and Instagram), LinkedIn, YouTube (Google) and others. We talk to each
                  one directly through its official interface, and only for the channels you choose to connect, to publish for you and to read performance
                  and comments. We do not use a third-party publishing service. Each platform handles your data under its own terms and privacy policy.
                </li>
              </ul>
            </>
          ),
        },
        {
          heading: "Updates to This List",
          body: (
            <>
              <p>
                When we add or replace a sub-processor that handles personal information, we update this page and tell workspace owners by email or in the
                application before the change takes effect, so you have time to object. To object, or to ask a question about this list, write to {mail}.
                The date at the top shows when this page last changed.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
