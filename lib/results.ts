import type { Suggestions } from "./store";

type Dish = Suggestions["choices"][number];
type Result = {
  restaurants: { dishes: Dish[] }[];
  ranked_ids: string[];
  next_offset: number | null;
  total_matches: number;
  total_restaurants: number;
};

export const pageSize = 12;

// A cart can change after a city-wide page was saved. Keep card numbers
// stable when hiding other restaurants, including after a reload.
export function scopeCards<T extends Suggestions | null | undefined>(
  group: T,
  restaurantId?: string,
): T {
  if (
    !group ||
    !restaurantId ||
    group.choices.every((d) => d.restaurant_id === restaurantId)
  )
    return group;
  const numbers: number[] = [];
  const choices = group.choices.filter((d, i) => {
    if (d.restaurant_id !== restaurantId) return false;
    numbers.push(group.numbers?.[i] ?? (group.search?.offset ?? 0) + i + 1);
    return true;
  });
  return { ...group, choices, numbers };
}
export const moreResults =
  /^(?:please )?(?:show (?:me )?more|more|next(?: page)?|see more|load more)(?: dishes| options| results)?(?: please)?[.!?]*$/i;

export function rankedDishes(result: Result) {
  const dishes = new Map(
    result.restaurants.flatMap((r) => r.dishes).map((d) => [d.id, d]),
  );
  return result.ranked_ids.map((id) => dishes.get(id)!);
}

export function searchPage(
  result: Result,
  filters: Record<string, unknown>,
  offset = 0,
  id: string = crypto.randomUUID(),
) {
  return {
    id,
    filters,
    offset,
    next_offset: result.next_offset,
    total_matches: result.total_matches,
    total_restaurants: result.total_restaurants,
  };
}

export function resultSummary(s: Suggestions) {
  const { offset, total_matches: total, total_restaurants: count } = s.search!;
  const through = offset + s.choices.length;
  const range =
    total > s.choices.length
      ? "Showing " + (offset + 1) + "–" + through + " of "
      : "Found ";
  return (
    range +
    total +
    (total === 1 ? " dish" : " dishes") +
    (count === 1
      ? " at " + s.choices[0].restaurant
      : " across " + count + " restaurants") +
    "."
  );
}
