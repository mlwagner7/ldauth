/**
 * Error detail safe to return to an API client.
 * Values that the client submitted, including passwords, are never copied here.
 */
export type ErrorDetail = {
  path: string;
  message: string;
};

/**
 * Expected application failure with an HTTP status and a stable machine-readable code.
 * Messages on this type are written for clients and must not contain secrets or infrastructure details.
 */
export class ApplicationError extends Error {
  readonly isApplicationError = true;

  /**
   * Creates a client-safe application error.
   *
   * @param statusCode HTTP status to return.
   * @param code Stable machine-readable error code.
   * @param message Human-readable explanation safe for clients.
   * @param details Optional field-level validation messages.
   */
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = 'ApplicationError';
  }
}

/** Stable error codes returned by the API. */
export const ErrorCodes = {
  invalidRequest: 'invalid_request',
  invalidCredentials: 'invalid_credentials',
  authenticationRequired: 'authentication_required',
  accountPending: 'account_pending',
  accountDenied: 'account_denied',
  forbidden: 'forbidden',
  notFound: 'not_found',
  usernameConflict: 'username_conflict',
  emailConflict: 'email_conflict',
  emailUnverified: 'email_unverified',
  payloadTooLarge: 'payload_too_large',
  unsupportedMediaType: 'unsupported_media_type',
  rateLimited: 'rate_limited',
  csrfFailed: 'csrf_validation_failed',
  originRejected: 'origin_rejected',
  lastAdministrator: 'last_administrator',
  administratorExists: 'administrator_exists',
  registrationIncomplete: 'registration_incomplete',
  internalError: 'internal_error',
  dependencyUnavailable: 'dependency_unavailable',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];
