// Staging gateway exposes browser APIs only. Internal service routes stay private.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const route = url.pathname.match(/^\/__stage\/(auth|payments|bookings|products|render)(\/.*)$/);
    if (url.pathname.startsWith('/__stage/tenant/') || url.pathname.startsWith('/assets/')) return env.RENDER.fetch(request);
    if (!route) return env.STATIC.fetch(request);

    const [, service, path] = route;
    if (service === 'render' && path === '/api/live-preview') {
      return env.RENDER.fetch(new Request(new URL(path + url.search, url), request));
    }
    if (service === 'auth' && /^\/dashboard(?:\/(?:customer|admin)(?:\.html)?)?\/?$/.test(path)) {
      const page = path.includes('/admin') ? 'admin' : 'customer';
      return Response.redirect(new URL('/dashboard/' + page + '.html', url), 302);
    }
    if (path.startsWith('/api/admin/') || /^\/(?:internal(?:\/|$)|admin(?:\/|$)|run(?:\/|$)|auth\/google\/)/.test(path)
      || path === '/deposit-confirmed' || path === '/deposit/charge') {
      return new Response('Not found', { status: 404 });
    }
    const worker = { auth: env.AUTH, payments: env.PAYMENTS, bookings: env.BOOKINGS, products: env.PRODUCTS }[service];
    if (!worker) return new Response('Not found', { status: 404 });
    return worker.fetch(new Request(new URL(path + url.search, url), request));
  }
};
