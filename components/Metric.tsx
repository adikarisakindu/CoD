import type React from "react";

export function Metric({
  label,
  value,
  note,
  tone = ""
}: {
  label: string;
  value: string;
  note: React.ReactNode;
  tone?: "" | "accent";
}) {
  return (
    <div className="figure">
      <div className="figure-label">
        <span>{label}</span>
      </div>
      <p className={`figure-value ${tone}`}>{value}</p>
      <p className="figure-note">{note}</p>
    </div>
  );
}