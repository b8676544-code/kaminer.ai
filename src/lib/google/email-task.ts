import { formatDate, isoToJerusalem } from "@/features/shared/format";

// פענוח מייל של "משימה חדשה" למשימה. פונקציות טהורות, בלי רשת.

export const TITLE_MAX = 120;
export const BODY_MAX = 5000;
const FALLBACK_TITLE = "משימה ממייל";

// חלק במבנה של הודעה ב-Gmail API (format=full)
export type GmailPart = {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPart[];
};

export type EmailTaskCategory = "business" | "personal";

// "הוספת משימה עסקית" / "הוספת משימה אישית" (נושא ההודעה בוירטואל מייל).
// מתקבל גם "משימה חדשה - עסקית", עם או בלי מקף או נקודתיים, רווחים כפולים ו-"Fwd:"
export function parseTaskSubject(subject: string | undefined): EmailTaskCategory | null {
  if (!subject) return null;
  const s = subject
    .replace(/^\s*((fw|fwd|re)\s*:\s*)+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const m = /^(?:הוספת משימה|משימה חדשה)\s*[-–—:]?\s*(עסקית|אישית)\.?$/.exec(s);
  if (!m) return null;
  return m[1] === "אישית" ? "personal" : "business";
}

export function headerValue(part: GmailPart, name: string): string | undefined {
  const lower = name.toLowerCase();
  return part.headers?.find((h) => h.name.toLowerCase() === lower)?.value;
}

// "וירטואל מייל <noreply@example.com>" → "noreply@example.com"
export function senderAddress(from: string | undefined): string | null {
  if (!from) return null;
  const angle = /<([^>]+)>/.exec(from);
  const address = (angle ? angle[1] : from).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(address) ? address : null;
}

// רשימת השולחים המורשים מ-TASK_EMAIL_SENDERS (מופרדים בפסיק או ברווח)
export function parseAllowedSenders(value: string | undefined): string[] {
  return [
    ...new Set(
      (value ?? "")
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[^\s@]+@[^\s@]+$/.test(s)),
    ),
  ];
}

function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function findPart(part: GmailPart, mimeType: string): GmailPart | null {
  if (part.mimeType === mimeType && part.body?.data && !part.body.attachmentId) return part;
  for (const child of part.parts ?? []) {
    const found = findPart(child, mimeType);
    if (found) return found;
  }
  return null;
}

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (whole, name: string) => {
      if (ENTITIES[name] !== undefined) return ENTITIES[name];
      if (/^#\d+$/.test(name)) return String.fromCodePoint(Number(name.slice(1)));
      return whole;
    });
}

// גוף המייל כטקסט: text/plain, ואם אין אז text/html בלי תגיות. קבצים מצורפים לא נקראים
export function extractBody(payload: GmailPart): string {
  const plain = findPart(payload, "text/plain");
  const html = plain ? null : findPart(payload, "text/html");
  const raw = plain ? decodeBase64Url(plain.body!.data!) : html ? htmlToText(decodeBase64Url(html.body!.data!)) : "";
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// החתימה שוירטואל מייל מוסיף בסוף כל הודעה: "נשלח באמצעות מערכת וירטואל-מייל | טלפון: …".
// ב-HTML יש גם סימון data-vmail-system-signature
const VMAIL_SIGNATURE = /^.*נשלח באמצעות מערכת וירטואל[-\s]?מייל.*$/m;

function findHtml(payload: GmailPart): string {
  const html = findPart(payload, "text/html");
  return html ? decodeBase64Url(html.body!.data!) : "";
}

// ההודעה נשלחה דרך וירטואל מייל (ולא סתם מייל מאותה כתובת)
export function isVirtualMailMessage(payload: GmailPart, body: string): boolean {
  return VMAIL_SIGNATURE.test(body) || findHtml(payload).includes("data-vmail-system-signature");
}

// הגוף בלי החתימה של וירטואל מייל ומה שאחריה
export function stripVirtualMailSignature(body: string): string {
  const match = VMAIL_SIGNATURE.exec(body);
  return (match ? body.slice(0, match.index) : body).trim();
}

// כותרת: השורה הראשונה שאינה ריקה. תיאור: כל הגוף, וציון שהמשימה נוצרה ממייל
export function emailToTask(body: string, receivedAt: string): { title: string; description: string } {
  const text = body.slice(0, BODY_MAX).trim();
  const firstLine = text.split("\n").find((l) => l.trim())?.trim() ?? "";
  const title =
    firstLine.length > TITLE_MAX ? `${firstLine.slice(0, TITLE_MAX - 1).trimEnd()}…` : firstLine || FALLBACK_TITLE;
  const { time } = isoToJerusalem(receivedAt);
  const footer = `נוצרה ממייל, ${formatDate(receivedAt)} ${time}`;
  return { title, description: text ? `${text}\n\n${footer}` : footer };
}
