import { createHash } from 'node:crypto';
import {
  authServerMetadata,
  basicCredentials,
  bearerChallenge,
  bearerOf,
  cleanClientName,
  grantedScope,
  oauthUrls,
  pkceMatches,
  protectedResourceMetadata,
  redirectAllowed,
  redirectMatches,
  resourceMatches,
  validChallenge,
  withParams,
} from './oauth.utils';

const challengeOf = (v: string) => createHash('sha256').update(v).digest('base64url');

describe('PKCE (S256)', () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

  it('acepta el verifier correcto (ejemplo del RFC 7636)', () => {
    expect(challengeOf(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(pkceMatches(verifier, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe(true);
  });

  it('rechaza otro verifier, uno corto o ninguno', () => {
    const challenge = challengeOf(verifier);
    expect(pkceMatches(`${verifier}x`, challenge)).toBe(false);
    expect(pkceMatches('corto', challengeOf('corto'))).toBe(false);
    expect(pkceMatches(undefined, challenge)).toBe(false);
  });

  it('el challenge debe tener forma de S256', () => {
    expect(validChallenge(challengeOf(verifier))).toBe(true);
    expect(validChallenge('abc')).toBe(false);
    expect(validChallenge(undefined)).toBe(false);
  });
});

describe('direcciones de regreso', () => {
  it('deja registrar Claude, ChatGPT y el propio computador', () => {
    expect(redirectAllowed('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(redirectAllowed('https://chatgpt.com/connector_platform_oauth_redirect')).toBe(true);
    expect(redirectAllowed('http://localhost:3118/callback')).toBe(true);
    expect(redirectAllowed('http://127.0.0.1:6274/oauth/callback')).toBe(true);
  });

  it('no deja otras páginas, http fuera del computador ni trucos', () => {
    expect(redirectAllowed('https://evil.com/callback')).toBe(false);
    expect(redirectAllowed('https://claude.ai.evil.com/cb')).toBe(false);
    expect(redirectAllowed('https://evilclaude.ai/cb')).toBe(false);
    expect(redirectAllowed('http://claude.ai/cb')).toBe(false);
    expect(redirectAllowed('https://claude.ai/cb#x')).toBe(false);
    expect(redirectAllowed('https://user:pw@claude.ai/cb')).toBe(false);
    expect(redirectAllowed('javascript:alert(1)')).toBe(false);
    expect(redirectAllowed('no es una url')).toBe(false);
  });

  it('acepta hosts extra de la configuración', () => {
    expect(redirectAllowed('https://app.example.org/cb', ['example.org'])).toBe(true);
  });

  it('compara igual; en el computador el puerto puede cambiar', () => {
    const reg = ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3118/callback'];
    expect(redirectMatches(reg, 'https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(redirectMatches(reg, 'https://claude.ai/api/mcp/auth_callback?x=1')).toBe(false);
    expect(redirectMatches(reg, 'http://localhost:51234/callback')).toBe(true);
    expect(redirectMatches(reg, 'http://localhost:51234/otro')).toBe(false);
    expect(redirectMatches(reg, 'http://127.0.0.1:3118/callback')).toBe(false);
  });
});

describe('permisos y encabezados', () => {
  it('siempre da NutriFer y solo lo que existe', () => {
    expect(grantedScope(undefined)).toBe('nutrifer');
    expect(grantedScope('offline_access')).toBe('nutrifer offline_access');
    expect(grantedScope('offline_access nutrifer admin')).toBe('nutrifer offline_access');
  });

  it('lee Basic (con form-urlencoding) y Bearer', () => {
    const b64 = Buffer.from('hfcl_abc:s%3Acreto+x').toString('base64');
    expect(basicCredentials(`Basic ${b64}`)).toEqual({ id: 'hfcl_abc', secret: 's:creto x' });
    expect(basicCredentials('Bearer x')).toBeNull();
    expect(bearerOf('Bearer hfa_123')).toBe('hfa_123');
    expect(bearerOf('Basic abc')).toBeNull();
  });

  it('limpia el nombre que manda la app', () => {
    expect(cleanClientName('  Claude \u0000 ', 'x')).toBe('Claude');
    expect(cleanClientName(42, 'claude.ai')).toBe('claude.ai');
  });

  it('arma la dirección de regreso con code, state e iss', () => {
    const url = withParams('https://claude.ai/api/mcp/auth_callback', { code: 'hfc_1', state: 'a b', iss: 'https://h.co', x: undefined });
    expect(url).toBe('https://claude.ai/api/mcp/auth_callback?code=hfc_1&state=a+b&iss=https%3A%2F%2Fh.co');
  });
});

describe('metadatos', () => {
  const prod = oauthUrls('https://habitfer.fersuastudio.com/');
  const local = oauthUrls('http://localhost:5184', 'http://localhost:4011');

  it('en producción todo va por el mismo dominio', () => {
    expect(prod).toEqual({
      issuer: 'https://habitfer.fersuastudio.com',
      web: 'https://habitfer.fersuastudio.com',
      api: 'https://habitfer.fersuastudio.com/api',
      resource: 'https://habitfer.fersuastudio.com/api/mcp',
      resourceMetadata: 'https://habitfer.fersuastudio.com/.well-known/oauth-protected-resource/api/mcp',
    });
    const as = authServerMetadata(prod);
    expect(as.authorization_endpoint).toBe('https://habitfer.fersuastudio.com/oauth/autorizar');
    expect(as.token_endpoint).toBe('https://habitfer.fersuastudio.com/api/oauth/token');
    expect(as.code_challenge_methods_supported).toEqual(['S256']);
    expect(as.token_endpoint_auth_methods_supported).toContain('none');
    // Sin CIMD: así Claude usa el registro dinámico.
    expect(as).not.toHaveProperty('client_id_metadata_document_supported');
  });

  it('en local la pantalla de permiso es la web y lo demás la API', () => {
    expect(authServerMetadata(local).authorization_endpoint).toBe('http://localhost:5184/oauth/autorizar');
    expect(protectedResourceMetadata(local)).toMatchObject({
      resource: 'http://localhost:4011/api/mcp',
      authorization_servers: ['http://localhost:4011'],
    });
  });

  it('el recurso pedido debe ser este servidor', () => {
    expect(resourceMatches(prod, undefined)).toBe(true);
    expect(resourceMatches(prod, 'https://habitfer.fersuastudio.com/api/mcp')).toBe(true);
    expect(resourceMatches(prod, 'https://habitfer.fersuastudio.com/api/mcp/')).toBe(true);
    expect(resourceMatches(prod, 'https://otro.com/api/mcp')).toBe(false);
  });

  it('el 401 dice dónde pedir permiso', () => {
    const h = bearerChallenge(prod, true);
    expect(h).toContain('resource_metadata="https://habitfer.fersuastudio.com/.well-known/oauth-protected-resource/api/mcp"');
    expect(h).toContain('error="invalid_token"');
    expect(bearerChallenge(prod, false)).not.toContain('error=');
  });
});
