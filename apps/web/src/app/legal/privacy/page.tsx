import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageLayout } from "@/components/public/LegalPageLayout";
import { CONTACT_EMAIL, LEGAL_UPDATED } from "@/components/public/contact";

export const metadata: Metadata = {
  title: "Privacy Policy | ScalePods Growth OS",
  description: "What ScalePods Growth OS collects, why, who we share it with, how long we keep it, and how to delete it.",
};

const mail = (
  <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
);

export default function PrivacyPage() {
  return (
    <LegalPageLayout
      title="Privacy Policy"
      updated={LEGAL_UPDATED}
      sections={[
        {
          heading: "Who we are",
          body: (
            <>
              <p>
                ScalePods Growth OS (“Growth OS”) is a marketing platform at marketing.scalepods.tech, run by ScalePods LLP (“ScalePods”, “we”, “us”).
                Businesses and agencies use it to plan, create, review, publish and measure social media content, and to follow up on comments on their
                posts. This policy explains what personal information we handle, why, and the choices you have. It covers our website and the Growth OS
                application.
              </p>
              <p>
                When you use Growth OS for your own business, you decide what goes into your workspace, and we handle that data on your behalf. For people
                whose information a customer puts into Growth OS (for example, someone who comments on a customer’s Instagram post), the customer decides why
                the data is used and we process it only to provide the service.
              </p>
            </>
          ),
        },
        {
          heading: "Information we collect",
          body: (
            <>
              <ul>
                <li>
                  <strong>Account details.</strong> Your name, work email and password. Passwords are handled by our sign-in provider and stored only as a
                  secure hash; we never see them in plain text. If you sign in with Google, Google gives us your name, email address and profile picture, and no
                  password.
                </li>
                <li>
                  <strong>Workspace content.</strong> Brand details you enter (name, logo, colours, tone of voice, approved facts), strategies, drafts, posts,
                  comments and approvals from your team, and files you upload.
                </li>
                <li>
                  <strong>Clients of a workspace.</strong> If a workspace invites you to see its work, we hold your name, email address, comments, requests and
                  approvals for that workspace. You see only what it chooses to share with you.
                </li>
                <li>
                  <strong>Connected social accounts.</strong> When you connect a Facebook, Instagram, LinkedIn, YouTube or other channel, we receive the
                  account’s name, ID, profile picture and connection status, and permission to publish on your behalf. We do not receive or store your social
                  media passwords.
                </li>
                <li>
                  <strong>Data from your channels.</strong> Details of posts published through Growth OS and how they perform (for example reach, likes and
                  comment counts). For Instagram posts published through Growth OS, we also receive the comments, including the commenter’s public name
                  or ID and comment text, when you ask us to read them or while a comment-to-message automation is switched on. We keep these as a lead
                  list, with whether a message was sent and the result.
                </li>
                <li>
                  <strong>Help assistant.</strong> The questions you type, the answers, and the messages you send to our team. To answer, your question and a
                  short summary of your workspace’s status (plan, credits, connected channels and recent error messages) are sent to OpenAI.
                </li>
                <li>
                  <strong>Ask AI.</strong> Your chats, the files you attach and the answers. Your chats are visible only to you. To answer, your question,
                  attached files and the workspace records looked up (only ones you can open yourself) are sent to the company whose model you chose:
                  Anthropic, OpenAI or Google. OpenAI also checks each question and answer for harmful content.
                </li>
                <li>
                  <strong>AI apps you connect.</strong> If you connect another AI app, such as Claude, we keep its name, what you allowed it to do and when
                  it was last used. What you ask it to read or prepare in Growth OS (only what you can open yourself) is sent to the company behind that app,
                  under your own agreement with it. You can remove the app at any time in Settings.
                </li>
                <li>
                  <strong>Reports and strategies.</strong> To write an Intelligence report or a strategy, your business profile, the text of your website and
                  public social pages, your competitors’ names and the trends you picked are sent to the company whose AI you chose for it: Anthropic,
                  OpenAI or Google. Each report and strategy shows which AI wrote it.
                </li>
                <li>
                  <strong>Billing details.</strong> Your plan, invoices and payment status. Card details are entered with and held by our payment provider;
                  we do not store card numbers.
                </li>
                <li>
                  <strong>Usage and security records.</strong> Actions in your workspace (an audit log), AI credit usage, background job results, IP address,
                  browser type and error logs, so we can run the service, prevent abuse and help you when something goes wrong.
                </li>
                <li>
                  <strong>Cookies.</strong> We use essential cookies to keep you signed in and to protect forms. Optional analytics cookies are off unless you
                  accept them in the cookie notice.
                </li>
              </ul>
            </>
          ),
        },
        {
          heading: "How we use information",
          body: (
            <>
              <ul>
                <li>To create your account and provide the features you use: planning, AI-assisted writing and design, review, scheduling and publishing, analytics and lead follow-up.</li>
                <li>To send service messages such as sign-in links, password resets, approvals, publishing results and billing notices.</li>
                <li>To keep the service secure, prevent abuse, fix problems and meet legal obligations.</li>
                <li>To improve Growth OS, using usage information that does not identify you.</li>
              </ul>
              <p>
                <strong>Information from Meta (Facebook and Instagram).</strong> We use it only to give you the features you asked for: publishing, showing
                performance, and running the comment automations you set up. We do not sell it, we do not use it to build advertising profiles, we do not
                share it with data brokers, and we do not use it for anything unrelated to the service.
              </p>
              <p>
                <strong>Information from Google and YouTube.</strong> When you connect a YouTube channel we receive the channel’s name, ID and picture, and
                permission to upload videos and to read the channel’s video statistics and comments. We use this only to publish the videos you choose, to
                show you how they perform, and to show you comments so you can follow up. Growth OS’s use and transfer to any other app of information received
                from Google APIs will adhere to the{" "}
                <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">
                  Google API Services User Data Policy
                </a>
                , including the Limited Use requirements. In plain words: we use Google user data only to provide and improve the features you can see in
                Growth OS; we do not transfer it to others except to provide those features, to keep the service secure, to comply with the law, or as part of
                a merger or sale of our business; we do not use it for advertising, including retargeting or interest-based ads; we do not sell it; and our
                staff do not read it unless you ask us to, it is needed to investigate abuse or a security problem, or the law requires it. You can remove
                Growth OS’s access at any time in your{" "}
                <a href="https://security.google.com/settings/security/permissions" target="_blank" rel="noopener noreferrer">Google security settings</a> or by
                disconnecting the channel in Growth OS. Google’s own handling of your data is described in the{" "}
                <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google Privacy Policy</a>.
              </p>
              <p>
                <strong>AI.</strong> When you use an AI feature, the instructions, brand details and any text or images you provide for that request are sent
                to our AI providers to produce the result. We do not sell your content and we do not use your workspace content to train our own models.
              </p>
            </>
          ),
        },
        {
          heading: "Who we share information with",
          body: (
            <>
              <p>We do not sell personal information. We share it only with companies that help us run Growth OS (our sub-processors), and only as needed:</p>
              <ul>
                <li><strong>Supabase</strong>: database and sign-in. Our database is hosted in Mumbai, India.</li>
                <li><strong>Vercel</strong>: hosts the website and application.</li>
                <li><strong>Railway</strong>: runs our background worker for publishing and AI jobs.</li>
                <li><strong>Cloudflare</strong>: stores uploaded files and runs the bot check on sign-in and sign-up forms.</li>
                <li><strong>OpenAI and Google</strong>: AI text, image and video generation.</li>
                <li><strong>Anthropic</strong>: answers in Ask AI, and writes Intelligence reports and strategies, when Claude is chosen.</li>
                <li><strong>Razorpay</strong>: subscription payments.</li>
                <li><strong>Amazon Web Services (SES)</strong>: sending email.</li>
                <li><strong>The social platforms you connect</strong> (Meta, LinkedIn, YouTube and others): we talk to each platform directly, through its official interface, to publish for you and read performance and comments. We do not use a third-party publishing service.</li>
              </ul>
              <p>
                The current list is on our <Link href="/legal/sub-processors">sub-processors page</Link>. Your teammates in the same workspace can see what the
                workspace’s roles allow them to see. We may also disclose information when the law requires it, or to protect people and the service.
              </p>
            </>
          ),
        },
        {
          heading: "How we protect it",
          body: (
            <p>
              Data is encrypted in transit. Every workspace is separated from every other at the database level, so one customer cannot read another’s data.
              Access inside a workspace follows roles and permissions that the owner controls, important actions are recorded in an audit log, and two-factor
              sign-in is available. No system is perfectly secure, so if we learn of a breach that affects you we will tell you as the law requires.
            </p>
          ),
        },
        {
          heading: "How long we keep it",
          body: (
            <ul>
              <li>Workspace data is kept while your account is active.</li>
              <li>When you ask us to delete a workspace or your data, we delete it within 30 days. Copies in backups are removed as the backups expire.</li>
              <li>Help assistant conversations and messages to our team are kept for 90 days.</li>
              <li>Ask AI chats are kept until you delete them or the workspace is deleted.</li>
              <li>Lead records (who commented, and any message sent to them) are kept for up to 12 months.</li>
              <li>We keep invoices and payment records for as long as tax and accounting law requires, and a short security log without workspace content.</li>
            </ul>
          ),
        },
        {
          heading: "Your choices and rights",
          body: (
            <>
              <p>
                You can see and edit most of your information in the application, and you can ask us for a copy of your data or to delete it. Depending on
                where you live (for example under India’s Digital Personal Data Protection Act, the EU and UK GDPR, or US state privacy laws) you may also have
                the right to access, correct, delete, restrict or object to the use of your data, and to complain to your data protection authority.
              </p>
              <p>
                To use any of these rights, or to delete data collected through a Facebook or Instagram connection, follow the steps on our{" "}
                <Link href="/legal/data-deletion">data deletion page</Link> or email {mail}. We reply within 30 days.
              </p>
            </>
          ),
        },
        {
          heading: "Children",
          body: <p>Growth OS is for businesses and is not intended for anyone under 18. We do not knowingly collect information from children.</p>,
        },
        {
          heading: "Changes to this policy",
          body: <p>If we make an important change we will tell workspace owners by email or in the application before it takes effect. The date at the top shows when this page last changed.</p>,
        },
        {
          heading: "Contact us",
          body: (
            <p>
              Questions about privacy, or requests about your data: {mail}. You can also reach us through the <Link href="/legal/contact">contact page</Link>.
            </p>
          ),
        },
      ]}
    />
  );
}
