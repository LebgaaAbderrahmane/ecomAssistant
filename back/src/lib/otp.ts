import bcrypt from "bcrypt";
import { randomInt } from "crypto";

export const generateOTP = (): string => {
  return randomInt(100000, 1000000).toString();
};

export const hashOTP = (otp: string) => bcrypt.hash(otp, 10);
export const compareOTP = (otp: string, hash: string) => bcrypt.compare(otp, hash);