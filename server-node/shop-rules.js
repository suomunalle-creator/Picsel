// The pure rules of the shop (see shop.js): prices and the split. Nothing here touches the database.
import { UNIT, picConfig, feeOf } from "./pic.js";

export const SHOP_MAX_PRICE = 1_000_000; // whole pics

export const validPrice = (n) => Number.isInteger(n) && n >= 0 && n <= SHOP_MAX_PRICE;

// A price in whole pics -> units paid, the Kirstu's share and what the owner gets.
export const quote = (price, cfg = picConfig()) => {
  const gross = price * UNIT;
  const fee = feeOf(gross, cfg.feePct);
  return { gross, fee, net: gross - fee };
};
