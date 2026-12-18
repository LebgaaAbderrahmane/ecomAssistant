import {
  escapeHtml,
  normalizeMailLanguage,
  type MailLanguage,
} from "./mail.helpers";

export interface MailTemplate {
  subject: string;
  html: string;
  text: string;
}

interface Copy {
  verification: {
    subject: string;
    title: string;
    intro: string;
    valid: string;
    ignore: string;
  };
  reset: {
    subject: string;
    title: string;
    intro: string;
    valid: string;
    ignore: string;
  };
}

const COPY: Record<MailLanguage, Copy> = {
  fr: {
    verification: {
      subject: "Vérifiez votre adresse e-mail",
      title: "Vérifiez votre compte",
      intro:
        "Merci pour votre inscription, {{shopName}}. Utilisez le code suivant pour vérifier votre adresse e-mail :",
      valid: "Ce code est valable pendant 10 minutes.",
      ignore: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.",
    },
    reset: {
      subject: "Réinitialiser votre mot de passe",
      title: "Réinitialiser votre mot de passe",
      intro:
        "Bonjour {{shopName}}, nous avons reçu une demande de réinitialisation de votre mot de passe. Utilisez le code suivant :",
      valid: "Ce code est valable pendant 10 minutes.",
      ignore: "Si vous n'avez pas demandé cela, ignorez cet e-mail.",
    },
  },
  en: {
    verification: {
      subject: "Verify your email address",
      title: "Verify your account",
      intro:
        "Thanks for signing up, {{shopName}}. Use the following code to verify your email address:",
      valid: "This code is valid for 10 minutes.",
      ignore: "If you didn't request this email, ignore it.",
    },
    reset: {
      subject: "Reset your password",
      title: "Reset your password",
      intro:
        "Hello {{shopName}}, we received a request to reset your password. Use the following code:",
      valid: "This code is valid for 10 minutes.",
      ignore: "If you didn't request this, ignore this email.",
    },
  },
  ar: {
    verification: {
      subject: "تحقق من بريدك الإلكتروني",
      title: "تحقق من حسابك",
      intro:
        "شكراً لتسجيلك في {{shopName}}. استخدم الرمز التالي لتأكيد بريدك الإلكتروني:",
      valid: "هذا الرمز صالح لمدة 10 دقائق.",
      ignore: "إذا لم تطلب ذلك، تجاهل هذه الرسالة.",
    },
    reset: {
      subject: "إعادة تعيين كلمة المرور",
      title: "إعادة تعيين كلمة المرور",
      intro:
        "مرحباً {{shopName}}، تلقينا طلباً لإعادة تعيين كلمة المرور. استخدم الرمز التالي:",
      valid: "هذا الرمز صالح لمدة 10 دقائق.",
      ignore: "إذا لم تطلب ذلك، تجاهل هذه الرسالة.",
    },
  },
};

function renderTemplate({
  kind,
  shopName,
  code,
  language,
}: {
  kind: "verification" | "reset";
  shopName: string;
  code: string;
  language?: string | null;
}): MailTemplate {
  const lang = normalizeMailLanguage(language);
  const copy = COPY[lang][kind];
  const dir = lang === "ar" ? "rtl" : "ltr";
  const align = lang === "ar" ? "right" : "left";
  const introHtml = copy.intro.replace(/\{\{shopName\}\}/g, escapeHtml(shopName));
  const introText = copy.intro.replace(/\{\{shopName\}\}/g, shopName);
  const safeCode = escapeHtml(code);

  return {
    subject: copy.subject,
    html: `
      <div dir="${dir}" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 500px; margin: 40px auto; padding: 40px 24px; color: #1a1a1a; text-align: ${align};">
        <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 24px; color: #000000;">${escapeHtml(copy.title)}</h2>
        <p style="font-size: 14px; line-height: 1.6; color: #444444; margin-bottom: 32px;">${introHtml}</p>
        <div style="margin: 32px 0; padding: 20px; text-align: center; font-family: monospace; font-size: 32px; letter-spacing: 4px; font-weight: 700; background: #f4f4f5; border-radius: 6px;">${safeCode}</div>
        <p style="font-size: 13px; color: #666666; margin-bottom: 40px;">${escapeHtml(copy.valid)}</p>
        <hr style="border: 0; border-top: 1px solid #e4e4e7;" />
        <p style="font-size: 12px; color: #888888;">${escapeHtml(copy.ignore)}</p>
      </div>
    `.trim(),
    text: [copy.title, "", introText, "", code, "", copy.valid, "", copy.ignore, "", "EcomAssistant"].join("\n"),
  };
}

export function renderVerificationEmail(input: {
  shopName: string;
  code: string;
  language?: string | null;
}): MailTemplate {
  return renderTemplate({ kind: "verification", ...input });
}

export function renderResetPasswordEmail(input: {
  shopName: string;
  code: string;
  language?: string | null;
}): MailTemplate {
  return renderTemplate({ kind: "reset", ...input });
}
