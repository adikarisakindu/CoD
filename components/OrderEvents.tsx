import type { OrderEvent } from "@/lib/demo";
import { formatDateTime } from "@/lib/format";

const ACTOR_LABELS: Record<string, string> = {
    merchant: "Store",
    buyer: "Buyer",
    finance: "Finance",
    admin: "Administrator",
    system: "System"
};

function eventLabel(eventType: string): string {
    const name = eventType.startsWith("order.") ? eventType.slice("order.".length) : eventType;
    const words = name.replace(/[._]/g, " ").trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

function stateWord(state: string | null): string {
    return state ? state.replace(/_/g, " ").toLowerCase() : "";
}

/**
 * Immutable fulfilment history. Every entry is written by the server inside the
 * same transaction as the state change, so the list can never disagree with the
 * order record. Courier moves are labelled manual because no courier API is
 * connected: nothing here is presented as a courier-generated scan.
 */
export function OrderEvents({
    events,
    emptyLabel = "No fulfilment events recorded yet."
}: {
    events: OrderEvent[] | undefined;
    emptyLabel?: string;
}) {
    if (!events || events.length === 0) {
        return <p className="cell-sub">{emptyLabel}</p>;
    }

    return (
        <ol className="event-list">
            {events.map((event) => {
                const metadata = event.metadata ?? {};
                const courier = typeof metadata.courier === "string" ? metadata.courier : null;
                const waybill = typeof metadata.waybill === "string" ? metadata.waybill : null;
                const manual = metadata.manual === true;
                return (
                    <li className="event-item" key={event.id}>
                        <span className="event-marker" aria-hidden="true" />
                        <div>
                            <div className="event-head">
                                <strong>{eventLabel(event.eventType)}</strong>
                                <time dateTime={event.createdAt}>{formatDateTime(event.createdAt)}</time>
                            </div>
                            <p className="event-meta">
                                {event.fromState
                                    ? `${stateWord(event.fromState)} → ${stateWord(event.toState)}`
                                    : stateWord(event.toState) || "Order confirmed"}{" "}
                                <span>
                                    ·{" "}
                                    {ACTOR_LABELS[event.actorRole] ?? event.actorRole}
                                    {event.actorRef ? ` (${event.actorRef})` : ""}
                                </span>
                            </p>
                            {event.reason && <p className="event-reason">{event.reason}</p>}
                            {(manual || courier || waybill) && (
                                <div className="event-flags">
                                    {manual && <span className="pill warn plain">Manual courier update</span>}
                                    {courier && <span className="pill neutral plain">{courier}</span>}
                                    {waybill && <span className="pill neutral plain">{waybill}</span>}
                                </div>
                            )}
                        </div>
                    </li>
                );
            })}
        </ol>
    );
}
