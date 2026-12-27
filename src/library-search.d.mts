export interface LibraryField {
  id: string;
  label: string;
  desc?: string;
  value: unknown;
  min?: number;
  max?: number;
  step?: number;
  options?: (string | number)[];
}

export interface SearchRun {
  key: string;
  title?: string;
  model?: string;
  effort?: string;
  date?: string;
  tags: Record<string, number>;
  related?: Record<string, number>;
  fields: LibraryField[];
}

export interface SearchAsset {
  id: string;
  title: string;
  category: string;
  subject?: string;
  runs: SearchRun[];
}

export type TagDirectory = Record<string, { facet: string; aliases: string[] }>;

export interface LibraryFilters {
  model?: string;
  effort?: string;
  category?: string;
  tunable?: boolean;
  sort?: string;
}

export interface LibraryCard<A extends SearchAsset = SearchAsset> {
  asset: A;
  cover: A['runs'][number];
  score: number;
  matches: A['runs'][number][];
  newest: string;
}

export function libraryAssets<A extends SearchAsset>(
  assets: A[], relevance: (run: A['runs'][number]) => number, filters?: LibraryFilters,
): LibraryCard<A>[];

export function tagCounts(cards: LibraryCard[]): Map<string, number>;
export function runTags(run: SearchRun): Record<string, number>;
export function matchLevel(run: SearchRun, label: string): number;
interface TagMatch { label: string; level: number }
export interface SearchPlan {
  hits: { label: string; factor: number; exact?: boolean }[];
  pick?: string;
  both?: boolean;
  rank(run: SearchRun): number;
  match(run: SearchRun): TagMatch | { parts: TagMatch[] } | { title: true } | { level: 0 } | null | undefined;
}
export function versionTags(asset: SearchAsset, run: SearchRun): { shared: string[]; extra: string[]; others: string[] };
export function makeSearch(assets: SearchAsset[], directory?: TagDirectory): {
  explore(text: string, selected?: string[], options?: { choice?: string; min?: number }): SearchPlan;
  query(text: string, selected?: string[]): (run: SearchRun) => number;
  highlights(run: SearchRun, limit?: number): string[];
  reasons(text: string, run: SearchRun, selected?: string[]): string[];
};
