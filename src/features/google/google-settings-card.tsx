import { AlertTriangleIcon, CalendarCheckIcon, MailIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, isoToJerusalem } from "@/features/shared/format";
import { getCurrentUser } from "@/lib/auth";
import { DisconnectButton, SelectCalendarForm } from "./google-forms";
import {
  countEmailTasks,
  emailTasksConfigured,
  getGoogleConnection,
  googleConfigured,
  listGoogleCalendars,
  type GoogleConnection,
} from "./queries";
import { SyncNowButton } from "./sync-now-button";

const RESULT_MESSAGES: Record<string, { text: string; error?: boolean }> = {
  connected: { text: "החשבון חובר. נשאר לבחור יומן." },
  reconnected: { text: "החשבון חובר מחדש. היומן שנבחר נשמר." },
  denied: { text: "החיבור בוטל במסך של Google.", error: true },
  invalid_state: { text: "החיבור נכשל בבדיקת אבטחה. אפשר לנסות שוב.", error: true },
  no_refresh_token: { text: "Google לא החזיר הרשאה קבועה. אפשר לנסות שוב.", error: true },
  not_configured: { text: "חסרים משתני הסביבה של Google ב-.env.", error: true },
  error: { text: "החיבור ל-Google נכשל. אפשר לנסות שוב.", error: true },
};

function formatDateTime(iso: string | null) {
  if (!iso) return "—";
  return `${formatDate(iso)} ${isoToJerusalem(iso).time}`;
}

export async function GoogleSettingsCard({ result }: { result?: string }) {
  const [user, connection] = await Promise.all([getCurrentUser(), getGoogleConnection()]);
  const configured = googleConfigured();
  const message = result ? RESULT_MESSAGES[result] : undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarCheckIcon className="size-5" aria-hidden />
          Google Calendar
        </CardTitle>
        <CardDescription>
          סנכרון דו־כיווני של פגישות. שיוך ללקוח ולמשימה נשמר רק במערכת ולא נשלח ל-Google.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {message && (
          <p role={message.error ? "alert" : "status"} className={message.error ? "text-destructive text-sm" : "text-sm"}>
            {message.text}
          </p>
        )}

        {!connection ? (
          <div className="grid gap-2">
            {configured ? (
              <div>
                {/* ניווט מלא (לא Link): ה-route מפנה לדומיין של Google */}
                <Button asChild>
                  <a href="/api/google/oauth">חבר את Google Calendar</a>
                </Button>
              </div>
            ) : (
              <>
                <div>
                  <Button disabled>חבר את Google Calendar</Button>
                </div>
                <p className="text-muted-foreground text-sm">
                  כדי לחבר, יש למלא ב-.env את GOOGLE_CLIENT_ID, ‏GOOGLE_CLIENT_SECRET ו-GOOGLE_TOKEN_ENCRYPTION_KEY
                  ולהפעיל מחדש את שרת הפיתוח.
                </p>
              </>
            )}
          </div>
        ) : !connection.calendar_selected_at ? (
          <CalendarPicker userId={user.id} email={connection.google_email} />
        ) : (
          <div className="grid gap-3">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">חשבון</dt>
              <dd>{connection.google_email ?? "—"}</dd>
              <dt className="text-muted-foreground">יומן</dt>
              <dd>{connection.calendar_name ?? connection.calendar_id}</dd>
              <dt className="text-muted-foreground">סנכרון אחרון</dt>
              <dd>{formatDateTime(connection.last_synced_at)}</dd>
            </dl>
            {connection.last_sync_error && <SyncErrorBanner error={connection.last_sync_error} />}
            <EmailTasksStatus connection={connection} />
            <div className="flex flex-wrap gap-2">
              <SyncNowButton />
              <DisconnectButton />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// משימות ממייל: הודעות מוירטואל מייל עם הנושא "הוספת משימה עסקית / אישית"
async function EmailTasksStatus({ connection }: { connection: GoogleConnection }) {
  const configured = emailTasksConfigured();
  const count = configured ? await countEmailTasks() : 0;
  return (
    <div className="grid gap-2 rounded-lg border p-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <MailIcon className="size-4" aria-hidden />
        משימות ממייל
      </p>
      {!configured ? (
        <p className="text-muted-foreground">
          כבוי. כדי להפעיל, יש להוסיף ל-.env את TASK_EMAIL_SENDERS עם הכתובת שוירטואל מייל שולח ממנה, ולהפעיל מחדש את
          המערכת.
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">
            הודעה מוירטואל מייל עם הנושא &quot;הוספת משימה עסקית&quot; או &quot;הוספת משימה אישית&quot; הופכת למשימה בכל סנכרון.
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">בדיקה אחרונה</dt>
            <dd>{formatDateTime(connection.email_checked_at)}</dd>
            <dt className="text-muted-foreground">נוצרו</dt>
            <dd>{count} משימות</dd>
          </dl>
          {connection.email_error && (
            <>
              <SyncErrorBanner error={connection.email_error} />
              <div>
                {/* חיבור מחדש לאותו חשבון שומר את היומן שנבחר */}
                <Button asChild variant="outline" size="sm">
                  <a href="/api/google/oauth">חיבור מחדש ל-Google</a>
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

async function CalendarPicker({ userId, email }: { userId: string; email: string | null }) {
  const res = await listGoogleCalendars(userId);
  return (
    <div className="grid gap-3">
      <p className="text-sm">מחובר לחשבון {email ?? "Google"}.</p>
      {"error" in res ? (
        <SyncErrorBanner error={res.error} />
      ) : res.calendars.length === 0 ? (
        <p className="text-sm">לא נמצאו יומנים עם הרשאת כתיבה בחשבון.</p>
      ) : (
        <SelectCalendarForm calendars={res.calendars} />
      )}
      <div>
        <DisconnectButton />
      </div>
    </div>
  );
}

export function SyncErrorBanner({ error }: { error: string }) {
  return (
    <div role="alert" className="border-destructive/40 bg-destructive/5 flex items-start gap-2 rounded-md border p-3 text-sm">
      <AlertTriangleIcon className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{error}</span>
    </div>
  );
}
