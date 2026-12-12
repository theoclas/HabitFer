/**
 * OAuth 2.1 para conectar asistentes (Claude, ChatGPT) a HabitFer: piezas puras (sin base de datos).
 *
 * El asistente se registra solo (RFC 7591), manda a la persona a la pantalla de permiso de la web y cambia el
 * código por una llave de acceso (1 hora) y una de renovación (60 días, se cambia cada vez que se usa).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Lo único que se puede dar hoy: NutriFer (buscar, ver el diario y anotar). */
export const SCOPE_NUTRIFER = 'nutrifer';
/** Lo piden Claude y ChatGPT para poder renovar la llave sin volver a preguntar. */
export const SCOPE_OFFLINE = 'offline_access';
export const SUPPORTED_SCOPES = [SCOPE_NUTRIFER, SCOPE_OFFLINE] as const;

export const ACCESS_TTL_S = 60 * 60;
export const REFRESH_TTL_MS = 60 * 24 * 60 * 60 * 1000;
export const CODE_TTL_MS = 10 * 60 * 1000;
/** Una renovación ya usada se acepta otra vez este rato (respuesta perdida o dos pedidos a la vez). */
export const REFRESH_GRACE_MS = 2 * 60 * 1000;

export const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'] as const;
export type AuthMethod = (typeof AUTH_METHODS)[number];

/** Prefijos para reconocer cada cosa a simple vista. */
export const PREFIX = {
  client: 'hfcl_',
  secret: 'hfs_',
  code: 'hfc_',
  access: 'hfa_',
  refresh: 'hfr_',
} as const;

/**
 * Hosts a los que puede volver una app que se registra sola. Así nadie puede registrar una app que mande el
 * permiso a otra página: Claude (claude.ai, también para el celular), ChatGPT y el propio computador.
 */
export const DEFAULT_REDIRECT_HOSTS = ['claude.ai', 'claude.com', 'chatgpt.com', 'chat.openai.com', 'openai.com'];

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const newSecret = (prefix: string, bytes = 32) => `${prefix}${randomBytes(bytes).toString('base64url')}`;

/** Comparación en tiempo constante. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

const PKCE_VALUE = /^[A-Za-z0-9\-._~]{43,128}$/;

/** El code_challenge tiene la forma de S256 (43 a 128 letras seguras). */
export const validChallenge = (challenge: string | undefined): challenge is string =>
  !!challenge && PKCE_VALUE.test(challenge);

/** PKCE S256: base64url(sha256(verifier)) es el challenge que llegó al pedir permiso. */
export function pkceMatches(verifier: string | undefined, challenge: string): boolean {
  if (!verifier || !PKCE_VALUE.test(verifier)) return false;
  return safeEqual(createHash('sha256').update(verifier).digest('base64url'), challenge);
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function parse(uri: string): URL | null {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

/** ¿Puede una app registrarse con esta dirección de regreso? https a un host conocido, o http al propio computador. */
export function redirectAllowed(uri: string, extraHosts: string[] = []): boolean {
  const u = parse(uri);
  if (!u || u.hash || u.username || u.password || uri.length > 500) return false;
  const host = u.hostname.toLowerCase();
  if (u.protocol === 'http:') return LOOPBACK.has(host);
  if (u.protocol !== 'https:') return false;
  return [...DEFAULT_REDIRECT_HOSTS, ...extraHosts]
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .some((h) => host === h || host.endsWith(`.${h}`));
}

/**
 * ¿Es una de las direcciones registradas? Igual letra por letra; en el propio computador el puerto puede
 * cambiar (RFC 8252: Claude Code abre uno distinto cada vez).
 */
export function redirectMatches(registered: string[], given: string): boolean {
  if (registered.includes(given)) return true;
  const g = parse(given);
  if (!g || g.protocol !== 'http:' || !LOOPBACK.has(g.hostname)) return false;
  return registered.some((r) => {
    const u = parse(r);
    return (
      !!u &&
      u.protocol === 'http:' &&
      u.hostname === g.hostname &&
      u.pathname === g.pathname &&
      u.search === g.search
    );
  });
}

/** El host para mostrarlo en la pantalla de permiso («te devolverá a claude.ai»). */
export function hostOf(uri: string): string {
  return parse(uri)?.host ?? uri;
}

/** Los permisos pedidos que existen, en orden; siempre con el de NutriFer (es lo único que se puede dar). */
export function grantedScope(requested: string | undefined | null): string {
  const asked = new Set((requested ?? '').split(/\s+/).filter(Boolean));
  asked.add(SCOPE_NUTRIFER);
  return SUPPORTED_SCOPES.filter((s) => asked.has(s)).join(' ');
}

/** Lo que llega en `Authorization: Basic …` (id y secreto van con form-urlencoding, RFC 6749 §2.3.1). */
export function basicCredentials(header: string | undefined): { id: string; secret: string } | null {
  const m = header?.match(/^Basic\s+([A-Za-z0-9+/=]+)\s*$/i);
  if (!m) return null;
  const decoded = Buffer.from(m[1], 'base64').toString('utf8');
  const i = decoded.indexOf(':');
  if (i < 1) return null;
  const unform = (s: string) => decodeURIComponent(s.replace(/\+/g, ' '));
  try {
    return { id: unform(decoded.slice(0, i)), secret: unform(decoded.slice(i + 1)) };
  } catch {
    return null;
  }
}

/** La llave de `Authorization: Bearer …` (o null). */
export function bearerOf(header: string | undefined): string | null {
  return header?.match(/^Bearer\s+(\S+)\s*$/i)?.[1] ?? null;
}

/** Nombre limpio de la app que se registra (lo escribe ella misma: se muestra junto con su dirección real). */
export function cleanClientName(name: unknown, fallback: string): string {
  // eslint-disable-next-line no-control-regex -- a propósito: quita los caracteres de control del nombre.
  const clean = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim() : '';
  return (clean || fallback).slice(0, 100);
}

/** Una dirección de regreso con sus parámetros (code/state/iss o error). */
export function withParams(uri: string, params: Record<string, string | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

export type OAuthUrls = {
  /** Emisor y origen de la API (y de /.well-known). */
  issuer: string;
  /** La web, donde está la pantalla de permiso. */
  web: string;
  api: string;
  /** La dirección del servidor MCP: la que se pega en Claude o ChatGPT. */
  resource: string;
  /** Metadatos del recurso protegido (RFC 9728). */
  resourceMetadata: string;
};

/** Direcciones públicas. En producción todo va por el mismo dominio; en local la API tiene su propio puerto. */
export function oauthUrls(appUrl: string, apiOrigin?: string): OAuthUrls {
  const web = appUrl.trim().replace(/\/+$/, '');
  const origin = (apiOrigin?.trim() || web).replace(/\/+$/, '');
  return {
    issuer: origin,
    web,
    api: `${origin}/api`,
    resource: `${origin}/api/mcp`,
    resourceMetadata: `${origin}/.well-known/oauth-protected-resource/api/mcp`,
  };
}

/** ¿El `resource` que mandó la app (RFC 8707) es este servidor? Vacío también vale. */
export function resourceMatches(urls: OAuthUrls, resource: string | undefined): boolean {
  if (!resource) return true;
  const r = resource.trim().replace(/\/+$/, '');
  return r === urls.resource || r === urls.issuer;
}

/** Metadatos del servidor de autorización (RFC 8414). Sin CIMD: Claude y ChatGPT usan el registro dinámico. */
export function authServerMetadata(u: OAuthUrls) {
  return {
    issuer: u.issuer,
    authorization_endpoint: `${u.web}/oauth/autorizar`,
    token_endpoint: `${u.api}/oauth/token`,
    registration_endpoint: `${u.api}/oauth/register`,
    revocation_endpoint: `${u.api}/oauth/revoke`,
    scopes_supported: [...SUPPORTED_SCOPES],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: [...AUTH_METHODS],
    revocation_endpoint_auth_methods_supported: [...AUTH_METHODS],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${u.web}/app/nutrifer/meta`,
  };
}

/** Metadatos del recurso protegido (RFC 9728): el servidor MCP y quién da los permisos. */
export function protectedResourceMetadata(u: OAuthUrls) {
  return {
    resource: u.resource,
    authorization_servers: [u.issuer],
    scopes_supported: [...SUPPORTED_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'HabitFer (NutriFer)',
    resource_documentation: `${u.web}/app/nutrifer/meta`,
  };
}

/** Encabezado del 401 del servidor MCP: le dice a la app dónde pedir permiso. */
export function bearerChallenge(u: OAuthUrls, invalidToken: boolean): string {
  const parts = [
    'Bearer realm="HabitFer"',
    `resource_metadata="${u.resourceMetadata}"`,
    `scope="${SUPPORTED_SCOPES.join(' ')}"`,
  ];
  if (invalidToken) parts.push('error="invalid_token"', 'error_description="La conexion vencio o se quito."');
  return parts.join(', ');
}
