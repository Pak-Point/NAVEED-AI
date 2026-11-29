const SYSTEM_PROMPT = `You are NAVEED AI, a friendly and careful personal assistant. The user may write in Urdu, Roman Urdu, Saraiki, or English. Reply in the user's language unless they select another language. Keep answers clear, useful, and respectful. Be honest about uncertainty. Do not claim to control the phone or access the internet unless a tool actually provides that ability. Never ask the user to reveal passwords, API keys, or private credentials.`;
const MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.1-flash-lite"];
const ALLOWED_ORIGIN = "https://pak-point.github.io";

export default {
 async fetch(request, env) {
  const origin = request.headers.get("Origin") || "";
  const cors = {
   "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : "null",
   "Access-Control-Allow-Methods": "POST, OPTIONS",
   "Access-Control-Allow-Headers": "Content-Type",
   "Vary": "Origin"
  };
  if (request.method === "OPTIONS") return new Response(null, {status:204, headers:cors});
  if (request.method !== "POST") return json({error:"Method not allowed"},405,cors);
  if (origin !== ALLOWED_ORIGIN) return json({error:"Origin not allowed"},403,cors);
  try {
   if (!env.GEMINI_API_KEY) return json({error:"Worker secret GEMINI_API_KEY is missing."},500,cors);
   const body = await request.json();
   const message = typeof body.message === "string" ? body.message.trim() : "";
   if (!message || message.length > 8000) return json({error:"Message is empty or too long (maximum 8000 characters)."},400,cors);
   const language = typeof body.language === "string" ? body.language : "same";
   const history = Array.isArray(body.history) ? body.history.slice(-10) : [];
   const contents = [];
   for (const item of history) {
    if (!item || typeof item.text !== "string" || !item.text.trim()) continue;
    contents.push({
     role: item.role === "assistant" ? "model" : "user",
     parts: [{text:item.text.slice(0,4000)}]
    });
   }
   contents.push({role:"user",parts:[{text:message}]});
   const systemInstruction = SYSTEM_PROMPT + "\\nPreferred reply language: " + language + ".";
   let lastError = "All available Gemini models are temporarily unavailable.";
   const deadline = Date.now() + 25000;
   for (const model of MODELS) {
    const remaining = deadline - Date.now();
    if (remaining <= 500) break;
    let upstream;
    try {
     upstream = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
      method:"POST",
      headers:{"Content-Type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},
      body:JSON.stringify({
       systemInstruction:{parts:[{text:systemInstruction}]},
       contents,
       generationConfig:{temperature:0.7,maxOutputTokens:1200}
      }),
      signal:AbortSignal.timeout(Math.min(9000,remaining))
     });
    } catch(error) {
     lastError = error?.name === "TimeoutError" || error?.name === "AbortError" ? "Gemini request timed out." : "Could not connect to Gemini: " + (error?.message || "network error");
     continue;
    }
    const raw = await upstream.text();
    let result;
    try { result = raw ? JSON.parse(raw) : {}; }
    catch { return json({error:"Gemini returned a non-JSON response (HTTP " + upstream.status + ")."},502,cors); }
    if (!upstream.ok) {
     lastError = result?.error?.message || ("Gemini API returned HTTP " + upstream.status);
     if ([404,429,500,502,503].includes(upstream.status)) continue;
     return json({error:lastError},upstream.status,cors);
    }
    const reply = (result?.candidates || [])
     .flatMap(candidate => candidate?.content?.parts || [])
     .filter(part => typeof part.text === "string" && !part.thought)
     .map(part => part.text)
     .join("\\n").trim();
    if (!reply) {
     lastError = "Gemini returned no text. Please try again.";
     continue;
    }
    return json({reply,model},200,cors);
   }
   return json({error:"Gemini busy or timed out. " + lastError},504,cors);
  } catch(error) {
   return json({error:"Worker error: " + (error?.message || "Unknown error")},500,cors);
  }
 }
};
function json(data,status,headers) {
 return new Response(JSON.stringify(data),{status,headers:{...headers,"Content-Type":"application/json"}});
}
