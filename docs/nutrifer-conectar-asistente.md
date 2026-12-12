# NutriFer: anotar con una foto (Claude o ChatGPT conectado)

Con permiso de la persona, un asistente (Claude, o ChatGPT en planes de empresa) mira la foto del plato, busca cada
cosa en la base de NutriFer, muestra las calorías y, cuando le dicen que sí, lo anota en el diario. La app no paga
ninguna IA: el que mira la foto es el asistente de la persona, con su propia suscripción.

Es un **servidor MCP** (Streamable HTTP) con **OAuth 2.1** dentro de la API. A diferencia de la llave de solo lectura
(`docs/nutrifer-api-claude.md`), este sí anota y borra, y cada app conectada se quita aparte.

## Cómo se conecta (lo hace la persona, una vez)

1. En **NutriFer › Meta › Anotar con una foto** copia la dirección: `https://habitfer.fersuastudio.com/api/mcp`.
2. En **claude.ai › Configuración › Conectores › Agregar conector personalizado**: nombre `HabitFer`, esa dirección.
   Luego **Conectar**.
3. Claude abre `https://habitfer.fersuastudio.com/oauth/autorizar`: si no hay sesión pide entrar (y vuelve sola a esa
   pantalla). Dice qué podrá hacer la app y a dónde vuelve; con **Permitir** regresa a Claude.
4. Desde ahí sirve también en la app del celular: en un chat, la foto y «anótalo en el almuerzo». Si Claude no lo usa,
   en el chat se activa HabitFer en el botón de herramientas.

Se desconecta en la misma tarjeta (borra el permiso y todas sus llaves al instante).

**ChatGPT**: desde el 11 de diciembre de 2026 ya no hay GPT personalizados con acciones, y conectar un servidor MCP
propio solo se puede en ChatGPT Business, Enterprise o Edu. Con esos planes funciona con la misma dirección (registro
dinámico, PKCE y `offline_access`).

## Herramientas

| Herramienta | Qué hace |
|---|---|
| `buscar_alimentos` | Busca en la base (ICBF, platos, empacados y los propios). Devuelve `alimento_id`, valores por 100 g y medidas caseras con gramos y kcal. Solo lee. |
| `anotar_comida` | Anota en una comida (`DESAYUNO`, `MEDIAS_NUEVES`, `ALMUERZO`, `ONCES`, `COMIDA`; si no se dice, la de la hora en Colombia) y un día (hoy por defecto). Cada elemento va de la base (`alimento_id` con `gramos`, o `medida` y `cantidad`, y `preparacion`/`aceite_g`) o como estimado (`nombre` y `kcal`, y si se puede los macros: queda como «registro rápido»). Todo o nada. Marca los hábitos de HabitFer conectados. |
| `ver_dia` | Lo anotado por comidas (con ids), total frente a la meta, lo que falta y el agua; para hoy, la hora y la comida que toca. Solo lee. |
| `borrar_anotaciones` | Borra anotaciones por id (para corregir). |
| `ver_informe` | El informe en Markdown (el mismo de «Copiar informe»), de 1 a 92 días. Solo lee. |

Las instrucciones del servidor le piden al asistente mostrar la lista con gramos y kcal y esperar el «sí» antes de
anotar, y preferir siempre la base a los estimados. Los gramos de un plato por partes (bandeja paisa) se pasan a
platos: 400 g de un plato de 851 g son 0,47 platos.

## Cómo funciona por dentro

- **Descubrimiento** (en la raíz del dominio; Caddy manda `/.well-known/oauth-*` a la API):
  - `GET /.well-known/oauth-protected-resource/api/mcp` (RFC 9728): el recurso es exactamente `…/api/mcp`.
  - `GET /.well-known/oauth-authorization-server` (RFC 8414).
  - Sin llave, `POST /api/mcp` responde **401** con `WWW-Authenticate: Bearer resource_metadata="…"`.
- **Registro dinámico** (`POST /api/oauth/register`, RFC 7591): solo puede volver a `claude.ai`, `claude.com`,
  `chatgpt.com`, `openai.com` (y sus subdominios, por https) o a `localhost` con cualquier puerto (Claude Code). Más
  hosts con `OAUTH_REDIRECT_HOSTS` (separados por comas). Las apps registradas que nunca se usan se borran a los 7 días.
- **Permiso**: `GET /api/oauth/authorize` revisa la petición para la pantalla; `POST /api/oauth/authorize` (con la
  sesión de la app) da o niega el permiso. Exige PKCE con S256 y responde con `code`, `state` e `iss`.
- **Llaves** (`POST /api/oauth/token`, form-urlencoded o JSON): el código sirve una vez y 10 minutos. Llave de acceso
  `hfa_…` de 1 hora; de renovación `hfr_…` de 60 días que **rota** en cada uso (la vieja sirve 2 minutos más por si se
  cruzan dos pedidos; usarla después borra todo el permiso). `POST /api/oauth/revoke` quita el permiso.
- Solo se guardan las huellas SHA-256 de códigos, llaves y secretos (tablas `OAuthClient`, `OAuthCode`, `OAuthGrant`,
  `OAuthToken`). Una cuenta que deja de estar activa deja de servir al instante.
- `/api/mcp` es sin estado (un servidor por pedido, respuestas JSON); `GET` y `DELETE` responden 405. Estas rutas y
  las de OAuth aceptan cualquier origen sin cookies (CORS), porque usan llaves propias, nunca la sesión.

## En local

En `api/.env`: `APP_URL=http://localhost:5184` (la pantalla de permiso) y `API_ORIGIN=http://localhost:4011`. El
conector se prueba con el inspector de MCP o con Claude Code:

```bash
claude mcp add --transport http habitfer http://localhost:4011/api/mcp
```

## Archivos

- `api/src/oauth/`: utilidades puras (PKCE, direcciones, metadatos), servicio y rutas.
- `api/src/mcp/`: el servidor MCP y su ruta.
- `api/src/nutrition/assistant/tools.service.ts` y `tool-items.ts`: las herramientas de NutriFer.
- `web/src/pages/OAuthAuthorizePage.tsx`: la pantalla de permiso; `ConnectCard.tsx`: la tarjeta en Meta.
