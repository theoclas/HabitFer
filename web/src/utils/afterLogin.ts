/**
 * A dónde volver después de iniciar sesión. Solo para la pantalla de permiso de las apps conectadas (/oauth/…):
 * así nadie puede usar el inicio de sesión para mandarte a otra página.
 */
const KEY = "habitfer_after_login";

const allowed = (path: string | null): path is string => !!path && path.startsWith("/oauth/");

export function rememberAfterLogin(path: string) {
  if (!allowed(path)) return;
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    // Sin sessionStorage (modo privado): después de entrar se queda en la app.
  }
}

/** La lee una sola vez (y la borra). */
export function takeAfterLogin(): string | null {
  try {
    const path = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return allowed(path) ? path : null;
  } catch {
    return null;
  }
}
