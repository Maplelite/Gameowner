import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { canonicalize, checkSignature, ed25519PublicKey, isoDate, time } from '@mmorpg/licence';
import { signedBytes } from './bytes.js';
import { done, no, type Outcome } from './result.js';

export const planLabel = 'kc-plan-1';

/** What the signer believes about a customer's plan. */
export const planBody = z
  .object({
    v: z.literal(1),
    customer: z.string().min(1).max(200),
    plan: z.string().min(1).max(200),
    /** `past-due` is the billing provider's retry period; `suspended` and `ended` cover nothing. */
    state: z.enum(['active', 'past-due', 'suspended', 'ended']),
    /** The paid-until date or, after a failed payment, the end of the retry period (3.4). */
    coverEnd: isoDate,
    features: z.array(z.string().min(1).max(200)).max(100),
    limits: z.record(z.string(), z.number().int().nonnegative()),
    /** Rises with every change for the customer, so an old event cannot come back. */
    number: z.number().int().nonnegative().safe(),
    issuedAt: isoDate,
  })
  .strict();
export type PlanBody = z.infer<typeof planBody>;

export interface SignedPlan {
  body: PlanBody;
  signature: string;
  /** Which of the signer's plan sources signed it. */
  source: string;
}

/** A key allowed to say what a plan is: the billing provider's webhook key, or, before billing exists (H7c), the staff approval key. */
export interface PlanSource {
  id: string;
  publicKey: string;
}

/**
 * The billing provider's webhook, checked by the signer itself (hub.md 5.5). The API passes on
 * the raw body and the signature header; the endpoint secret is held only here. Features and
 * limits come from the signer's own catalogue, never from the event.
 */
export interface BillingConfig {
  /** Webhook endpoint secrets (more than one while one is being rotated). */
  secrets: string[];
  /** What each plan (the subscription's lookup key) includes. */
  catalogue: Record<string, { features: string[]; limits: Record<string, number> }>;
  /** How far the signature's own time may be from the signer's clock (5 minutes by default). */
  toleranceMs?: number;
}

const seconds = z.number().int().positive().safe();

/**
 * A Stripe subscription as the webhook carries it: the plan's lookup key is on the item's price
 * and, since API version 2025-03-31, the period end is on the item too (older versions have it
 * on the subscription).
 */
const billingEvent = z.object({
  id: z.string().min(1).max(200),
  type: z.string().max(200),
  created: seconds,
  data: z.object({
    object: z.object({
      customer: z.string().min(1).max(200),
      status: z.enum([
        'active',
        'trialing',
        'past_due',
        'unpaid',
        'canceled',
        'incomplete',
        'incomplete_expired',
        'paused',
      ]),
      current_period_end: seconds.optional(),
      current_period_start: seconds.optional(),
      items: z.object({
        data: z
          .array(
            z.object({
              current_period_end: seconds.optional(),
              current_period_start: seconds.optional(),
              price: z.object({ lookup_key: z.string().min(1).max(200) }),
            }),
          )
          .min(1)
          .max(20),
      }),
    }),
  }),
});

/** Secrets and catalogue are the operator's config: a slip there must stop the signer, not weaken it. */
export const minSecretLength = 32;

function checkBilling(billing: BillingConfig): void {
  for (const secret of billing.secrets) {
    if (typeof secret !== 'string' || secret.length < minSecretLength || secret.trim() !== secret) {
      throw new Error(
        `a billing webhook secret is empty or shorter than ${minSecretLength} characters`,
      );
    }
  }
  for (const [plan, entry] of Object.entries(billing.catalogue)) {
    const featuresOk =
      Array.isArray(entry?.features) &&
      entry.features.every((f) => typeof f === 'string' && f.length > 0 && f.length <= 200);
    const limitsOk =
      entry?.limits !== null &&
      typeof entry?.limits === 'object' &&
      Object.values(entry.limits).every((v) => Number.isSafeInteger(v) && v >= 0);
    if (!featuresOk || !limitsOk) {
      throw new Error(
        `catalogue plan ${plan}: features are ids and limits whole numbers of 0 or more`,
      );
    }
  }
}

const billingTypes = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
]);

const stateOf: Record<string, PlanBody['state']> = {
  active: 'active',
  trialing: 'active',
  past_due: 'past-due',
  unpaid: 'suspended',
  incomplete: 'suspended',
  paused: 'suspended',
  canceled: 'ended',
  incomplete_expired: 'ended',
};

export function planSignedBytes(body: PlanBody): Buffer {
  return signedBytes(planLabel, canonicalize(body));
}

/**
 * The plans the signer holds, from signed events the API passes on and the signer checks itself.
 * The API cannot invent a plan: it has no source key.
 */
export class PlanBook {
  private readonly plans = new Map<string, PlanBody>();
  private readonly eventIds = new Set<string>();

  constructor(
    private readonly sources: readonly PlanSource[],
    private readonly billing?: BillingConfig,
  ) {
    if (billing) checkBilling(billing);
  }

  /** Reads a provider event id back from the log at start. */
  noteEvent(id: string): void {
    this.eventIds.add(id);
  }

  /**
   * Checks a billing provider's raw webhook (Stripe's scheme: `t=<seconds>,v1=<hex>`, HMAC-SHA256
   * over `t.body`), a timing-safe compare, a time window, an event id never seen before, and an
   * order by the subscription event's own time. Returns the plan the signer will hold.
   */
  acceptBilling(
    rawBody: unknown,
    header: unknown,
    nowMs: number,
  ): Outcome<{ plan: PlanBody; eventId: string }> {
    const bad = (message: string) =>
      no<{ plan: PlanBody; eventId: string }>('plan-event-bad', message);
    if (!this.billing || this.billing.secrets.length === 0)
      return bad('no billing source is set up');
    if (typeof rawBody !== 'string' || typeof header !== 'string' || rawBody.length > 65_536) {
      return bad('not a billing event');
    }
    let t = '';
    const given: string[] = [];
    for (const part of header.split(',')) {
      const at = part.indexOf('=');
      const name = part.slice(0, at).trim();
      const value = part.slice(at + 1).trim();
      if (name === 't') t = value;
      else if (name === 'v1') given.push(value);
    }
    if (!/^\d{1,12}$/.test(t) || given.length === 0 || given.length > 5) {
      return bad('the signature header is not well formed');
    }
    const tolerance = this.billing.toleranceMs ?? 300_000;
    if (Math.abs(Number(t) * 1000 - nowMs) > Math.min(tolerance, 300_000)) {
      return bad('the billing signature is not from now');
    }
    let matched = false;
    for (const secret of this.billing.secrets) {
      const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
      for (const hex of given) {
        const bytes = /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
        if (bytes && timingSafeEqual(bytes, expected)) matched = true;
      }
    }
    if (!matched) return bad('the billing signature does not check');
    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      return bad('the billing event is not JSON');
    }
    const event = billingEvent.safeParse(json);
    if (!event.success || !billingTypes.has(event.data.type)) {
      return bad('not a subscription event');
    }
    const { id, created, data } = event.data;
    const object = data.object;
    const item = object.items.data[0] as (typeof object.items.data)[number];
    const lookupKey = item.price.lookup_key;
    const periodEnd = item.current_period_end ?? object.current_period_end;
    if (periodEnd === undefined) return bad('the subscription has no period end');
    if (this.eventIds.has(id)) return no('plan-event-old', `event ${id} was already taken`);
    const entry = Object.hasOwn(this.billing.catalogue, lookupKey)
      ? this.billing.catalogue[lookupKey]
      : undefined;
    if (!entry) return bad(`plan ${lookupKey} is not in the catalogue`);
    const state = stateOf[object.status];
    if (!state) return bad('unknown subscription status');
    // After a failed payment Stripe has already moved the period end on by a whole period that is
    // unpaid. Cover is then only the retry period (14 days) from the period start (hub.md 3.4).
    let coverSeconds = periodEnd;
    if (object.status === 'past_due') {
      const start = item.current_period_start ?? object.current_period_start ?? created;
      coverSeconds = Math.min(periodEnd, start + 14 * 86_400);
    }
    const body: PlanBody = {
      v: 1,
      customer: object.customer,
      plan: lookupKey,
      state: event.data.type === 'customer.subscription.deleted' ? 'ended' : state,
      coverEnd: new Date(coverSeconds * 1000).toISOString().slice(0, 19) + 'Z',
      features: [...entry.features],
      limits: { ...entry.limits },
      number: created,
      issuedAt: new Date(created * 1000).toISOString().slice(0, 19) + 'Z',
    };
    const parsed = planBody.safeParse(body);
    if (!parsed.success) return bad('the event does not make a plan');
    // Two genuine events can land in the same second: the later one taken replaces the earlier.
    const checked = this.order(parsed.data, true);
    return checked.ok ? done({ plan: checked.value, eventId: id }) : checked;
  }

  /** Is this the plan already held, to the letter? Then taking it again changes nothing. */
  isHeld(body: PlanBody): boolean {
    const held = this.plans.get(body.customer);
    return held !== undefined && canonicalize(held) === canonicalize(body);
  }

  get(customer: string): PlanBody | undefined {
    return this.plans.get(customer);
  }

  /** Reads one back from the log at start. */
  restore(body: PlanBody): void {
    const held = this.plans.get(body.customer);
    if (!held || body.number >= held.number) this.plans.set(body.customer, body);
  }

  accept(input: unknown): Outcome<PlanBody> {
    const shape = z
      .object({ body: planBody, signature: z.string().min(1).max(200), source: z.string() })
      .strict()
      .safeParse(input);
    if (!shape.success) return no('plan-event-bad', 'not a plan event');
    const { body, signature, source } = shape.data;
    const known = this.sources.find((s) => s.id === source);
    const key = known ? ed25519PublicKey(known.publicKey) : null;
    let bytes: Buffer;
    try {
      bytes = planSignedBytes(body);
    } catch {
      return no('plan-event-bad', 'not a plan event');
    }
    if (!key || !checkSignature(key, bytes, signature)) {
      return no('plan-event-bad', 'no plan source signed this event');
    }
    return this.order(body, false);
  }

  /** `tie`: an equal number with other contents replaces the held plan (billing events, each checked by HMAC). */
  private order(body: PlanBody, tie: boolean): Outcome<PlanBody> {
    if (time(body.coverEnd) > time(body.issuedAt) + 400 * 86_400_000) {
      return no('plan-event-bad', 'the cover end is too far from the event');
    }
    const held = this.plans.get(body.customer);
    if (held) {
      if (body.number < held.number) {
        return no('plan-event-old', `event ${body.number} is below the held ${held.number}`);
      }
      if (!tie && body.number === held.number && canonicalize(body) !== canonicalize(held)) {
        return no('plan-event-old', `event ${body.number} is held with other contents`);
      }
    }
    return done(body);
  }

  set(body: PlanBody): void {
    this.plans.set(body.customer, body);
  }
}
