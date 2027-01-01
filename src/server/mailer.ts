import type { Env } from "./types";

export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  if (local.length <= 2) return `${local[0] ?? "*"}*@${domain}`;
  return `${local[0]}${"*".repeat(Math.min(4, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

export function generateSixDigitOtp(): string {
  const arr = crypto.getRandomValues(new Uint32Array(1));
  const code = arr[0] % 1_000_000;
  return String(code).padStart(6, "0");
}

export function getOtpDeliveryMode(env: Env): "resend" | "preview" | "none" {
  if (env.RESEND_API_KEY && env.RESEND_API_KEY.trim().length > 10) return "resend";
  if (env.OTP_PREVIEW_MODE === "true") return "preview";
  return "none";
}

export async function sendLoginOtpEmail(
  env: Env,
  toEmail: string,
  userName: string,
  code: string,
): Promise<{ ok: boolean; error?: string }> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, error: "RESEND_API_KEY is not configured." };
  }

  const from = env.EMAIL_FROM?.trim() || "PulseWatch <onboarding@resend.dev>";
  const subject = `${code} is your PulseWatch verification code`;
  const text = [
    `Hi ${userName},`,
    "",
    `Your PulseWatch login verification code is: ${code}`,
    "",
    "This code expires in 10 minutes. If you did not try to sign in, you can ignore this email.",
  ].join("\n");

  const safeName = userName.replace(/[<>&"']/g, (ch) =>
    ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[ch] || ch,
  );
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;background:#f4f6fa;padding:24px;color:#0b1120;">
      <div style="max-width:440px;margin:0 auto;background:#ffffff;border:1.5px solid #0b1120;border-radius:12px;padding:24px;">
        <h2 style="margin:0 0 8px;font-size:20px;">PulseWatch Login Code</h2>
        <p style="margin:0 0 16px;color:#475569;font-size:14px;">Hi ${safeName}, enter this 6-digit code to finish signing in:</p>
        <div style="font-family:monospace;font-size:32px;font-weight:800;letter-spacing:8px;text-align:center;background:#f4f4f5;border:1.5px solid #0b1120;border-radius:10px;padding:16px 12px;margin:0 0 16px;">${code}</div>
        <p style="margin:0;color:#64748b;font-size:12px;">Expires in 10 minutes. Never share this code with anyone. If you didn’t request this sign-in, ignore this email and consider changing your password.</p>
      </div>
    </div>
  `;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [toEmail],
        subject,
        text,
        html,
      }),
    });
    if (!res.ok) {
      const errBody = (await res.text()).slice(0, 240);
      console.error(JSON.stringify({ level: "error", event: "otp_email_failed", status: res.status, body: errBody }));
      return { ok: false, error: `Email provider returned HTTP ${res.status}.` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed to send verification email." };
  }
}
