// Cloudflare Worker entry: stateless Streamable HTTP at /mcp, no auth, no KV, no Durable Objects.
// Upstream NCBI PubMed answers are cached at the edge only for 2xx responses (300-599 are never cached).
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { createServer, TOOL_INFO, VERSION, META } from './tools.js';
import { fetchWithRetry } from './fetch-node.js';
import { BUNDLE_URL, CHECK_URL, FREE_SERVERS_URL, REPO, SERVICES_URL } from './core.js';
import type { FetchText } from './types.js';

export function normalizeProtocolVersion(request: Request): Request {
  const v = request.headers.get('mcp-protocol-version')?.trim();
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v <= LATEST_PROTOCOL_VERSION) return request;
  const headers = new Headers(request.headers);
  headers.set('mcp-protocol-version', LATEST_PROTOCOL_VERSION);
  return new Request(request, { headers });
}

export const fetchTextEdge: FetchText = (url, opts = {}) =>
  fetchWithRetry(url, opts, {
    cf: {
      cacheEverything: true,
      cacheTtlByStatus: { '200-299': Math.max(30, opts.cacheTtl ?? 1800), '300-599': 0 },
    },
  } as RequestInit);

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version',
};

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

function home(origin: string): Response {
  const url = `${origin}/mcp`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${REPO}</title><meta name="description" content="${esc(META.metaDescription)}">
<style>body{font:16px/1.55 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1d2731;background:#fff}code,pre{background:#f1f4f7;border-radius:4px}pre{padding:.7rem;overflow-x:auto}code{padding:0 .25rem}td{padding:.3rem .5rem;vertical-align:top;border-bottom:1px solid #e3e8ee}a{color:#0b5cad}</style></head><body>
<h1>${REPO}</h1>
<p>${esc(META.intro)} No key, no sign-up. Version ${VERSION}.</p>
<h2>Tools</h2><table>${TOOL_INFO.map((t) => `<tr><td><code>${t.name}</code></td><td>${esc(t.blurb)}</td></tr>`).join('')}</table>
<h2>Connect</h2>
<p>Free keyless hosted endpoint (Streamable HTTP, no token, no sign-up):</p>
<pre>${url}</pre>
<p>Source and install notes for Claude, Cursor, VS Code, and local stdio: <a href="https://github.com/theluckystrike/${REPO}">github.com/theluckystrike/${REPO}</a></p>
<h2>Upgrade and Services</h2>
<p>Explore commercial MCP servers in the <a href="${BUNDLE_URL}">Zovo Pro MCP Bundle</a>.</p>
<p>Run automated MCP compliance checks at <a href="${CHECK_URL}">McpStamp Check</a> or book a security audit at <a href="${SERVICES_URL}">McpStamp Audit Services</a>.</p>
<p>Browse all free live-data MCP servers on <a href="${FREE_SERVERS_URL}">mcpstamp.com/free-servers</a>.</p>
</body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/' && request.method === 'GET') return home(url.origin);
    if (url.pathname === '/health') return Response.json({ ok: true, name: REPO, version: VERSION });
    if (url.pathname !== '/mcp' && url.pathname !== '/mcp/') {
      return new Response('Not found. The MCP endpoint is /mcp', { status: 404 });
    }
    if (request.method !== 'POST') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed. This stateless server accepts POST only.' },
          id: null,
        }),
        { status: 405, headers: { 'content-type': 'application/json', Allow: 'POST, OPTIONS', ...CORS } }
      );
    }
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const server = createServer(fetchTextEdge);
    await server.connect(transport);
    const res = await transport.handleRequest(normalizeProtocolVersion(request));
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  },
};
