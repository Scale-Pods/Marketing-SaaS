import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageLayout } from "@/components/public/LegalPageLayout";
import { CONTACT_EMAIL, LEGAL_UPDATED } from "@/components/public/contact";

export const metadata: Metadata = {
  title: "Terms of Service | ScalePods Growth OS",
  description: "The rules for using ScalePods Growth OS: accounts, billing and credits, your content, acceptable use, connected social platforms and liability.",
};

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function TermsPage() {
  return (
    <LegalPageLayout
      title="Terms of Service"
      updated={LEGAL_UPDATED}
      sections={[
        {
          heading: "Acceptance of Terms",
          body: (
            <>
              <p>
                These terms are an agreement between you and ScalePods LLP (“ScalePods”, “we”, “us”) for the use of ScalePods Growth OS (“Growth OS”), the
                marketing platform at marketing.scalepods.tech. By creating an account or using Growth OS you agree to these terms and to our{" "}
                <Link href="/legal/privacy">Privacy Policy</Link>. If you use Growth OS for a company, you confirm that you may bind that company, and “you”
                includes it. If you do not agree, do not use the service.
              </p>
            </>
          ),
        },
        {
          heading: "Workspace Accounts & Eligibility",
          body: (
            <ul>
              <li>You must be at least 18 and able to enter a binding contract.</li>
              <li>Each workspace has an owner. The owner invites teammates, sets their roles, and is responsible for everything done in the workspace.</li>
              <li>Give us accurate information and keep it current. Keep your password and sign-in methods private, and tell us at once if you think your account was accessed without your permission.</li>
              <li>You may not share one login between several people, or create accounts to get around a limit, a suspension or a plan restriction.</li>
            </ul>
          ),
        },
        {
          heading: "Subscriptions, Credits & Billing",
          body: (
            <>
              <ul>
                <li>Growth OS is sold as a subscription plan. The plan sets your limits, for example the number of connected channels and team members, and your monthly allowance of AI credits.</li>
                <li>AI features use credits. We show an estimate before an action that spends credits, and the actual use afterwards. Credits have no cash value and cannot be transferred or redeemed for money.</li>
                <li>Plans renew automatically until cancelled. You can cancel at any time in your workspace billing settings, and the plan then runs to the end of the period you have paid for.</li>
                <li>Payments are handled by our payment provider (Razorpay). Prices are shown before you pay and may exclude taxes, which we add where the law requires.</li>
                <li>Unless the law requires otherwise, fees already paid are not refunded. If you think you were charged in error, write to {mail} and we will look into it.</li>
                <li>We may change prices or plan limits with notice to the workspace owner. A change applies from your next renewal.</li>
              </ul>
            </>
          ),
        },
        {
          heading: "Customer Content & Intellectual Property",
          body: (
            <>
              <p>
                <strong>Your content.</strong> Brand details, text, images, videos, files, comments and other material you put into Growth OS, or create with it,
                stay yours. You give us a limited licence to host, copy, process and display that content only so we can run the service for you, including
                sending it to the AI providers and social platforms you choose to use. We do not sell your content and we do not use it to train our own models.
              </p>
              <p>
                <strong>Your responsibility.</strong> You promise that you own or have the rights to your content and to the brand, names and images in it, and
                that using it in Growth OS and publishing it on your channels does not break anyone’s rights or the law.
              </p>
              <p>
                <strong>Our service.</strong> Growth OS, its software, design and trademarks belong to ScalePods and its licensors. We give you a
                non-exclusive, non-transferable right to use it while your subscription is active. You may not copy it, resell it, or try to reverse-engineer it.
              </p>
              <p>
                <strong>AI output.</strong> AI-generated text, images and video can be wrong, similar to other people’s work, or unsuitable. You are responsible
                for reviewing it before it is published. As between you and us, you may use the output for your business, but we cannot promise that it is
                unique or that it can be protected by copyright.
              </p>
            </>
          ),
        },
        {
          heading: "Acceptable Use",
          body: (
            <>
              <p>You agree not to use Growth OS to:</p>
              <ul>
                <li>break the law, or publish anything that is unlawful, defamatory, hateful, sexually explicit, deceptive or that infringes someone’s rights;</li>
                <li>send spam, run fake or purchased engagement, or impersonate a person or business;</li>
                <li>publish to accounts you do not own or have permission to manage;</li>
                <li>collect or use people’s personal data without a lawful basis, including messaging people who have not agreed to be contacted;</li>
                <li>upload malware, probe or attack the service, bypass limits or security, or overload it with automated requests;</li>
                <li>use AI features to create content that platform rules or the law forbid, for example sexual content involving minors or deepfakes meant to deceive;</li>
                <li>resell access to Growth OS or use it to build a competing product.</li>
              </ul>
              <p>
                We may remove content, pause publishing or suspend a workspace that breaks these rules or puts others at risk. Where we can, we will tell
                you why.
              </p>
            </>
          ),
        },
        {
          heading: "Third-Party Social Platforms",
          body: (
            <>
              <p>
                Growth OS publishes to, and reads data from, accounts you connect on platforms such as Facebook, Instagram, LinkedIn, YouTube and X. These
                platforms are not ours. Your use of them is covered by their own terms and policies, and you must follow them when you use Growth OS.
              </p>
              <ul>
                <li>
                  <strong>YouTube.</strong> When you connect a YouTube channel you also agree to be bound by the{" "}
                  <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube Terms of Service</a>, and Google’s handling of
                  your data is described in the{" "}
                  <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google Privacy Policy</a>. You can withdraw
                  Growth OS’s access to your Google account at any time in your{" "}
                  <a href="https://security.google.com/settings/security/permissions" target="_blank" rel="noopener noreferrer">Google security settings</a>.
                </li>
                <li>
                  <strong>LinkedIn, Meta and others.</strong> You can also remove our access from the connected-apps settings of each platform, or by
                  disconnecting the channel in Growth OS under Settings → Channels.
                </li>
                <li>
                  Platforms set their own limits, review rules and outages, and can change or withdraw access at any time. A post can be delayed, rejected or
                  removed by a platform, and we are not responsible for that. We show the result of every publishing attempt, and we mark a post as published
                  only after the platform confirms it.
                </li>
              </ul>
            </>
          ),
        },
        {
          heading: "Service Availability",
          body: (
            <p>
              We work to keep Growth OS available, but we do not promise it will be uninterrupted or error-free. We may carry out maintenance and may change
              or retire features, giving notice for changes that materially reduce what you paid for. Parts of the service depend on providers we do not
              control, such as AI models and social platforms.
            </p>
          ),
        },
        {
          heading: "Limitation of Liability",
          body: (
            <>
              <p>
                Growth OS is provided “as is” and “as available”. To the extent the law allows, we do not give warranties of any kind beyond those that
                cannot be excluded, including any promise about results, reach, engagement or revenue.
              </p>
              <p>
                To the extent the law allows, we are not liable for indirect or consequential loss, loss of profit, revenue, goodwill or data, or for anything
                caused by a third-party platform or provider. Our total liability to you for all claims relating to the service is limited to the amount you
                paid us in the 12 months before the claim arose. Nothing in these terms limits liability that cannot be limited by law.
              </p>
              <p>
                You agree to cover us against claims brought by third parties because of content you published through Growth OS or because you broke these
                terms or someone’s rights.
              </p>
            </>
          ),
        },
        {
          heading: "Termination & Changes",
          body: (
            <>
              <ul>
                <li>You can stop using Growth OS and close your workspace at any time. Ask for your data to be deleted as described on our <Link href="/legal/data-deletion">data deletion page</Link>.</li>
                <li>We may suspend or end your access if you break these terms, do not pay, or use the service in a way that harms others or the platform. We will give notice where the situation allows.</li>
                <li>When a workspace ends, the right to use Growth OS ends. Sections that by their nature should continue, such as those on intellectual property, liability and payment owed, continue.</li>
                <li>We may update these terms. For an important change we will tell workspace owners by email or in the application before it takes effect. Using Growth OS after that date means you accept the new terms. The date at the top shows when this page last changed.</li>
              </ul>
            </>
          ),
        },
        {
          heading: "Governing Law & Contact",
          body: (
            <>
              <p>
                These terms are governed by the laws of India. Disputes that we cannot settle by talking to each other are decided by the courts of India,
                except where the law of your country gives you the right to bring a claim elsewhere.
              </p>
              <p>
                Questions about these terms: {mail}. You can also reach us through the <Link href="/legal/contact">contact page</Link>.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
