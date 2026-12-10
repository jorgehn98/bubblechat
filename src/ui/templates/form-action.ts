/**
 * What a template's mutation form submits to: a Server Function (wired by
 * the page). Only functions: React then handles the submission and its
 * pending state, and no form can post to an arbitrary URL. Navigation forms
 * (search, filters) take a plain URL with `method="get"` instead.
 */
export type FormAction = (formData: FormData) => void | Promise<void>;
