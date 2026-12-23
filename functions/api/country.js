// Cloudflare Pages Function: GET /api/country
// Returns the visitor's country code (country only, never an address), taken from Cloudflare's own request data.
// UNTESTED: needs to be deployed on Cloudflare to run.

export function onRequestGet(ctx) {
  const req = ctx.request;
  const country = (req.cf && req.cf.country) || req.headers.get('CF-IPCountry') || '';
  return new Response(JSON.stringify({ country: /^[A-Z]{2}$/.test(country) ? country : '' }), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store' // differs for every visitor, so never share a cached copy
    }
  });
}
