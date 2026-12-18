import nodemailer from "nodemailer";
import sgMail from "@sendgrid/mail";
import {
  buildSmtpConfig,
  maskEmail,
  resolveFromAddress,
  resolveFromName,
  resolveMailTransport,
  type MailEnv,
  type MailTransport,
} from "./mail.helpers";

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface MailService {
  transport: MailTransport;
  send(message: MailMessage): Promise<void>;
}

type Sender = { send(message: any): Promise<any> };

export interface MailServiceOptions {
  smtpTransport?: { sendMail(message: any): Promise<any> };
  sendGridClient?: Sender;
  logger?: Pick<Console, "info" | "warn">;
}

export function createMailService(
  env: MailEnv = process.env,
  options: MailServiceOptions = {},
): MailService {
  const transport = resolveMailTransport(env);
  const fromAddress = resolveFromAddress(env);
  const fromName = resolveFromName(env);

  if (transport === "smtp") {
    const smtp = buildSmtpConfig(env);
    const transporter = options.smtpTransport ?? nodemailer.createTransport(smtp);
    return {
      transport,
      async send(message) {
        await transporter.sendMail({
          from: { name: fromName, address: fromAddress },
          to: message.to,
          subject: message.subject,
          html: message.html,
          text: message.text,
        });
      },
    };
  }

  if (transport === "sendgrid") {
    const apiKey = env.EMAIL_PROVIDER_API_KEY?.trim();
    if (!apiKey) throw new Error("EMAIL_PROVIDER_API_KEY is required for the SendGrid transport.");
    if (!options.sendGridClient) sgMail.setApiKey(apiKey);
    const client = options.sendGridClient ?? sgMail;
    return {
      transport,
      async send(message) {
        await client.send({
          to: message.to,
          from: { email: fromAddress, name: fromName },
          subject: message.subject,
          html: message.html,
          text: message.text,
        });
      },
    };
  }

  const logger = options.logger ?? console;
  return {
    transport,
    async send(message) {
      logger.info(
        `[Email][log] to=${maskEmail(message.to)} subject="${message.subject}"\n${message.text}`,
      );
    },
  };
}
