import { Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";

/**
 * Optional JWT Authentication Guard
 *
 * Allows unauthenticated requests (no token) to pass through,
 * but populates req.user if a valid token is provided.
 * Useful for routes that show public data but can show user-specific data
 * when authenticated (e.g., listing public tournaments but showing private ones for admins).
 */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard("jwt") {
  /**
   * Override handleRequest to allow requests without tokens
   * @param err Authentication error (if any)
   * @param user Authenticated user object (if valid token)
   * @param _info Additional info from strategy
   * @param _context Execution context
   * @param _status HTTP status
   * @returns User object if authenticated, undefined if not (doesn't throw)
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override handleRequest(err: any, user: any, _info: any, _context: any, _status: any) {
    // If there's an error from the strategy (e.g., invalid token), throw it
    // But if there's no error and no user (i.e., no token was provided), just return undefined
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return err
      ? (() => {
          throw err;
        })()
      : user || undefined;
  }
}
