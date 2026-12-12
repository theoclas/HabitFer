import { RequestMethod, ValidationPipe } from '@nestjs/common';
import type { CorsOptions, CorsOptionsDelegate } from '@nestjs/common/interfaces/external/cors-options.interface';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { Request } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';

/**
 * Rutas que llaman los asistentes conectados (Claude, ChatGPT) desde sus servidores o desde un navegador ajeno:
 * descubrimiento de OAuth, registro, llaves y el servidor MCP. Usan llaves propias (nunca la cookie de la sesión),
 * así que aceptan cualquier origen sin credenciales.
 */
const ASSISTANT_PATHS = /^\/(\.well-known\/oauth-|api\/mcp(\/|\?|$)|api\/oauth\/(register|token|revoke)(\?|$))/;

function parseCorsOrigins(): string[] {
  const raw = process.env.CORS_ORIGINS?.trim();
  if (raw) {
    return raw.split(',').map((o) => o.trim()).filter(Boolean);
  }
  return ['http://localhost:5173', 'http://localhost:5174', 'http://127.0.0.1:5173', 'http://127.0.0.1:5174'];
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Los respaldos que se importan pueden pasar de los 100 KB que trae Express por defecto.
  app.useBodyParser('json', { limit: '10mb' });
  // El descubrimiento de OAuth va en la raíz del dominio (RFC 8414 y RFC 9728), no bajo /api.
  app.setGlobalPrefix('api', {
    exclude: [
      { path: '.well-known/oauth-authorization-server', method: RequestMethod.GET },
      { path: '.well-known/oauth-protected-resource', method: RequestMethod.GET },
      { path: '.well-known/oauth-protected-resource/api/mcp', method: RequestMethod.GET },
    ],
  });

  app.use(helmet());
  app.use(cookieParser());

  const allowedOrigins = parseCorsOrigins();

  const appOrigin: CorsOptions['origin'] = (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    // Same-origin requests (web + API bajo el mismo Caddy) a veces omiten Origin en GET
    // (p. ej. /auth/me tras login). OriginGuard sigue validando Origin en POST/PUT/PATCH/DELETE.
    if (!origin) {
      callback(null, true);
      return;
    }
    if (allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error(`Origin ${origin} not allowed by CORS`), false);
  };

  const corsFor: CorsOptionsDelegate<Request> = (req, callback) => {
    if (ASSISTANT_PATHS.test(req.originalUrl ?? req.url ?? '')) {
      callback(null, {
        origin: true,
        credentials: false,
        allowedHeaders: ['Authorization', 'Content-Type', 'Accept', 'Mcp-Protocol-Version', 'Mcp-Session-Id', 'Last-Event-ID'],
        exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'Mcp-Protocol-Version'],
      });
      return;
    }
    callback(null, { origin: appOrigin, credentials: true });
  };
  app.enableCors(corsFor);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.listen(process.env.PORT ?? 4001);
}
bootstrap();
