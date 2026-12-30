import type { ReactNode } from "react";

function Chili() {
  return (
    <svg
      className="spice-chili"
      width="12"
      height="12"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path
        d="M11.6 4.4c1.3 1.4 1.1 4.1-.7 6.3-1.8 2.2-4.6 3.5-7.4 3.4-.5 0-.8-.4-.5-.8 1-.9 1.9-1.7 2.8-2.9 1.5-2 2.4-4.2 3.1-5.8.4-.9 1.8-.9 2.7-.2Z"
        fill="#ef4444"
      />
      <path
        d="M10.4 4.1c.2-1.2.9-2.1 2-2.5"
        fill="none"
        stroke="#4ade80"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function DishMeta({
  veg_type,
  spice_level,
  restaurant,
  restaurant_rating,
  cuisine,
  eta,
}: {
  veg_type: string;
  spice_level?: number;
  restaurant: ReactNode;
  restaurant_rating?: number;
  cuisine?: string;
  eta: number;
}) {
  const diet =
    veg_type === "nonveg"
      ? { cls: "diet-nonveg", label: "Non-veg" }
      : veg_type === "egg"
        ? { cls: "diet-egg", label: "Egg" }
        : { cls: "diet-veg", label: "Veg" };
  const spice = Math.min(5, Math.max(0, Math.round(spice_level ?? 0)));
  return (
    <div className="dish-meta">
      <span className={"diet-pill " + diet.cls}>
        {veg_type === "egg" ? (
          <svg
            className="diet-triangle"
            width="8"
            height="7"
            viewBox="0 0 8 7"
            aria-hidden="true"
          >
            <polygon points="4,0.5 7.5,6.5 0.5,6.5" fill="currentColor" />
          </svg>
        ) : (
          <i className="diet-dot" aria-hidden="true" />
        )}
        {diet.label}
      </span>
      {spice > 0 && (
        <span
          className="spice-pill"
          role="img"
          aria-label={"Spice level " + spice + " of 5"}
          title={"Spice level " + spice + "/5"}
        >
          {Array.from({ length: spice }, (_, i) => (
            <Chili key={i} />
          ))}
        </span>
      )}
      <span className={"cafe-pill" + (cuisine ? "" : " no-cuisine")}>
        <span className="cafe-name">
          {restaurant}
          {restaurant_rating != null && (
            <span className="cafe-rating">{restaurant_rating} ★</span>
          )}
        </span>
        {cuisine && <span className="cuisine-pill">{cuisine}</span>}
      </span>
      <span className="eta-pill">{eta} min</span>
    </div>
  );
}

export function DishFooter({
  allergens,
  jain_friendly,
}: {
  allergens?: string[];
  jain_friendly?: boolean;
}) {
  const hasAllergens = !!allergens?.length;
  if (!hasAllergens && !jain_friendly) return null;
  return (
    <div className="dish-card-footer">
      {hasAllergens && (
        <span className="dish-footer-item">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          Contains {allergens!.map((a) => a.replaceAll("_", " ")).join(", ")}
        </span>
      )}
      {hasAllergens && jain_friendly && (
        <span className="dish-footer-sep" aria-hidden="true">·</span>
      )}
      {jain_friendly && (
        <span className="dish-footer-item dish-jain">Jain friendly</span>
      )}
    </div>
  );
}

export function DishThumb() {
  return (
    <div className="dish-thumb" aria-hidden="true">
      <svg
        width="26"
        height="26"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="m21 15-3.5-3.5a2 2 0 0 0-2.8 0L6 21" />
      </svg>
    </div>
  );
}

export function DishPrice({
  price,
  rating,
  action,
}: {
  price: number;
  rating?: number;
  action?: ReactNode;
}) {
  const tone =
    rating == null
      ? ""
      : rating >= 4
        ? " rating-good"
        : rating >= 3
          ? " rating-mid"
          : " rating-low";
  return (
    <div className="dish-price-col">
      <div className="dish-price-meta">
        <span className="dish-price">₹{price}</span>
        {rating != null && (
          <span className={"dish-rating" + tone}>★ {rating}</span>
        )}
      </div>
      {action && <div className="dish-action">{action}</div>}
    </div>
  );
}
