import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuthTokenKind, UserStatus, type OAuthClient, type OAuthGrant } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ACCESS_TTL_S,
  AUTH_METHODS,
  basicCredentials,
  CODE_TTL_MS,
  cleanClientName,
  grantedScope,
  hostOf,
  newSecret,
  oauthUrls,
  pkceMatches,
  PREFIX,
  redirectAllowed,
  redirectMatches,
  REFRESH_GRACE_MS,
  REFRESH_TTL_MS,
  resourceMatches,
  safeEqual,
  sha256,
  validChallenge,
  withParams,
  type AuthMethod,
  type OAuthUrls,
} from './oauth.utils';

const DEFAULT_APP_URL = 'https://habitfer.fersuastudio.com';
/** Apps registradas que nunca se conectaron: se borran a los 7 días. */
const UNUSED_CLIENT_MS = 7 * 24 * 60 * 60 * 1000;
/** Tope de apps registradas (el registro es abierto, como pide MCP). */
const MAX_CLIENTS = 200;
/** Anotar el último uso como mucho una vez por minuto. */
const TOUCH_EVERY_MS = 60_000;

/** Error con el formato de OAuth: `{ error, error_description }`. */
export class OAuthError extends HttpException {
  constructor(error: string, description: string, status: number = HttpStatus.BAD_REQUEST) {
    super({ error, error_description: description }, status);
  }
}

/** Lo que llega a la dirección de autorización (la pantalla de permiso lo reenvía tal cual). */
export type AuthorizeParams = Partial<
  Record<
    'response_type' | 'client_id' | 'redirect_uri' | 'code_challenge' | 'code_challenge_method' | 'scope' | 'state' | 'resource',
    string
  >
>;

/** fatal: no se puede volver a la app (error en pantalla); error: se vuelve a la app con el error; ok: a pedir permiso. */
type Checked =
  | { kind: 'fatal'; message: string }
  | { kind: 'error'; client: OAuthClient; redirectUri: string; errorUrl: string }
  | { kind: 'ok'; client: OAuthClient; redirectUri: string; scope: string; challenge: string; resource: string | null };

type Body = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
const uriList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * El servidor de permisos de HabitFer para asistentes (OAuth 2.1 con PKCE y registro dinámico). Las apps se
 * registran solas; la persona da el permiso con su sesión de HabitFer; de todas las llaves se guarda solo la huella.
 */
@Injectable()
export class OAuthService {
  readonly urls: OAuthUrls;
  private readonly extraHosts: string[];

  constructor(
    private prisma: PrismaService,
    config: ConfigService,
  ) {
    this.urls = oauthUrls(config.get<string>('APP_URL')?.trim() || DEFAULT_APP_URL, config.get<string>('API_ORIGIN'));
    this.extraHosts = (config.get<string>('OAUTH_REDIRECT_HOSTS') ?? '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean);
  }

  // ---------- Registro dinámico (RFC 7591) ----------

  async register(body: Body) {
    const uris = uriList(body.redirect_uris);
    if (uris.length === 0 || uris.length > 10 || uris.length !== (body.redirect_uris as unknown[]).length)
      throw new OAuthError('invalid_redirect_uri', 'redirect_uris debe ser una lista de 1 a 10 direcciones.');
    const bad = uris.find((u) => !redirectAllowed(u, this.extraHosts));
    if (bad) throw new OAuthError('invalid_redirect_uri', `HabitFer no deja volver a ${bad}.`);
    const method = (str(body.token_endpoint_auth_method) ?? 'client_secret_basic') as AuthMethod;
    if (!AUTH_METHODS.includes(method))
      throw new OAuthError('invalid_client_metadata', `token_endpoint_auth_method no soportado: ${method}.`);
    const grants = body.grant_types === undefined ? ['authorization_code', 'refresh_token'] : uriList(body.grant_types);
    if (!grants.includes('authorization_code') || grants.some((g) => g !== 'authorization_code' && g !== 'refresh_token'))
      throw new OAuthError('invalid_client_metadata', 'Solo se admiten authorization_code y refresh_token.');
    const responses = body.response_types === undefined ? ['code'] : uriList(body.response_types);
    if (responses.length !== 1 || responses[0] !== 'code')
      throw new OAuthError('invalid_client_metadata', 'Solo se admite response_type code.');

    await this.pruneClients();
    if ((await this.prisma.oAuthClient.count()) >= MAX_CLIENTS)
      throw new OAuthError('temporarily_unavailable', 'Hay demasiadas apps registradas. Intenta más tarde.', HttpStatus.SERVICE_UNAVAILABLE);

    const id = newSecret(PREFIX.client, 16);
    const secret = method === 'none' ? null : newSecret(PREFIX.secret, 32);
    const name = cleanClientName(body.client_name, hostOf(uris[0]));
    const created = await this.prisma.oAuthClient.create({
      data: { id, name, redirectUris: uris, authMethod: method, secretHash: secret ? sha256(secret) : null },
    });
    return {
      client_id: id,
      client_id_issued_at: Math.floor(created.createdAt.getTime() / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: method,
      scope: grantedScope(str(body.scope) ?? 'nutrifer offline_access'),
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    };
  }

  /** Borra los códigos vencidos y las apps registradas que nunca se conectaron. */
  private async pruneClients() {
    const now = Date.now();
    await this.prisma.oAuthCode.deleteMany({ where: { expiresAt: { lt: new Date(now) } } });
    await this.prisma.oAuthClient.deleteMany({
      where: { createdAt: { lt: new Date(now - UNUSED_CLIENT_MS) }, grants: { none: {} }, codes: { none: {} } },
    });
  }

  // ---------- Pantalla de permiso ----------

  /**
   * Revisa la dirección de autorización. Sin app o sin dirección de regreso válida no se puede volver a la app:
   * es un error en pantalla (`fatal`). Los demás errores vuelven a la app con `errorUrl`.
   */
  private async check(q: AuthorizeParams): Promise<Checked> {
    const client = q.client_id ? await this.prisma.oAuthClient.findUnique({ where: { id: q.client_id } }) : null;
    if (!client) return { kind: 'fatal', message: 'Esta app no está registrada en HabitFer. Vuelve a agregar el conector.' };
    const registered = uriList(client.redirectUris);
    const redirectUri = q.redirect_uri ?? (registered.length === 1 ? registered[0] : undefined);
    if (!redirectUri || !redirectMatches(registered, redirectUri))
      return { kind: 'fatal', message: 'La dirección de regreso no es de esta app. Vuelve a agregar el conector.' };
    const back = (error: string, description: string): Checked => ({
      kind: 'error',
      client,
      redirectUri,
      errorUrl: withParams(redirectUri, { error, error_description: description, state: q.state, iss: this.urls.issuer }),
    });
    if (q.response_type !== 'code') return back('unsupported_response_type', 'Solo se admite response_type=code.');
    if (q.code_challenge_method !== 'S256' || !validChallenge(q.code_challenge))
      return back('invalid_request', 'Hace falta PKCE con S256.');
    if (!resourceMatches(this.urls, q.resource)) return back('invalid_target', 'Ese recurso no es de HabitFer.');
    return {
      kind: 'ok',
      client,
      redirectUri,
      scope: grantedScope(q.scope),
      challenge: q.code_challenge,
      resource: q.resource ?? null,
    };
  }

  /** Lo que muestra la pantalla de permiso: qué app pide, a dónde vuelve y qué podrá hacer. */
  async describe(q: AuthorizeParams) {
    const c = await this.check(q);
    if (c.kind === 'fatal') return { ok: false as const, problem: c.message };
    if (c.kind === 'error') return { ok: false as const, client: c.client.name, returnTo: hostOf(c.redirectUri), errorUrl: c.errorUrl };
    return { ok: true as const, client: c.client.name, returnTo: hostOf(c.redirectUri), scopes: c.scope.split(' ') };
  }

  /** «Permitir» o «No permitir»: devuelve a dónde mandar el navegador (a la app, con el código o el error). */
  async decide(userId: string, q: AuthorizeParams, allow: boolean): Promise<{ redirectTo: string }> {
    const c = await this.check(q);
    if (c.kind === 'fatal') throw new BadRequestException(c.message);
    if (c.kind === 'error') return { redirectTo: c.errorUrl };
    if (!allow)
      return {
        redirectTo: withParams(c.redirectUri, {
          error: 'access_denied',
          error_description: 'La persona no dio el permiso.',
          state: q.state,
          iss: this.urls.issuer,
        }),
      };
    const code = newSecret(PREFIX.code, 32);
    await this.prisma.oAuthCode.create({
      data: {
        codeHash: sha256(code),
        clientId: c.client.id,
        userId,
        redirectUri: c.redirectUri,
        codeChallenge: c.challenge,
        scope: c.scope,
        resource: c.resource,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    return { redirectTo: withParams(c.redirectUri, { code, state: q.state, iss: this.urls.issuer }) };
  }

  // ---------- Llaves (token endpoint) ----------

  async token(body: Body, authorization: string | undefined) {
    const client = await this.authenticateClient(body, authorization);
    const grantType = str(body.grant_type);
    if (grantType === 'authorization_code') return this.exchangeCode(client, body);
    if (grantType === 'refresh_token') return this.refresh(client, body);
    throw new OAuthError('unsupported_grant_type', 'Solo authorization_code y refresh_token.');
  }

  /** La app que pide la llave: por Basic, por client_secret en el cuerpo o, si es pública, solo por su id. */
  private async authenticateClient(body: Body, authorization: string | undefined): Promise<OAuthClient> {
    const basic = basicCredentials(authorization);
    const id = basic?.id ?? str(body.client_id);
    const client = id ? await this.prisma.oAuthClient.findUnique({ where: { id } }) : null;
    if (!client) throw new OAuthError('invalid_client', 'App desconocida.', HttpStatus.UNAUTHORIZED);
    if (client.authMethod === 'none') return client;
    const secret = basic?.secret ?? str(body.client_secret);
    if (!secret || !client.secretHash || !safeEqual(sha256(secret), client.secretHash))
      throw new OAuthError('invalid_client', 'El secreto de la app no sirve.', HttpStatus.UNAUTHORIZED);
    return client;
  }

  private async exchangeCode(client: OAuthClient, body: Body) {
    const code = str(body.code);
    const codeHash = code ? sha256(code) : '';
    const row = code ? await this.prisma.oAuthCode.findUnique({ where: { codeHash } }) : null;
    // Un solo uso: se borra antes de revisar nada (si otro pedido lo borró primero, este no vale).
    const taken = row ? (await this.prisma.oAuthCode.deleteMany({ where: { codeHash } })).count : 0;
    if (!row || taken === 0) throw new OAuthError('invalid_grant', 'El código no sirve o ya se usó.');
    if (row.clientId !== client.id) throw new OAuthError('invalid_grant', 'El código es de otra app.');
    if (row.expiresAt.getTime() <= Date.now()) throw new OAuthError('invalid_grant', 'El código venció: vuelve a conectar.');
    const redirect = str(body.redirect_uri);
    if (redirect !== undefined && redirect !== row.redirectUri)
      throw new OAuthError('invalid_grant', 'La dirección de regreso no es la del permiso.');
    if (!pkceMatches(str(body.code_verifier), row.codeChallenge))
      throw new OAuthError('invalid_grant', 'El code_verifier (PKCE) no coincide.');
    const resource = str(body.resource);
    if (!resourceMatches(this.urls, resource) || (resource && row.resource && resource.replace(/\/+$/, '') !== row.resource.replace(/\/+$/, '')))
      throw new OAuthError('invalid_target', 'Ese recurso no es el del permiso.');
    const user = await this.prisma.user.findUnique({ where: { id: row.userId }, select: { status: true } });
    if (user?.status !== UserStatus.ACTIVE) throw new OAuthError('invalid_grant', 'La cuenta no está activa.');

    // Volver a conectar la misma app reemplaza la conexión anterior (no se acumulan).
    await this.prisma.oAuthGrant.deleteMany({ where: { userId: row.userId, clientId: client.id } });
    const grant = await this.prisma.oAuthGrant.create({
      data: { userId: row.userId, clientId: client.id, scope: row.scope },
    });
    return this.issue(grant);
  }

  private async refresh(client: OAuthClient, body: Body) {
    const presented = str(body.refresh_token);
    const tokenHash = presented ? sha256(presented) : '';
    const row = presented
      ? await this.prisma.oAuthToken.findUnique({ where: { tokenHash }, include: { grant: { include: { user: { select: { status: true } } } } } })
      : null;
    if (!row || row.kind !== OAuthTokenKind.REFRESH || row.grant.clientId !== client.id)
      throw new OAuthError('invalid_grant', 'La llave de renovación no sirve.');
    const now = Date.now();
    if (row.expiresAt.getTime() <= now) {
      await this.prisma.oAuthToken.deleteMany({ where: { tokenHash } });
      throw new OAuthError('invalid_grant', 'La conexión venció: vuelve a conectar.');
    }
    if (row.grant.user.status !== UserStatus.ACTIVE) throw new OAuthError('invalid_grant', 'La cuenta no está activa.');
    if (row.usedAt) {
      // Usada hace rato: alguien la copió. Se corta la conexión entera (rotación con detección de reúso).
      if (now - row.usedAt.getTime() > REFRESH_GRACE_MS) {
        await this.prisma.oAuthGrant.deleteMany({ where: { id: row.grantId } });
        throw new OAuthError('invalid_grant', 'La llave de renovación ya se había usado: vuelve a conectar.');
      }
    } else {
      // Si otro pedido la marcó primero, también vale: está dentro de los dos minutos.
      await this.prisma.oAuthToken.updateMany({ where: { tokenHash, usedAt: null }, data: { usedAt: new Date(now) } });
    }
    // Limpieza: las llaves vencidas y las renovaciones usadas hace más de dos minutos.
    await this.prisma.oAuthToken.deleteMany({
      where: {
        grantId: row.grantId,
        OR: [
          { expiresAt: { lt: new Date(now) } },
          { kind: OAuthTokenKind.REFRESH, usedAt: { lt: new Date(now - REFRESH_GRACE_MS) } },
        ],
      },
    });
    return this.issue(row.grant);
  }

  private async issue(grant: OAuthGrant) {
    const access = newSecret(PREFIX.access, 32);
    const refresh = newSecret(PREFIX.refresh, 32);
    const now = Date.now();
    await this.prisma.oAuthToken.createMany({
      data: [
        { tokenHash: sha256(access), grantId: grant.id, kind: OAuthTokenKind.ACCESS, expiresAt: new Date(now + ACCESS_TTL_S * 1000) },
        { tokenHash: sha256(refresh), grantId: grant.id, kind: OAuthTokenKind.REFRESH, expiresAt: new Date(now + REFRESH_TTL_MS) },
      ],
    });
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_S,
      refresh_token: refresh,
      scope: grant.scope,
    };
  }

  /** RFC 7009: quitar una llave corta la conexión entera. Siempre responde bien (no dice si existía). */
  async revoke(body: Body, authorization: string | undefined) {
    const client = await this.authenticateClient(body, authorization);
    const token = str(body.token);
    if (!token) return {};
    const row = await this.prisma.oAuthToken.findUnique({ where: { tokenHash: sha256(token) }, include: { grant: true } });
    if (row && row.grant.clientId === client.id) await this.prisma.oAuthGrant.deleteMany({ where: { id: row.grantId } });
    return {};
  }

  // ---------- El servidor MCP ----------

  /** De quién es la llave de acceso (o null si no existe, venció o la cuenta ya no está activa). */
  async verifyAccess(token: string | null) {
    if (!token?.startsWith(PREFIX.access)) return null;
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { grant: { include: { client: { select: { name: true } }, user: { select: { status: true } } } } },
    });
    if (!row || row.kind !== OAuthTokenKind.ACCESS || row.expiresAt.getTime() <= Date.now()) return null;
    if (row.grant.user.status !== UserStatus.ACTIVE) return null;
    const last = row.grant.lastUsedAt?.getTime() ?? 0;
    if (Date.now() - last > TOUCH_EVERY_MS)
      await this.prisma.oAuthGrant
        .update({ where: { id: row.grantId }, data: { lastUsedAt: new Date() } })
        .catch(() => undefined);
    return {
      userId: row.grant.userId,
      grantId: row.grantId,
      scopes: row.grant.scope.split(' '),
      clientName: row.grant.client.name,
    };
  }

  // ---------- Desde la app (con la sesión) ----------

  /** Las apps conectadas a la cuenta. */
  async connections(userId: string) {
    const grants = await this.prisma.oAuthGrant.findMany({
      where: { userId },
      include: { client: true },
      orderBy: { createdAt: 'desc' },
    });
    return grants.map((g) => ({
      id: g.id,
      name: g.client.name,
      returnTo: hostOf(uriList(g.client.redirectUris)[0] ?? ''),
      scopes: g.scope.split(' '),
      createdAt: g.createdAt.toISOString(),
      lastUsedAt: g.lastUsedAt?.toISOString() ?? null,
    }));
  }

  /** Desconectar: borra el permiso y todas sus llaves (la app tendrá que pedir permiso otra vez). */
  async disconnect(userId: string, id: string) {
    const { count } = await this.prisma.oAuthGrant.deleteMany({ where: { id, userId } });
    if (count === 0) throw new NotFoundException('Esa conexión ya no existe.');
    return { removed: count };
  }
}
