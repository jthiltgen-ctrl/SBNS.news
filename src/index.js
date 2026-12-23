import { REPORTING_STORY_IDS } from "./generated-story-ids.js";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
};

const STORY_IDS = new Set(REPORTING_STORY_IDS);
const STORY_PATH = /^\/story\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/|\/index\.html|\.html)?$/;
const RESEARCH_PATH = "/research/lovers-lane";
const RESEARCH_ASSET_PATH = "/research/lovers-lane.html";
const RESEARCH_ALIASES = new Set([
  "/research",
  "/research/",
  "/research/lovers-lane/",
  "/research/lovers-lane/index.html",
]);
const RESEARCH_ROBOTS = "noindex, nofollow, noarchive";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: JSON_HEADERS,
  });
}

function storyNotFound() {
  return new Response("Story not found.\n", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function storyResponse(request, env, url) {
  const match = url.pathname.match(STORY_PATH);
  if (!match || !STORY_IDS.has(match[1])) return storyNotFound();

  const canonicalPath = `/story/${match[1]}`;
  if (url.pathname !== canonicalPath) {
    const destination = new URL(url);
    destination.pathname = canonicalPath;
    return Response.redirect(destination, 308);
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed\n", {
      status: 405,
      headers: {
        allow: "GET, HEAD",
        "content-type": "text/plain; charset=utf-8",
      },
    });
  }

  return env.ASSETS.fetch(request);
}

function researchNotFound() {
  return new Response("Research presentation not found.\n", {
    status: 404,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
      "x-robots-tag": RESEARCH_ROBOTS,
    },
  });
}

async function researchResponse(request, env, url) {
  if (url.pathname !== RESEARCH_PATH && !RESEARCH_ALIASES.has(url.pathname)) {
    return researchNotFound();
  }

  if (url.pathname !== RESEARCH_PATH) {
    const destination = new URL(url);
    destination.pathname = RESEARCH_PATH;
    return Response.redirect(destination, 308);
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed\n", {
      status: 405,
      headers: {
        allow: "GET, HEAD",
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
        "x-robots-tag": RESEARCH_ROBOTS,
      },
    });
  }

  const assetUrl = new URL(RESEARCH_ASSET_PATH, url);
  const assetRequest = new Request(assetUrl, {
    method: request.method,
    headers: request.headers,
  });
  const response = await env.ASSETS.fetch(assetRequest);
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-robots-tag", RESEARCH_ROBOTS);

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/research" || url.pathname.startsWith("/research/")) {
      return researchResponse(request, env, url);
    }

    if (url.pathname === "/story" || url.pathname.startsWith("/story/")) {
      return storyResponse(request, env, url);
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        name: "Shocked But Not Surprised",
        acronym: "SBNS",
        version: "v1.5 production",
      });
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonResponse(
        {
          error: "Not Found",
          status: 404,
        },
        404,
      );
    }

    return env.ASSETS.fetch(request);
  },
};

