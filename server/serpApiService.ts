// server/serpApiService.ts
// Secure backend Google Search & information extraction using SerpAPI for LEO Voice Assistant

export interface SerpSearchResult {
  query: string;
  answerBox?: string;
  knowledgeGraph?: {
    title: string;
    type?: string;
    description?: string;
  };
  organicSnippets: string[];
  localResults?: Array<{
    title: string;
    address?: string;
    phone?: string;
  }>;
  summary: string;
}

/**
 * Searches the web via SerpAPI and extracts concise, factual answers.
 * Keys are kept strictly on the backend in environment variables.
 */
export async function performWebSearch(query: string): Promise<SerpSearchResult | null> {
  const apiKey = process.env.SERPAPI_KEY;
  if (!apiKey) {
    console.warn('[SerpAPIService] SERPAPI_KEY is missing in backend environment.');
    return null;
  }

  try {
    const isLocalLookup =
      query.toLowerCase().includes('hospital') ||
      query.toLowerCase().includes('clinic') ||
      query.toLowerCase().includes('shelter') ||
      query.toLowerCase().includes('near');

    const engine = isLocalLookup ? 'google_maps' : 'google';
    let url = `https://serpapi.com/search.json?engine=${engine}&q=${encodeURIComponent(query)}&api_key=${apiKey}`;

    if (isLocalLookup) {
      // Default center around Bangalore if not specified
      url += `&ll=@12.9716,77.5946,14z&type=search`;
    }

    const res = await fetch(url);
    if (!res.ok) {
      console.error(`[SerpAPIService] SerpAPI error status: ${res.status} ${res.statusText}`);
      return null;
    }

    const data: any = await res.json();
    if (data.error) {
      console.error('[SerpAPIService] SerpAPI response error:', data.error);
      return null;
    }

    const result: SerpSearchResult = {
      query,
      organicSnippets: [],
      summary: ''
    };

    // 1. Direct Answer Box (e.g., calculations, quick definitions, weather, conversions)
    if (data.answer_box) {
      result.answerBox =
        data.answer_box.answer ||
        data.answer_box.snippet ||
        data.answer_box.result ||
        (Array.isArray(data.answer_box.snippet_highlighted_words)
          ? data.answer_box.snippet_highlighted_words.join(' ')
          : undefined);
    }

    // 2. Knowledge Graph
    if (data.knowledge_graph) {
      result.knowledgeGraph = {
        title: data.knowledge_graph.title,
        type: data.knowledge_graph.type,
        description: data.knowledge_graph.description
      };
    }

    // 3. Local Results (Hospitals / Places)
    if (Array.isArray(data.local_results)) {
      result.localResults = data.local_results.slice(0, 3).map((item: any) => ({
        title: item.title,
        address: item.address,
        phone: item.phone
      }));
    }

    // 4. Organic Search Results
    if (Array.isArray(data.organic_results)) {
      result.organicSnippets = data.organic_results
        .slice(0, 4)
        .map((r: any) => r.snippet)
        .filter(Boolean);
    }

    // Build synthesized 1-2 sentence spoken summary
    if (result.answerBox) {
      result.summary = result.answerBox;
    } else if (result.knowledgeGraph?.description) {
      result.summary = `${result.knowledgeGraph.title}: ${result.knowledgeGraph.description}`;
    } else if (result.localResults && result.localResults.length > 0) {
      const placesStr = result.localResults
        .map((p) => `${p.title}${p.address ? ' at ' + p.address : ''}`)
        .join('. Next is ');
      result.summary = `I found the following locations: ${placesStr}.`;
    } else if (result.organicSnippets.length > 0) {
      result.summary = result.organicSnippets[0];
    } else {
      result.summary = `I searched for "${query}", but could not find a clear summary.`;
    }

    return result;
  } catch (err: any) {
    console.error('[SerpAPIService] Search execution error:', err.message);
    return null;
  }
}
