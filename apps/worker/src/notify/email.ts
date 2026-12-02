import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Anything that can deliver one email. Throws on failure; the caller records the reason. */
export interface EmailSender {
  send(message: OutgoingEmail): Promise<void>;
}

export interface NotificationEmailInput {
  type: string;
  title: string;
  body: string | null;
  /** A path inside the app (starts with "/"). Anything else is ignored. */
  link: string | null;
  orgName: string;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** One plain, safe email per notification. Customer text is escaped; the link must be a path inside our own app. */
export function renderNotificationEmail(n: NotificationEmailInput, appUrl: string | null): Pick<OutgoingEmail, "subject" | "text" | "html"> {
  const base = appUrl ? appUrl.replace(/\/+$/, "") : null;
  const open = base && n.link && n.link.startsWith("/") && !n.link.startsWith("//") ? `${base}${n.link}` : null;
  const manage = base ? `${base}/settings/notifications` : null;
  const subject = n.title.replace(/[\r\n]+/g, " ").slice(0, 200);

  const text = [
    n.title,
    n.body ? `\n${n.body}` : "",
    open ? `\nOpen it: ${open}` : "",
    `\nYou get this because of your notification settings in ${n.orgName}.${manage ? ` Change them: ${manage}` : ""}`,
  ]
    .filter(Boolean)
    .join("\n");

  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:560px">`,
    `<h2 style="font-size:18px;margin:0 0 12px">${escapeHtml(n.title)}</h2>`,
    n.body ? `<p style="margin:0 0 16px;white-space:pre-wrap">${escapeHtml(n.body)}</p>` : "",
    open ? `<p style="margin:0 0 20px"><a href="${escapeHtml(open)}" style="background:#4f46e5;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Open it</a></p>` : "",
    `<p style="margin:0;font-size:12px;color:#6b7280">You get this because of your notification settings in ${escapeHtml(n.orgName)}.${manage ? ` <a href="${escapeHtml(manage)}" style="color:#6b7280">Change them</a>.` : ""}</p>`,
    `</div>`,
  ]
    .filter(Boolean)
    .join("");

  return { subject, text, html };
}

type Env = Record<string, string | undefined>;

/**
 * Amazon SES, when the server has its settings. Returns null when it does not, so the caller can say so plainly
 * instead of pretending to send.
 */
export function sesSenderFromEnv(env: Env): EmailSender | null {
  const from = env.SES_FROM_ADDRESS;
  const region = env.SES_REGION || env.AWS_REGION;
  const accessKeyId = env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY;
  if (!from || !region || !accessKeyId || !secretAccessKey) return null;
  const client = new SESv2Client({ region, credentials: { accessKeyId, secretAccessKey } });
  return {
    async send(m) {
      await client.send(
        new SendEmailCommand({
          FromEmailAddress: from,
          Destination: { ToAddresses: [m.to] },
          ConfigurationSetName: env.SES_CONFIGURATION_SET || undefined,
          Content: {
            Simple: {
              Subject: { Data: m.subject, Charset: "UTF-8" },
              Body: { Text: { Data: m.text, Charset: "UTF-8" }, Html: { Data: m.html, Charset: "UTF-8" } },
            },
          },
        }),
      );
    },
  };
}

/** Sends nothing. Local and staging checks only (EMAIL_PROVIDER=fake); refused in production. */
export function emailSenderFromEnv(env: Env): EmailSender | null {
  if (env.EMAIL_PROVIDER === "fake") {
    if (env.NODE_ENV === "production") throw new Error("EMAIL_PROVIDER=fake is not allowed in production");
    return { async send() {} };
  }
  return sesSenderFromEnv(env);
}
