export class AppError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message = "Validation failed", details = null) {
    super(400, "VALIDATION_ERROR", message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required") {
    super(401, "UNAUTHORIZED", message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to access this resource") {
    super(403, "FORBIDDEN", message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(404, "NOT_FOUND", message);
  }
}

export class ConflictError extends AppError {
  constructor(message = "Resource conflict") {
    super(409, "CONFLICT", message);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = "Request payload exceeds allowed limit") {
    super(413, "PAYLOAD_TOO_LARGE", message);
  }
}

export class RateLimitError extends AppError {
  constructor(retryAfterSec = 60) {
    super(429, "RATE_LIMIT_EXCEEDED", "Too many requests. Please try again later.", {
      retryAfterSec
    });
    this.retryAfterSec = retryAfterSec;
  }
}

export function formatErrorBody(err, requestId) {
  if (err instanceof AppError) {
    return {
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
        requestId
      }
    };
  }
  return {
    success: false,
    error: {
      code: "INTERNAL_ERROR",
      message: "An unexpected server error occurred",
      requestId
    }
  };
}
