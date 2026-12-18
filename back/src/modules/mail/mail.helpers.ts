export type MailTransport = "smtp" | "sendgrid" | "log";
export type MailLanguage = "fr" | "en" | "ar";
export type MailEnv = Record<string, string | undefined>;

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
}

export function isProduction(env: MailEnv): boolean {
  return env.NODE_ENV === "production";
}

export function hasSmtpConfig(env: MailEnv): boolean {
  if (env.EMAIL_USER?.trim() && env.EMAIL_PASSWORD) return true;
  const host = env.EMAIL_HOST?.trim();
  const port = env.EMAIL_PORT?.trim();
  // Local Mailpit and similar relays do not use credentials.
  return Boolean(
    host &&
      port &&
      (port === "1025" ||
        host === "127.0.0.1" ||
        host === "localhost" ||
        host === "mailpit"),
  );
}

export function resolveMailTransport(env: MailEnv = process.env): MailTransport {
  const explicit = env.EMAIL_TRANSPORT?.trim().toLowerCase();
  if (explicit) {
    if (explicit !== "smtp" && explicit !== "sendgrid" && explicit !== "log") {
      throw new Error(`Invalid EMAIL_TRANSPORT: ${explicit}. Use smtp, sendgrid or log.`);
    }
    if (explicit === "log" && isProduction(env)) {
      throw new Error("EMAIL_TRANSPORT=log is not allowed in production.");
    }
    return explicit;
  }
  if (hasSmtpConfig(env)) return "smtp";
  if (env.EMAIL_PROVIDER_API_KEY?.trim()) return "sendgrid";
  if (isProduction(env)) {
    throw new Error(
      "No email transport configured. Set EMAIL_USER and EMAIL_PASSWORD (SMTP) or EMAIL_PROVIDER_API_KEY.",
    );
  }
  return "log";
}

export function buildSmtpConfig(env: MailEnv = process.env): SmtpConfig {
  const host = env.EMAIL_HOST?.trim() || "smtp.gmail.com";
  const rawPort = env.EMAIL_PORT?.trim() || "465";
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid EMAIL_PORT: ${rawPort}`);
  }
  const user = env.EMAIL_USER?.trim();
  const pass = env.EMAIL_PASSWORD;
  if (host === "smtp.gmail.com" && (!user || !pass)) {
    throw new Error("EMAIL_USER and EMAIL_PASSWORD are required for Gmail SMTP.");
  }
  return {
    host,
    port,
    secure: port === 465,
    ...(user && pass ? { auth: { user, pass } } : {}),
  };
}

export function resolveFromAddress(env: MailEnv = process.env): string {
  return env.EMAIL_FROM?.trim() || env.EMAIL_USER?.trim() || "noreply@localhost";
}

export function resolveFromName(env: MailEnv = process.env): string {
  return env.EMAIL_FROM_NAME?.trim() || "EcomAssistant";
}

export function normalizeMailLanguage(raw?: string | null): MailLanguage {
  const base = (raw ?? "").split("-")[0].toLowerCase();
  if (base === "en" || base === "ar" || base === "fr") return base;
  return "fr";
}

export function maskEmail(email: string): string {
  return email.replace(/^(.).+(@.+)$/, "$1***$2");
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
