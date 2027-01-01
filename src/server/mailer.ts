import { sendSmtpEmail } from "./smtp";
import type { Env } from "./types";

export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  if (local.length <= 2) return `${local[0] ?? "*"}*@${domain}`;
  return `${local[0]}${"*".repeat(Math.min(4, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

export function generateSixDigitOtp(): string {
  const arr = crypto.getRandomValues(new Uint32Array(1));
  return String(arr[0] % 1_000_000).padStart(6, "0");
}

export function getOtpDeliveryMode(env: Env): "brevo" | "resend" | "preview" | "none" {
  if (env.BREVO_API_KEY && env.BREVO_API_KEY.trim().length > 10) return "brevo";
  if (env.BREVO_SMTP_LOGIN?.trim() && env.BREVO_SMTP_KEY && env.BREVO_SMTP_KEY.trim().length > 10) return "brevo";
  if (env.RESEND_API_KEY && env.RESEND_API_KEY.trim().length > 10) return "resend";
  if (env.OTP_PREVIEW_MODE === "true") return "preview";
  return "none";
}

function escapeHtml(value: string): string {
  return value.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[ch] || ch);
}

function buildOtpEmail(userName: string, code: string): { subject: string; text: string; html: string } {
  const safeName = escapeHtml(userName);
  return {
    subject: `${code} is your PulseWatch verification code`,
    text: [
      `Hi ${userName},`,
      "",
      `Your PulseWatch login verification code is: ${code}`,
      "",
      "This code expires in 10 minutes. If you did not try to sign in, you can ignore this email.",
    ].join("\n"),
    html: `
      <div style="font-family:Inter,Arial,sans-serif;background:#f4f6fa;padding:24px;color:#0b1120;">
        <div style="max-width:440px;margin:0 auto;background:#ffffff;border:1.5px solid #0b1120;border-radius:12px;padding:24px;">
          <h2 style="margin:0 0 8px;font-size:20px;">PulseWatch Login Code</h2>
          <p style="margin:0 0 16px;color:#475569;font-size:14px;">Hi ${safeName}, enter this 6-digit code to finish signing in:</p>
          <div style="font-family:monospace;font-size:32px;font-weight:800;letter-spacing:8px;text-align:center;background:#f4f4f5;border:1.5px solid #0b1120;border-radius:10px;padding:16px 12px;margin:0 0 16px;">${code}</div>
          <p style="margin:0;color:#64748b;font-size:12px;">Expires in 10 minutes. Never share this code with anyone.</p>
        </div>
      </div>
    `,
  };
}

function parseSender(fromRaw: string | undefined): { name: string; email: string } {
  const raw = fromRaw?.trim() || "PulseWatch <onboarding@resend.dev>";
  const match = raw.match(/^(.*?)<([^>]+)>$/);
  if (match) return { name: match[1].trim() || "PulseWatch", email: match[2].trim() };
  return { name: "PulseWatch", email: raw };
}

export async function sendLoginOtpEmail(
  env: Env,
  toEmail: string,
  userName: string,
  code: string,
): Promise<{ ok: boolean; error?: string }> {
  const mode = getOtpDeliveryMode(env);
  const { subject, text, html } = buildOtpEmail(userName, code);

  // Brevo SMTP relay (supports xsmtpsib-... SMTP keys directly on Workers via STARTTLS port 587)
  if (mode === "brevo" && !env.BREVO_API_KEY?.trim() && env.BREVO_SMTP_LOGIN?.trim() && env.BREVO_SMTP_KEY?.trim()) {
    const sender = parseSender(env.EMAIL_FROM || "PulseWatch <rathodsachin0766@gmail.com>");
    const res = await sendSmtpEmail({
      host: env.BREVO_SMTP_HOST?.trim() || "smtp-relay.brevo.com",
      port: 587,
      login: env.BREVO_SMTP_LOGIN.trim(),
      password: env.BREVO_SMTP_KEY.trim(),
      fromName: sender.name,
      fromEmail: sender.email,
      toName: userName,
      toEmail,
      subject,
      text,
      html,
    });
    if (!res.ok) {
      console.error(JSON.stringify({ level: "error", event: "otp_brevo_smtp_failed", msg: res.error }));
    }
    return res;
  }

  // Brevo HTTP API — works with a single verified sender Gmail (no domain required)
  if (mode === "brevo" && env.BREVO_API_KEY) {
    if (!env.EMAIL_FROM?.trim()) {
      return { ok: false, error: "Set EMAIL_FROM in Cloudflare Worker variables to your verified Brevo sender email." };
    }
    const sender = parseSender(env.EMAIL_FROM);
    try {
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": env.BREVO_API_KEY.trim(),
          "Content-Type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          sender: { name: sender.name, email: sender.email },
          to: [{ email: toEmail, name: userName }],
          subject,
          textContent: text,
          htmlContent: html,
        }),
      });
      if (!res.ok) {
        const raw = (await res.text()).slice(0, 300);
        let msg = `Brevo returned HTTP ${res.status}.`;
        try {
          const parsed = JSON.parse(raw) as { message?: string };
          if (parsed.message) msg = parsed.message;
        } catch {}
        console.error(JSON.stringify({ level: "error", event: "otp_brevo_failed", status: res.status, msg }));
        return { ok: false, error: msg };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Failed to send email via Brevo." };
    }
  }

  // Resend HTTP API
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, error: "No email provider secret configured (add BREVO_API_KEY or RESEND_API_KEY)." };
  }

  const from = env.EMAIL_FROM?.trim() || "PulseWatch <onboarding@resend.dev>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [toEmail], subject, text, html }),
    });
    if (!res.ok) {
      const raw = (await res.text()).slice(0, 300);
      let msg = `Resend returned HTTP ${res.status}.`;
      try {
        const parsed = JSON.parse(raw) as { message?: string };
        if (parsed.message) msg = parsed.message;
      } catch {}
      console.error(JSON.stringify({ level: "error", event: "otp_resend_failed", status: res.status, msg }));
      return { ok: false, error: msg };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to send email via Resend." };
  }
}
