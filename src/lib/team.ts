export const teamPlans = [
  { seats: 5, price: 4.99 },
  { seats: 15, price: 19.99 },
] as const;

export type TeamSource = 'home' | 'pricing' | 'result' | 'direct';

export function teamSource(value: unknown): TeamSource {
  return value === 'home' || value === 'pricing' || value === 'result'
    ? value
    : 'direct';
}

export function teamPrice(members: number) {
  if (!Number.isInteger(members) || members < 2 || members > 15)
    return undefined;
  return teamPlans.find((plan) => members <= plan.seats);
}
export interface TeamOrder {
  id: string;
  members: number;
  created_at: string;
  paid_at: string | null;
  amount?: number;
  test?: boolean;
}
