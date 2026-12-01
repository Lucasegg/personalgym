// Substitui @supabase/auth-js no pacote de login: só as classes de erro são usadas.
export class AuthError extends Error {
  constructor(message, status, code) { super(message); this.name = 'AuthError'; this.status = status; this.code = code; this.__isAuthError = true; }
}
export class AuthApiError extends AuthError {
  constructor(message, status, code) { super(message, status, code); this.name = 'AuthApiError'; }
}
export const isAuthError = (e) => typeof e === 'object' && e !== null && '__isAuthError' in e;
export const isAuthApiError = (e) => isAuthError(e) && e.name === 'AuthApiError';
