import { z } from 'zod';
import { SEARCH_MODES } from './search-client.js';
import { QUANTIZATION_SCALE } from './quantization.js';

export const CONTRACT_SCHEMA_VERSION = '1.0.0' as const;
export const MAX_CHAT_WIDTH_PX = 220 as const;

// Loose, data-driven identifiers — taxonomy and ID format live in catalog data, not rigid enums.
export const CategorySchema = z.string().trim().min(1).max(32);
export type Category = z.infer<typeof CategorySchema>;

export const ItemIdSchema = z.string().trim().min(1).max(64);
export const TagsMapSchema = z
  .object({
    ko: z.array(z.string().min(1)).min(1),
    en: z.array(z.string().min(1)).min(1),
    ja: z.array(z.string().min(1)).min(1),
  })
  .catchall(z.array(z.string().min(1)));

export const CatalogItemSchema = z.object({
  id: ItemIdSchema,
  text: z.string().min(1).max(64),
  category: CategorySchema,
  tags: TagsMapSchema,
  caption: z.string().min(8).max(320),
  traits: z.object({
    has_emoji: z.boolean(),
    rich_unicode: z.boolean(),
    display_cells: z.number().int().min(1).max(40),
    chat_width_px: z.number().int().min(1).max(MAX_CHAT_WIDTH_PX),
  }),
  source: z.string().trim().min(1).max(32),
});
export type CatalogItem = z.infer<typeof CatalogItemSchema>;

export const CatalogSchema = z.array(CatalogItemSchema).min(1);

export const ManifestSchema = z.object({
  schema_version: z.literal(CONTRACT_SCHEMA_VERSION),
  bundle_version: z.string().regex(/^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/),
  count: z.number().int().positive(),
  embedding: z.object({
    model: z.string().min(1),
    input_field: z.enum(['text', 'input']).optional().default('text'),
    doc_instruction: z.string().optional().default(''),
    query_instruction: z.string().default(''),
    raw_dims: z.number().int().positive(),
    dims: z.number().int().positive(),
    quantization: z.object({
      dtype: z.literal('int8'),
      scale: z.literal(QUANTIZATION_SCALE),
      renormalize_after_truncate: z.boolean(),
    }),
    score_thresholds: z
      .object({
        zero_hit: z.number(),
        low_score: z.number(),
      })
      .optional(),
    exact_tag_boost: z.number().min(0).max(1).optional().default(0),
  }),
  artifacts: z.object({
    vectors_file: z.string().min(1).optional().default('vectors_int8.bin'),
    source_sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    catalog_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    vectors_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    vectors_byte_length: z.number().int().positive(),
  }),
  eval_scores: z.object({
    scope: z.string().min(1),
    eval_set_size: z.number().int().min(0),
    protocol_sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    eval_set_sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    hit_at_1: z.number().min(0).max(1),
    hit_at_5: z.number().min(0).max(1),
    mrr_at_10: z.number().min(0).max(1),
    ko_hit_at_5: z.number().min(0).max(1).optional(),
    en_hit_at_5: z.number().min(0).max(1).optional(),
    ja_hit_at_5: z.number().min(0).max(1).optional(),
    zh_hans_hit_at_5: z.number().min(0).max(1).optional(),
    zh_hant_hit_at_5: z.number().min(0).max(1).optional(),
    category_hit_at_5: z.number().min(0).max(1).optional(),
    category_mrr_at_10: z.number().min(0).max(1).optional(),
  }),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export const SearchModeSchema = z.enum(SEARCH_MODES);
export type SearchMode = z.infer<typeof SearchModeSchema>;

export const SearchResultItemSchema = z.object({
  id: ItemIdSchema,
  text: z.string(),
  score: z.number(),
  category: CategorySchema,
  category_label: z.string().optional(),
  meme: z.string().optional(),
  tags: z.array(z.string()),
  /** Omitted if the requested display translation is unavailable. */
  caption: z.string().optional(),
});
export type SearchResultItem = z.infer<typeof SearchResultItemSchema>;

export const SearchResponseSchema = z.object({
  query: z.string(),
  display_lang: z.string().optional(),
  mode: SearchModeSchema,
  bundle_version: z.string(),
  results: z.array(SearchResultItemSchema),
});
export type SearchResponse = z.infer<typeof SearchResponseSchema>;

/** Ready to render: the Worker decides the page size, grouping, titles and where the list ends. */
export const RaycastResponseSchema = z.object({
  mode: SearchModeSchema,
  bundle_version: z.string(),
  sections: z.array(z.object({ title: z.string(), items: z.array(SearchResultItemSchema).min(1) })),
  /** Send back unchanged as `cursor` for the following page. Absent on the last page. */
  next: z.string().optional(),
});
export type RaycastResponse = z.infer<typeof RaycastResponseSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  bundle_version: z.string(),
  count: z.number().int(),
  model: z.string(),
  dims: z.number().int(),
  ai_binding: z.boolean(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const CopyEventSchema = z.object({
  query: z.string().max(128).optional().default(''),
  id: ItemIdSchema,
  rank: z.number().int().min(1).max(50),
  mode: SearchModeSchema.optional().default('semantic'),
});
export type CopyEvent = z.infer<typeof CopyEventSchema>;
