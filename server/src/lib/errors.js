export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export class ExternalApiError extends Error {
  constructor(service, status, message, details) {
    super(`${service} API error (${status}): ${message}`);
    this.service = service;
    this.status = status;
    this.details = details;
  }
}

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
