import type React from "react";
import type { PackageCheck } from "lucide-react";

export function Metric({
  icon: Icon,
  label,
  value,
  note,
  tone = ""
}: {
  icon: typeof PackageCheck;
  label: string;
  value: string;
  note: React.ReactNode;
  tone?: string;
}) {
  return (
    <div className="metric">
      <div className="metric-top">
        <span>{label}</span>
        <span className={`metric-icon ${tone}`}>
          <Icon />
        </span>
      </div>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}
