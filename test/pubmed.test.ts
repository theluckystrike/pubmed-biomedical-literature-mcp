import { describe, it, expect } from 'vitest';
import {
  decodeXmlEntities,
  getArticleAbstract,
  getArticleSummary,
  getCitationLinks,
  getRelatedArticles,
  InputError,
  normalizePmid,
  normalizePmids,
  parsePubmedArticleXml,
  REPO,
  searchPubmed,
} from '../src/core.js';
import worker, { normalizeProtocolVersion } from '../src/worker.js';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import type { FetchText } from '../src/types.js';

const mockFetch = (payload: unknown, capture?: { url: string; cacheTtl?: number }): FetchText => {
  return async (url: string, opts) => {
    if (capture) {
      capture.url = url;
      capture.cacheTtl = opts?.cacheTtl;
    }
    return typeof payload === 'string' ? payload : JSON.stringify(payload);
  };
};

const SAMPLE_XML = `<?xml version="1.0" ?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation>
      <PMID Version="1">22745249</PMID>
      <Article>
        <Journal>
          <JournalIssue>
            <PubDate><Year>2012</Year><Month>Aug</Month><Day>17</Day></PubDate>
          </JournalIssue>
          <Title>Science (New York, N.Y.)</Title>
        </Journal>
        <ArticleTitle>A programmable dual-RNA-guided DNA endonuclease &amp; immunity.</ArticleTitle>
        <ELocationID EIdType="doi" ValidYN="Y">10.1126/science.1225829</ELocationID>
        <Abstract>
          <AbstractText Label="BACKGROUND">CRISPR-Cas systems provide <i>adaptive</i> immunity.</AbstractText>
          <AbstractText Label="RESULTS">Cas9 cleaves target DNA cleanly.</AbstractText>
        </Abstract>
        <AuthorList>
          <Author><LastName>Jinek</LastName><ForeName>Martin</ForeName></Author>
          <Author><LastName>Doudna</LastName><ForeName>Jennifer A</ForeName></Author>
        </AuthorList>
      </Article>
      <MeshHeadingList>
        <MeshHeading><DescriptorName>CRISPR-Cas Systems</DescriptorName></MeshHeading>
        <MeshHeading><DescriptorName>DNA Cleavage</DescriptorName></MeshHeading>
      </MeshHeadingList>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="doi">10.1126/science.1225829</ArticleId>
        <ArticleId IdType="pmc">PMC6286148</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;

describe('pubmed-biomedical-literature-mcp core', () => {
  it('normalizes PMIDs from raw numbers, prefixes, and PubMed URLs', () => {
    expect(normalizePmid('22745249')).toBe('22745249');
    expect(normalizePmid('PMID: 22745249')).toBe('22745249');
    expect(normalizePmid('https://pubmed.ncbi.nlm.nih.gov/22745249/')).toBe('22745249');
    expect(() => normalizePmid('not-a-pmid')).toThrow(InputError);
  });

  it('normalizes PMID lists and enforces max 20 limit', () => {
    expect(normalizePmids('22745249, 38000000 22745249')).toEqual(['22745249', '38000000']);
    expect(() => normalizePmids([])).toThrow(InputError);
    const tooMany = Array.from({ length: 21 }, (_, i) => String(100000 + i));
    expect(() => normalizePmids(tooMany)).toThrow(InputError);
  });

  it('decodes XML entities cleanly', () => {
    expect(decodeXmlEntities('A &amp; B &lt;3&gt; &#x2014; &#65;')).toBe('A & B <3> \u2014 A');
  });

  it('searches PubMed with tool/email params and date filters', async () => {
    const cap = { url: '', cacheTtl: 0 };
    const res = await searchPubmed(
      mockFetch(
        {
          esearchresult: {
            count: '12450',
            retmax: '5',
            retstart: '0',
            idlist: ['22745249', '38000000'],
            querytranslation: '"crispr"[All Fields]',
          },
        },
        cap
      ),
      { query: 'crispr', sort: 'pub_date', min_date: '2020', max_date: '2026', retmax: 5 }
    );
    expect(cap.url).toContain('/esearch.fcgi?');
    expect(cap.url).toContain('tool=mcpstamp');
    expect(cap.url).toContain('email=hello%40mcpstamp.com');
    expect(cap.url).toContain('datetype=pdat');
    expect(res.total_count).toBe(12450);
    expect(res.pmids).toEqual(['22745249', '38000000']);
  });

  it('rejects short PubMed search queries', async () => {
    await expect(searchPubmed(mockFetch({}), { query: 'a' })).rejects.toThrow(InputError);
  });

  it('fetches structured article summaries for multiple PMIDs', async () => {
    const cap = { url: '', cacheTtl: 0 };
    const res = await getArticleSummary(
      mockFetch(
        {
          result: {
            uids: ['22745249'],
            '22745249': {
              uid: '22745249',
              title: 'A programmable dual-RNA-guided DNA endonuclease.',
              authors: [{ name: 'Jinek M' }, { name: 'Doudna JA' }],
              fulljournalname: 'Science (New York, N.Y.)',
              source: 'Science',
              pubdate: '2012 Aug 17',
              volume: '337',
              issue: '6096',
              pages: '816-21',
              articleids: [
                { idtype: 'doi', value: '10.1126/science.1225829' },
                { idtype: 'pmc', value: 'PMC6286148' },
              ],
              pubtype: ['Journal Article'],
            },
          },
        },
        cap
      ),
      { pmids: ['22745249'] }
    );
    expect(cap.url).toContain('/esummary.fcgi?');
    expect(cap.url).toContain('tool=mcpstamp');
    expect(res.returned).toBe(1);
    expect(res.articles[0].doi).toBe('10.1126/science.1225829');
    expect(res.articles[0].pmc_id).toBe('PMC6286148');
    expect(res.articles[0].authors).toEqual(['Jinek M', 'Doudna JA']);
  });

  it('parses PubMed XML abstract, sections, authors, MeSH terms, and DOI', async () => {
    const cap = { url: '', cacheTtl: 0 };
    const res = await getArticleAbstract(mockFetch(SAMPLE_XML, cap), { pmid: '22745249' });
    expect(cap.url).toContain('/efetch.fcgi?');
    expect(cap.url).toContain('retmode=xml');
    expect(cap.cacheTtl).toBe(86400);
    expect(res.article.title).toBe('A programmable dual-RNA-guided DNA endonuclease & immunity.');
    expect(res.article.abstract).toContain('BACKGROUND: CRISPR-Cas systems provide adaptive immunity.');
    expect(res.article.abstract).toContain('RESULTS: Cas9 cleaves target DNA cleanly.');
    expect(res.article.mesh_terms).toEqual(['CRISPR-Cas Systems', 'DNA Cleavage']);
    expect(res.article.authors).toEqual(['Martin Jinek', 'Jennifer A Doudna']);
    expect(res.article.pmc_id).toBe('PMC6286148');
  });

  it('throws when efetch XML has no PubmedArticle element', () => {
    expect(() => parsePubmedArticleXml('<PubmedArticleSet></PubmedArticleSet>', '99999999')).toThrow();
  });

  it('retrieves related articles excluding the source PMID', async () => {
    const cap = { url: '', cacheTtl: 0 };
    const res = await getRelatedArticles(
      mockFetch(
        {
          linksets: [
            {
              ids: ['22745249'],
              linksetdbs: [
                {
                  linkname: 'pubmed_pubmed',
                  links: ['22745249', '23287718', '23287722', '24336571'],
                },
              ],
            },
          ],
        },
        cap
      ),
      { pmid: '22745249', limit: 2 }
    );
    expect(cap.url).toContain('/elink.fcgi?');
    expect(cap.url).toContain('linkname=pubmed_pubmed');
    expect(res.total_related).toBe(3);
    expect(res.related_pmids).toEqual(['23287718', '23287722']);
  });

  it('retrieves citation links for cited_by, references, and both directions', async () => {
    const cap = { url: '', cacheTtl: 0 };
    const res = await getCitationLinks(
      mockFetch(
        {
          linksets: [
            {
              ids: ['22745249'],
              linksetdbs: [
                { linkname: 'pubmed_pubmed_citedin', links: ['43015548', '43015546'] },
                { linkname: 'pubmed_pubmed_refs', links: ['17379808', '19095942', '21455174'] },
              ],
            },
          ],
        },
        cap
      ),
      { pmid: '22745249', direction: 'both', limit: 2 }
    );
    expect(cap.url).toContain('/elink.fcgi?');
    expect(cap.url).toContain('tool=mcpstamp');
    expect(res.cited_by_count).toBe(2);
    expect(res.references_count).toBe(3);
    expect(res.reference_pmids).toEqual(['17379808', '19095942']);
  });
});

describe('pubmed-biomedical-literature-mcp worker', () => {
  it('clamps future protocol version 2026-07-28 to SDK latest', () => {
    const req = new Request('https://example.workers.dev/mcp', {
      method: 'POST',
      headers: { 'mcp-protocol-version': '2026-07-28' },
    });
    const norm = normalizeProtocolVersion(req);
    expect(norm.headers.get('mcp-protocol-version')).toBe(LATEST_PROTOCOL_VERSION);
  });

  it('serves /health, /, and rejects GET /mcp with 405', async () => {
    const healthRes = await worker.fetch(new Request('https://example.workers.dev/health'));
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; name: string };
    expect(health.ok).toBe(true);
    expect(health.name).toBe(REPO);

    const homeRes = await worker.fetch(new Request('https://example.workers.dev/'));
    expect(homeRes.status).toBe(200);
    expect(await homeRes.text()).toContain(REPO);

    const getMcpRes = await worker.fetch(new Request('https://example.workers.dev/mcp'));
    expect(getMcpRes.status).toBe(405);
  });

  it('handles MCP initialize and tools/list with Grade A annotations', async () => {
    const initRes = await worker.fetch(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2026-07-28',
            capabilities: {},
            clientInfo: { name: 'vitest', version: '1.0.0' },
          },
        }),
      })
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    expect(initJson.result.serverInfo.name).toBe(REPO);

    const listRes = await worker.fetch(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          annotations?: {
            readOnlyHint?: boolean;
            destructiveHint?: boolean;
            idempotentHint?: boolean;
            openWorldHint?: boolean;
          };
        }>;
      };
    };
    const tools = listJson.result.tools;
    expect(tools).toHaveLength(5);
    expect(tools.map((t) => t.name)).toEqual([
      'search_pubmed',
      'get_article_summary',
      'get_article_abstract',
      'get_related_articles',
      'get_citation_links',
    ]);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
      expect(t.annotations?.idempotentHint).toBe(true);
      expect(t.annotations?.openWorldHint).toBe(true);
    }
  });
});
