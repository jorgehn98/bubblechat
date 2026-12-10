/** The options of a preview as one value, to tell whether the form still shows the ones it was computed with. */
export function optionsKey(refColumn: string, deleteAbsent: boolean, removeMissingColumns: boolean): string {
  return JSON.stringify([refColumn, deleteAbsent, removeMissingColumns]);
}
