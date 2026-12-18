import { HttpErrorResponse } from '@angular/common/http';

export interface ApiError {
  code: string;
  message: string;
  fields: Record<string, string>;
}

/** Turns any HTTP failure into a message a person can act on. */
export function toApiError(err: unknown): ApiError {
  if (err instanceof HttpErrorResponse) {
    const body = err.error?.error;
    if (body?.message) return { code: body.code ?? 'ERROR', message: body.message, fields: body.fields ?? {} };
    if (err.status === 0) {
      return { code: 'OFFLINE', message: 'Cannot reach the server. Check that the API is running.', fields: {} };
    }
    if (err.status === 429) return { code: 'TOO_MANY_REQUESTS', message: 'Too many attempts. Please wait a minute.', fields: {} };
  }
  return { code: 'ERROR', message: 'Something went wrong. Please try again.', fields: {} };
}
