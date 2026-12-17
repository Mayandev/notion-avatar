-- One grant per PaymentIntent. NULL is allowed for non-Stripe grants.
CREATE UNIQUE INDEX IF NOT EXISTS credit_packages_payment_intent_unique
  ON public.credit_packages (stripe_payment_intent_id);
CREATE UNIQUE INDEX IF NOT EXISTS resource_purchases_payment_intent_unique
  ON public.resource_purchases (stripe_payment_intent_id);
