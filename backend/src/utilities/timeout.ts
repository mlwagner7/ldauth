import { ApplicationError, ErrorCodes } from '../errors/application-error';

/**
 * Races a dependency call against a timer.
 * The underlying call is not cancelled. Callers must treat a timeout as an ambiguous result
 * when the remote operation may already have succeeded.
 *
 * @param promise Operation to observe.
 * @param timeoutMs Maximum time to wait.
 * @param dependency Name used in the client-safe error message.
 * @returns The operation result.
 * @throws ApplicationError with status 503 when the timer wins.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  dependency: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;

  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new ApplicationError(
          503,
          ErrorCodes.dependencyUnavailable,
          `${dependency} did not respond in time.`,
        ),
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
