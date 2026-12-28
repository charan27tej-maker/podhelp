// PODHELP Background Service Worker (Manifest V3)
// Live word-lookup engine — works for ANY tough word without a fixed dictionary limit.

const MAX_CACHE_ENTRIES = 300;
const memoryCache = new Map();

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(
    ["podhelpEnabled", "savedTerms", "recentHistory", "panelMinimized", "wordCache"],
    (existing) => {
      const defaults = {};
      if (typeof existing.podhelpEnabled !== "boolean") defaults.podhelpEnabled = true;
      if (!Array.isArray(existing.savedTerms)) defaults.savedTerms = [];
      if (!Array.isArray(existing.recentHistory)) defaults.recentHistory = [];
      if (typeof existing.panelMinimized !== "boolean") defaults.panelMinimized = false;
      if (!existing.wordCache || typeof existing.wordCache !== "object") defaults.wordCache = {};
      if (Object.keys(defaults).length > 0) {
        chrome.storage.local.set(defaults);
      }
    }
  );
});

function cleanFirstTwoSentences(text) {
  if (!text) return "";
  const cleaned = text.replace(/\s+/g, " ").trim();
  const sentences = cleaned.match(/[^.!?]+[.!?]+/g);
  if (!sentences) return cleaned.slice(0, 220);
  return sentences.slice(0, 2).join(" ").trim();
}

async function fetchFromDictionaryApi(word) {
  try {
    const res = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) return null;

    const entry = data[0];
    const phonetic =
      entry.phonetic ||
      (Array.isArray(entry.phonetics) ? entry.phonetics.find((p) => p.text)?.text : "") ||
      "";

    const meanings = Array.isArray(entry.meanings) ? entry.meanings : [];
    if (meanings.length === 0) return null;

    const primary = meanings[0];
    const defObj = Array.isArray(primary.definitions) ? primary.definitions[0] : null;
    if (!defObj || !defObj.definition) return null;

    return {
      found: true,
      term: entry.word || word,
      phonetic,
      partOfSpeech: primary.partOfSpeech || "term",
      meaning: defObj.definition,
      example: defObj.example || "",
      source: "Dictionary"
    };
  } catch {
    return null;
  }
}

async function fetchFromWikipedia(word) {
  try {
    const formatted = word.trim().replace(/\s+/g, "_");
    const res = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(formatted)}`,
      { headers: { Accept: "application/json" } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.type === "disambiguation" || !data.extract) return null;

    const meaning = cleanFirstTwoSentences(data.extract);
    if (!meaning) return null;

    return {
      found: true,
      term: data.title || word,
      phonetic: "",
      partOfSpeech: data.description || "concept",
      meaning,
      example: "",
      source: "Wikipedia"
    };
  } catch {
    return null;
  }
}

async function fetchFromDatamuse(word) {
  try {
    const res = await fetch(
      `https://api.datamuse.com/words?sp=${encodeURIComponent(word.toLowerCase())}&md=d&max=1`
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) return null;

    const item = data[0];
    if (!Array.isArray(item.defs) || item.defs.length === 0) return null;

    const raw = item.defs[0]; // e.g. "n\tA person who..."
    const tabIdx = raw.indexOf("\t");
    const posCode = tabIdx > -1 ? raw.slice(0, tabIdx) : "";
    const defText = tabIdx > -1 ? raw.slice(tabIdx + 1) : raw;
    const posMap = { n: "noun", v: "verb", adj: "adjective", adv: "adverb" };

    return {
      found: true,
      term: item.word || word,
      phonetic: "",
      partOfSpeech: posMap[posCode] || "term",
      meaning: defText.charAt(0).toUpperCase() + defText.slice(1),
      example: "",
      source: "Datamuse"
    };
  } catch {
    return null;
  }
}

async function getCachedWord(key) {
  if (memoryCache.has(key)) return memoryCache.get(key);
  return new Promise((resolve) => {
    chrome.storage.local.get(["wordCache"], (data) => {
      const cache = data.wordCache || {};
      if (cache[key]) {
        memoryCache.set(key, cache[key]);
        resolve(cache[key]);
      } else {
        resolve(null);
      }
    });
  });
}

function saveCachedWord(key, result) {
  memoryCache.set(key, result);
  chrome.storage.local.get(["wordCache"], (data) => {
    const cache = data.wordCache || {};
    cache[key] = result;
    const keys = Object.keys(cache);
    if (keys.length > MAX_CACHE_ENTRIES) {
      for (let i = 0; i < keys.length - MAX_CACHE_ENTRIES; i++) {
        delete cache[keys[i]];
      }
    }
    chrome.storage.local.set({ wordCache: cache });
  });
}

async function lookupWord(rawWord) {
  const clean = String(rawWord || "").trim();
  if (!clean || clean.length < 2) return { found: false, term: clean };

  const key = clean.toLowerCase();
  const cached = await getCachedWord(key);
  if (cached) return cached;

  // 1. Try Free Dictionary API
  let result = await fetchFromDictionaryApi(clean);

  // 2. Fallback to Wikipedia summary (great for acronyms, tech/finance/science concepts)
  if (!result) {
    result = await fetchFromWikipedia(clean);
  }

  // 3. Fallback to Datamuse
  if (!result) {
    result = await fetchFromDatamuse(clean);
  }

  if (result) {
    saveCachedWord(key, result);
    return result;
  }

  return { found: false, term: clean };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "PODHELP_LOOKUP" && message.word) {
    lookupWord(message.word)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ found: false, term: message.word }));
    return true; // keep channel open for async response
  }
  return false;
});
