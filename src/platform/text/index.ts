/**
 * Words a question or a search is full of and no passage or product is about, in the two languages of the product,
 * folded (lowercase, without accents) like the text they are compared with. `knowledge` drops them from its any-word
 * query (KNO-D10) and `catalogue` from its searches (CAT-D9): they only add noise to a match, and a word that every
 * row contains says nothing about which row is meant.
 */
export const STOP_WORDS: ReadonlySet<string> = new Set(
  `a al an as at by de del el en es in is it la le lo los las me mi my no o of on or se si su te to tu un una uno unos unas y yo
  the and for are with that this from you your how can does what when where who was will not but has have there their which about into than then them they
  por para con que como cual cuales cuanto cuanta cuantos cuantas cuando donde quien quienes mas pero sus mis tus muy sin sobre entre hay son fue ser esta este estos estas eso esa ese
  algo quiero queria busco buscando necesito tienes tiene teneis tienen`.split(/\s+/),
);