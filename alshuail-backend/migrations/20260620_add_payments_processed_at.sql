-- Add processed_at for gateway-backed payment verification.
-- The Moyasar verification update marks when a gateway payment becomes paid.
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ;

COMMENT ON COLUMN payments.processed_at IS
  'Timestamp when a payment was processed by a gateway or approval workflow.';
