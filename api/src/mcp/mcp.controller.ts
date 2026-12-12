import { All, Controller, Logger, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { SkipOriginCheck } from '../common/decorators/skip-origin-check.decorator';
import { NutritionToolsService } from '../nutrition/assistant/tools.service';
import { OAuthService } from '../oauth/oauth.service';
import { bearerChallenge, bearerOf, SCOPE_NUTRIFER } from '../oauth/oauth.utils';
import { buildMcpServer } from './mcp-server';

/**
 * /api/mcp: el servidor MCP (Streamable HTTP, sin estado, respuestas JSON) para Claude o ChatGPT. Sin una llave de
 * acceso válida responde 401 con el camino para pedir permiso (RFC 9728); así la app abre la pantalla de permiso.
 */
@Controller('mcp')
@Public()
@SkipOriginCheck()
@Throttle({ default: { limit: 120, ttl: 60000 } })
export class McpController {
  private readonly logger = new Logger('MCP');

  constructor(
    private oauth: OAuthService,
    private tools: NutritionToolsService,
  ) {}

  /** De quién es la llave; si no sirve, ya respondió el 401 (o 403 sin el permiso de NutriFer). */
  private async authorize(req: Request, res: Response) {
    const token = bearerOf(req.headers.authorization);
    const auth = await this.oauth.verifyAccess(token);
    if (!auth) {
      res
        .status(401)
        .setHeader('WWW-Authenticate', bearerChallenge(this.oauth.urls, token !== null))
        .json({ error: 'invalid_token', error_description: 'Conecta HabitFer otra vez para dar permiso.' });
      return null;
    }
    if (!auth.scopes.includes(SCOPE_NUTRIFER)) {
      res.status(403).json({ error: 'insufficient_scope', error_description: 'Falta el permiso de NutriFer.' });
      return null;
    }
    return auth;
  }

  @Post()
  async post(@Req() req: Request, @Res() res: Response) {
    const auth = await this.authorize(req, res);
    if (!auth) return;
    const server = buildMcpServer(auth.userId, this.tools);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      this.logger.error(`MCP: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent)
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Error interno' }, id: null });
    }
  }

  /** Sin flujo SSE ni sesiones: solo POST. Sin llave, igual 401 (así se descubre cómo pedir permiso). */
  @All()
  async other(@Req() req: Request, @Res() res: Response) {
    if (req.method === 'OPTIONS') return void res.status(204).end();
    const auth = await this.authorize(req, res);
    if (!auth) return;
    res
      .status(405)
      .setHeader('Allow', 'POST')
      .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Solo POST.' }, id: null });
  }
}
