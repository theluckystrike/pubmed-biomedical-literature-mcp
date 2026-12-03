export interface FetchOpts {
  cacheTtl?: number;
  timeoutMs?: number;
  accept?: string;
}

export type FetchText = (url: string, opts?: FetchOpts) => Promise<string>;
