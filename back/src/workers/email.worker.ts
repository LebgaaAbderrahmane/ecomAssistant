import { Worker, Job } from "bullmq";
import { redisConnection } from "../config";
import { VerificationEmailJob } from "../queues/email.queue";
import { createMailService } from "../modules/mail/mail.service";
import { readMailCode, clearMailCode } from "../modules/mail/mail-code";
import { maskEmail } from "../modules/mail/mail.helpers";
import {
  renderResetPasswordEmail,
  renderVerificationEmail,
} from "../modules/mail/mail.templates";

const mailer = createMailService();
console.log(`[EmailWorker] Transport: ${mailer.transport}`);

function describeMailError(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const response = (error as { response?: { body?: unknown } }).response;
    if (response?.body) {
      return typeof response.body === "string" ? response.body : JSON.stringify(response.body);
    }
    if ("message" in error && typeof (error as { message?: unknown }).message === "string") {
      return (error as { message: string }).message;
    }
  }
  return String(error);
}

async function deliverEmail(
  job: Job<VerificationEmailJob>,
  kind: "verification" | "reset",
) {
  const { to, shopName, codeRef, language } = job.data;
  const code = await readMailCode(codeRef);
  if (!code) throw new Error("Email code expired before delivery");

  const template =
    kind === "verification"
      ? renderVerificationEmail({ shopName, code, language })
      : renderResetPasswordEmail({ shopName, code, language });

  try {
    await mailer.send({
      to,
      subject: template.subject,
      html: template.html,
      text: template.text,
    });
    await clearMailCode(codeRef);
    console.log(
      `[EmailWorker] ${kind} email sent to ${maskEmail(to)} via ${mailer.transport}`,
    );
  } catch (error) {
    console.error(
      `[EmailWorker] Failed sending ${kind} email to ${maskEmail(to)} via ${mailer.transport}: ${describeMailError(error)}`,
    );
    throw error;
  }
}

const handler: Record<
  string,
  (job: Job<VerificationEmailJob>) => Promise<void>
> = {
  "send-verification": (job) => deliverEmail(job, "verification"),
  "send-reset-password": (job) => deliverEmail(job, "reset"),
};

// Worker starts automatically when imported
export const emailWorker = new Worker<VerificationEmailJob>(
  "email",
  (job) => {
    const fn = handler[job.name];
    if (!fn) throw new Error(`Unknown email job: ${job.name}`);
    return fn(job);
  },
  {
    connection: redisConnection,
    concurrency: 5,
  },
);

emailWorker.on("completed", (job) => {
  console.log(`[EmailWorker] Job ${job.id} completed`);
});

emailWorker.on("failed", (job, err) => {
  console.error(`[EmailWorker] Job ${job?.id} failed:`, err.message);
});
