// Tool registry shared by the stdio and Cloudflare Worker entries.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  getArticleAbstract,
  getArticleSummary,
  getCitationLinks,
  getRelatedArticles,
  InputError,
  REPO,
  searchPubmed,
} from './core.js';
import type { FetchText } from './types.js';

export const VERSION = '1.0.0';

export const META = {
  alias: 'pubmed-biomedical-literature',
  metaDescription:
    'Live NCBI PubMed E-utilities MCP server for biomedical literature search, article summaries, full abstracts, related papers, and citation links.',
  intro:
    'Live biomedical literature search, bibliographic summaries, full abstracts, related papers, and citation networks read directly from NCBI PubMed E-utilities.',
};

export const TOOL_INFO = [
  {
    name: 'search_pubmed',
    blurb: 'Search over 37 million PubMed biomedical citations by keyword, MeSH query, sort order, and publication date range.',
  },
  {
    name: 'get_article_summary',
    blurb: 'Fetch structured bibliographic metadata (title, authors, journal, dates, DOI, PMC ID, publication types) for up to 20 PMIDs.',
  },
  {
    name: 'get_article_abstract',
    blurb: 'Retrieve the full structured or unstructured abstract text, MeSH terms, authors, and DOI for a PubMed article ID.',
  },
  {
    name: 'get_related_articles',
    blurb: 'Find computationally similar biomedical articles in PubMed linked to a given PMID via NCBI elink.',
  },
  {
    name: 'get_citation_links',
    blurb: 'Inspect citing articles (cited_by) and reference lists (references) for a PubMed article ID via NCBI elink.',
  },
];

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function ok(data: Record<string, unknown> & { summary: string }) {
  return {
    content: [{ type: 'text' as const, text: `${data.summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `${e instanceof InputError ? 'Error' : 'Upstream NCBI PubMed API error'}: ${msg}` }],
  };
}

const wrap = <A>(fn: (a: A) => Promise<Record<string, unknown> & { summary: string }>) => async (a: A) => {
  try {
    return ok(await fn(a));
  } catch (e) {
    return fail(e);
  }
};

export function createServer(fetchText: FetchText): McpServer {
  const server = new McpServer({ name: REPO, version: VERSION });

  server.registerTool(
    'search_pubmed',
    {
      title: 'Search PubMed biomedical literature',
      description:
        'Search NCBI PubMed biomedical literature by keyword, boolean expression, or MeSH terms. Returns total match count, query translation, and matching PubMed IDs (PMIDs).',
      inputSchema: {
        query: z.string().min(2).describe('PubMed search query or MeSH expression (e.g. "CRISPR Cas9[Title]" or "mRNA vaccine oncology").'),
        sort: z
          .enum(['relevance', 'pub_date', 'Author', 'JournalName'])
          .optional()
          .describe('Optional sort order ("relevance", "pub_date", "Author", or "JournalName").'),
        min_date: z.string().optional().describe('Optional earliest publication date (YYYY or YYYY/MM/DD).'),
        max_date: z.string().optional().describe('Optional latest publication date (YYYY or YYYY/MM/DD).'),
        retmax: z.number().int().min(1).max(50).optional().describe('Number of PMIDs to return (1 to 50). Default 10.'),
        retstart: z.number().int().min(0).max(10000).optional().describe('Pagination offset (0 to 10000). Default 0.'),
      },
      annotations: { title: 'Search PubMed biomedical literature', ...RO },
    },
    wrap((a: any) => searchPubmed(fetchText, a))
  );

  server.registerTool(
    'get_article_summary',
    {
      title: 'Get PubMed article summaries',
      description:
        'Retrieve bibliographic metadata (title, authors, journal, publication dates, volume, issue, pages, DOI, PMC ID, and publication types) for one or up to 20 PubMed IDs.',
      inputSchema: {
        pmids: z
          .union([z.array(z.string().min(1)).min(1).max(20), z.string().min(1)])
          .describe('Single PMID, comma-separated PMIDs, or array of up to 20 PMIDs (e.g. "22745249" or ["22745249","38000000"]).'),
      },
      annotations: { title: 'Get PubMed article summaries', ...RO },
    },
    wrap((a: any) => getArticleSummary(fetchText, a))
  );

  server.registerTool(
    'get_article_abstract',
    {
      title: 'Get PubMed article abstract and MeSH terms',
      description:
        'Fetch the full structured or unstructured abstract text, MeSH descriptor terms, authors, journal, publication date, DOI, and PMC ID for a PubMed article.',
      inputSchema: {
        pmid: z.string().min(1).describe('Numeric PubMed ID or PubMed URL (e.g. "22745249").'),
      },
      annotations: { title: 'Get PubMed article abstract and MeSH terms', ...RO },
    },
    wrap((a: any) => getArticleAbstract(fetchText, a))
  );

  server.registerTool(
    'get_related_articles',
    {
      title: 'Get related PubMed articles',
      description:
        'Find computationally similar biomedical articles in PubMed linked to a given PMID using NCBI E-utilities elink.',
      inputSchema: {
        pmid: z.string().min(1).describe('Numeric PubMed ID or PubMed URL (e.g. "22745249").'),
        limit: z.number().int().min(1).max(50).optional().describe('Maximum related PMIDs to return (1 to 50). Default 15.'),
      },
      annotations: { title: 'Get related PubMed articles', ...RO },
    },
    wrap((a: any) => getRelatedArticles(fetchText, a))
  );

  server.registerTool(
    'get_citation_links',
    {
      title: 'Get PubMed citation links',
      description:
        'Retrieve PubMed citing articles (cited_by) and reference lists (references) for a given PMID using NCBI E-utilities elink.',
      inputSchema: {
        pmid: z.string().min(1).describe('Numeric PubMed ID or PubMed URL (e.g. "22745249").'),
        direction: z
          .enum(['cited_by', 'references', 'both'])
          .optional()
          .describe('Citation direction to retrieve ("cited_by", "references", or "both"). Default "both".'),
        limit: z.number().int().min(1).max(100).optional().describe('Maximum PMIDs per direction (1 to 100). Default 25.'),
      },
      annotations: { title: 'Get PubMed citation links', ...RO },
    },
    wrap((a: any) => getCitationLinks(fetchText, a))
  );

  return server;
}
