/** The headers of the CSV download. The core's file name is ASCII-safe; this keeps it a plain token whatever it says. */
export function csvDownloadHeaders(filename: string): Record<string, string> {
  const name = filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100) || "catalogue.csv";
  return {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${name}"`,
    // Catalogue data of one client: no shared cache keeps it.
    "Cache-Control": "private, no-store",
  };
}

/** The CSV's separator by the panel language: Spanish spreadsheets read `;`. */
export const delimiterFor = (locale: string): ";" | "," => (locale === "es" ? ";" : ",");
