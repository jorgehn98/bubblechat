// The reference dictionary: its shape is the type every locale must match.
export const en = {
  app: {
    name: "BubbleChat",
  },
  actions: {
    save: "Save",
    cancel: "Cancel",
    delete: "Delete",
    retry: "Retry",
  },
  errors: {
    generic: "Something went wrong. Please try again.",
    notFound: "Not found.",
    forbidden: "You do not have access to this.",
    invalidInput: "Check the highlighted fields.",
    tooLong: "Use at most {max} characters.",
  },
  source: {
    title: "Source code",
    version: "BubbleChat version {version}.",
    description: "This instance runs free software under the GNU AGPL v3. Its source code is available at",
  },
};

type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

export type Messages = Shape<typeof en>;