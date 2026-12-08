/** What a template's form posts to: a URL or a Server Function, as `<form action>` accepts. */
export type FormAction = string | ((formData: FormData) => void | Promise<void>);
