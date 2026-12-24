import prisma from "../../config/db.config";
import { config, redis } from "../../config";
import { generateToken } from "../../lib/jwt";
import { hashPassword, comparePassword } from "../../lib/crypto";
import { generateOTP, hashOTP, compareOTP } from "../../lib/otp";
import { emailQueue } from "../../queues/email.queue";
import { storeMailCode } from "../mail/mail-code";
import { seedDefaultQuickReplies } from "../inbox/quickReplies.service";
import crypto from "crypto";

const REFRESH_TOKEN_TTL = Number(process.env.REFRESH_TOKEN_TTL) || 60 * 60 * 24 * 30;

const storeRefreshToken = async (merchantId: string, email: string) => {
  const token = crypto.randomUUID();
  await redis.set(
    `refresh:${merchantId}:${token}`,
    JSON.stringify({ merchantId, email }),
    { EX: REFRESH_TOKEN_TTL }
  );
  return token;
};

export const registerMerchant = async (
  email: string,
  passwordPlain: string,
  shopName: string
) => {
  const existingMerchant = await prisma.merchant.findUnique({
    where: { email },
  });

  if (existingMerchant && existingMerchant.isVerified) {
    throw new Error("Email is already registered");
  }

  const passwordHash = await hashPassword(passwordPlain);

  let merchant;

  if (existingMerchant && !existingMerchant.isVerified) {
    merchant = await prisma.merchant.update({
      where: { email },
      data: {
        passwordHash,
        name: shopName,
        shopName,
      },
    });
  } else {
    merchant = await prisma.merchant.create({
      data: {
        email,
        passwordHash,
        name: shopName,
        shopName,
        isVerified: false,
      },
    });
  }

  await seedDefaultQuickReplies(merchant.id, merchant.preferredLanguage);

  const otp = generateOTP();
  if (config.isDev) console.log(`\n🔑 [DEV] OTP for ${email}: ${otp}\n`);
  await saveCode(`otp:${email}`, otp);

  const codeRef = await storeMailCode(otp);
  await emailQueue.add("send-verification", {
    to: email,
    shopName,
    codeRef,
    language: merchant.preferredLanguage,
  });

  return merchant;
};

const OTP_TTL = 600;
const OTP_MAX_ATTEMPTS = 5;

/** Saves a new code. It starts with no tries, so too many wrong tries never lock the merchant out. */
async function saveCode(key: string, code: string): Promise<void> {
  const hash = await hashOTP(code);
  await redis.del(`${key}:tries`);
  await redis.set(key, hash, { EX: OTP_TTL });
}

/** A right code works once. After OTP_MAX_ATTEMPTS wrong ones it is deleted. */
async function checkCode(key: string, code: string): Promise<"ok" | "wrong" | "gone"> {
  // Counted before the compare, so tries sent at the same time are counted too.
  const tries = await redis.incr(`${key}:tries`);
  await redis.expire(`${key}:tries`, OTP_TTL);

  const hash = await redis.get(key);
  if (!hash || tries > OTP_MAX_ATTEMPTS) return "gone";

  const isValid = await compareOTP(code, hash);
  if (isValid || tries === OTP_MAX_ATTEMPTS) await redis.del(key);
  if (isValid) return "ok";
  return tries === OTP_MAX_ATTEMPTS ? "gone" : "wrong";
}

export const verifyEmail = async (email: string, code: string) => {
  const result = await checkCode(`otp:${email}`, code);
  if (result === "gone") throw new Error("Verification code expired or invalid");
  if (result === "wrong") throw new Error("Invalid verification code");

  const merchant = await prisma.merchant.findUnique({
    where: { email },
  });

  if (!merchant) {
    throw new Error("Merchant not found");
  }

  if (merchant.isVerified) {
    throw new Error("Email already verified");
  }

  const updatedMerchant = await prisma.merchant.update({
    where: { email },
    data: { isVerified: true },
  });

  const accessToken = generateToken({
    merchantId: updatedMerchant.id,
    email: updatedMerchant.email,
  });
  const refreshToken = await storeRefreshToken(updatedMerchant.id, updatedMerchant.email);

  return {
    message: "Email verified successfully",
    accessToken,
    refreshToken,
    merchant: {
      id: updatedMerchant.id,
      email: updatedMerchant.email,
      name: updatedMerchant.name,
      shopName: updatedMerchant.shopName,
      preferredLanguage: updatedMerchant.preferredLanguage,
      isVerified: updatedMerchant.isVerified,
    },
  };
};

export const loginMerchant = async (email: string, password: string) => {
  const merchant = await prisma.merchant.findUnique({
    where: { email },
  });

  if (!merchant) {
    throw new Error("Invalid Email");
  }
  if (!merchant.isVerified) {
    throw new Error("Email address not yet registered");
  }

  const isPasswordValid = await comparePassword(password, merchant.passwordHash);

  if (!isPasswordValid) {
    throw new Error("Password Incorrect");
  }

  const accessToken = generateToken({
    merchantId: merchant.id,
    email: merchant.email,
  });
  const refreshToken = await storeRefreshToken(merchant.id, merchant.email);

  return {
    accessToken,
    refreshToken,
    merchant: {
      id: merchant.id,
      email: merchant.email,
      shopName: merchant.shopName,
      preferredLanguage: merchant.preferredLanguage,
    },
  };
};

export const refreshToken = async (merchantId: string, token: string) => {
  const key = `refresh:${merchantId}:${token}`;
  const storedPayload = await redis.get(key);

  if (!storedPayload) throw new Error("Refresh token expired or invalid");

  const { email } = JSON.parse(storedPayload);

  const merchant = await prisma.merchant.findUnique({
    where: { id: merchantId },
  });

  if (!merchant || !merchant.isVerified) {
    await redis.del(key);
    throw new Error("Merchant not found or account unverified");
  }

  await redis.del(key);
  const newAccessToken = generateToken({ merchantId, email });
  const newRefreshToken = await storeRefreshToken(merchantId, email);

  return {
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
  };
};

export const forgetPassword = async (email: string) => {
  const merchant = await prisma.merchant.findUnique({ where: { email } });

  if (!merchant || !merchant.isVerified) {
    throw new Error("Merchant not found or email not verified");
  }

  const otp = generateOTP();
  if (config.isDev) console.log(`\n🔑 [DEV] Reset OTP for ${email}: ${otp}\n`);
  await saveCode(`reset-otp:${email}`, otp);

  const codeRef = await storeMailCode(otp);
  await emailQueue.add("send-reset-password", {
    to: email,
    shopName: merchant.shopName,
    codeRef,
    language: merchant.preferredLanguage,
  });

  return { message: "Password reset code sent successfully" };
};

export const resetPassword = async (
  email: string,
  code: string,
  newPasswordPlain: string
) => {
  const result = await checkCode(`reset-otp:${email}`, code);
  if (result === "gone") throw new Error("Reset code expired or invalid");
  if (result === "wrong") throw new Error("Invalid reset code");

  const newPasswordHash = await hashPassword(newPasswordPlain);

  await prisma.merchant.update({
    where: { email },
    data: { passwordHash: newPasswordHash },
  });

  const merchant = await prisma.merchant.findUnique({
    where: { email },
    select: { id: true },
  });
  if (merchant) {
    const sessionKeys = await redis.keys(`refresh:${merchant.id}:*`);
    if (sessionKeys.length > 0) {
      await redis.del(sessionKeys);
    }
  }

  return { message: "Updated successfully. You can now log in." };
};

export const getMerchantProfile = async (merchantId: string) => {
  const merchant = await prisma.merchant.findUnique({
    where: { id: merchantId },
  });

  if (!merchant) throw new Error("Merchant not found");

  return {
    id: merchant.id,
    email: merchant.email,
    name: merchant.name,
    shopName: merchant.shopName,
    preferredLanguage: merchant.preferredLanguage,
    isVerified: merchant.isVerified,
  };
};

export const updateShopName = async (merchantId: string, shopName: string) => {
  await prisma.merchant.update({ where: { id: merchantId }, data: { shopName } });
  return getMerchantProfile(merchantId);
};

export const updatePreferredLanguage = async (merchantId: string, preferredLanguage: string) => {
  await prisma.merchant.update({
    where: { id: merchantId },
    data: { preferredLanguage },
  });
  return getMerchantProfile(merchantId);
};

export const googleAuth = async (merchant: any) => {
  const accessToken = generateToken({
    merchantId: merchant.id,
    email: merchant.email,
  });
  const refreshToken = await storeRefreshToken(merchant.id, merchant.email);

  return {
    accessToken,
    refreshToken,
    merchant: {
      id: merchant.id,
      email: merchant.email,
      name: merchant.name,
      shopName: merchant.shopName,
      preferredLanguage: merchant.preferredLanguage,
      isVerified: merchant.isVerified,
    },
  };
};

export const logoutMerchant = async (
  merchantId: string,
  refreshToken: string,
  jti: string
) => {
  await redis.del(`refresh:${merchantId}:${refreshToken}`);
  await redis.set(`jwt-blacklist:${jti}`, "1", { EX: 7 * 24 * 60 * 60 });
  return { message: "Logged out successfully" };
};

export const logoutAllDevices = async (merchantId: string) => {
  const keys = await redis.keys(`refresh:${merchantId}:*`);
  if (keys.length > 0) {
    await redis.del(keys);
  }
  await redis.set(
    `revoke-before:${merchantId}`,
    Math.floor(Date.now() / 1000).toString(),
    { EX: 7 * 24 * 60 * 60 }
  );
  return { message: "Logged out from all devices" };
};