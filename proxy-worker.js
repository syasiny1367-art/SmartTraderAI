/**
 * Smart Trader AI — restricted TSETMC read-only proxy
 * Deploy as a Cloudflare Worker. Only GET requests are forwarded.
 */
const UPSTREAMS = ["https://cdn.tsetmc.com/api", "https://cdn10.tsetmc.com/api"];
const ALLOWED_ORIGINS = ["*"]; // Replace * with the exact app origin for production.
function cors(origin) {
  const allowed = ALLOWED_ORIGINS.includes("*") || ALLOWED_ORIGINS.includes(origin) ? origin : "null";
  return {"Access-Control-Allow-Origin":allowed,"Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Accept, Content-Type","Access-Control-Max-Age":"86400","Vary":"Origin"};
}
export default {
  async fetch(request) {
    const headers = cors(request.headers.get("Origin") || "");
    if (request.method === "OPTIONS") return new Response(null,{status:204,headers});
    if (request.method !== "GET") return new Response("Method not allowed",{status:405,headers});
    const requestUrl = new URL(request.url);
    if (requestUrl.pathname === "/health") return new Response(JSON.stringify({service:"Smart Trader AI TSETMC proxy",status:"ready",upstreams:UPSTREAMS.length}),{status:200,headers:{...headers,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
    const path = requestUrl.searchParams.get("path") || "";
    // URLSearchParams has already decoded the path parameter. Reject
    // encoded, ambiguous or traversal-like paths instead of letting the upstream normalize them.
    if (!path.startsWith("/") || path.startsWith("//") || path.includes("//") ||
        path.length > 1500 || path.includes("..") || path.includes("%") ||
        path.includes("\\") || path.includes("#") ||
        !/^\/[A-Za-z0-9_./?=&,\[\]-]+$/.test(path) ||
        /(?:^|[?&])(?:url|host|proxy)=/i.test(path)) {
      return new Response("Invalid TSETMC API path",{status:400,headers});
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(),12000);
    try {
      let lastStatus=502;
      for (const base of UPSTREAMS) {
        try {
          const upstream=await fetch(base+path,{method:"GET",redirect:"error",headers:{"Accept":"application/json"},signal:controller.signal});
          if (!upstream.ok) {lastStatus=upstream.status;continue;}
          const type=upstream.headers.get("content-type")||"";
          if (type && !/json/i.test(type)) return new Response("Upstream did not return JSON",{status:502,headers});
          const contentLength=Number(upstream.headers.get("content-length")||0);
          if (contentLength>5000000) return new Response("Upstream response too large",{status:502,headers});
          const body=await upstream.text();
          if (body.length>5000000) return new Response("Upstream response too large",{status:502,headers});
          return new Response(body,{status:200,headers:{...headers,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
        } catch(error) {if(error && error.name==="AbortError") throw error;}
      }
      return new Response("TSETMC upstream unavailable (last HTTP "+lastStatus+")",{status:502,headers});
    } catch(error) {
      return new Response(error && error.name==="AbortError"?"Upstream timeout":"Proxy request failed",{status:error && error.name==="AbortError"?504:502,headers});
    } finally {clearTimeout(timer);}
  }
};
