import { connect } from "cloudflare:sockets";

export interface SmtpMessage {
  host: string;
  port: number;
  login: string;
  password: string;
  fromName: string;
  fromEmail: string;
  toName: string;
  toEmail: string;
  subject: string;
  text: string;
  html: string;
}

function stripCrlf(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function toBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function dotStuff(body: string): string {
  return body.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
}

function makeBoundary(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `pw_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

class SmtpSession {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();
  private buffer = "";

  constructor(private socket: Socket) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  release() {
    this.reader.releaseLock();
    this.writer.releaseLock();
  }

  attach(socket: Socket) {
    this.socket = socket;
    this.buffer = "";
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  async readResponse(): Promise<{ code: number; text: string }> {
    const lines: string[] = [];
    for (;;) {
      const nl = this.buffer.indexOf("\n");
      if (nl === -1) {
        const { value, done } = await this.reader.read();
        if (done) throw new Error("SMTP connection closed unexpectedly.");
        this.buffer += this.decoder.decode(value, { stream: true });
        continue;
      }
      const rawLine = this.buffer.slice(0, nl).replace(/\r$/, "");
      this.buffer = this.buffer.slice(nl + 1);
      lines.push(rawLine);
      if (/^\d{3} /.test(rawLine) || /^\d{3}$/.test(rawLine)) {
        const code = Number(rawLine.slice(0, 3));
        return { code, text: lines.join(" | ").slice(0, 280) };
      }
    }
  }

  async sendCommand(cmd: string, expectedCodes: number[]): Promise<{ code: number; text: string }> {
    await this.writer.write(this.encoder.encode(`${cmd}\r\n`));
    const res = await this.readResponse();
    if (!expectedCodes.includes(res.code)) {
      throw new Error(`SMTP error (${res.code}): ${res.text}`);
    }
    return res;
  }

  async sendRawData(payload: string): Promise<void> {
    await this.writer.write(this.encoder.encode(`${payload}\r\n.\r\n`));
    const res = await this.readResponse();
    if (res.code !== 250) {
      throw new Error(`SMTP DATA rejected (${res.code}): ${res.text}`);
    }
  }

  async close(): Promise<void> {
    try {
      await this.socket.close();
    } catch {}
  }
}

export async function sendSmtpEmail(msg: SmtpMessage): Promise<{ ok: boolean; error?: string }> {
  const fromEmail = stripCrlf(msg.fromEmail);
  const toEmail = stripCrlf(msg.toEmail);
  const fromName = stripCrlf(msg.fromName).replace(/"/g, "");
  const toName = stripCrlf(msg.toName).replace(/"/g, "");
  const subject = stripCrlf(msg.subject);

  const socket = connect({ hostname: msg.host, port: msg.port }, { secureTransport: "starttls", allowHalfOpen: false });
  const session = new SmtpSession(socket);

  try {
    const greeting = await session.readResponse();
    if (greeting.code !== 220) {
      throw new Error(`SMTP greeting failed (${greeting.code}): ${greeting.text}`);
    }

    await session.sendCommand("EHLO pulsewatch.local", [250]);
    await session.sendCommand("STARTTLS", [220]);

    session.release();
    const tlsSocket = socket.startTls();
    session.attach(tlsSocket);

    await session.sendCommand("EHLO pulsewatch.local", [250]);
    await session.sendCommand("AUTH LOGIN", [334]);
    await session.sendCommand(toBase64(msg.login), [334]);
    await session.sendCommand(toBase64(msg.password), [235]);

    await session.sendCommand(`MAIL FROM:<${fromEmail}>`, [250]);
    await session.sendCommand(`RCPT TO:<${toEmail}>`, [250, 251]);
    await session.sendCommand("DATA", [354]);

    const boundary = makeBoundary();
    const date = new Date().toUTCString();
    const domain = fromEmail.split("@")[1] || "pulsewatch.local";
    const msgId = `<${makeBoundary()}@${domain}>`;

    const mime = [
      `From: "${fromName}" <${fromEmail}>`,
      `To: "${toName}" <${toEmail}>`,
      `Subject: ${subject}`,
      `Date: ${date}`,
      `Message-ID: ${msgId}`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: 8bit",
      "",
      dotStuff(msg.text),
      "",
      `--${boundary}`,
      "Content-Type: text/html; charset=UTF-8",
      "Content-Transfer-Encoding: 8bit",
      "",
      dotStuff(msg.html),
      "",
      `--${boundary}--`,
    ].join("\r\n");

    await session.sendRawData(mime);
    try {
      await session.sendCommand("QUIT", [221]);
    } catch {}
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "SMTP delivery failed." };
  } finally {
    await session.close();
  }
}
