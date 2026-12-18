import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createMailService } from "../mail.service";

const message = {
  to: "merchant@example.com",
  subject: "Code",
  html: "<p>123456</p>",
  text: "123456",
};

describe("createMailService", () => {
  it("sends through an injected SMTP transport with the configured sender", async () => {
    const calls: unknown[] = [];
    const service = createMailService(
      {
        EMAIL_TRANSPORT: "smtp",
        EMAIL_HOST: "127.0.0.1",
        EMAIL_PORT: "1025",
        EMAIL_FROM: "from@example.com",
        EMAIL_FROM_NAME: "EcomAssistant",
      },
      {
        smtpTransport: {
          async sendMail(payload: unknown) {
            calls.push(payload);
            return {};
          },
        },
      },
    );

    assert.equal(service.transport, "smtp");
    await service.send(message);
    assert.deepEqual(calls, [
      {
        from: { name: "EcomAssistant", address: "from@example.com" },
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
      },
    ]);
  });

  it("auto-selects SMTP when EMAIL_USER and EMAIL_PASSWORD are set", async () => {
    let called = false;
    const service = createMailService(
      { EMAIL_USER: "shop@gmail.com", EMAIL_PASSWORD: "app-password" },
      {
        smtpTransport: {
          async sendMail() {
            called = true;
            return {};
          },
        },
      },
    );
    assert.equal(service.transport, "smtp");
    await service.send(message);
    assert.equal(called, true);
  });

  it("sends through an injected SendGrid client when selected", async () => {
    const calls: unknown[] = [];
    const service = createMailService(
      {
        EMAIL_TRANSPORT: "sendgrid",
        EMAIL_PROVIDER_API_KEY: "SG.test",
        EMAIL_FROM: "from@example.com",
      },
      {
        sendGridClient: {
          async send(payload: unknown) {
            calls.push(payload);
            return {};
          },
        },
      },
    );
    assert.equal(service.transport, "sendgrid");
    await service.send(message);
    assert.deepEqual(calls, [
      {
        to: message.to,
        from: { email: "from@example.com", name: "EcomAssistant" },
        subject: message.subject,
        html: message.html,
        text: message.text,
      },
    ]);
  });

  it("logs the message through the development log transport", async () => {
    const lines: string[] = [];
    const service = createMailService(
      { NODE_ENV: "development" },
      {
        logger: {
          info: (...args: unknown[]) => lines.push(args.join(" ")),
          warn: () => {},
        },
      },
    );
    assert.equal(service.transport, "log");
    await service.send(message);
    assert.match(lines.join("\n"), /m\*\*\*@example\.com/);
    assert.match(lines.join("\n"), /123456/);
  });

  it("refuses to start without a provider in production", () => {
    assert.throws(
      () => createMailService({ NODE_ENV: "production" }),
      /No email transport configured/,
    );
  });
});
