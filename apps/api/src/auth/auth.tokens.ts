/**
 * DI tokens for the AuthModule. Kept separate from the module file so that
 * other modules can import a token without pulling the whole AuthModule in.
 */

export const KEYCLOAK_CONFIG = Symbol('POLDER_KEYCLOAK_CONFIG');
export const SESSION_SECRET = Symbol('POLDER_SESSION_SECRET');
