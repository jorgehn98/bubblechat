/** Paragraphs the prompt gets for the built-in tools a turn offers, and only for those: an inactive tool leaves no trace. */

const CATALOGUE_RULE =
  "Before you say that a catalogue reference exists, is available, or what its price or details are, check it with search_catalogue or get_catalogue_item. Never invent references, prices, availability or any data that the tools did not return.";

const CONTACT_RULE =
  "Call begin_contact before you ask the visitor for any contact detail, and never ask for contact data otherwise. Ask only for the fields it returns, never invent or guess the visitor's data, and save only what the visitor wrote with save_contact. Ask for phone numbers with the international prefix (+ or 00). The tool shows the privacy notice to the visitor: do not repeat it.";

const SEARCH_RULE = "If what a tool returns does not answer the visitor's question, say so plainly instead of guessing.";

/** The rules of the active tools, in order; nothing when none is active. The knowledge tool adds its own paragraph here. */
export function toolRules(active: { catalogue: boolean; contact: boolean }): string[] {
  const rules = [...(active.catalogue ? [CATALOGUE_RULE] : []), ...(active.contact ? [CONTACT_RULE] : [])];
  return rules.length > 0 ? [...rules, SEARCH_RULE] : [];
}
