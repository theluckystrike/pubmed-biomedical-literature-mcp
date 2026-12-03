// Core NCBI PubMed E-utilities logic shared by the Cloudflare Worker and local stdio transport.
import type { FetchText } from './types.js';

export const REPO = 'pubmed-biomedical-literature-mcp';
export const EUTILS_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
export const NCBI_TOOL = 'mcpstamp';
export const NCBI_EMAIL = 'hello@mcpstamp.com';
export const FREE_SERVERS_URL = 'https://www.mcpstamp.com/free-servers/';
export const CHECK_URL = 'https://www.mcpstamp.com/check/';
export const SERVICES_URL = 'https://www.mcpstamp.com/services/#audit';
export const BUNDLE_URL = `https://mcp.zovo.one/buy/bundle?src=gh.${REPO}`;

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputError';
  }
}

function eutilsUrl(endpoint: string, params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') sp.set(k, v);
  }
  sp.set('tool', NCBI_TOOL);
  sp.set('email', NCBI_EMAIL);
  return `${EUTILS_BASE}/${endpoint}?${sp.toString()}`;
}

export function normalizePmid(raw: string | number): string {
  const str = String(raw).trim();
  const stripped = str
    .replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?.*$/i, '$1')
    .replace(/^pmid:\s*/i, '');
  if (!/^\d{1,12}$/.test(stripped)) {
    throw new InputError(`Invalid PubMed ID "${raw}". Provide a numeric PMID (e.g. "22745249") or PubMed URL.`);
  }
  return stripped;
}

export function normalizePmids(input: string | string[]): string[] {
  const rawList = Array.isArray(input) ? input : input.split(/[,\s]+/);
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const t = item.trim();
    if (!t) continue;
    const pmid = normalizePmid(t);
    if (!seen.has(pmid)) {
      seen.add(pmid);
      cleaned.push(pmid);
    }
  }
  if (cleaned.length === 0) {
    throw new InputError('Provide at least one valid numeric PubMed ID (PMID).');
  }
  if (cleaned.length > 20) {
    throw new InputError('Maximum 20 PMIDs per request.');
  }
  return cleaned;
}

function clampInt(val: number | undefined, fallback: number, min: number, max: number): number {
  if (val === undefined || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(val)));
}

function parseJson<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error('Upstream NCBI E-utilities API returned invalid JSON.');
  }
}

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function stripTags(xml: string): string {
  return decodeXmlEntities(xml.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

interface EsearchResponse {
  esearchresult?: {
    count?: string;
    retmax?: string;
    retstart?: string;
    idlist?: string[];
    querytranslation?: string;
    ERROR?: string;
  };
}

export async function searchPubmed(
  fetchText: FetchText,
  args: {
    query: string;
    sort?: 'relevance' | 'pub_date' | 'Author' | 'JournalName';
    min_date?: string;
    max_date?: string;
    retmax?: number;
    retstart?: number;
  }
) {
  const query = args.query?.trim();
  if (!query || query.length < 2) {
    throw new InputError('query must be at least 2 characters.');
  }
  const retmax = clampInt(args.retmax, 10, 1, 50);
  const retstart = clampInt(args.retstart, 0, 0, 10000);

  const url = eutilsUrl('esearch.fcgi', {
    db: 'pubmed',
    term: query,
    retmode: 'json',
    retmax: String(retmax),
    retstart: String(retstart),
    sort: args.sort,
    datetype: args.min_date || args.max_date ? 'pdat' : undefined,
    mindate: args.min_date?.trim(),
    maxdate: args.max_date?.trim(),
  });

  const data = parseJson<EsearchResponse>(await fetchText(url, { cacheTtl: 1800 }));
  const r = data.esearchresult;
  if (r?.ERROR) throw new Error(`NCBI esearch error: ${r.ERROR}`);

  const totalCount = Number(r?.count ?? 0);
  const pmids = r?.idlist ?? [];

  return {
    query,
    total_count: totalCount,
    returned: pmids.length,
    retstart,
    query_translation: r?.querytranslation ?? null,
    pmids,
    articles: pmids.map((pmid) => ({
      pmid,
      pubmed_url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    })),
    source: 'NCBI PubMed E-utilities',
    summary: `Found ${totalCount} PubMed articles for "${query}" (returning ${pmids.length} PMIDs starting at offset ${retstart}).`,
  };
}

interface EsummaryArticle {
  uid?: string;
  pubdate?: string;
  epubdate?: string;
  source?: string;
  fulljournalname?: string;
  title?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  authors?: Array<{ name?: string; authtype?: string }>;
  articleids?: Array<{ idtype?: string; value?: string }>;
  pubtype?: string[];
  error?: string;
}

interface EsummaryResponse {
  result?: {
    uids?: string[];
    [pmid: string]: unknown;
  };
}

export async function getArticleSummary(
  fetchText: FetchText,
  args: { pmids: string | string[] }
) {
  const pmids = normalizePmids(args.pmids);
  const url = eutilsUrl('esummary.fcgi', {
    db: 'pubmed',
    id: pmids.join(','),
    retmode: 'json',
  });

  const data = parseJson<EsummaryResponse>(await fetchText(url, { cacheTtl: 3600 }));
  const result = data.result ?? {};
  const uids = Array.isArray(result.uids) ? result.uids : pmids;

  const articles = uids
    .map((uid) => {
      const rec = result[uid] as EsummaryArticle | undefined;
      if (!rec || rec.error) return null;
      const doi = rec.articleids?.find((a) => a.idtype === 'doi')?.value ?? null;
      const pmcId = rec.articleids?.find((a) => a.idtype === 'pmc')?.value ?? null;
      return {
        pmid: rec.uid ?? uid,
        title: rec.title ? decodeXmlEntities(rec.title).trim() : null,
        authors: (rec.authors ?? []).map((a) => a.name).filter((n): n is string => Boolean(n)),
        journal: rec.fulljournalname || rec.source || null,
        journal_abbrev: rec.source ?? null,
        pub_date: rec.pubdate ?? null,
        epub_date: rec.epubdate || null,
        volume: rec.volume || null,
        issue: rec.issue || null,
        pages: rec.pages || null,
        doi,
        pmc_id: pmcId,
        pub_types: rec.pubtype ?? [],
        pubmed_url: `https://pubmed.ncbi.nlm.nih.gov/${rec.uid ?? uid}/`,
      };
    })
    .filter((a): a is NonNullable<typeof a> => a !== null);

  return {
    requested_pmids: pmids,
    returned: articles.length,
    articles,
    source: 'NCBI PubMed E-utilities',
    summary: `Retrieved PubMed bibliographic summaries for ${articles.length} of ${pmids.length} requested PMIDs.`,
  };
}

export function parsePubmedArticleXml(xml: string, requestedPmid: string) {
  const articleMatch = xml.match(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>/i);
  if (!articleMatch) {
    throw new Error(`PubMed article ${requestedPmid} not found in efetch XML response.`);
  }
  const block = articleMatch[0];

  const pmidMatch = block.match(/<PMID[^>]*>(\d+)<\/PMID>/i);
  const pmid = pmidMatch ? pmidMatch[1] : requestedPmid;

  const titleMatch = block.match(/<ArticleTitle[^>]*>([\s\S]*?)<\/ArticleTitle>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : null;

  const journalMatch = block.match(/<Journal>[\s\S]*?<Title[^>]*>([\s\S]*?)<\/Title>/i);
  const journal = journalMatch ? stripTags(journalMatch[1]) : null;

  const yearMatch = block.match(/<PubDate>[\s\S]*?<Year>(\d{4})<\/Year>/i);
  const monthMatch = block.match(/<PubDate>[\s\S]*?<Month>([^<]+)<\/Month>/i);
  const dayMatch = block.match(/<PubDate>[\s\S]*?<Day>([^<]+)<\/Day>/i);
  const pubDate = [yearMatch?.[1], monthMatch?.[1], dayMatch?.[1]].filter(Boolean).join(' ') || null;

  const doiMatch =
    block.match(/<ArticleId\s+IdType="doi">([^<]+)<\/ArticleId>/i) ||
    block.match(/<ELocationID[^>]*EIdType="doi"[^>]*>([^<]+)<\/ELocationID>/i);
  const doi = doiMatch ? decodeXmlEntities(doiMatch[1]).trim() : null;

  const pmcMatch = block.match(/<ArticleId\s+IdType="pmc">([^<]+)<\/ArticleId>/i);
  const pmcId = pmcMatch ? decodeXmlEntities(pmcMatch[1]).trim() : null;

  const abstractSections: Array<{ label: string | null; text: string }> = [];
  const absRegex = /<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/gi;
  let m: RegExpExecArray | null;
  while ((m = absRegex.exec(block)) !== null) {
    const attrs = m[1] ?? '';
    const labelMatch = attrs.match(/Label="([^"]+)"/i);
    const text = stripTags(m[2]);
    if (text) {
      abstractSections.push({ label: labelMatch ? decodeXmlEntities(labelMatch[1]) : null, text });
    }
  }

  const abstractText =
    abstractSections.length > 0
      ? abstractSections.map((s) => (s.label ? `${s.label}: ${s.text}` : s.text)).join('\n\n')
      : null;

  const authors: string[] = [];
  const authorRegex = /<Author[^>]*>([\s\S]*?)<\/Author>/gi;
  while ((m = authorRegex.exec(block)) !== null) {
    const ab = m[1];
    const last = ab.match(/<LastName>([\s\S]*?)<\/LastName>/i);
    const fore = ab.match(/<ForeName>([\s\S]*?)<\/ForeName>/i);
    const collective = ab.match(/<CollectiveName>([\s\S]*?)<\/CollectiveName>/i);
    if (last) {
      authors.push([fore ? stripTags(fore[1]) : '', stripTags(last[1])].filter(Boolean).join(' '));
    } else if (collective) {
      authors.push(stripTags(collective[1]));
    }
  }

  const meshTerms: string[] = [];
  const meshRegex = /<DescriptorName[^>]*>([\s\S]*?)<\/DescriptorName>/gi;
  while ((m = meshRegex.exec(block)) !== null) {
    const term = stripTags(m[1]);
    if (term && !meshTerms.includes(term)) meshTerms.push(term);
  }

  return {
    pmid,
    title,
    journal,
    pub_date: pubDate,
    doi,
    pmc_id: pmcId,
    authors,
    mesh_terms: meshTerms,
    abstract_sections: abstractSections,
    abstract: abstractText,
    pubmed_url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
  };
}

export async function getArticleAbstract(fetchText: FetchText, args: { pmid: string }) {
  const pmid = normalizePmid(args.pmid);
  const url = eutilsUrl('efetch.fcgi', {
    db: 'pubmed',
    id: pmid,
    retmode: 'xml',
  });

  const xml = await fetchText(url, { cacheTtl: 86400, accept: 'application/xml,text/xml,*/*' });
  const parsed = parsePubmedArticleXml(xml, pmid);

  return {
    article: parsed,
    source: 'NCBI PubMed E-utilities',
    summary: parsed.abstract
      ? `Retrieved abstract (${parsed.abstract.length} chars) and ${parsed.mesh_terms.length} MeSH terms for PMID ${parsed.pmid}${parsed.title ? ` (${parsed.title})` : ''}.`
      : `Retrieved metadata for PMID ${parsed.pmid}, which has no abstract text indexed in PubMed.`,
  };
}

interface ElinkDb {
  dbto?: string;
  linkname?: string;
  links?: Array<string | { id?: string; score?: string }>;
}

interface ElinkResponse {
  linksets?: Array<{
    dbfrom?: string;
    ids?: string[];
    linksetdbs?: ElinkDb[];
  }>;
}

function extractLinkIds(db: ElinkDb | undefined, excludePmid: string): string[] {
  if (!db?.links) return [];
  const out: string[] = [];
  for (const item of db.links) {
    const id = typeof item === 'string' ? item : item?.id;
    if (id && id !== excludePmid && !out.includes(id)) out.push(id);
  }
  return out;
}

export async function getRelatedArticles(
  fetchText: FetchText,
  args: { pmid: string; limit?: number }
) {
  const pmid = normalizePmid(args.pmid);
  const limit = clampInt(args.limit, 15, 1, 50);

  const url = eutilsUrl('elink.fcgi', {
    dbfrom: 'pubmed',
    db: 'pubmed',
    id: pmid,
    linkname: 'pubmed_pubmed',
    retmode: 'json',
  });

  const data = parseJson<ElinkResponse>(await fetchText(url, { cacheTtl: 3600 }));
  const linksetdbs = data.linksets?.[0]?.linksetdbs ?? [];
  const neighborDb = linksetdbs.find((d) => d.linkname === 'pubmed_pubmed') ?? linksetdbs[0];
  const allRelated = extractLinkIds(neighborDb, pmid);
  const trimmed = allRelated.slice(0, limit);

  return {
    source_pmid: pmid,
    total_related: allRelated.length,
    returned: trimmed.length,
    related_pmids: trimmed,
    related_articles: trimmed.map((id) => ({
      pmid: id,
      pubmed_url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
    })),
    source: 'NCBI PubMed E-utilities',
    summary: `Found ${allRelated.length} related PubMed articles for PMID ${pmid} (returning top ${trimmed.length}).`,
  };
}

export async function getCitationLinks(
  fetchText: FetchText,
  args: { pmid: string; direction?: 'cited_by' | 'references' | 'both'; limit?: number }
) {
  const pmid = normalizePmid(args.pmid);
  const direction = args.direction ?? 'both';
  const limit = clampInt(args.limit, 25, 1, 100);

  const linkname =
    direction === 'cited_by'
      ? 'pubmed_pubmed_citedin'
      : direction === 'references'
        ? 'pubmed_pubmed_refs'
        : undefined;

  const url = eutilsUrl('elink.fcgi', {
    dbfrom: 'pubmed',
    db: 'pubmed',
    id: pmid,
    linkname,
    retmode: 'json',
  });

  const data = parseJson<ElinkResponse>(await fetchText(url, { cacheTtl: 3600 }));
  const linksetdbs = data.linksets?.[0]?.linksetdbs ?? [];

  const citedByDb = linksetdbs.find((d) => d.linkname === 'pubmed_pubmed_citedin');
  const refsDb = linksetdbs.find((d) => d.linkname === 'pubmed_pubmed_refs');

  const allCitedBy = direction === 'references' ? [] : extractLinkIds(citedByDb, pmid);
  const allRefs = direction === 'cited_by' ? [] : extractLinkIds(refsDb, pmid);

  const citedBy = allCitedBy.slice(0, limit);
  const references = allRefs.slice(0, limit);

  return {
    source_pmid: pmid,
    direction,
    cited_by_count: allCitedBy.length,
    cited_by_pmids: citedBy,
    references_count: allRefs.length,
    reference_pmids: references,
    pubmed_url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    source: 'NCBI PubMed E-utilities',
    summary: `PMID ${pmid} citation links (${direction}): ${allCitedBy.length} citing articles (returning ${citedBy.length}), ${allRefs.length} references (returning ${references.length}).`,
  };
}
