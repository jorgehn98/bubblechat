/** What a template's form submits to: a URL or a Server Function (the real one is wired by T03/T04). */
export type FormAction = string | ((formData: FormData) => void | Promise<void>);
