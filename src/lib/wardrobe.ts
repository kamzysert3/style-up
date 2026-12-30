import type { SQLiteDatabase } from 'expo-sqlite';

import { ApiError, postJson } from './api';
import { deletePhoto, resolvePhotoUri } from './image';
import type { Occasion } from './occasion';

/** Keep the ids in sync with CATEGORIES and FORMALITIES in proxy/src/wardrobe.ts. */
export const CATEGORIES = [
  { id: 'top', label: 'Tops' },
  { id: 'bottom', label: 'Bottoms' },
  { id: 'full', label: 'Full outfits' },
  { id: 'outerwear', label: 'Outerwear' },
  { id: 'shoes', label: 'Shoes' },
  { id: 'headwear', label: 'Headwear' },
  { id: 'jewelry', label: 'Jewelry' },
  { id: 'bag', label: 'Bags' },
  { id: 'accessory', label: 'Accessories' },
] as const;
export const FORMALITIES = [
  { id: 'casual', label: 'Casual' },
  { id: 'smart', label: 'Smart' },
  { id: 'formal', label: 'Formal' },
  { id: 'active', label: 'Active' },
] as const;

export type Category = (typeof CATEGORIES)[number]['id'];
export type Formality = (typeof FORMALITIES)[number]['id'];

export interface ItemTags {
  name: string;
  category: Category;
  color: string;
  pattern: string;
  formality: Formality;
  /** Clothing tradition, e.g. "Yoruba". Empty for everyday global clothing. */
  tradition: string;
}

export interface WardrobeItem extends ItemTags {
  id: number;
  photoUri: string;
  createdAt: number;
  /** Distinct days it was logged as worn. */
  wearCount: number;
  lastWornAt: number | null;
}

export interface BuySuggestion {
  name: string;
  reason: string;
  query: string;
}

export interface Swap {
  itemId: number;
  /** Kept with the advice so it still reads if the item is deleted later. */
  itemName: string;
  /** Empty when the item is an addition rather than a swap. */
  replaces: string;
  reason: string;
}

export interface Recommendation {
  swaps: Swap[];
  buy: BuySuggestion | null;
}

export interface DressResult {
  itemIds: number[];
  reason: string;
  buy: BuySuggestion | null;
}

const DAY_MS = 86_400_000;
/** Unworn for this long = neglected. Newly added items get the same grace. */
const NEGLECTED_DAYS = 30;

export function isNeglected(item: WardrobeItem, now = Date.now()): boolean {
  return now - (item.lastWornAt ?? item.createdAt) > NEGLECTED_DAYS * DAY_MS;
}

/** Search results for the described piece. Not a product, a price or an endorsement. */
export function shoppingUrl(query: string): string {
  return `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(query)}`;
}

/* ---------- storage ---------- */

interface Row {
  id: number;
  photo_uri: string;
  name: string;
  category: string;
  color: string;
  pattern: string;
  formality: string;
  tradition: string;
  created_at: number;
  wear_count: number;
  last_worn_at: number | null;
}

const SELECT = `
  SELECT i.*, COUNT(w.day) AS wear_count, MAX(w.worn_at) AS last_worn_at
  FROM wardrobe_items i LEFT JOIN wears w ON w.item_id = i.id`;

function rowToItem(row: Row): WardrobeItem {
  return {
    id: row.id,
    photoUri: resolvePhotoUri(row.photo_uri, 'wardrobe'),
    name: row.name,
    category: CATEGORIES.find((c) => c.id === row.category)?.id ?? 'accessory',
    color: row.color,
    pattern: row.pattern,
    formality: FORMALITIES.find((f) => f.id === row.formality)?.id ?? 'casual',
    tradition: row.tradition,
    createdAt: row.created_at,
    wearCount: row.wear_count,
    lastWornAt: row.last_worn_at,
  };
}

export async function listItems(db: SQLiteDatabase): Promise<WardrobeItem[]> {
  const rows = await db.getAllAsync<Row>(`${SELECT} GROUP BY i.id ORDER BY i.id DESC`);
  return rows.map(rowToItem);
}

export async function getItem(db: SQLiteDatabase, id: number): Promise<WardrobeItem | null> {
  const row = await db.getFirstAsync<Row>(`${SELECT} WHERE i.id = ? GROUP BY i.id`, id);
  return row ? rowToItem(row) : null;
}

export async function insertItem(
  db: SQLiteDatabase,
  photoUri: string,
  tags: ItemTags,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO wardrobe_items (photo_uri, name, category, color, pattern, formality, tradition, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    photoUri,
    tags.name,
    tags.category,
    tags.color,
    tags.pattern,
    tags.formality,
    tags.tradition,
    Date.now(),
  );
}

export async function updateItem(db: SQLiteDatabase, id: number, tags: ItemTags): Promise<void> {
  await db.runAsync(
    `UPDATE wardrobe_items
     SET name = ?, category = ?, color = ?, pattern = ?, formality = ?, tradition = ?
     WHERE id = ?`,
    tags.name,
    tags.category,
    tags.color,
    tags.pattern,
    tags.formality,
    tags.tradition,
    id,
  );
}

/** Remove the item, its wear log and its photo file. */
export async function deleteItem(db: SQLiteDatabase, item: WardrobeItem): Promise<void> {
  await db.runAsync('DELETE FROM wears WHERE item_id = ?', item.id);
  await db.runAsync('DELETE FROM wardrobe_items WHERE id = ?', item.id);
  deletePhoto(item.photoUri, 'wardrobe');
}

/** Local calendar day, so an evening out counts for the day it happened. */
function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function wornToday(item: WardrobeItem): boolean {
  return item.lastWornAt !== null && dayKey(new Date(item.lastWornAt)) === dayKey(new Date());
}

/** Log these items as worn today. Logging the same day twice counts once. */
export async function logWear(db: SQLiteDatabase, itemIds: number[]): Promise<void> {
  const now = new Date();
  for (const id of itemIds) {
    await db.runAsync(
      'INSERT OR IGNORE INTO wears (item_id, day, worn_at) VALUES (?, ?, ?)',
      id,
      dayKey(now),
      now.getTime(),
    );
  }
}

/** Undo today's log for one item. */
export async function unlogWear(db: SQLiteDatabase, itemId: number): Promise<void> {
  await db.runAsync('DELETE FROM wears WHERE item_id = ? AND day = ?', itemId, dayKey(new Date()));
}

/* ---------- advice from the proxy ---------- */

/** The proxy accepts at most this many items per request; newest first. */
const MAX_SENT = 300;

/** Only the descriptions travel. Wardrobe photos stay on the phone. */
function toPayload(items: WardrobeItem[]) {
  const now = Date.now();
  return items.slice(0, MAX_SENT).map((item) => ({
    id: item.id,
    name: item.name,
    category: item.category,
    color: item.color,
    pattern: item.pattern,
    formality: item.formality,
    tradition: item.tradition,
    lastWornDays:
      item.lastWornAt === null
        ? null
        : Math.max(0, Math.floor((now - item.lastWornAt) / DAY_MS)),
  }));
}

function unexpected(): ApiError {
  return new ApiError('Server returned an unexpected response.', 'response');
}

/** Suggested tags for one photographed item. The user confirms them before saving. */
export async function requestTags(imageBase64: string): Promise<ItemTags> {
  const data = await postJson('/tag', { image: imageBase64, mimeType: 'image/jpeg' });
  const category = CATEGORIES.find((c) => c.id === data.category)?.id;
  const formality = FORMALITIES.find((f) => f.id === data.formality)?.id;
  if (typeof data.name !== 'string' || !category || !formality) throw unexpected();
  const str = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    name: data.name,
    category,
    formality,
    color: str(data.color),
    pattern: str(data.pattern),
    tradition: str(data.tradition),
  };
}

export async function requestRecommendation(
  imageBase64: string,
  occasion: Occasion,
  items: WardrobeItem[],
  improvements: string[],
): Promise<Recommendation> {
  const data = await postJson('/recommend', {
    image: imageBase64,
    mimeType: 'image/jpeg',
    occasion,
    items: toPayload(items),
    improvements,
  });
  if (!Array.isArray(data.swaps)) throw unexpected();
  return {
    swaps: (data.swaps as Omit<Swap, 'itemName'>[]).flatMap((swap) => {
      const item = items.find((i) => i.id === swap.itemId);
      return item ? [{ ...swap, itemName: item.name }] : [];
    }),
    buy: (data.buy as BuySuggestion | null) ?? null,
  };
}

export async function requestDress(
  occasion: Occasion,
  items: WardrobeItem[],
  avoid: number[][],
): Promise<DressResult> {
  const data = await postJson('/dress', { occasion, items: toPayload(items), avoid });
  if (!Array.isArray(data.itemIds) || typeof data.reason !== 'string') throw unexpected();
  return {
    itemIds: data.itemIds as number[],
    reason: data.reason,
    buy: (data.buy as BuySuggestion | null) ?? null,
  };
}
