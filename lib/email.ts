import "server-only";
import { headers } from "next/headers";
import nodemailer, { type Transporter } from "nodemailer";
import { appUrl, appUrlIsLocal, BASE_PATH, ORG_NAME } from "./format";

type Message = { to: string | string[]; subject: string; text: string; replyTo?: string };

let transport: Transporter | null = null;

/**
 * Sends email by SMTP when SMTP_URL is set (e.g. smtp://user:pass@mail.example.org:587, or
 * smtp://localhost:25 for the server's own Postfix), else with Resend when RESEND_API_KEY is set;
 * otherwise prints it to the server console (development).
 */
export async function sendEmail(message: Message) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM ?? "Meeting Database <noreply@hacoaa.org>";
  if (process.env.SMTP_URL) {
    transport ??= nodemailer.createTransport(process.env.SMTP_URL);
    try {
      await transport.sendMail({ from, to: message.to, subject: message.subject, text: message.text, html: emailHtml(message.text), replyTo: message.replyTo });
    } catch (error) {
      console.error("SMTP error", error);
    }
    return;
  }
  if (!key) {
    console.log(`\n--- email (no SMTP_URL or RESEND_API_KEY) ---\nTo: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n---\n`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: emailHtml(message.text),
      reply_to: message.replyTo,
    }),
  });
  if (!res.ok) console.error("Resend error", res.status, await res.text());
}

export { appUrl } from "./format";

/**
 * A full link for an email. Normally APP_URL (https://ls-l.work/intergroup).
 *
 * When APP_URL is unset or still points at localhost, and in development, the link is built from the
 * address the visitor actually used, as nginx passes it on (X-Forwarded-Host / -Proto), so emailed
 * links never point at localhost:3100. Outside a request (a script) it's APP_URL regardless.
 */
export async function emailLinkUrl(path: string) {
  if (process.env.NODE_ENV === "development" || appUrlIsLocal()) {
    try {
      const h = await headers();
      const host = h.get("x-forwarded-host") ?? h.get("host");
      if (host && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) {
        const proto = h.get("x-forwarded-proto") ?? (process.env.NODE_ENV === "production" ? "https" : "http");
        return `${proto}://${host}${BASE_PATH}${path}`;
      }
    } catch {
      // Not in a request (a script, say): fall back to APP_URL.
    }
  }
  return appUrl(path);
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The HTML version of an email: the app icon and name, then the plain-text message with its
 * paragraphs, line breaks and links kept. Inline styles, since email apps ignore style sheets.
 */
export function emailHtml(text: string) {
  const paragraphs = text
    .trim()
    .split(/\n{2,}/)
    .map((p) => {
      const body = escape(p)
        .replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}" style="color:#8a6514">${url}</a>`)
        .replace(/\n/g, "<br>");
      return `<p style="margin:0 0 16px">${body}</p>`;
    })
    .join("");
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#ffffff">
<div style="max-width:560px;margin:0 auto;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1c1917">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:24px"><tr>
<td style="vertical-align:middle"><img src="${appUrl("/email-icon.png")}" width="48" height="48" alt="" style="display:block;border:0"></td>
<td style="vertical-align:middle;padding-left:12px"><div style="font-weight:600;font-size:16px">Meeting Database</div><div style="font-size:13px;color:#78716c">${ORG_NAME}</div></td>
</tr></table>
${paragraphs}
</div>
</body></html>`;
}
