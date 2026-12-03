# pubmed-biomedical-literature-mcp

Live biomedical literature search, bibliographic summaries, full structured abstracts, related articles, and citation links from NCBI PubMed E-utilities over Model Context Protocol (MCP). Biotech researchers, clinical teams, medical writers, and life-sciences analysts can search over 37 million PubMed citations with zero API keys and zero sign-up. It works out of the box.

## Hosted endpoint

Point any Streamable HTTP MCP client at the free hosted Cloudflare Worker endpoint.

```text
https://pubmed-biomedical-literature-mcp.lipmichal.workers.dev/mcp
```

## Available tools

| Tool | Purpose |
| --- | --- |
| `search_pubmed` | Search NCBI PubMed by keyword, MeSH expression, sort order, and publication date range |
| `get_article_summary` | Fetch structured bibliographic metadata, authors, journal, DOI, and PMC ID for up to 20 PMIDs |
| `get_article_abstract` | Retrieve full structured or unstructured abstract text, MeSH terms, authors, and DOI for a PMID |
| `get_related_articles` | Find computationally similar biomedical articles linked to a PMID through NCBI elink |
| `get_citation_links` | Inspect citing papers and reference lists for a PubMed article ID through NCBI elink |

## Client configuration

Add the remote URL to Claude Desktop, Cursor, or VS Code MCP settings.

```json
{
  "mcpServers": {
    "pubmed-biomedical-literature": {
      "url": "https://pubmed-biomedical-literature-mcp.lipmichal.workers.dev/mcp"
    }
  }
}
```

## Run locally over stdio

You can also run the server locally on Node 20 or newer over stdio.

```bash
npm install
npm run build
npm start
```

## Compliance and reliability

Every upstream request to `eutils.ncbi.nlm.nih.gov` passes NCBI's required `tool=mcpstamp` and `email=hello@mcpstamp.com` parameters along with a clear `User-Agent` header. Cloudflare edge caching applies only to HTTP 2xx responses, so upstream rate limits or errors don't stick in cache. All five tools declare read-only, non-destructive, idempotent, open-world annotations, and the Worker negotiates protocol version `2026-07-28` cleanly down to the SDK version.

## More MCP Servers and Readiness Check

This server belongs to the public MCP directory maintained by MCPStamp and Zovo.

- [Free live-data MCP directory](https://www.mcpstamp.com/free-servers/) with hosted keyless endpoints and client setup guides.
- [Free MCP readiness checker](https://www.mcpstamp.com/check/) to score any MCP server for Claude, ChatGPT, and registry submission.
- [MCP Readiness Audit ($490)](https://www.mcpstamp.com/services/#audit) for teams shipping a production server who want a hands-on security, schema, and store review.
- [Zovo Pro MCP Bundle ($39 one-time)](https://mcp.zovo.one/buy/bundle?src=gh.pubmed-biomedical-literature-mcp) with hosted commercial servers and priority endpoints.
