import parquet from "parquetjs-lite";
import type { Primitive } from "./types.js";

type ParquetField =
  | { type: "UTF8"; optional?: boolean }
  | { type: "DOUBLE"; optional?: boolean }
  | { type: "BOOLEAN"; optional?: boolean };

export async function writeParquetRows(
  filePath: string,
  rows: Array<Record<string, Primitive>>
): Promise<void> {
  const schema = new parquet.ParquetSchema(inferSchema(rows));
  const writer = await parquet.ParquetWriter.openFile(schema, filePath);
  try {
    for (const row of rows) {
      await writer.appendRow(normalizeRow(row));
    }
  } finally {
    await writer.close();
  }
}

function inferSchema(rows: Array<Record<string, Primitive>>): Record<string, ParquetField> {
  const fields = new Map<string, ParquetField>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      if (fields.has(key)) continue;
      fields.set(key, fieldFor(value));
    }
  }
  if (fields.size === 0) {
    fields.set("id", { type: "UTF8", optional: true });
  }
  return Object.fromEntries([...fields.entries()].sort(([left], [right]) => left.localeCompare(right)));
}

function fieldFor(value: Primitive): ParquetField {
  if (typeof value === "number") {
    return { type: "DOUBLE", optional: true };
  }
  if (typeof value === "boolean") {
    return { type: "BOOLEAN", optional: true };
  }
  return { type: "UTF8", optional: true };
}

function normalizeRow(row: Record<string, Primitive>): Record<string, Primitive> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, value === null ? undefined : value])
  ) as Record<string, Primitive>;
}
