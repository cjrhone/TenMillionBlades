// Node module hook: the worker imports `cloudflare:workers`, which only exists on Cloudflare.
export async function resolve(specifier, context, next) {
  if (specifier === 'cloudflare:workers') return { url: new URL('./stubs/cloudflare-workers.js', import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
