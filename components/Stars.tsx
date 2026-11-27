"use client";

import { Star } from "lucide-react";

/** Read-only rating. The numeric value is exposed to assistive technology. */
export function StarRating({
    value,
    label
}: {
    value: number;
    label?: string;
}) {
    const rounded = Math.round(value);
    return (
        <span
            className="stars"
            role="img"
            aria-label={label ?? `${value} out of 5 stars`}
        >
            {[1, 2, 3, 4, 5].map((step) => (
                <Star
                    key={step}
                    aria-hidden="true"
                    className={step <= rounded ? "is-on" : undefined}
                />
            ))}
        </span>
    );
}

/** Keyboard-accessible 1–5 rating control used by the review form. */
export function StarInput({
    value,
    onChange,
    label,
    disabled
}: {
    value: number;
    onChange: (next: number) => void;
    label: string;
    disabled?: boolean;
}) {
    return (
        <div className="star-input" role="radiogroup" aria-label={label}>
            {[1, 2, 3, 4, 5].map((step) => (
                <button
                    key={step}
                    type="button"
                    role="radio"
                    aria-checked={value === step}
                    aria-label={`${label}: ${step} of 5`}
                    className={step <= value ? "is-on" : undefined}
                    disabled={disabled}
                    onClick={() => onChange(step)}
                >
                    <Star aria-hidden="true" />
                </button>
            ))}
            <span className="star-value">{value > 0 ? `${value}/5` : "Not rated"}</span>
        </div>
    );
}