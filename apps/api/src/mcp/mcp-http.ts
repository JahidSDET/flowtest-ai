import type { INestApplication } from '@nestjs/common';
import type { Express, Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { FlowTestClient, createServer } from '@flowtest/mcp';
import type { OAuthService } from '../oauth/oauth.service.js';

/** Where the API can reach itself: its own listening port on the loopback address. */
function selfUrl(app: INestApplication): string {
  const addr = app.getHttpServer().address() as { port: number } | string | null;
  const port = addr && typeof addr === 'object' ? addr.port : Number(process.env.PORT ?? 4000);
  return `http://127.0.0.1:${port}`;
}

/**
 * On 401 the header points apps at the OAuth metadata (RFC 9728), so Claude on the web or a phone can start
 * the sign-in by itself; `error="invalid_token"` tells it to refresh an expired token first.
 */
const rpcError = (
  res: Response,
  status: number,
  message: string,
  auth?: { metadata?: string; invalid?: boolean },
) => {
  if (status === 401) {
    const parts = ['Bearer realm="flowtest"'];
    if (auth?.invalid) parts.push('error="invalid_token"');
    if (auth?.metadata) parts.push(`resource_metadata="${auth.metadata}"`);
    res.setHeader('WWW-Authenticate', parts.join(', '));
  }
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
};

/**
 * Remote Claude connector: MCP over Streamable HTTP at /api/v1/mcp, so Claude can use FlowTest with no
 * Node install and no downloaded file (Claude Code: `claude mcp add --transport http flowtest <address>
 * --header "Authorization: Bearer ft_..."`). It sits under /api, so the existing proxy rules already route it.
 *
 * The caller's API token is passed straight on to the normal REST API, which applies its scopes, project
 * limit, rate limits and audit exactly as for any other API call: this endpoint has no powers of its own.
 * Stateless: every request builds a fresh server, so nothing is kept between calls.
 */
export function mountMcp(app: INestApplication, express: Express, oauth?: OAuthService): void {
  express.post('/api/v1/mcp', async (req: Request, res: Response) => {
    const header = req.headers.authorization ?? '';
    const token = /^Bearer (ft_[A-Za-z0-9_-]+)$/.exec(header)?.[1];
    const metadata = oauth?.resourceMetadataUrl;
    if (!token)
      return rpcError(
        res,
        401,
        'Sign in to FlowTest Genius when your app asks, or send a FlowTest Genius API token as "Authorization: Bearer ft_...". Create one in FlowTest Genius under Settings, API tokens.',
        { metadata },
      );
    // An expired or revoked token answers 401 here, not a tool error, so the app knows to refresh or sign in again.
    if (oauth && (await oauth.bearerState(token)) !== 'ok')
      return rpcError(res, 401, 'This token has expired or was revoked. Connect again.', {
        metadata,
        invalid: true,
      });
    const server = createServer(new FlowTestClient(selfUrl(app), token));
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) rpcError(res, 500, 'The connector could not handle this request.');
    }
  });
  const notAllowed = (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST');
    rpcError(res, 405, 'This connector answers POST requests only.');
  };
  express.get('/api/v1/mcp', notAllowed);
  express.delete('/api/v1/mcp', notAllowed);
}
