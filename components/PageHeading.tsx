import type React from "react";

export type View =
  | "overview"
  | "orders"
  | "complaints"
  | "reviews"
  | "finance"
  | "catalog"
  | "buyer";

export function PageHeading({
  eyebrow,
  title,
  description,
  meta,
  children
}: {
  eyebrow: string;
  title: string;
  description: string;
  meta?: { label: string; value: string }[];
  children?: React.ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head-copy">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="lede">{description}</p>
      </div>
      {meta && meta.length > 0 ? (
        <dl className="page-meta">
          {meta.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd className="num">{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {children ? <div className="page-head-actions">{children}</div> : null}
    </header>
  );
}