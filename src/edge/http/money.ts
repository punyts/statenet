/** Dollars as Magnetic's pages show them */
export const usd = (dollars: number): string => `$${(Math.round(dollars * 100) / 100).toFixed(2)}`;
