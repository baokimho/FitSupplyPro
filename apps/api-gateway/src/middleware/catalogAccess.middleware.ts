import type { RequestHandler } from "express";
import { authMiddleware } from "./auth.middleware.js";

const storefrontReadPath = /^\/storefront\/(?:(?:products|categories|brands)(?:\/[^/]+)?|images\/[^/]+)\/?$/i;

/** Only the dedicated read-only storefront API accepts anonymous traffic. */
export const catalogAccess: RequestHandler = (req, res, next) => {
  if ((req.method === "GET" || req.method === "HEAD") && storefrontReadPath.test(req.path)) {
    // Public catalog never consumes client credentials or an admin identity.
    delete req.headers.authorization;
    return next();
  }

  return authMiddleware(req, res, next);
};
