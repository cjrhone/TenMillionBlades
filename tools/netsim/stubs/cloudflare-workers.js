// Stand-in for the `cloudflare:workers` module: the base class Durable Objects extend.
export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }
