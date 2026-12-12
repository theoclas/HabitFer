import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser, type AuthUserPayload } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { SkipOriginCheck } from '../common/decorators/skip-origin-check.decorator';
import { OAuthError, OAuthService, type AuthorizeParams } from './oauth.service';
import { authServerMetadata, protectedResourceMetadata } from './oauth.utils';

/** Las rutas de OAuth no se guardan en caché (RFC 6749 §5.1). */
function noStore(res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
}

/** Solo los parámetros de la dirección de autorización, como textos. */
function authorizeParams(raw: unknown): AuthorizeParams {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const keys = [
    'response_type',
    'client_id',
    'redirect_uri',
    'code_challenge',
    'code_challenge_method',
    'scope',
    'state',
    'resource',
  ] as const;
  const out: AuthorizeParams = {};
  for (const k of keys) {
    const v = src[k];
    if (typeof v === 'string' && v.length > 0 && v.length <= 2000) out[k] = v;
  }
  return out;
}

/**
 * Descubrimiento (RFC 8414 y RFC 9728), en la raíz del dominio: fuera del prefijo /api (ver main.ts) y, en
 * producción, Caddy manda /.well-known/oauth-* a la API.
 */
@Controller('.well-known')
@Public()
export class OAuthWellKnownController {
  constructor(private oauth: OAuthService) {}

  @Get('oauth-authorization-server')
  authorizationServer(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return authServerMetadata(this.oauth.urls);
  }

  @Get(['oauth-protected-resource', 'oauth-protected-resource/api/mcp'])
  protectedResource(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return protectedResourceMetadata(this.oauth.urls);
  }
}

/**
 * /api/oauth: registro, llaves y revocación (las llaman Claude o ChatGPT desde sus servidores, sin sesión) y la
 * pantalla de permiso y las apps conectadas (desde la web, con la sesión).
 */
@Controller('oauth')
export class OAuthController {
  constructor(private oauth: OAuthService) {}

  @Post('register')
  @Public()
  @SkipOriginCheck()
  @HttpCode(201)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  register(@Body() body: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    noStore(res);
    return this.oauth.register(body ?? {});
  }

  @Post('token')
  @Public()
  @SkipOriginCheck()
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async token(
    @Body() body: Record<string, unknown>,
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    noStore(res);
    try {
      return await this.oauth.token(body ?? {}, authorization);
    } catch (err) {
      if (err instanceof OAuthError && err.getStatus() === 401 && /^Basic\s/i.test(authorization ?? ''))
        res.setHeader('WWW-Authenticate', 'Basic realm="HabitFer"');
      throw err;
    }
  }

  @Post('revoke')
  @Public()
  @SkipOriginCheck()
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  revoke(
    @Body() body: Record<string, unknown>,
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    noStore(res);
    return this.oauth.revoke(body ?? {}, authorization);
  }

  /** La pantalla de permiso pregunta qué app es (sirve sin sesión: así dice «inicia sesión para seguir»). */
  @Get('authorize')
  @Public()
  describe(@Query() query: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    noStore(res);
    return this.oauth.describe(authorizeParams(query));
  }

  /** «Permitir» o «No permitir», con la sesión: devuelve a dónde mandar el navegador. */
  @Post('authorize')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  decide(
    @CurrentUser() user: AuthUserPayload,
    @Body() body: Record<string, unknown>,
    @Res({ passthrough: true }) res: Response,
  ) {
    noStore(res);
    return this.oauth.decide(user.userId, authorizeParams(body?.params), body?.allow === true);
  }

  @Get('connections')
  connections(@CurrentUser() user: AuthUserPayload) {
    return this.oauth.connections(user.userId);
  }

  @Delete('connections/:id')
  disconnect(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.oauth.disconnect(user.userId, id);
  }
}
