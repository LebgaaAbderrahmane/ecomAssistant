import type { NextFunction, Request, Response } from "express";
import { config } from "../config";

/** For test routes with no login. */
export const devOnly = (_req: Request, res: Response, next: NextFunction) => {
  if (!config.isDev) return res.status(404).json({ message: "Not found" });
  next();
};
