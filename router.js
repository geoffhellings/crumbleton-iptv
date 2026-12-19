// Request dispatch: every route says up front which methods it takes and who may use it, and one place
// enforces that. A route can't forget a check: a test walks the table and tries each route as a stranger,
// a signed-in non-admin and another screen.
'use strict';

/**
 * Who may use a route.
 *  - 'public':   anyone (icons, libraries, health, the sign-in page). The handler does any check itself.
 *  - 'page':     signed in; a visitor who isn't is sent to the sign-in page (the player page).
 *  - 'app':      signed in, and asked by our own page (never another website).
 *  - 'admin':    'app', and an admin (admin PIN within the hour, or an admin profile).
 *  - 'manage':   'app', and allowed to change what every screen shares (an admin, or no admin set up yet).
 * @typedef {'public'|'page'|'app'|'admin'|'manage'} Access
 */

/**
 * Which resource in the request must belong to this sign-in.
 *  - 'sid':       the playback id in ?sid= (checked here; unknown ids are refused too)
 *  - 'ts':        the rewind copy in ?ts= (checked here; required)
 *  - 'handler':   the handler checks it itself (/stream: a channel request claims a new id, a piece must match)
 *  - 'recording': recorder.js checks each recording and series rule against the profile
 * @typedef {'sid'|'ts'|'handler'|'recording'} Owner
 */

/**
 * @typedef {object} Route
 * @property {string} path               the exact path
 * @property {string[]} methods          'GET' (HEAD too) and/or 'POST'
 * @property {Access} access
 * @property {Owner} [owner]
 * @property {() => boolean} [enabled]   false: as if the route weren't there
 * @property {string} [refused]          the message when access is refused (default "Admins only")
 * @property {(ctx: RouteContext) => void} [notOwned]  the answer when the owner check fails (default 404)
 * @property {(ctx: RouteContext) => void} handler
 */

/**
 * @typedef {object} RouteContext
 * @property {import('http').IncomingMessage} req
 * @property {import('http').ServerResponse} res
 * @property {string} pathname
 * @property {Object<string, string>} query
 */

const ACCESS = new Set(['public', 'page', 'app', 'admin', 'manage']);
const OWNERS = new Set(['sid', 'ts', 'handler', 'recording']);
const METHODS = new Set(['GET', 'POST']);
// The proxy's own play ids (rec-, ts-, plex-, hub-, anon-) are never a screen's (security review 2026-12-18, F4)
const validId = s => typeof s === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(s) && !/^(rec|ts|plex|hub|anon)-/i.test(s);

/**
 * Checks the table once at start-up: a malformed route stops the proxy instead of being open by accident.
 * @param {Route[]} routes
 */
function checkRoutes(routes) {
  const seen = new Set();
  for (const route of routes) {
    const where = `route ${route.path}`;
    if (typeof route.path !== 'string' || !route.path.startsWith('/')) throw new Error(`${where}: bad path`);
    if (seen.has(route.path)) throw new Error(`${where}: listed twice`);
    seen.add(route.path);
    if (!Array.isArray(route.methods) || !route.methods.length || !route.methods.every(m => METHODS.has(m))) {
      throw new Error(`${where}: methods must be GET and/or POST`);
    }
    if (!ACCESS.has(route.access)) throw new Error(`${where}: access must be one of ${[...ACCESS].join(', ')}`);
    if (route.owner !== undefined && !OWNERS.has(route.owner)) throw new Error(`${where}: unknown owner rule`);
    if (typeof route.handler !== 'function') throw new Error(`${where}: no handler`);
  }
}

/**
 * @param {object} options
 * @param {Route[]} options.routes
 * @param {(req) => boolean} options.isSignedIn
 * @param {(req) => boolean} options.isCrossSite
 * @param {(req) => boolean} options.isAdmin
 * @param {(req) => boolean} options.canManage
 * @param {(req, id: string, claim: boolean) => boolean} options.ownsPlay
 * @param {(...args) => void} options.logErr
 * @returns {{ dispatch: (ctx: RouteContext) => void, routes: Route[] }}
 */
function createRouter({ routes, isSignedIn, isCrossSite, isAdmin, canManage, ownsPlay, logErr }) {
  checkRoutes(routes);
  const byPath = new Map(routes.map(route => [route.path, route]));

  function send(res, code, text, headers = {}) {
    res.writeHead(code, { 'Content-Type': 'text/plain', ...headers });
    res.end(text);
  }

  // Signed in and asked by our own page: shared by every route that isn't public
  function passesSignIn(ctx, access) {
    const { req, res, pathname } = ctx;
    if (!isSignedIn(req)) {
      if (access === 'page') {
        res.writeHead(303, { Location: '/login' });
        res.end();
      } else {
        send(res, 401, 'PIN required', { 'X-Crumbelton-Auth': 'required' });
      }
      return false;
    }
    if (access !== 'page' && isCrossSite(req)) {
      logErr('[BLOCKED] cross-site request from', req.headers.origin || req.headers.referer || '?', 'to', pathname);
      send(res, 403, 'Forbidden');
      return false;
    }
    return true;
  }

  function passesOwner(ctx, route) {
    const { req, query } = ctx;
    if (route.owner === 'sid') {
      if (!validId(query.sid) || ownsPlay(req, query.sid, false)) return true;
    } else if (route.owner === 'ts') {
      if (!validId(query.ts)) {
        send(ctx.res, 400, 'Missing ts');
        return false;
      }
      if (ownsPlay(req, 'ts-' + query.ts, false)) return true;
    } else {
      return true;   // 'handler' and 'recording': checked by the handler (or recorder.js)
    }
    if (route.notOwned) route.notOwned(ctx);
    else send(ctx.res, 404, '');
    return false;
  }

  /** @param {RouteContext} ctx */
  function dispatch(ctx) {
    const { req, res, pathname } = ctx;
    let route = byPath.get(pathname);
    if (route && route.enabled && !route.enabled()) route = undefined;
    const method = req.method === 'HEAD' ? 'GET' : req.method;

    if (!route) {
      // Not ours: the same answers as before the table (no hint to a stranger about what exists)
      if (method !== 'GET') return send(res, 405, '');
      if (!passesSignIn(ctx, 'app')) return;
      return send(res, 404, 'Not found');
    }
    if (!route.methods.includes(method)) return send(res, 405, '');

    if (route.access !== 'public') {
      if (!passesSignIn(ctx, route.access)) return;
      const role = route.access === 'admin' ? isAdmin(req) : route.access === 'manage' ? canManage(req) : true;
      if (!role) {
        res.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: route.refused || 'Admins only' }));
        return;
      }
    }
    if (route.owner && !passesOwner(ctx, route)) return;
    route.handler(ctx);
  }

  return { dispatch, routes };
}

module.exports = { createRouter, checkRoutes };
