/** The one place the sheet URL shape lives; the id is encoded. */
export const sheetUrlOf = (id: string) =>
  `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
