import { EXPORT_SCHEMA_VERSION, StudyDataSchema, type StudyData } from '@notes-jpg/shared';

/**
 * `study-data.json`: the validated StudyData, pretty-printed (2 spaces, trailing newline), with
 * `schemaVersion` first. This is what import (Phase 8) reads back; it re-validates on the way in.
 */
export function renderStudyJson(data: StudyData): string {
  const valid = StudyDataSchema.parse(data);
  const { schemaVersion, ...rest } = valid;
  if (schemaVersion !== EXPORT_SCHEMA_VERSION) throw new Error('Unexpected schema version');
  return `${JSON.stringify({ schemaVersion, ...rest }, null, 2)}\n`;
}
