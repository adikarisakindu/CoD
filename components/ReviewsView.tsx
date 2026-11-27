"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
    AlertCircle,
    Flag,
    MessageSquareQuote,
    PencilLine,
    ShieldAlert,
    ShieldCheck,
    Star,
    X
} from "lucide-react";
import type { Review, ReviewData, ReviewQueueItem, Role } from "@/lib/demo";
import {
    REVIEW_CATEGORIES,
    REVIEW_REPORT_REASONS,
    REVIEW_STATE_LABELS,
    type ReviewDirection
} from "@/lib/reviews";
import { formatDate, formatDateTime, plural } from "@/lib/format";
import { StarInput, StarRating } from "./Stars";
import { PageHeading } from "./PageHeading";

type Toast = (message: string, kind?: "success" | "error") => void;

const stateTone = (state: Review["state"]): string =>
    state === "PUBLISHED" ? "ok" : state === "PENDING" ? "warn" : "danger";

function categoryLabel(direction: ReviewDirection, key: string): string {
    return (
        REVIEW_CATEGORIES[direction].find((item) => item.key === key)?.label ?? key
    );
}

export function ReviewsView({
    role,
    focusOrderRef,
    onFocusConsumed,
    onToast
}: {
    role: Role;
    focusOrderRef: string | null;
    onFocusConsumed: () => void;
    onToast: Toast;
}) {
    const [data, setData] = useState<ReviewData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [writingFor, setWritingFor] = useState<ReviewQueueItem | null>(null);
    const [reporting, setReporting] = useState<Review | null>(null);
    const [appealing, setAppealing] = useState<Review | null>(null);

    const reload = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch("/api/reviews", { cache: "no-store" });
            const payload = (await res.json()) as {
                ok?: boolean;
                data?: ReviewData;
                error?: string;
            };
            if (!res.ok || !payload.ok || !payload.data) {
                throw new Error(payload.error || "Reviews could not be loaded.");
            }
            setData(payload.data);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Reviews could not be loaded.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void reload();
    }, [reload]);

    // A notification or an order button can point at one order. Once the payload
    // is in, the matching eligible transaction opens the review form; the request
    // is consumed either way so returning to this view never reopens it.
    useEffect(() => {
        if (!focusOrderRef || !data) return;
        const match = data.eligible.find((item) => item.orderId === focusOrderRef);
        if (match) setWritingFor(match);
        onFocusConsumed();
    }, [focusOrderRef, data, onFocusConsumed]);

    const eligible = data?.eligible ?? [];
    const mine = data?.mine ?? [];
    const received = data?.received ?? [];
    const summary = data?.publicStore.summary;
    const canWrite = (role === "buyer" || role === "merchant") && eligible.length > 0;

    const highlight = useMemo(
        () => (review: Review) => review.orderId === focusOrderRef,
        [focusOrderRef]
    );

    return (
        <>
            <PageHeading
                eyebrow="Verified transactions"
                title={role === "admin" ? "Review moderation" : "Reviews & feedback"}
                description={
                    role === "admin"
                        ? "Reports and appeals are decided by a human. Nothing is hidden or restored automatically."
                        : "Only delivered transactions can be reviewed. Publication is double-blind, so neither side can retaliate against the other's text."
                }
                meta={[
                    {
                        label: "Published rating",
                        value:
                            summary?.status === "available" && summary.average !== null
                                ? `${summary.average.toFixed(1)}/5`
                                : "Not enough data"
                    },
                    { label: "Awaiting your review", value: String(eligible.length) }
                ]}
            >
                {canWrite && (
                    <button className="btn btn-primary" onClick={() => setWritingFor(eligible[0])} type="button">
                        <PencilLine />
                        Write a review
                    </button>
                )}
            </PageHeading>

            {loading && (
                <div className="panel">
                    <div className="empty">
                        <span className="spinner" aria-hidden="true" />
                        <p>Loading verified reviews…</p>
                    </div>
                </div>
            )}

            {error && !loading && (
                <div className="notice danger" role="alert" style={{ marginBottom: 12 }}>
                    <AlertCircle />
                    <span>{error}</span>
                    <button className="btn btn-secondary btn-sm" onClick={() => void reload()} type="button">
                        Try again
                    </button>
                </div>
            )}

            {data && !loading && (
                <div className="overview-grid">
                    <div className="overview-stack">
                        {role !== "admin" && (
                            <section className="panel" aria-labelledby="reviews-write-title">
                                <div className="panel-head">
                                    <div>
                                        <h2 className="panel-title" id="reviews-write-title">
                                            Awaiting your review
                                        </h2>
                                        <p className="panel-sub">
                                            Verified deliveries only · one review per side per order
                                        </p>
                                    </div>
                                    <span className="pill neutral plain">{eligible.length}</span>
                                </div>
                                {eligible.length === 0 ? (
                                    <div className="empty compact">
                                        <p>
                                            {role === "buyer"
                                                ? "No delivered orders are waiting for your review."
                                                : "Every delivered order in your store has seller feedback."}
                                        </p>
                                    </div>
                                ) : (
                                    <ul className="queue">
                                        {eligible.map((item) => (
                                            <li key={item.orderId}>
                                                <button
                                                    className="queue-item"
                                                    onClick={() => setWritingFor(item)}
                                                    type="button"
                                                >
                                                    <span className="queue-copy">
                                                        <span className="queue-title">
                                                            {item.orderId} · {item.item}
                                                        </span>
                                                        <span className="queue-meta">
                                                            Delivered {formatDate(item.deliveredAt)} ·{" "}
                                                            {role === "merchant" ? item.buyer : "Kavindu Stores"}
                                                        </span>
                                                    </span>
                                                    <PencilLine aria-hidden="true" />
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </section>
                        )}

                        <section className="panel" aria-labelledby="reviews-mine-title">
                            <div className="panel-head">
                                <div>
                                    <h2 className="panel-title" id="reviews-mine-title">
                                        Your reviews
                                    </h2>
                                    <p className="panel-sub">
                                        Pending rows publish together once both sides submit, or after 14 days
                                    </p>
                                </div>
                                <span className="pill neutral plain">{mine.length}</span>
                            </div>
                            {mine.length === 0 ? (
                                <div className="empty compact">
                                    <p>You have not written a review yet.</p>
                                </div>
                            ) : (
                                <div className="review-list">
                                    {mine.map((review) => (
                                        <ReviewCard
                                            key={review.id}
                                            review={review}
                                            highlighted={highlight(review)}
                                            onReport={null}
                                            onAppeal={
                                                (review.state === "HIDDEN" || review.state === "REMOVED") && !review.appeal
                                                    ? () => setAppealing(review)
                                                    : null
                                            }
                                        />
                                    ))}
                                </div>
                            )}
                        </section>

                        {role !== "admin" && (
                            <section className="panel" aria-labelledby="reviews-received-title">
                                <div className="panel-head">
                                    <div>
                                        <h2 className="panel-title" id="reviews-received-title">
                                            Feedback received
                                        </h2>
                                        <p className="panel-sub">
                                            {role === "buyer"
                                                ? "Private seller feedback about this transaction. Never shown publicly."
                                                : "Published buyer feedback about your store."}
                                        </p>
                                    </div>
                                    <span className="pill neutral plain">{received.length}</span>
                                </div>
                                {received.length === 0 ? (
                                    <div className="empty compact">
                                        <p>Nothing published yet. Double-blind reviews appear once released.</p>
                                    </div>
                                ) : (
                                    <div className="review-list">
                                        {received.map((review) => (
                                            <ReviewCard
                                                key={review.id}
                                                review={review}
                                                highlighted={highlight(review)}
                                                onReport={
                                                    review.state === "PUBLISHED" && !review.isAuthor
                                                        ? () => setReporting(review)
                                                        : null
                                                }
                                                onAppeal={null}
                                            />
                                        ))}
                                    </div>
                                )}
                            </section>
                        )}

                        {role === "admin" && data.moderation && (
                            <ModerationQueue
                                reports={data.moderation.reports}
                                appeals={data.moderation.appeals}
                                onDone={async (message) => {
                                    onToast(message);
                                    await reload();
                                }}
                                onToast={onToast}
                            />
                        )}

                        {role === "admin" && (
                            <section className="panel" aria-labelledby="reviews-published-title">
                                <div className="panel-head">
                                    <div>
                                        <h2 className="panel-title" id="reviews-published-title">
                                            Published reviews
                                        </h2>
                                        <p className="panel-sub">Store-wide record available to moderation</p>
                                    </div>
                                    <span className="pill neutral plain">{received.length}</span>
                                </div>
                                {received.length === 0 ? (
                                    <div className="empty compact">
                                        <p>No published reviews yet.</p>
                                    </div>
                                ) : (
                                    <div className="review-list">
                                        {received.map((review) => (
                                            <ReviewCard
                                                key={review.id}
                                                review={review}
                                                highlighted={highlight(review)}
                                                onReport={null}
                                                onAppeal={null}
                                            />
                                        ))}
                                    </div>
                                )}
                            </section>
                        )}
                    </div>

                    <div className="overview-stack">
                        <RatingSummaryPanel data={data} />

                        {role === "buyer" && data.received.length > 0 && (
                            <div className="notice info">
                                <ShieldCheck />
                                <span>
                                    Seller feedback about you is visible only to you and this store. It never becomes
                                    a public score.
                                </span>
                            </div>
                        )}

                        {data.buyerReliability && <ReliabilityPanel buyers={data.buyerReliability} />}

                        {role !== "admin" && (
                            <section className="panel" aria-labelledby="reviews-public-title">
                                <div className="panel-head">
                                    <div>
                                        <h2 className="panel-title" id="reviews-public-title">
                                            Published store reviews
                                        </h2>
                                        <p className="panel-sub">Verified buyers · public display names only</p>
                                    </div>
                                </div>
                                {data.publicStore.reviews.length === 0 ? (
                                    <div className="empty compact">
                                        <p>No published reviews for this store yet.</p>
                                    </div>
                                ) : (
                                    <ul className="public-review-list">
                                        {data.publicStore.reviews.slice(0, 6).map((review) => (
                                            <li key={review.id}>
                                                <div className="public-review-head">
                                                    <StarRating value={review.rating} />
                                                    <span>{formatDate(review.publishedAt ?? review.createdAt)}</span>
                                                </div>
                                                <p className="public-review-body">{review.body}</p>
                                                <p className="cell-sub">{review.authorName}</p>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </section>
                        )}
                    </div>
                </div>
            )}

            {writingFor && (
                <ReviewForm
                    item={writingFor}
                    direction={role === "merchant" ? "SELLER_TO_BUYER" : "BUYER_TO_SELLER"}
                    onClose={() => setWritingFor(null)}
                    onCreated={async (message) => {
                        setWritingFor(null);
                        onToast(message);
                        await reload();
                    }}
                    onToast={onToast}
                />
            )}

            {reporting && (
                <ReportForm
                    review={reporting}
                    onClose={() => setReporting(null)}
                    onCreated={async () => {
                        setReporting(null);
                        onToast("Report sent to the moderation queue.");
                        await reload();
                    }}
                    onToast={onToast}
                />
            )}

            {appealing && (
                <AppealForm
                    review={appealing}
                    onClose={() => setAppealing(null)}
                    onCreated={async () => {
                        setAppealing(null);
                        onToast("Appeal filed for independent moderation review.");
                        await reload();
                    }}
                    onToast={onToast}
                />
            )}
        </>
    );
}

function ReviewCard({
    review,
    highlighted,
    onReport,
    onAppeal
}: {
    review: Review;
    highlighted: boolean;
    onReport: (() => void) | null;
    onAppeal: (() => void) | null;
}) {
    return (
        <article className={`review-card ${highlighted ? "is-focus" : ""}`}>
            <div className="review-card-head">
                <div>
                    <span className="review-order">{review.orderId}</span>
                    <span className="cell-sub">
                        {review.direction === "BUYER_TO_SELLER" ? "Buyer → seller" : "Seller → buyer"} ·{" "}
                        {review.authorName} · {formatDateTime(review.createdAt)}
                    </span>
                </div>
                <span className={`pill ${stateTone(review.state)}`}>
                    {REVIEW_STATE_LABELS[review.state]}
                </span>
            </div>

            <div className="review-rating">
                <StarRating value={review.rating} />
                <strong>{review.rating}/5</strong>
                {review.state === "PENDING" && (
                    <span className="cell-sub">Releases {formatDate(review.releaseAt)}</span>
                )}
            </div>

            <p className="review-body">{review.body}</p>

            {Object.keys(review.categories).length > 0 && (
                <ul className="category-chips">
                    {Object.entries(review.categories).map(([key, value]) => (
                        <li key={key}>
                            {categoryLabel(review.direction, key)}
                            <strong>{value}</strong>
                        </li>
                    ))}
                </ul>
            )}

            <div className="review-actions">
                {review.appeal && (
                    <span className="cell-sub">
                        Appeal {review.appeal.state.toLowerCase()}
                        {review.appeal.decisionNote ? ` · ${review.appeal.decisionNote}` : ""}
                    </span>
                )}
                {onReport && (
                    <button className="btn btn-ghost btn-sm" onClick={onReport} type="button">
                        <Flag />
                        Report
                    </button>
                )}
                {onAppeal && (
                    <button className="btn btn-secondary btn-sm" onClick={onAppeal} type="button">
                        Appeal moderation
                    </button>
                )}
            </div>
        </article>
    );
}

function RatingSummaryPanel({ data }: { data: ReviewData }) {
    const summary = data.publicStore.summary;
    return (
        <section className="panel" aria-labelledby="rating-summary-title">
            <div className="panel-head">
                <div>
                    <h2 className="panel-title" id="rating-summary-title">
                        Store rating
                    </h2>
                    <p className="panel-sub">Verified transactions only</p>
                </div>
                <Star size={15} color="var(--chart-3)" aria-hidden="true" />
            </div>
            <div className="panel-body">
                {summary.status === "available" && summary.average !== null ? (
                    <div className="rating-summary">
                        <span className="rating-big">{summary.average.toFixed(1)}</span>
                        <div>
                            <StarRating value={summary.average} />
                            <p className="cell-sub">
                                {summary.count} published {plural(summary.count, "review")}
                            </p>
                        </div>
                    </div>
                ) : (
                    <div className="empty compact">
                        <p>{summary.explanation}</p>
                        <p className="cell-sub">
                            {summary.count} of {summary.minimumSample} required reviews
                        </p>
                    </div>
                )}

                {data.publicStore.categories.length > 0 && (
                    <div className="category-bars">
                        {data.publicStore.categories.map((category) => (
                            <div className="category-bar" key={category.key}>
                                <span>
                                    {categoryLabel("BUYER_TO_SELLER", category.key)}
                                    <strong>{category.average.toFixed(1)}</strong>
                                </span>
                                <div className="confidence-bar">
                                    <span style={{ width: `${(category.average / 5) * 100}%` }} />
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                <p className="confidence-note">
                    Averages appear only after {summary.minimumSample} published reviews. Pending,
                    hidden or unresolved rows are excluded, never averaged as a penalty.
                </p>
            </div>
        </section>
    );
}

function ReliabilityPanel({ buyers }: { buyers: NonNullable<ReviewData["buyerReliability"]> }) {
    return (
        <section className="panel" aria-labelledby="reliability-title">
            <div className="panel-head">
                <div>
                    <h2 className="panel-title" id="reliability-title">
                        Buyer reliability
                    </h2>
                    <p className="panel-sub">Private · store-scoped · never a public score</p>
                </div>
                <ShieldCheck size={15} color="var(--accent)" aria-hidden="true" />
            </div>
            <div className="panel-body">
                {buyers.length === 0 ? (
                    <div className="empty compact">
                        <p>No buyers have an eligible delivery history in this store yet.</p>
                    </div>
                ) : (
                    <ul className="reliability-list">
                        {buyers.map((buyer) => (
                            <li key={buyer.buyerRef}>
                                <div className="reliability-head">
                                    <strong>{buyer.buyerName}</strong>
                                    <span
                                        className={`pill ${buyer.profile.status === "available" ? "ok" : "neutral"}`}
                                    >
                                        {buyer.profile.status === "available" ? "Available" : "Insufficient data"}
                                    </span>
                                </div>
                                <dl className="reliability-meta">
                                    <div>
                                        <dt>Delivered</dt>
                                        <dd>{buyer.profile.deliveredOrders}</dd>
                                    </div>
                                    <div>
                                        <dt>Resolved disputes</dt>
                                        <dd>{buyer.profile.resolvedDisputes}</dd>
                                    </div>
                                    <div>
                                        <dt>Excluded unresolved</dt>
                                        <dd>{buyer.profile.excludedOpenComplaints}</dd>
                                    </div>
                                    <div>
                                        <dt>Feedback average</dt>
                                        <dd>
                                            {buyer.profile.rating.status === "available" &&
                                                buyer.profile.rating.average !== null
                                                ? buyer.profile.rating.average.toFixed(1)
                                                : "—"}
                                        </dd>
                                    </div>
                                </dl>
                                <p className="cell-sub">{buyer.profile.explanation}</p>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </section>
    );
}

function ReviewForm({
    item,
    direction,
    onClose,
    onCreated,
    onToast
}: {
    item: ReviewQueueItem;
    direction: ReviewDirection;
    onClose: () => void;
    onCreated: (message: string) => Promise<void>;
    onToast: Toast;
}) {
    const categories = REVIEW_CATEGORIES[direction];
    const [rating, setRating] = useState(0);
    const [categoryRatings, setCategoryRatings] = useState<Record<string, number>>({});
    const [body, setBody] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await fetch("/api/reviews", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    orderId: item.orderId,
                    rating,
                    categories: categoryRatings,
                    body
                })
            });
            const data = (await res.json()) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) throw new Error(data.error || "The review was rejected.");
            await onCreated("Review submitted into the double-blind window.");
        } catch (err) {
            const message = err instanceof Error ? err.message : "The review was rejected.";
            setError(message);
            onToast(message, "error");
        } finally {
            setBusy(false);
        }
    };

    const complete = rating > 0 && categories.every((category) => categoryRatings[category.key]);

    return (
        <>
            <button className="scrim sheet-scrim is-open" aria-label="Close form" onClick={onClose} type="button" />
            <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="review-form-title">
                <div className="sheet-head">
                    <div>
                        <p className="eyebrow">Verified transaction</p>
                        <h2 id="review-form-title">{item.orderId}</h2>
                        <p className="panel-sub">
                            {item.item} · delivered {formatDate(item.deliveredAt)}
                        </p>
                    </div>
                    <button className="icon-btn" onClick={onClose} aria-label="Close form" type="button">
                        <X />
                    </button>
                </div>
                <div className="sheet-body">
                    <div className="review-form-block">
                        <span className="section-label">Overall rating</span>
                        <StarInput value={rating} onChange={setRating} label="Overall rating" disabled={busy} />
                    </div>

                    <div className="review-form-block">
                        <span className="section-label">Structured feedback</span>
                        <div className="category-inputs">
                            {categories.map((category) => (
                                <div className="category-input" key={category.key}>
                                    <div>
                                        <strong>{category.label}</strong>
                                        <span className="cell-sub">{category.hint}</span>
                                    </div>
                                    <StarInput
                                        value={categoryRatings[category.key] ?? 0}
                                        onChange={(next) =>
                                            setCategoryRatings((prev) => ({ ...prev, [category.key]: next }))
                                        }
                                        label={category.label}
                                        disabled={busy}
                                    />
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="field">
                        <label htmlFor="review-body">Written feedback</label>
                        <textarea
                            id="review-body"
                            name="reviewBody"
                            value={body}
                            maxLength={1200}
                            minLength={20}
                            placeholder="What went well or badly in this transaction? At least 20 characters."
                            onChange={(event) => setBody(event.target.value)}
                        />
                        <span className="cell-sub">
                            {body.trim().length}/1200 · never include phone numbers, e-mail addresses or delivery
                            addresses.
                        </span>
                    </div>

                    <div className="notice info">
                        <ShieldCheck />
                        <span>
                            <strong>Double-blind.</strong> Your review stays pending until the other side submits
                            theirs, or 14 days pass. Neither text can influence the other.
                        </span>
                    </div>

                    {error && (
                        <div className="notice danger" role="alert">
                            <AlertCircle />
                            <span>{error}</span>
                        </div>
                    )}

                    <div className="sheet-actions">
                        <button className="btn btn-secondary" onClick={onClose} disabled={busy} type="button">
                            Cancel
                        </button>
                        <button
                            className="btn btn-primary"
                            disabled={busy || !complete || body.trim().length < 20}
                            onClick={() => void submit()}
                            type="button"
                        >
                            {busy ? "Submitting…" : "Submit review"}
                        </button>
                    </div>
                </div>
            </div>
        </>
    );
}

function ReportForm({
    review,
    onClose,
    onCreated,
    onToast
}: {
    review: Review;
    onClose: () => void;
    onCreated: () => Promise<void>;
    onToast: Toast;
}) {
    const [reason, setReason] = useState("ABUSIVE");
    const [detail, setDetail] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await fetch(`/api/reviews/${review.id}/report`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reason, detail })
            });
            const data = (await res.json()) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) throw new Error(data.error || "The report was rejected.");
            await onCreated();
        } catch (err) {
            const message = err instanceof Error ? err.message : "The report was rejected.";
            setError(message);
            onToast(message, "error");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <button className="scrim sheet-scrim is-open" aria-label="Close form" onClick={onClose} type="button" />
            <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="report-form-title">
                <div className="sheet-head">
                    <div>
                        <p className="eyebrow">Moderation</p>
                        <h2 id="report-form-title">Report review</h2>
                        <p className="panel-sub">
                            {review.orderId} · {review.authorName}
                        </p>
                    </div>
                    <button className="icon-btn" onClick={onClose} aria-label="Close form" type="button">
                        <X />
                    </button>
                </div>
                <div className="sheet-body">
                    <p className="remark">{review.body}</p>
                    <div className="field">
                        <label htmlFor="report-reason">Reason</label>
                        <select
                            id="report-reason"
                            name="reportReason"
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                        >
                            {Object.entries(REVIEW_REPORT_REASONS).map(([value, label]) => (
                                <option key={value} value={value}>
                                    {label}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className="field">
                        <label htmlFor="report-detail">Details</label>
                        <textarea
                            id="report-detail"
                            name="reportDetail"
                            value={detail}
                            maxLength={500}
                            placeholder="Explain what is wrong. Required when choosing 'Other'."
                            onChange={(event) => setDetail(event.target.value)}
                        />
                    </div>
                    {error && (
                        <div className="notice danger" role="alert">
                            <AlertCircle />
                            <span>{error}</span>
                        </div>
                    )}
                    <div className="sheet-actions">
                        <button className="btn btn-secondary" onClick={onClose} disabled={busy} type="button">
                            Cancel
                        </button>
                        <button
                            className="btn btn-primary"
                            disabled={busy || (reason === "OTHER" && detail.trim().length === 0)}
                            onClick={() => void submit()}
                            type="button"
                        >
                            {busy ? "Sending…" : "Send report"}
                        </button>
                    </div>
                </div>
            </div>
        </>
    );
}

function AppealForm({
    review,
    onClose,
    onCreated,
    onToast
}: {
    review: Review;
    onClose: () => void;
    onCreated: () => Promise<void>;
    onToast: Toast;
}) {
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await fetch(`/api/reviews/${review.id}/appeal`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reason })
            });
            const data = (await res.json()) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) throw new Error(data.error || "The appeal was rejected.");
            await onCreated();
        } catch (err) {
            const message = err instanceof Error ? err.message : "The appeal was rejected.";
            setError(message);
            onToast(message, "error");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <button className="scrim sheet-scrim is-open" aria-label="Close form" onClick={onClose} type="button" />
            <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="appeal-form-title">
                <div className="sheet-head">
                    <div>
                        <p className="eyebrow">Moderation appeal</p>
                        <h2 id="appeal-form-title">{review.orderId}</h2>
                        <p className="panel-sub">Current state: {REVIEW_STATE_LABELS[review.state]}</p>
                    </div>
                    <button className="icon-btn" onClick={onClose} aria-label="Close form" type="button">
                        <X />
                    </button>
                </div>
                <div className="sheet-body">
                    <p className="remark">{review.body}</p>
                    <div className="field">
                        <label htmlFor="appeal-reason">Why should this be reviewed?</label>
                        <textarea
                            id="appeal-reason"
                            name="appealReason"
                            value={reason}
                            maxLength={1000}
                            minLength={20}
                            onChange={(event) => setReason(event.target.value)}
                        />
                        <span className="cell-sub">
                            {reason.trim().length}/1000 · at least 20 characters.
                        </span>
                    </div>
                    {error && (
                        <div className="notice danger" role="alert">
                            <AlertCircle />
                            <span>{error}</span>
                        </div>
                    )}
                    <div className="sheet-actions">
                        <button className="btn btn-secondary" onClick={onClose} disabled={busy} type="button">
                            Cancel
                        </button>
                        <button
                            className="btn btn-primary"
                            disabled={busy || reason.trim().length < 20}
                            onClick={() => void submit()}
                            type="button"
                        >
                            {busy ? "Filing…" : "File appeal"}
                        </button>
                    </div>
                </div>
            </div>
        </>
    );
}

function ModerationQueue({
    reports,
    appeals,
    onDone,
    onToast
}: {
    reports: NonNullable<ReviewData["moderation"]>["reports"];
    appeals: NonNullable<ReviewData["moderation"]>["appeals"];
    onDone: (message: string) => Promise<void>;
    onToast: Toast;
}) {
    const [notes, setNotes] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const waitingReports = reports.filter((report) => report.state === "OPEN");
    const decidedReports = reports.filter((report) => report.state !== "OPEN");
    const waitingAppeals = appeals.filter((appeal) => appeal.state === "OPEN");
    const waiting = waitingReports.length + waitingAppeals.length;

    const decide = async (
        key: string,
        reviewId: string,
        action: string,
        reportId?: string
    ) => {
        const note = (notes[key] ?? "").trim();
        if (note.length < 10) {
            onToast("Record a moderation note of at least 10 characters.", "error");
            return;
        }
        setBusy(key);
        try {
            const res = await fetch(`/api/reviews/${reviewId}/moderate`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action, note, reportId })
            });
            const data = (await res.json()) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) throw new Error(data.error || "The decision was rejected.");
            setNotes((prev) => ({ ...prev, [key]: "" }));
            await onDone(`Moderation decision recorded: ${action.replace(/_/g, " ").toLowerCase()}.`);
        } catch (err) {
            onToast(err instanceof Error ? err.message : "The decision was rejected.", "error");
        } finally {
            setBusy(null);
        }
    };

    return (
        <section className="panel" aria-labelledby="moderation-title">
            <div className="panel-head">
                <div>
                    <h2 className="panel-title" id="moderation-title">
                        Moderation queue
                    </h2>
                    <p className="panel-sub">Reports and appeals wait for a human decision</p>
                </div>
                <span className={`pill ${waiting > 0 ? "warn" : "ok"}`}>{waiting} waiting</span>
            </div>

            {reports.length + appeals.length === 0 ? (
                <div className="empty compact">
                    <ShieldCheck aria-hidden="true" />
                    <p>No reports or appeals are waiting for moderation.</p>
                </div>
            ) : (
                <div className="moderation-list">
                    {waitingReports.map((report) => {
                        const key = `report-${report.id}`;
                        return (
                            <article className="moderation-card" key={report.id}>
                                <div className="moderation-head">
                                    <span className="pill danger">
                                        <ShieldAlert size={12} />
                                        {REVIEW_REPORT_REASONS[report.reason] ?? report.reason}
                                    </span>
                                    <span className="cell-sub">
                                        {report.orderId} · reported by {report.reviewerName} ·{" "}
                                        {formatDateTime(report.createdAt)}
                                    </span>
                                </div>
                                <p className="remark">{report.reviewBody}</p>
                                {report.detail && <p className="cell-sub">Detail: {report.detail}</p>}
                                <div className="field">
                                    <label htmlFor={`note-${key}`}>Moderation note</label>
                                    <textarea
                                        id={`note-${key}`}
                                        name={`note-${key}`}
                                        value={notes[key] ?? ""}
                                        maxLength={1000}
                                        placeholder="At least 10 characters explaining the decision."
                                        onChange={(event) =>
                                            setNotes((prev) => ({ ...prev, [key]: event.target.value }))
                                        }
                                    />
                                </div>
                                <div className="decision-actions">
                                    <button
                                        className="btn btn-secondary btn-sm"
                                        disabled={busy !== null}
                                        onClick={() => void decide(key, report.reviewId, "DISMISS_REPORT", report.id)}
                                        type="button"
                                    >
                                        Dismiss report
                                    </button>
                                    <button
                                        className="btn btn-primary btn-sm"
                                        disabled={busy !== null}
                                        onClick={() => void decide(key, report.reviewId, "UPHOLD_REPORT", report.id)}
                                        type="button"
                                    >
                                        Uphold and hide
                                    </button>
                                </div>
                            </article>
                        );
                    })}

                    {appeals.map((appeal) => {
                        const key = `appeal-${appeal.id}`;
                        return (
                            <article className="moderation-card" key={appeal.id}>
                                <div className="moderation-head">
                                    <span className={`pill ${appeal.state === "OPEN" ? "warn" : "neutral"}`}>
                                        <MessageSquareQuote size={12} />
                                        Appeal · {appeal.state.toLowerCase()}
                                    </span>
                                    <span className="cell-sub">
                                        {appeal.orderId} · {appeal.authorName} · {formatDateTime(appeal.createdAt)}
                                    </span>
                                </div>
                                <p className="remark">{appeal.reviewBody}</p>
                                <p className="cell-sub">Appeal reason: {appeal.reason}</p>
                                {appeal.state === "OPEN" && (
                                    <>
                                        <div className="field">
                                            <label htmlFor={`note-${key}`}>Moderation note</label>
                                            <textarea
                                                id={`note-${key}`}
                                                name={`note-${key}`}
                                                value={notes[key] ?? ""}
                                                maxLength={1000}
                                                placeholder="At least 10 characters explaining the decision."
                                                onChange={(event) =>
                                                    setNotes((prev) => ({ ...prev, [key]: event.target.value }))
                                                }
                                            />
                                        </div>
                                        <div className="decision-actions">
                                            <button
                                                className="btn btn-secondary btn-sm"
                                                disabled={busy !== null}
                                                onClick={() => void decide(key, appeal.reviewId, "UPHOLD_APPEAL")}
                                                type="button"
                                            >
                                                Uphold removal
                                            </button>
                                            <button
                                                className="btn btn-primary btn-sm"
                                                disabled={busy !== null}
                                                onClick={() => void decide(key, appeal.reviewId, "GRANT_APPEAL")}
                                                type="button"
                                            >
                                                Grant and restore
                                            </button>
                                        </div>
                                    </>
                                )}
                            </article>
                        );
                    })}

                    {decidedReports.length > 0 && (
                        <div className="moderation-decided">
                            <span className="section-label">Decided reports</span>
                            <ul className="decided-list">
                                {decidedReports.map((report) => (
                                    <li key={report.id}>
                                        <span className={`pill ${report.state === "UPHELD" ? "ok" : "neutral"}`}>
                                            {report.state === "UPHELD" ? "Report upheld" : "Report dismissed"}
                                        </span>
                                        <span className="cell-sub">
                                            {report.orderId} · reported by {report.reviewerName} ·{" "}
                                            {formatDateTime(report.createdAt)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}