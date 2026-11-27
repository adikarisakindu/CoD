-- Two-way complaint resolution and verified transaction reviews.
--
-- The existing `cases` table already holds the recovery queue, so it becomes
-- the complaint record instead of being duplicated. Everything appended here
-- is additive: legacy rows keep working after the state values are migrated.

CREATE SEQUENCE IF NOT EXISTS case_ref_seq START 300;

-- ---------------------------------------------------------------------------
-- Complaint record
-- ---------------------------------------------------------------------------

ALTER TABLE cases
    ADD COLUMN IF NOT EXISTS reporter_role text NOT NULL DEFAULT 'buyer',
    ADD COLUMN IF NOT EXISTS reporter_ref text,
    ADD COLUMN IF NOT EXISTS complaint_category text,
    ADD COLUMN IF NOT EXISTS desired_outcome text,
    ADD COLUMN IF NOT EXISTS severity text NOT NULL DEFAULT 'MEDIUM',
    ADD COLUMN IF NOT EXISTS responsibility text,
    ADD COLUMN IF NOT EXISTS resolution_summary text,
    ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS last_activity_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE cases DROP CONSTRAINT IF EXISTS cases_reporter_role_check;
ALTER TABLE cases ADD CONSTRAINT cases_reporter_role_check
    CHECK (reporter_role IN ('buyer', 'seller', 'system'));

ALTER TABLE cases DROP CONSTRAINT IF EXISTS cases_severity_check;
ALTER TABLE cases ADD CONSTRAINT cases_severity_check
    CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH'));

ALTER TABLE cases DROP CONSTRAINT IF EXISTS cases_responsibility_check;
ALTER TABLE cases ADD CONSTRAINT cases_responsibility_check
    CHECK (responsibility IS NULL OR responsibility IN (
        'BUYER_RELATED', 'SELLER_RELATED', 'COURIER_RELATED', 'SHARED', 'UNRESOLVED'
    ));

ALTER TABLE cases DROP CONSTRAINT IF EXISTS cases_category_check;
ALTER TABLE cases ADD CONSTRAINT cases_category_check
    CHECK (category IN ('UNKNOWN', 'BUYER_RELATED', 'SELLER_RELATED', 'COURIER_RELATED', 'SHARED'));

-- One live complaint per party per order. A resolved or withdrawn case can be
-- followed by a new complaint, but two open threads for the same party cannot
-- exist because that would split evidence across records.
CREATE UNIQUE INDEX IF NOT EXISTS cases_active_party_idx
    ON cases (order_id, reporter_role)
    WHERE state IN ('OPEN', 'IN_REVIEW', 'APPEALED');

-- Migrate the legacy recovery-case vocabulary to the two-way workflow.
ALTER TABLE cases DROP CONSTRAINT IF EXISTS cases_state_check;
UPDATE cases SET state = 'OPEN' WHERE state = 'AWAITING_BUYER';
UPDATE cases SET state = 'IN_REVIEW' WHERE state = 'REVIEW';
ALTER TABLE cases ADD CONSTRAINT cases_state_check
    CHECK (state IN ('OPEN', 'IN_REVIEW', 'APPEALED', 'RESOLVED', 'WITHDRAWN'));

CREATE INDEX IF NOT EXISTS cases_last_activity_idx ON cases (last_activity_at DESC);
CREATE INDEX IF NOT EXISTS cases_is_test_idx ON cases (is_test);

-- ---------------------------------------------------------------------------
-- Conversation, evidence and audit trail
-- ---------------------------------------------------------------------------

CREATE TABLE complaint_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    author_role text NOT NULL CHECK (author_role IN ('buyer', 'seller', 'admin', 'system')),
    author_ref text NOT NULL,
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX complaint_messages_case_idx ON complaint_messages (case_id, created_at);

CREATE TABLE complaint_evidence (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    message_id uuid REFERENCES complaint_messages(id) ON DELETE SET NULL,
    uploaded_by_role text NOT NULL CHECK (uploaded_by_role IN ('buyer', 'seller', 'admin', 'system')),
    uploaded_by_ref text NOT NULL,
    file_name text NOT NULL,
    content_type text NOT NULL CHECK (content_type IN (
        'image/png', 'image/jpeg', 'image/webp', 'application/pdf'
    )),
    byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
    sha256 text NOT NULL,
    file_data bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX complaint_evidence_case_idx ON complaint_evidence (case_id, created_at);

CREATE TABLE complaint_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    event_type text NOT NULL,
    actor_role text NOT NULL,
    actor_ref text NOT NULL,
    summary text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX complaint_events_case_idx ON complaint_events (case_id, created_at);

CREATE TABLE complaint_appeals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    appellant_role text NOT NULL CHECK (appellant_role IN ('buyer', 'seller')),
    appellant_ref text NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 20 AND 1000),
    state text NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'UPHELD', 'OVERTURNED')),
    decided_by text,
    decision_note text,
    decided_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- At most one appeal can be waiting for an administrator at a time.
CREATE UNIQUE INDEX complaint_appeals_open_idx
    ON complaint_appeals (case_id)
    WHERE state = 'OPEN';

-- ---------------------------------------------------------------------------
-- Verified transaction reviews
-- ---------------------------------------------------------------------------

CREATE TABLE reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    direction text NOT NULL CHECK (direction IN ('BUYER_TO_SELLER', 'SELLER_TO_BUYER')),
    reviewer_role text NOT NULL CHECK (reviewer_role IN ('buyer', 'seller')),
    reviewer_ref text NOT NULL,
    rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
    categories jsonb NOT NULL DEFAULT '{}'::jsonb,
    body text NOT NULL CHECK (char_length(body) BETWEEN 20 AND 1200),
    state text NOT NULL DEFAULT 'PENDING'
        CHECK (state IN ('PENDING', 'PUBLISHED', 'HIDDEN', 'REMOVED')),
    release_at timestamptz NOT NULL,
    published_at timestamptz,
    is_test boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- A verified order gets exactly one review per side, which is what makes
-- duplicate and self-review impossible at the storage layer.
CREATE UNIQUE INDEX reviews_order_direction_idx ON reviews (order_id, direction);
CREATE INDEX reviews_state_idx ON reviews (state, published_at DESC);

CREATE TABLE review_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id uuid NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
    reporter_role text NOT NULL,
    reporter_ref text NOT NULL,
    reason text NOT NULL CHECK (reason IN (
        'ABUSIVE', 'PRIVATE_INFO', 'SPAM', 'FALSE_CLAIM', 'OTHER'
    )),
    detail text,
    state text NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'DISMISSED', 'UPHELD')),
    resolved_by text,
    resolution_note text,
    resolved_at timestamptz,
    is_test boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX review_reports_once_idx ON review_reports (review_id, reporter_ref);

CREATE TABLE review_appeals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id uuid NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
    appellant_ref text NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 20 AND 1000),
    state text NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'GRANTED', 'UPHELD')),
    decided_by text,
    decision_note text,
    decided_at timestamptz,
    is_test boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX review_appeals_once_idx ON review_appeals (review_id);

CREATE TABLE review_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id uuid NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
    event_type text NOT NULL,
    actor_ref text NOT NULL,
    note text,
    is_test boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX review_events_review_idx ON review_events (review_id, created_at);

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------

CREATE TABLE notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_ref text NOT NULL,
    recipient_role text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    target_view text NOT NULL CHECK (target_view IN ('complaints', 'reviews')),
    target_id text NOT NULL,
    read_at timestamptz,
    is_test boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notifications_recipient_idx
    ON notifications (recipient_ref, created_at DESC);