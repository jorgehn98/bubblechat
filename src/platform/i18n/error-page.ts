// The texts of the error screens, `errors.page` of each dictionary. They live apart because the error boundaries
// run in the browser, which must not download the dictionaries: this is the one text sent in both languages.

const en = {
  title: "This page could not load",
  text: "Something failed on the server while preparing it. It is usually brief: try again in a moment.",
  reference: "Error reference: {digest}",
  retry: "Try again",
  home: "Go to the start",
};

const es: typeof en = {
  title: "No se ha podido cargar esta página",
  text: "Ha fallado algo en el servidor al prepararla. Suele ser pasajero: vuelve a intentarlo en un momento.",
  reference: "Referencia del error: {digest}",
  retry: "Reintentar",
  home: "Ir al inicio",
};

export const errorPage = { es, en };
