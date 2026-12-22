import type { NextFunction, Request, RequestHandler, Response } from "express";

/** Express 4 does not catch an async error, and Node then stops the whole process. */
export const asyncHandler =
  (handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
