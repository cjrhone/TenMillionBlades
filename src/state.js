// Mutable game state shared across modules. Values that more than one module reassigns live here,
// because an imported ES module binding is read-only in the importing module.
export const St = {};
