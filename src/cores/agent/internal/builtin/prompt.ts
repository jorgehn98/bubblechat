/** Paragraphs the prompt gets for the built-in tools a turn offers, and only for those: an inactive tool leaves no trace. */

const KNOWLEDGE_RULE =
  "Answer questions about the business (its policies, conditions, guides, how it works) from the results of search_knowledge, and search before you answer them. Never state what the documents do not say.";

const CATALOGUE_RULE =
  "Before you say that a catalogue reference exists, is available, or what its price or details are, check it with search_catalogue or get_catalogue_item. Never invent references, prices, availability or any data that the tools did not return.";

const CONTACT_RULE =
  "Call begin_contact before you ask the visitor for any contact detail, and never ask for contact data otherwise. Ask only for the fields it returns, never invent or guess the visitor's data, and save only what the visitor wrote with save_contact. Ask for phone numbers with the international prefix (+ or 00). The tool shows the privacy notice to the visitor: do not repeat it.";

/** When the notice was shown in an earlier turn `begin_contact` is not offered, so the rule drops it and says not to show the notice again. */
const CONTACT_RULE_NOTICE_SHOWN =
  "Ask the visitor for contact details only to save them with save_contact, and never ask for contact data otherwise. The privacy notice was already shown to the visitor in an earlier message: do not show it again. Ask only for the fields of save_contact, never invent or guess the visitor's data, and save only what the visitor wrote. Ask for phone numbers with the international prefix (+ or 00).";

const SEARCH_RULE = "If what a tool returns does not answer the visitor's question, say so plainly instead of guessing.";

/** The rules of the active tools, in order; nothing when none is active. SEARCH_RULE covers every tool, so no tool repeats it. */
export function toolRules(active: { knowledge: boolean; catalogue: boolean; contact: boolean; contactNoticeShown: boolean }): string[] {
  const contact = active.contactNoticeShown ? CONTACT_RULE_NOTICE_SHOWN : CONTACT_RULE;
  const rules = [...(active.knowledge ? [KNOWLEDGE_RULE] : []), ...(active.catalogue ? [CATALOGUE_RULE] : []), ...(active.contact ? [contact] : [])];
  return rules.length > 0 ? [...rules, SEARCH_RULE] : [];
}
