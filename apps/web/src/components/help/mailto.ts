import { CONTACT_EMAIL } from "@/components/public/contact";

/** An email to our team, filled in. Email programs cut very long links, so the text is kept short. */
export function teamEmail(subject: string, body: string): string {
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.slice(0, 1500))}`;
}
