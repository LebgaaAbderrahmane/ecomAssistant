import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  renderResetPasswordEmail,
  renderVerificationEmail,
} from "../mail.templates";

describe("email templates", () => {
  it("renders French verification copy with escaped shop name", () => {
    const mail = renderVerificationEmail({
      shopName: "Boutique <script>",
      code: "123456",
      language: "fr",
    });
    assert.equal(mail.subject, "Vérifiez votre adresse e-mail");
    assert.match(mail.html, /Boutique &lt;script&gt;/);
    assert.match(mail.html, /123456/);
    assert.match(mail.html, /dir="ltr"/);
    assert.match(mail.text, /Boutique <script>/);
    assert.match(mail.text, /123456/);
  });

  it("renders English verification copy", () => {
    const mail = renderVerificationEmail({
      shopName: "Demo Shop",
      code: "654321",
      language: "en",
    });
    assert.equal(mail.subject, "Verify your email address");
    assert.match(mail.html, /Thanks for signing up, Demo Shop/);
    assert.match(mail.html, /654321/);
  });

  it("renders Arabic verification copy RTL", () => {
    const mail = renderVerificationEmail({
      shopName: "متجر",
      code: "000111",
      language: "ar-DZ",
    });
    assert.equal(mail.subject, "تحقق من بريدك الإلكتروني");
    assert.match(mail.html, /dir="rtl"/);
    assert.match(mail.html, /متجر/);
    assert.match(mail.html, /000111/);
  });

  it("renders reset copy in all three languages and falls back to French", () => {
    assert.equal(
      renderResetPasswordEmail({ shopName: "Shop", code: "111111", language: "fr" }).subject,
      "Réinitialiser votre mot de passe",
    );
    assert.equal(
      renderResetPasswordEmail({ shopName: "Shop", code: "111111", language: "en" }).subject,
      "Reset your password",
    );
    assert.equal(
      renderResetPasswordEmail({ shopName: "Shop", code: "111111", language: "ar" }).subject,
      "إعادة تعيين كلمة المرور",
    );
    assert.equal(
      renderResetPasswordEmail({ shopName: "Shop", code: "111111", language: "unknown" }).subject,
      "Réinitialiser votre mot de passe",
    );
  });
});
