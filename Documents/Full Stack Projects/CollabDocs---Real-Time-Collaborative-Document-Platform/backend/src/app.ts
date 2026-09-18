import express from "express";
import cookieParser from "cookie-parser";
import { errorHandler } from "./middleware/error.middleware.js";
import { NotFoundError } from "./errors/app.error.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { userRouter } from "./modules/user/user.routes.js";
import { workspaceRouter } from "./modules/workspace/workspace.routes.js";

const app = express();

// Global Middleware
app.use(express.json({ limit: "500kb" }));
app.use(cookieParser());

// Health Check Route
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

// API Routes
app.use("/api/auth", authRouter);
app.use("/api/users", userRouter);
app.use("/api/workspaces",workspaceRouter)

// 404 Handler for any undefined route
app.use((req, res, next) => {
  next(new NotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
});

// Global Error Handler (MUST BE LAST)
app.use(errorHandler);

export default app;
