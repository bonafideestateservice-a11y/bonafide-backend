import { Request, Response, NextFunction } from "express";

import { findClient } from "../../services/database/client";
import { HttpStatusCode, NotFoundError, ApiError, ForbiddenError } from "../../../../../exceptions";
import { SUSPENDED_MESSAGE } from "../../../../../middlewares/check-jwt";
import { logger } from "../../../../../utils/logger";
import { generateToken } from "../../../../../utils/jwt";
import { verifyPassword } from "../../../../../utils/password";

export const login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email, password } = req.body;

    // --- Validate required fields ---
    if (!email || typeof email !== "string" || !email.trim()) {
      logger.warn("Missing email in login.");

      return next(new ApiError(HttpStatusCode.BAD_REQUEST, "Email is required."));
    }

    if (!password || typeof password !== "string") {
      logger.warn("Missing password in login.");

      return next(new ApiError(HttpStatusCode.BAD_REQUEST, "Password is required."));
    }

    // --- Find user ---
    const user = await findClient({ email: email.toLowerCase().trim() });

    if (!user) {
      logger.warn(`Login attempt with unknown email: ${email}`);

      return next(new NotFoundError("User not found."));
    }

    // --- Verify password ---
    if (!user.password) {
      logger.warn(`Login attempt for social auth user without a local password: ${email}`);

      return next(
        new ApiError(
          HttpStatusCode.UNAUTHORIZED,
          "This account uses social login. Please use Google or Facebook.",
        ),
      );
    }

    const isPasswordValid = await verifyPassword(password, user.password);

    if (!isPasswordValid) {
      logger.warn(`Invalid password attempt for user: ${email}`);

      return next(new ApiError(HttpStatusCode.UNAUTHORIZED, "Invalid credentials."));
    }

    if (user.status === "SUSPENDED") return next(new ForbiddenError(SUSPENDED_MESSAGE));

    // --- Generate access token ---
    const accessToken = generateToken({
      id: user.id,
    });

    // --- Strip password from response ---
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password: _, ...userWithoutPassword } = user;

    res.status(HttpStatusCode.OK).json({
      message: "Login successful.",
      token: accessToken,
      user: userWithoutPassword,
    });
  } catch (error) {
    logger.error(`Error during user login: ${error}`);
    next(new ApiError(HttpStatusCode.INTERNAL_SERVER, "Internal server error."));
  }
};
