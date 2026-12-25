export class AppError extends Error {
  constructor(public code: string, message: string, public status = 400, public detail?: Record<string, unknown>) {
    super(message);
  }
}
export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to do that.') { super('forbidden', message, 403); }
}
export class NotFoundError extends AppError {
  constructor(what = 'Record') { super('not_found', `${what} was not found.`, 404); }
}
export class ConflictError extends AppError {
  constructor(message = 'This record changed since you opened it. Reload and try again.') { super('conflict', message, 409); }
}
export class ValidationError extends AppError {
  constructor(message: string, detail?: Record<string, unknown>) { super('validation', message, 422, detail); }
}
export class NotConfiguredError extends AppError {
  constructor(what: string) { super('not_configured', `${what} is not configured.`, 409); }
}
