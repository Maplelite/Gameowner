import type { ContentRow, ContentTypeDef } from '@mmorpg/sdk';

/** A content row through its type's schema, as the editor saves it. */
export const parseRow = <D extends ContentTypeDef>(def: D, row: Record<string, unknown>) =>
  def.schema.parse(row) as ContentRow<D>;
