import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildSmtpConfig,
  escapeHtml,
  hasSmtpConfig,
  maskEmail,
  normalizeMailLanguage,
  resolveFromAddress,
  resolveFromName,
  resolveMailTransport,
} from "../mail.helpers";

describe("resolveMailTransport", () => {
  it("prefers SMTP credentials over a SendGrid key", () => {
    assert.equal(
      resolveMailTransport({
        EMAIL_USER: "shop@gmail.com",
        EMAIL_PASSWORD: "app-password",
        EMAIL_PROVIDER_API_KEY: "SG.test",
      }),
      "smtp",
    );
  });

  it("uses SendGrid when only its key is configured", () => {
    assert.equal(
      resolveMailTransport({
        EMAIL_PROVIDER_API_KEY: "SG.test",
        EMAIL_HOST: "smtp.gmail.com",
        EMAIL_PORT: "465",
      }),
      "sendgrid",
    );
  });

  it("selects SMTP for a local unauthenticated relay such as Mailpit", () => {
    assert.equal(
      resolveMailTransport({ EMAIL_HOST: "127.0.0.1", EMAIL_PORT: "1025" }),
      "smtp",
    );
    assert.equal(hasSmtpConfig({ EMAIL_HOST: "mailpit", EMAIL_PORT: "1025" }), true);
  });

  it("falls back to the log transport in development", () => {
    assert.equal(resolveMailTransport({ NODE_ENV: "development" }), "log");
    assert.equal(resolveMailTransport({ NODE_ENV: "test" }), "log");
  });

  it("fails clearly in production when no provider is configured", () => {
    assert.throws(
      () => resolveMailTransport({ NODE_ENV: "production" }),
      /No email transport configured/,
    );
    assert.throws(
      () => resolveMailTransport({ NODE_ENV: "production", EMAIL_TRANSPORT: "log" }),
      /not allowed in production/,
    );
  });

  it("rejects unknown explicit transports", () => {
    assert.throws(
      () => resolveMailTransport({ EMAIL_TRANSPORT: "pigeon" }),
      /Invalid EMAIL_TRANSPORT/,
    );
  });
});

describe("buildSmtpConfig", () => {
  it("builds a Gmail TLS config from EMAIL_USER and EMAIL_PASSWORD", () => {
    assert.deepEqual(
      buildSmtpConfig({ EMAIL_USER: "shop@gmail.com", EMAIL_PASSWORD: "app-password" }),
      {
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: "shop@gmail.com", pass: "app-password" },
      },
    );
  });

  it("requires Gmail credentials when using the Gmail default host", () => {
    assert.throws(
      () => buildSmtpConfig({ EMAIL_HOST: "smtp.gmail.com", EMAIL_PORT: "465" }),
      /EMAIL_USER and EMAIL_PASSWORD are required/,
    );
  });

  it("builds a no-auth local config for Mailpit on port 1025", () => {
    assert.deepEqual(buildSmtpConfig({ EMAIL_HOST: "127.0.0.1", EMAIL_PORT: "1025" }), {
      host: "127.0.0.1",
      port: 1025,
      secure: false,
    });
  });

  it("rejects invalid ports", () => {
    assert.throws(() => buildSmtpConfig({ EMAIL_PORT: "abc" }), /Invalid EMAIL_PORT/);
    assert.throws(() => buildSmtpConfig({ EMAIL_PORT: "70000" }), /Invalid EMAIL_PORT/);
  });
});

describe("mail helpers", () => {
  it("normalizes languages and falls back to French", () => {
    assert.equal(normalizeMailLanguage("en-US"), "en");
    assert.equal(normalizeMailLanguage("ar-DZ"), "ar");
    assert.equal(normalizeMailLanguage("fr"), "fr");
    assert.equal(normalizeMailLanguage("de"), "fr");
    assert.equal(normalizeMailLanguage(undefined), "fr");
  });

  it("resolves sender fallbacks and masks addresses", () => {
    assert.equal(resolveFromAddress({ EMAIL_FROM: "from@test", EMAIL_USER: "user@test" }), "from@test");
    assert.equal(resolveFromAddress({ EMAIL_USER: "user@test" }), "user@test");
    assert.equal(resolveFromAddress({}), "noreply@localhost");
    assert.equal(resolveFromName({}), "EcomAssistant");
    assert.equal(resolveFromName({ EMAIL_FROM_NAME: "Shop" }), "Shop");
    assert.equal(maskEmail("merchant@example.com"), "m***@example.com");
  });

  it("escapes HTML values", () => {
    assert.equal(
      escapeHtml(`<script>"&'</script>`),
      "&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;",
    );
  });
});
