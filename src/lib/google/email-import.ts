import "server-only";

import type { createAdminClient } from "@/lib/supabase/admin";
import { GoogleApiError } from "./calendar";
import {
  emailToTask,
  extractBody,
  headerValue,
  isVirtualMailMessage,
  parseAllowedSenders,
  parseTaskSubject,
  senderAddress,
  stripVirtualMailSignature,
} from "./email-task";
import { getMessage, searchMessageIds } from "./gmail";

// משימות ממייל: הודעות מוירטואל מייל (חתימת המערכת), מהשולחים ב-TASK_EMAIL_SENDERS,
// עם הנושא "הוספת משימה עסקית / אישית".
// רץ בתוך הסנכרון (service role, ולכן כל שאילתה מסוננת לפי owner_id). כל מייל נקלט פעם אחת
// (email_task_imports), כולל מיילים שנבדקו ולא התאימו.

type Admin = ReturnType<typeof createAdminClient>;

const FIRST_RUN_DAYS = 2;
// חפיפה בין בדיקות, למקרה שמייל נכנס לאינדקס של Gmail באיחור
const OVERLAP_MS = 24 * 3_600_000;

export function emailTasksConfigured(): boolean {
  return parseAllowedSenders(process.env.TASK_EMAIL_SENDERS).length > 0;
}

export function gmailSearchQuery(senders: string[], since: Date): string {
  return `from:(${senders.join(" OR ")}) subject:(משימה) after:${Math.floor(since.getTime() / 1000)}`;
}

function emailErrorMessage(e: unknown): string {
  if (e instanceof GoogleApiError) {
    if (e.status === 403 && /insufficient/i.test(e.message)) {
      return "אין הרשאה לקרוא מייל. יש לחבר מחדש את Google בהגדרות ולאשר קריאת מייל.";
    }
    if (e.status === 403 && /not been used|disabled/i.test(e.message)) {
      return "Gmail API לא מופעל בפרויקט ב-Google Cloud.";
    }
    return `שגיאה מ-Gmail (${e.status}): ${e.message}`;
  }
  return "בדיקת המייל נכשלה. ננסה שוב בסנכרון הבא.";
}

// מחזיר כמה משימות נוצרו. שגיאה לא מפילה את סנכרון היומן: היא נשמרת ב-email_error
export async function importEmailTasks(
  admin: Admin,
  userId: string,
  accessToken: string,
  lastCheckedAt: string | null,
): Promise<number> {
  const senders = parseAllowedSenders(process.env.TASK_EMAIL_SENDERS);
  if (senders.length === 0) return 0;

  const startedAt = new Date();
  try {
    const since = lastCheckedAt
      ? new Date(new Date(lastCheckedAt).getTime() - OVERLAP_MS)
      : new Date(startedAt.getTime() - FIRST_RUN_DAYS * 86_400_000);
    const ids = await searchMessageIds(accessToken, gmailSearchQuery(senders, since));

    let created = 0;
    if (ids.length > 0) {
      const { data: seen, error } = await admin
        .from("email_task_imports")
        .select("gmail_message_id")
        .eq("owner_id", userId)
        .in("gmail_message_id", ids);
      if (error) throw error;
      const seenIds = new Set(seen.map((r) => r.gmail_message_id));

      // מהישן לחדש, כדי שהמשימות ייווצרו בסדר שהמיילים הגיעו
      for (const id of ids.filter((x) => !seenIds.has(x)).reverse()) {
        if (await importOne(admin, userId, accessToken, id, senders)) created++;
      }
    }

    await admin
      .from("calendar_connections")
      .update({ email_checked_at: startedAt.toISOString(), email_error: null })
      .eq("user_id", userId);
    return created;
  } catch (e) {
    console.error("[email-tasks]", userId, e);
    await admin.from("calendar_connections").update({ email_error: emailErrorMessage(e) }).eq("user_id", userId);
    return 0;
  }
}

async function importOne(
  admin: Admin,
  userId: string,
  accessToken: string,
  messageId: string,
  senders: string[],
): Promise<boolean> {
  const message = await getMessage(accessToken, messageId);
  const receivedAt = new Date(Number(message.internalDate ?? Date.now())).toISOString();

  // תפיסה: אם השורה כבר קיימת (סנכרון מקביל), מדלגים
  const { data: claim, error: claimError } = await admin
    .from("email_task_imports")
    .upsert(
      { owner_id: userId, gmail_message_id: messageId, received_at: receivedAt },
      { onConflict: "owner_id,gmail_message_id", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claim) return false;

  // החיפוש ב-Gmail רחב. כאן בודקים בדיוק: השולח, הנושא, והחתימה של וירטואל מייל
  const from = senderAddress(headerValue(message.payload, "From"));
  const category = parseTaskSubject(headerValue(message.payload, "Subject"));
  if (!from || !senders.includes(from) || !category) return false;
  const body = extractBody(message.payload);
  if (!isVirtualMailMessage(message.payload, body)) return false;

  const { title, description } = emailToTask(stripVirtualMailSignature(body), receivedAt);
  const { data: task, error: taskError } = await admin
    .from("tasks")
    .insert({ owner_id: userId, created_by: userId, title, description, category })
    .select("id")
    .single();
  if (taskError) {
    // משחררים את התפיסה, כדי שהמייל ייקלט בסנכרון הבא
    await admin.from("email_task_imports").delete().eq("id", claim.id);
    throw taskError;
  }
  await admin.from("email_task_imports").update({ task_id: task.id }).eq("id", claim.id);
  return true;
}
