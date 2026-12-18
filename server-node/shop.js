// The shop (pikselikauppa): what can be bought and sold, and what never can.
//
// The rule that decides everything is "one pixel per phone number, ever" (phone.js). So:
//   - A pixel is never sold, given, swapped, inherited or made in the shop. It stays with the
//     person whose phone number made it, and the shop cannot make a second one for anybody.
//   - The only thing for sale is a place in a block of flats: a floor in the building of a
//     street-level pixel's owner. The owner sets one price for the building (0 = not for sale).
//     The buyer gives up their own street-level pixel's place (the pixel itself stays theirs and
//     keeps its number, name and box) and moves to the next floor.
//   - The price is paid through the Kirstu like every other payment: the owner gets 93 %,
//     the Kirstu keeps 7 %.
//   - A building with the price at 0 still works the old way: ask, and the owner accepts.
import { validPrice, quote, SHOP_MAX_PRICE } from "./shop-rules.js";

export const mountShop = (api, { C, current, fail, int, now, iso, rateLimit, uppersBuild, checkLights, clearCache, NO_ID, payments }) => {
  // Set (or clear, with 0) the price of a floor in my building. Only street-level owners have one.
  api.post("/shop/price", async (req, res) => {
    const me = await current(req);
    const price = int(req.body, "price", { min: 0, maxExcl: SHOP_MAX_PRICE + 1 });
    if (!validPrice(price)) fail(422, "Hinta ei kelpaa");
    if (me.stack_on) fail(409, "Vain katutason pikselin omistaja voi myydä kerroksen");
    await C("players").updateOne({ id: me.id }, price > 0 ? { $set: { stack_price: price } } : { $unset: { stack_price: "" } });
    clearCache();
    res.json({ ok: true, price });
  });

  // Floors for sale now, cheapest first. Names only: nothing about phone numbers is ever shown.
  api.get("/shop", async (req, res) => {
    await current(req);
    const rows = await C("players").find(
      { stack_price: { $gt: 0 }, stack_on: null, pending: { $ne: true }, light: { $ne: "red" } },
      { projection: { _id: 0, id: 1, name: 1, pixel_name: 1, stack_price: 1 } },
    ).sort({ stack_price: 1 }).limit(50).toArray();
    const uppers = await uppersBuild();
    res.json({
      places: rows.map((p) => ({ id: p.id, name: p.name, pixel_name: p.pixel_name || "", price: p.stack_price, next_floor: 2 + (uppers[p.id] || 0) })),
    });
  });

  // Buy a floor. `price` must be what the buyer saw: if the owner changed it meanwhile, nothing happens.
  api.post("/shop/buy", async (req, res) => {
    const me = await current(req);
    const toId = String(req.body?.to_id ?? "");
    const seen = int(req.body, "price", { min: 1, maxExcl: SHOP_MAX_PRICE + 1 });
    if (!toId) fail(400, "Talo puuttuu");
    await rateLimit(req, "shop", 60);
    if (me.stack_on) fail(409, "Asut jo kerrostalossa");
    if ((await uppersBuild())[me.id]) fail(409, "Talossasi asuu jo muita: et voi luopua katupikselistäsi");
    const owner = await C("players").findOne({ id: toId, stack_on: null, pending: { $ne: true } }, NO_ID);
    if (!owner || owner.id === me.id) fail(404, "Taloa ei löydy");
    checkLights(me, owner);
    if (!(owner.stack_price > 0)) fail(409, "Kerros ei ole myynnissä");
    if (owner.stack_price !== seen) fail(409, "Hinta on muuttunut. Katso uusi hinta ja yritä uudelleen.");
    const { gross, fee, net } = quote(owner.stack_price);
    const floor = 2 + ((await uppersBuild())[owner.id] || 0);
    // Move first, but only if the buyer still has no building (a filtered update, so two buys at
    // once cannot both go through); then pay through the Kirstu. If the payment fails, undo the move.
    const moved = await C("players").updateOne({ id: me.id, stack_on: null }, { $set: { stack_on: owner.id, stack_floor: floor, stacked_at: iso(now()) }, $unset: { stack_price: "" } });
    if (!moved.modifiedCount) fail(409, "Muutto ei onnistunut");
    const paid = await payments.pay({ fromId: me.id, toId: owner.id, units: gross, kind: "stack", ref: `${owner.id}:${floor}` });
    if (!paid.ok) {
      await C("players").updateOne({ id: me.id, stack_on: owner.id }, { $set: { stack_on: null }, $unset: { stack_floor: "", stacked_at: "" } });
      if (me.stack_price) await C("players").updateOne({ id: me.id }, { $set: { stack_price: me.stack_price } });
      clearCache();
      fail(paid.reason === "funds" ? 402 : 404, paid.reason === "funds" ? "Picit eivät riitä" : "Taloa ei löydy");
    }
    await C("stack_requests").updateMany({ from_id: me.id, status: "pending" }, { $set: { status: "expired" } });
    clearCache();
    res.json({ status: "bought", floor, paid: paid.gross / 100, fee: paid.fee / 100, received: paid.net / 100, owner: { id: owner.id, name: owner.name } });
  });
};
