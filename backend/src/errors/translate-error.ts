import { ZodError } from 'zod';

import { ApplicationError, ErrorCodes } from './application-error';

import type { ErrorDetail } from './application-error';

/**
 * Converts an unknown failure into a client-safe application error.
 * Validation messages are included. Dependency and unexpected errors use fixed text.
 *
 * @param error Failure thrown by a controller, service, or middleware.
 * @returns An application error that the JSON error handler can serialize.
 */
export function toApplicationError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) {
    return error;
  }

  if (error instanceof ZodError) {
    return new ApplicationError(
      400,
      ErrorCodes.invalidRequest,
      'The request is invalid.',
      zodDetails(error),
    );
  }

  if (isPayloadTooLarge(error)) {
    return new ApplicationError(413, ErrorCodes.payloadTooLarge, 'The request body is too large.');
  }

  if (isInvalidJson(error)) {
    return new ApplicationError(
      400,
      ErrorCodes.invalidRequest,
      'The request body must be valid JSON.',
    );
  }

  return new ApplicationError(500, ErrorCodes.internalError, 'An unexpected error occurred.');
}

/**
 * Maps Zod issues to field messages without echoing submitted values.
 *
 * @param error Zod validation error.
 * @returns Field messages safe for the response body.
 */
function zodDetails(error: ZodError): ErrorDetail[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join('.') || 'request',
    message: issue.message,
  }));
}

/**
 * Detects the body-parser payload limit error.
 *
 * @param error Unknown thrown value.
 * @returns True when the body exceeded the configured limit.
 */
function isPayloadTooLarge(error: unknown): boolean {
  return hasStringProperty(error, 'type', 'entity.too.large');
}

/**
 * Detects a JSON parse failure raised while reading the request body.
 *
 * @param error Unknown thrown value.
 * @returns True when the body was not valid JSON.
 */
function isInvalidJson(error: unknown): boolean {
  return error instanceof SyntaxError && hasNumberProperty(error, 'status', 400);
}

/**
 * Checks a property without assuming the thrown value is an object we control.
 *
 * @param value Unknown value.
 * @param property Property name.
 * @param expected Expected string value.
 * @returns True when the property matches.
 */
function hasStringProperty(value: unknown, property: string, expected: string): boolean {
  if (!value || typeof value !== 'object' || !(property in value)) {
    return false;
  }

  return (value as Record<string, unknown>)[property] === expected;
}

/**
 * Checks a numeric property without assuming the thrown value is an object we control.
 *
 * @param value Unknown value.
 * @param property Property name.
 * @param expected Expected number.
 * @returns True when the property matches.
 */
function hasNumberProperty(value: unknown, property: string, expected: number): boolean {
  if (!value || typeof value !== 'object' || !(property in value)) {
    return false;
  }

  return (value as Record<string, unknown>)[property] === expected;
}
