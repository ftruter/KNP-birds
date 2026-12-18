import { withCache } from './cache.js'
import { bindMcpRequest, MCP_PATH, mcpHandler } from './mcp.js'
import { parseUrl } from './route.js'
import { methodNotAllowed, serverError } from './respond.js'
import { handleSightings, SIGHTINGS_PATH } from './sightings.js'
import { renderRoute } from './site.js'

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (url.pathname === MCP_PATH) {
      bindMcpRequest(request, env)
      return mcpHandler(request, env, ctx)
    }
    return handleRequest(request, env, ctx)
  },
}

export const handleRequest = async (request, env, ctx) => {
  const url = new URL(request.url)
  if (url.pathname === SIGHTINGS_PATH) return handleSightings(request, env)
  let format = 'html'
  try {
    const route = parseUrl(url)
    format = route.format || 'html'
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return methodNotAllowed(format, url.origin)
    }
    return await withCache(
      request,
      ctx,
      () => renderRoute(request, env, route),
      env,
    )
  } catch (error) {
    console.error(
      JSON.stringify({
        message: 'request failed',
        path: url.pathname,
        error: error instanceof Error ? error.message : String(error),
      }),
    )
    return serverError(format, url.origin)
  }
}
