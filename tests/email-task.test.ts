import { describe, expect, it } from "vitest";

import { gmailSearchQuery } from "@/lib/google/email-import";
import {
  BODY_MAX,
  emailToTask,
  extractBody,
  htmlToText,
  isVirtualMailMessage,
  parseAllowedSenders,
  parseTaskSubject,
  senderAddress,
  stripVirtualMailSignature,
  TITLE_MAX,
  type GmailPart,
} from "@/lib/google/email-task";

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");

describe("נושא המייל", () => {
  it.each([
    ["הוספת משימה עסקית", "business"],
    ["הוספת משימה אישית", "personal"],
    ["הוספת משימה - אישית", "personal"],
    ["  הוספת  משימה   עסקית ", "business"],
    ["משימה חדשה - עסקית", "business"],
    ["משימה חדשה - אישית", "personal"],
    ["משימה חדשה – עסקית", "business"],
    ["  משימה  חדשה —אישית ", "personal"],
    ["משימה חדשה: עסקית", "business"],
    ["Fwd: משימה חדשה - אישית", "personal"],
  ])("%s → %s", (subject, expected) => {
    expect(parseTaskSubject(subject)).toBe(expected);
  });

  it.each(["הוספת משימה", "הוספת משימה עסקית ודחופה", "משימה חדשה", "משימה חדשה - דחופה", "תזכורת: משימה חדשה - עסקית", "", undefined])(
    "לא מתאים: %s",
    (subject) => {
      expect(parseTaskSubject(subject)).toBeNull();
    },
  );
});

describe("שולח", () => {
  it("כתובת מתוך שם וסוגריים, באותיות קטנות", () => {
    expect(senderAddress("וירטואל מייל <NoReply@Example.co.il>")).toBe("noreply@example.co.il");
    expect(senderAddress("a@b.com")).toBe("a@b.com");
    expect(senderAddress("לא כתובת")).toBeNull();
  });

  it("רשימת מורשים מ-.env", () => {
    expect(parseAllowedSenders("A@b.com, c@d.co.il;a@b.com  bad")).toEqual(["a@b.com", "c@d.co.il"]);
    expect(parseAllowedSenders(undefined)).toEqual([]);
  });

  it("שאילתת החיפוש ב-Gmail", () => {
    expect(gmailSearchQuery(["a@b.com", "c@d.com"], new Date("2026-11-29T00:00:00Z"))).toBe(
      "from:(a@b.com OR c@d.com) subject:(משימה) after:1795910400",
    );
  });
});

describe("גוף המייל", () => {
  it("text/plain בעברית מתוך multipart", () => {
    const payload: GmailPart = {
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/plain", body: { data: b64("להתקשר לר' יוסף כהן\r\nבעניין האתר\r\n\r\n\r\n\r\nתודה") } },
        { mimeType: "text/html", body: { data: b64("<p>לא זה</p>") } },
      ],
    };
    expect(extractBody(payload)).toBe("להתקשר לר' יוסף כהן\nבעניין האתר\n\nתודה");
  });

  it("רק HTML: בלי תגיות ועם ירידות שורה", () => {
    const payload: GmailPart = {
      mimeType: "text/html",
      body: { data: b64("<div>לשלוח הצעת מחיר</div><div>ללקוח לוי&nbsp;&amp; בניו<br>עד יום ה׳</div>") },
    };
    expect(extractBody(payload)).toBe("לשלוח הצעת מחיר\nללקוח לוי & בניו\nעד יום ה׳");
  });

  it("קובץ מצורף לא נקרא", () => {
    const payload: GmailPart = {
      mimeType: "multipart/mixed",
      parts: [{ mimeType: "text/plain", body: { attachmentId: "x", data: b64("קובץ") } }],
    };
    expect(extractBody(payload)).toBe("");
  });

  it("htmlToText מסיר script ו-style", () => {
    expect(htmlToText("<style>p{}</style><script>alert(1)</script>שלום&#33;")).toBe("שלום!");
  });
});

describe("מייל → משימה", () => {
  // 08:15 UTC = 10:15 בישראל בחורף
  const at = "2026-11-29T08:15:00.000Z";

  it("כותרת מהשורה הראשונה, תיאור עם הגוף והמקור", () => {
    const t = emailToTask("\nלהזמין יין לשבת\nשני בקבוקים", at);
    expect(t.title).toBe("להזמין יין לשבת");
    expect(t.description).toBe("להזמין יין לשבת\nשני בקבוקים\n\nנוצרה ממייל, 29.11.2026 10:15");
  });

  it("כותרת ארוכה מתקצרת", () => {
    const t = emailToTask("א".repeat(300), at);
    expect(t.title.length).toBe(TITLE_MAX);
    expect(t.title.endsWith("…")).toBe(true);
  });

  it("גוף ריק: כותרת ברירת מחדל", () => {
    expect(emailToTask("", at)).toEqual({ title: "משימה ממייל", description: "נוצרה ממייל, 29.11.2026 10:15" });
  });

  it("גוף ארוך נחתך", () => {
    const t = emailToTask("ב".repeat(BODY_MAX + 500), at);
    expect(t.description.length).toBeLessThan(BODY_MAX + 40);
  });
});

describe("הודעה מוירטואל מייל", () => {
  // מבנה ההודעה לדוגמה שהתקבלה: multipart/alternative, טקסט ו-HTML עם החתימה
  const plain = "להחליף בגד של פנימי\n\nנשלח באמצעות מערכת וירטואל-מייל | טלפון: 0795809090";
  const html =
    '<div dir="rtl">להחליף בגד של פנימי<img src="https://t.example/p.png" alt=""></div>' +
    '<div data-vmail-system-signature="1"><a href="https://email36.com/he">נשלח באמצעות מערכת וירטואל-מייל</a> | טלפון: 0795809090</div>';
  const payload: GmailPart = {
    mimeType: "multipart/alternative",
    parts: [
      { mimeType: "text/plain", body: { data: b64(plain) } },
      { mimeType: "text/html", body: { data: b64(html) } },
    ],
  };

  it("מזוהה לפי החתימה, והחתימה לא נכנסת למשימה", () => {
    const body = extractBody(payload);
    expect(isVirtualMailMessage(payload, body)).toBe(true);
    const task = emailToTask(stripVirtualMailSignature(body), "2026-11-29T09:57:55.000Z");
    expect(task.title).toBe("להחליף בגד של פנימי");
    expect(task.description).toBe("להחליף בגד של פנימי\n\nנוצרה ממייל, 29.11.2026 11:57");
  });

  it("מייל רגיל מאותה כתובת, בלי החתימה: לא נקלט", () => {
    const ordinary: GmailPart = { mimeType: "text/plain", body: { data: b64("סתם מייל") } };
    expect(isVirtualMailMessage(ordinary, extractBody(ordinary))).toBe(false);
  });

  it("רק HTML: מזוהה לפי סימון החתימה", () => {
    const onlyHtml: GmailPart = { mimeType: "text/html", body: { data: b64(html) } };
    expect(isVirtualMailMessage(onlyHtml, "")).toBe(true);
    expect(stripVirtualMailSignature(extractBody(onlyHtml))).toBe("להחליף בגד של פנימי");
  });
});
