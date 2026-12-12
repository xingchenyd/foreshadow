import { price } from "./price.js";

export function subtotal(quantity: number) {
  return price * quantity;
}

export const total = subtotal(3);
