/** What a column is for besides holding a value (CAT-D19). */
export type ColumnRole = "name" | "price" | "category";

/** One column of the catalogue (`cat_catalogues.columns`). `inList` and `role` are absent in a catalogue from before 1.0.6. */
export type CatalogueColumn = { key: string; label: string; agentVisible: boolean; searchable: boolean; inList?: boolean; role?: ColumnRole };
